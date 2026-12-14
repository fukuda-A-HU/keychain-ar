// 持ち主のアカウント：メール＋パスワード、そのたびにメールの 6 桁コード。ログインはクッキー kar_sid（HttpOnly）
import { AppError, randomId, randomDigits, sha256, readCookie, b64url, sameText } from './lib.js';
import { sendCode } from './mail.js';

const SESSION_DAYS = 30;
const CODE_MIN = 10;            // コードが使える時間（分）
const CODE_TRIES = 5;           // 1 つのコードで間違えてよい回数
const CODES_PER_HOUR = 6;       // 1 つのメールアドレスに 1 時間で送るコードの上限
const PW_MIN = 8;
const PW_MAX = 128;
const DEFAULT_ITER = 100000;    // PBKDF2 の回数（PW_ITERATIONS で変えられる。Workers の上限は 100000）

export const normEmail = (s) => String(s || '').trim().toLowerCase();
const isEmail = (s) => s.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(s);

// ───────────── パスワード ─────────────

async function pbkdf2(password, salt, iter) {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt: new TextEncoder().encode(salt), iterations: iter }, key, 256);
  return b64url(bits);
}

export async function hashPassword(env, password) {
  const iter = Math.min(100000, Math.max(10000, Number(env.PW_ITERATIONS) || DEFAULT_ITER));
  const salt = randomId(22);
  return `pbkdf2$${iter}$${salt}$${await pbkdf2(password, salt, iter)}`;
}

async function checkPassword(stored, password) {
  const [kind, iter, salt, hash] = String(stored || '').split('$');
  if (kind !== 'pbkdf2' || !hash) return false;
  return sameText(await pbkdf2(password, salt, Number(iter)), hash);
}

function validPassword(pw) {
  pw = String(pw || '');
  if (pw.length < PW_MIN) throw new AppError(`パスワードは${PW_MIN}文字以上にしてください`, 'password');
  if (pw.length > PW_MAX) throw new AppError('パスワードが長すぎます', 'password');
  return pw;
}

function validEmail(e) {
  const email = normEmail(e);
  if (!isEmail(email)) throw new AppError('メールアドレスを確かめてください', 'email');
  return email;
}

// ───────────── クッキーのログイン ─────────────

export function sessionCookies(sid) {
  const age = sid ? SESSION_DAYS * 86400 : 0;
  return [
    `kar_sid=${sid}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`,
    `kar_in=${sid ? 1 : ''}; Path=/; Max-Age=${age}; Secure; SameSite=Lax`,
  ];
}

async function startSession(ctx, accountId) {
  const sid = randomId(40);
  await ctx.env.DB.prepare('INSERT INTO sessions (sid_hash, account_id, created_at) VALUES (?, ?, ?)')
    .bind(await sha256(sid), accountId, Date.now()).run();
  ctx.cookies.push(...sessionCookies(sid));
}

/** ログイン中のアカウント（いなければ null） */
export async function sessionAccount(env, request) {
  const sid = readCookie(request, 'kar_sid');
  if (!sid) return null;
  const row = await env.DB.prepare(
    'SELECT a.*, s.created_at AS session_at FROM sessions s JOIN accounts a ON a.account_id = s.account_id WHERE s.sid_hash = ?',
  ).bind(await sha256(sid)).first();
  if (!row || !row.verified_at || row.session_at + SESSION_DAYS * 86400000 < Date.now()) return null;
  return row;
}

export async function requireAccount(ctx) {
  const a = await sessionAccount(ctx.env, ctx.request);
  if (!a) {
    ctx.cookies.push(...sessionCookies(''));
    throw new AppError('ログインしてください', 'login');
  }
  return a;
}

// ───────────── メールのコード ─────────────

/** コードを作って送り、画面に返す ticket を作る */
async function issueCode(ctx, purpose, email, accountId) {
  const { env } = ctx;
  const now = Date.now();
  const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM email_codes WHERE email = ? AND created_at > ?').bind(email, now - 3600000).first();
  if (n >= CODES_PER_HOUR) throw new AppError('コードを送りすぎました。1時間ほどおいてからお試しください', 'rate');
  const ticket = randomId(32);
  const code = randomDigits(6);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM email_codes WHERE expires_at < ?').bind(now - 86400000),
    env.DB.prepare('INSERT INTO email_codes (ticket_hash, purpose, account_id, email, code_hash, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .bind(await sha256(ticket), purpose, accountId, email, await sha256('code:' + ticket + ':' + code), now + CODE_MIN * 60000, now),
  ]);
  const sent = accountId ? await sendCode(ctx, email, code, purpose) : {};
  return { ticket, email, ...sent };
}

/** ticket とコードを確かめる。合っていればその行を消して返す */
async function useCode(env, purpose, ticket, code) {
  ticket = String(ticket || '');
  code = String(code || '').replace(/\D/g, '');
  const th = await sha256(ticket);
  const row = await env.DB.prepare('SELECT * FROM email_codes WHERE ticket_hash = ? AND purpose = ?').bind(th, purpose).first();
  if (!row || row.expires_at < Date.now() || row.attempts >= CODE_TRIES) {
    throw new AppError('コードの有効時間が過ぎました。最初からやり直してください', 'expired');
  }
  if (!row.account_id || !sameText(await sha256('code:' + ticket + ':' + code), row.code_hash)) {
    await env.DB.prepare('UPDATE email_codes SET attempts = attempts + 1 WHERE ticket_hash = ?').bind(th).run();
    const left = CODE_TRIES - row.attempts - 1;
    throw new AppError(left > 0 ? `コードが違います（あと${left}回）` : 'コードの有効時間が過ぎました。最初からやり直してください', left > 0 ? 'code' : 'expired');
  }
  const del = await env.DB.prepare('DELETE FROM email_codes WHERE ticket_hash = ?').bind(th).run();
  if (!del.meta.changes) throw new AppError('コードの有効時間が過ぎました。最初からやり直してください', 'expired');
  return row;
}

// ───────────── /api の操作 ─────────────

/** 新規登録①：メールとパスワード → コードを送る */
export async function signupStart(d, ctx) {
  const { env } = ctx;
  const email = validEmail(d.email);
  const pw = validPassword(d.password);
  const now = Date.now();
  const row = await env.DB.prepare('SELECT account_id, verified_at FROM accounts WHERE email = ?').bind(email).first();
  if (row && row.verified_at) throw new AppError('このメールアドレスは登録済みです。「ログイン」からお進みください', 'exists');
  let accountId;
  if (row) {
    // 確認が済んでいないアカウントは、パスワードを入れ直して作り直す
    accountId = row.account_id;
    await env.DB.prepare('UPDATE accounts SET pw_hash = ?, updated_at = ? WHERE account_id = ?').bind(await hashPassword(env, pw), now, accountId).run();
  } else {
    accountId = randomId(10).toLowerCase();
    await env.DB.prepare('INSERT INTO accounts (account_id, email, pw_hash, created_at, updated_at) VALUES (?, ?, ?, ?, ?)')
      .bind(accountId, email, await hashPassword(env, pw), now, now).run();
  }
  return { status: 'ok', ...(await issueCode(ctx, 'signup', email, accountId)) };
}

/** 新規登録②：コード → ログイン */
export async function signupFinish(d, ctx) {
  const row = await useCode(ctx.env, 'signup', d.ticket, d.code);
  await ctx.env.DB.prepare('UPDATE accounts SET verified_at = ?, updated_at = ? WHERE account_id = ? AND verified_at = 0')
    .bind(Date.now(), Date.now(), row.account_id).run();
  await startSession(ctx, row.account_id);
  return { status: 'ok', email: row.email };
}

/** ログイン①：メールとパスワード → コードを送る */
export async function loginStart(d, ctx) {
  const { env } = ctx;
  const email = validEmail(d.email);
  const pw = String(d.password || '');
  const row = await env.DB.prepare('SELECT account_id, pw_hash, verified_at FROM accounts WHERE email = ?').bind(email).first();
  // アカウントがあるかどうかを答えから読めないよう、なくてもパスワードの計算はする
  const ok = await checkPassword(row ? row.pw_hash : 'pbkdf2$10000$x$x', pw);
  if (!row || !ok || !row.verified_at) throw new AppError('メールアドレスかパスワードが違います', 'credentials');
  return { status: 'ok', ...(await issueCode(ctx, 'login', email, row.account_id)) };
}

/** ログイン②：コード → ログイン */
export async function loginFinish(d, ctx) {
  const row = await useCode(ctx.env, 'login', d.ticket, d.code);
  await startSession(ctx, row.account_id);
  return { status: 'ok', email: row.email };
}

/** パスワードの再設定①：メール → コード（アカウントがなくても同じ返事） */
export async function resetStart(d, ctx) {
  const email = validEmail(d.email);
  const row = await ctx.env.DB.prepare('SELECT account_id FROM accounts WHERE email = ? AND verified_at > 0').bind(email).first();
  const r = await issueCode(ctx, 'reset', email, row ? row.account_id : '');
  return { status: 'ok', ...r };
}

/** パスワードの再設定②：コードと新しいパスワード → ログイン。ほかの端末のログインは消す */
export async function resetFinish(d, ctx) {
  const pw = validPassword(d.password);
  const row = await useCode(ctx.env, 'reset', d.ticket, d.code);
  await ctx.env.DB.batch([
    ctx.env.DB.prepare('UPDATE accounts SET pw_hash = ?, updated_at = ? WHERE account_id = ?').bind(await hashPassword(ctx.env, pw), Date.now(), row.account_id),
    ctx.env.DB.prepare('DELETE FROM sessions WHERE account_id = ?').bind(row.account_id),
  ]);
  await startSession(ctx, row.account_id);
  return { status: 'ok', email: row.email };
}

export async function logout(d, ctx) {
  const sid = readCookie(ctx.request, 'kar_sid');
  if (sid) await ctx.env.DB.prepare('DELETE FROM sessions WHERE sid_hash = ?').bind(await sha256(sid)).run();
  ctx.cookies.push(...sessionCookies(''));
  return { status: 'ok' };
}
