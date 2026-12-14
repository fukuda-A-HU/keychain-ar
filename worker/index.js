/**
 * プリントキーホルダーAR — サーバー（Cloudflare Workers + D1 + R2）
 *
 *   POST /api            … ブラウザ・受付フォームからの操作（{ action, ... } の JSON）
 *   GET  /api/image      … AR のマーカーにするキーホルダー画像（見てよい人だけ）
 *   GET  /oauth/callback … VRoid Hub のログインから戻るところ
 *   /admin・/admin/api   … 管理画面（Cloudflare Access で守る。worker/access.js）
 *   それ以外             … site/ の静的ファイル
 *
 * ログインはクッキー kar_sid（HttpOnly）。kar_in=1 はページが「ログイン中か」を知るための目印だけ
 */
import { AppError, json, randomId, sha256, b64url, readCookie, toQuery, safeLink, decodeDataUrl, sameText, iso } from './lib.js';
import {
  tokenRequest, saveTokens, hubGet, redirectUri, hubBase, listCharacters, findOwnCharacter, modelDownloadUrl,
} from './vroid.js';
import { adminEmail } from './access.js';
import { adminApi } from './admin.js';
import { imageResponse, createKeychain, createDemoKeychain } from './keychains.js';

// ▼▼▼ 設定 ▼▼▼
const SCOPE = 'default';
const REQUEST_WAIT_MIN = 5;      // 「見たい」に持ち主が答えられる時間（分）
const VIEW_HOURS = 24;           // 承認されたあと見られる時間（時間）
const MAX_PENDING_PER_OWNER = 5; // 持ち主ごとの未回答の「見たい」の上限
const SESSION_DAYS = 30;         // ログインが続く日数
const LINK_MAX = 500;            // お客さんが付けるリンクの最大文字数
const PICK_SEC = 1800;           // 受付フォームのキャラ選びが続く時間（秒）。使うたびに延びる
// ▲▲▲ 設定 ▲▲▲

const appUrl = (env) => env.APP_URL.replace(/\/?$/, '/');

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if (path === '/api' || path === '/api/') return await apiEntry(request, env);
      if (path === '/api/image' && request.method === 'GET') return await imageEntry(request, env, url);
      if (path === '/oauth/callback') return await oauthCallback(request, env, url);
      if (path === '/admin' || path === '/admin.html' || path.startsWith('/admin/')) {
        const email = await adminEmail(request, env);
        if (!email) return new Response('管理画面に入る権限がありません', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        if (path.startsWith('/admin/api')) return await adminApi(request, env, url, email);
        if (path === '/admin.html' || path === '/admin/') return Response.redirect(url.origin + '/admin', 301);
        return env.ASSETS.fetch(new Request(url.origin + '/admin', request));
      }
      return env.ASSETS.fetch(request);
    } catch (e) {
      console.error(e && e.stack || e);
      return json({ status: 'error', message: 'エラーが起きました' }, { status: 500 });
    }
  },
};

// ───────────── /api ─────────────

const ACTIONS = {
  login_url: loginUrl,
  me,
  logout,
  characters,
  set_avatar: setAvatar,
  view,
  model_url: modelUrl,
  marker_images: markerImages,
  pending,
  answer,
  revoke,
  pick_done: pickDone,
  pick_status: pickStatus,
  pick_characters: pickCharacters,
  pick_set: pickSet,
  link_keychain: linkKeychain,
  demo_keychain: demoKeychain,
};

/** 受付フォームのオリジンにだけ CORS を開ける（キャラ選びの API を呼ぶため） */
function corsHeaders(request, env) {
  const origin = request.headers.get('Origin') || '';
  const allowed = String(env.FORM_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
  if (!origin || !allowed.includes(origin)) return {};
  return {
    'Access-Control-Allow-Origin': origin,
    'Access-Control-Allow-Methods': 'POST',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

async function apiEntry(request, env) {
  const cors = corsHeaders(request, env);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'POST') return json({ status: 'ok', message: 'keychain-ar is running' }, { headers: cors });
  let d;
  try {
    d = JSON.parse(await request.text() || '{}');
  } catch (e) {
    return json({ status: 'error', message: '送られた内容が読めません' }, { status: 400, headers: cors });
  }
  const fn = Object.prototype.hasOwnProperty.call(ACTIONS, d.action) ? ACTIONS[d.action] : null;
  if (!fn) return json({ status: 'error', message: '不明な操作です' }, { headers: cors });
  const ctx = { request, env, cookies: [] };
  let out;
  try {
    out = await fn(d, ctx);
  } catch (e) {
    if (!(e instanceof AppError)) console.error(e && e.stack || e);
    out = { status: 'error', message: e instanceof AppError ? e.message : 'エラーが起きました', ...(e.code ? { code: e.code } : {}) };
  }
  const headers = new Headers(cors);
  for (const c of ctx.cookies) headers.append('Set-Cookie', c);
  return json(out, { headers });
}

// ───────────── ログイン ─────────────

/** ログイン後に戻す先は、このサイトの中だけ（よそのサイトには戻さない） */
function safeBack(env, back) {
  const app = appUrl(env);
  return back && String(back).startsWith(app) ? String(back).split('#')[0] : '';
}

async function loginUrl(d, { env }) {
  if (!env.VROID_CLIENT_ID) throw new AppError('VRoid Hub の設定が未完了です');
  const state = randomId(24);
  const verifier = randomId(64);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO oauth_states (state, verifier, back, expires_at) VALUES (?, ?, ?, ?)')
      .bind(state, verifier, safeBack(env, d.back), now + 600000),
  ]);
  const q = {
    response_type: 'code', client_id: env.VROID_CLIENT_ID, redirect_uri: redirectUri(env), scope: SCOPE,
    state, code_challenge: challenge, code_challenge_method: 'S256',
  };
  return { status: 'ok', url: hubBase(env) + '/oauth/authorize?' + toQuery(q) };
}

/** VRoid Hub から戻ってきたところ。トークンを取り、ユーザーを作り、クッキーを付けて元のページへ戻す */
async function oauthCallback(request, env, url) {
  const p = Object.fromEntries(url.searchParams);
  const fallback = appUrl(env) + 'my.html';
  const st = p.state
    ? await env.DB.prepare('SELECT verifier, back, expires_at FROM oauth_states WHERE state = ?').bind(p.state).first()
    : null;
  if (p.state) await env.DB.prepare('DELETE FROM oauth_states WHERE state = ?').bind(p.state).run();
  if (!st || st.expires_at < Date.now()) return messagePage(fallback, 'ログインの有効時間が過ぎました。もう一度お試しください');
  const back = st.back || fallback;
  if (p.error || !p.code) return redirect(back);

  let tok;
  let account;
  try {
    tok = await tokenRequest(env, { grant_type: 'authorization_code', code: p.code, code_verifier: st.verifier, redirect_uri: redirectUri(env) });
    account = await hubGet(env, '/api/account', tok.access_token);
  } catch (e) {
    return messagePage(back, e instanceof AppError ? e.message : 'ログインに失敗しました');
  }
  const u = (account.data && account.data.user_detail && account.data.user_detail.user) || {};
  if (!u.id) return messagePage(back, 'VRoid Hub のアカウントが読めませんでした');

  const now = Date.now();
  const icon = u.icon && u.icon.sq170 ? u.icon.sq170.url : '';
  const row = await env.DB.prepare('SELECT user_id FROM users WHERE vroid_user_id = ?').bind(String(u.id)).first();
  let userId;
  if (row) {
    userId = row.user_id;
    await env.DB.prepare('UPDATE users SET name = ?, icon_url = ?, updated_at = ? WHERE user_id = ?')
      .bind(u.name || '', icon, now, userId).run();
  } else {
    userId = randomId(8).toLowerCase();
    await env.DB.prepare('INSERT INTO users (user_id, vroid_user_id, name, icon_url, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)')
      .bind(userId, String(u.id), u.name || '', icon, now, now).run();
  }
  await saveTokens(env, userId, tok);

  const sid = randomId(40);
  await env.DB.prepare('INSERT INTO sessions (sid_hash, user_id, created_at) VALUES (?, ?, ?)')
    .bind(await sha256(sid), userId, now).run();
  const headers = new Headers({ Location: back, 'Cache-Control': 'no-store' });
  for (const c of sessionCookies(sid)) headers.append('Set-Cookie', c);
  return new Response(null, { status: 302, headers });
}

function sessionCookies(sid) {
  const age = sid ? SESSION_DAYS * 86400 : 0;
  return [
    `kar_sid=${sid}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Lax`,
    `kar_in=${sid ? 1 : ''}; Path=/; Max-Age=${age}; Secure; SameSite=Lax`,
  ];
}

const redirect = (to) => new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } });

function messagePage(back, message) {
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>マイキーホルダー</title>' +
    '<div style="font-family:sans-serif;text-align:center;padding:48px 16px"><p>' + esc(message) + '</p>' +
    '<p><a href="' + esc(back) + '" style="display:inline-block;padding:14px 28px;background:#5B3FE0;color:#fff;border-radius:999px;text-decoration:none">戻る</a></p></div>';
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

async function sessionUser(env, request) {
  const sid = readCookie(request, 'kar_sid');
  if (!sid) return null;
  const row = await env.DB.prepare(
    'SELECT u.* , s.created_at AS session_at FROM sessions s JOIN users u ON u.user_id = s.user_id WHERE s.sid_hash = ?',
  ).bind(await sha256(sid)).first();
  if (!row || row.session_at + SESSION_DAYS * 86400000 < Date.now()) return null;
  return row;
}

async function requireUser(ctx) {
  const u = await sessionUser(ctx.env, ctx.request);
  if (!u) {
    ctx.cookies.push(...sessionCookies(''));
    throw new AppError('ログインしてください', 'login');
  }
  return u;
}

function publicAvatar(u) {
  let license = null;
  try { license = u.license ? JSON.parse(u.license) : null; } catch (e) { /* なし */ }
  return { characterId: u.character_id, name: u.character_name, thumb: u.character_thumb, license };
}
function publicUser(u) {
  return { userId: u.user_id, name: u.name, iconUrl: u.icon_url, avatar: u.character_id ? publicAvatar(u) : null };
}

async function me(d, ctx) {
  const user = await requireUser(ctx);
  const { results } = await ctx.env.DB.prepare(
    'SELECT keychain_id, receipt_no, has_back FROM keychains WHERE user_id = ? ORDER BY created_at',
  ).bind(user.user_id).all();
  return {
    status: 'ok',
    user: publicUser(user),
    keychains: results.map((r) => ({ keychainId: r.keychain_id, receiptNo: r.receipt_no, hasBack: !!r.has_back })),
    viewUrl: appUrl(ctx.env) + '?u=' + user.user_id,
  };
}

async function logout(d, ctx) {
  const sid = readCookie(ctx.request, 'kar_sid');
  if (sid) await ctx.env.DB.prepare('DELETE FROM sessions WHERE sid_hash = ?').bind(await sha256(sid)).run();
  ctx.cookies.push(...sessionCookies(''));
  return { status: 'ok' };
}

// ───────────── アバター ─────────────

async function characters(d, ctx) {
  const user = await requireUser(ctx);
  return { status: 'ok', ...(await listCharacters(ctx.env, user.user_id, d.maxId)) };
}

async function setAvatarFor(env, userId, characterId) {
  const found = await findOwnCharacter(env, userId, String(characterId || ''));
  if (!found) throw new AppError('このキャラは選べません');
  await env.DB.prepare(
    'UPDATE users SET character_id = ?, character_name = ?, character_thumb = ?, license = ?, updated_at = ? WHERE user_id = ?',
  ).bind(found.id, found.name, found.thumb, JSON.stringify(found.license || {}), Date.now(), userId).run();
  return env.DB.prepare('SELECT * FROM users WHERE user_id = ?').bind(userId).first();
}

async function setAvatar(d, ctx) {
  const user = await requireUser(ctx);
  const u = await setAvatarFor(ctx.env, user.user_id, d.characterId);
  return { status: 'ok', user: publicUser(u) };
}

// ───────────── 見る ─────────────

/** 見る人の ID。ブラウザが作ったランダム値をそのまま使わず、ハッシュにしてから記録する */
async function viewerId(vid) {
  const v = String(vid || '');
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(v)) throw new AppError('ページを開き直してください');
  return (await sha256('viewer:' + v)).slice(0, 22);
}

function effectiveStatus(r, now) {
  if (r.status === 'pending') return r.expires_at < now ? 'expired' : 'pending';
  if (r.status === 'approved') return r.expires_at < now ? 'expired' : 'approved';
  return r.status === 'revoked' ? 'expired' : r.status; // denied
}

const findUser = (env, userId) => env.DB.prepare('SELECT * FROM users WHERE user_id = ?').bind(String(userId || '')).first();

/**
 * タッチしたページが最初に呼ぶ。返す state:
 *   unknown / unregistered / own / waiting / approved / denied / expired / busy
 * again: true なら、断られた・時間切れのあとにもう一度頼む
 */
async function view(d, ctx) {
  const { env } = ctx;
  const owner = await findUser(env, d.u);
  if (!owner) return { status: 'ok', state: 'unknown' };
  const r = await viewState(d, ctx, owner);
  const link = await keychainLink(env, owner.user_id, String(d.k || ''));
  if (link) r.link = link;
  return r;
}

/** タグの URL の k に、お客さんが付けたリンクがあれば返す。承認とは関係なく誰にでも見せる */
async function keychainLink(env, userId, keychainId) {
  if (!keychainId) return '';
  const kc = await env.DB.prepare('SELECT link_url FROM keychains WHERE keychain_id = ? AND user_id = ?').bind(keychainId, userId).first();
  return kc ? safeLink(kc.link_url, LINK_MAX) : '';
}

async function viewState(d, ctx, owner) {
  const { env } = ctx;
  if (!owner.character_id) return { status: 'ok', state: 'unregistered' };
  const me = await sessionUser(env, ctx.request);
  const avatar = publicAvatar(owner);
  if (me && me.user_id === owner.user_id) return { status: 'ok', state: 'own', avatar };

  const vid = await viewerId(d.vid);
  const now = Date.now();
  const last = await env.DB.prepare(
    'SELECT * FROM requests WHERE owner_id = ? AND viewer_id = ? ORDER BY created_at DESC LIMIT 1',
  ).bind(owner.user_id, vid).first();
  if (last) {
    const st = effectiveStatus(last, now);
    if (st === 'approved') return { status: 'ok', state: 'approved', avatar, expiresAt: iso(last.expires_at) };
    if (st === 'pending') return { status: 'ok', state: 'waiting', ownerName: owner.character_name, expiresAt: iso(last.expires_at) };
    if (!d.again) return { status: 'ok', state: st, ownerName: owner.character_name };
  }
  const { n } = await env.DB.prepare(
    "SELECT COUNT(*) AS n FROM requests WHERE owner_id = ? AND status = 'pending' AND expires_at >= ?",
  ).bind(owner.user_id, now).first();
  if (n >= MAX_PENDING_PER_OWNER) return { status: 'ok', state: 'busy' };
  const exp = now + REQUEST_WAIT_MIN * 60000;
  await env.DB.prepare(
    "INSERT INTO requests (request_id, owner_id, viewer_id, status, created_at, expires_at) VALUES (?, ?, ?, 'pending', ?, ?)",
  ).bind(randomId(16), owner.user_id, vid, now, exp).run();
  return { status: 'ok', state: 'waiting', ownerName: owner.character_name, expiresAt: iso(exp) };
}

/** 見てよいか。自分のキャラか、持ち主が承認した見る人だけ */
async function viewAccess(d, ctx) {
  const { env } = ctx;
  const owner = await findUser(env, d.u);
  if (!owner || !owner.character_id) throw new AppError('キャラが登録されていません', 'forbidden');
  const me = await sessionUser(env, ctx.request);
  if (me && me.user_id === owner.user_id) return { own: true, owner };
  const vid = await viewerId(d.vid);
  const ok = await env.DB.prepare(
    "SELECT 1 FROM requests WHERE owner_id = ? AND viewer_id = ? AND status = 'approved' AND expires_at >= ? LIMIT 1",
  ).bind(owner.user_id, vid, Date.now()).first();
  if (!ok) throw new AppError('持ち主の承認がありません', 'forbidden');
  return { own: false, owner };
}

async function modelUrl(d, ctx) {
  const { own, owner } = await viewAccess(d, ctx);
  const url = await modelDownloadUrl(ctx.env, owner.user_id, owner.character_id, own);
  return { status: 'ok', url, multiplay: !own };
}

/** AR のマーカー画像（その持ち主のキーホルダーの表・裏）の URL。画像そのものは /api/image で同じ確認をして返す */
async function markerImages(d, ctx) {
  const { owner } = await viewAccess(d, ctx);
  const { results } = await ctx.env.DB.prepare(
    'SELECT keychain_id, has_back, created_at FROM keychains WHERE user_id = ? ORDER BY created_at',
  ).bind(owner.user_id).all();
  const images = [];
  const q = (k, side) => '/api/image?' + toQuery({ u: owner.user_id, k, side, vid: String(d.vid || '') });
  for (const k of results) {
    images.push({ keychainId: k.keychain_id, side: 'front', url: q(k.keychain_id, 'front') });
    if (k.has_back) images.push({ keychainId: k.keychain_id, side: 'back', url: q(k.keychain_id, 'back') });
  }
  const key = results.map((k) => k.keychain_id + ':' + k.has_back + ':' + k.created_at).join('|');
  return { status: 'ok', images, markerKey: (await sha256(key)).slice(0, 22) };
}

async function imageEntry(request, env, url) {
  const p = Object.fromEntries(url.searchParams);
  const ctx = { request, env, cookies: [] };
  try {
    const { owner } = await viewAccess(p, ctx);
    if (!['front', 'back'].includes(p.side)) throw new AppError('見つかりません');
    const kc = await env.DB.prepare('SELECT 1 FROM keychains WHERE keychain_id = ? AND user_id = ?').bind(String(p.k || ''), owner.user_id).first();
    if (!kc) throw new AppError('見つかりません');
    return await imageResponse(env, String(p.k), p.side);
  } catch (e) {
    return new Response(e instanceof AppError ? e.message : 'エラー', { status: 403 });
  }
}


// ───────────── 承認（マイキーホルダー） ─────────────

async function pending(d, ctx) {
  const user = await requireUser(ctx);
  const now = Date.now();
  const { results } = await ctx.env.DB.prepare(
    "SELECT * FROM requests WHERE owner_id = ? AND status IN ('pending', 'approved') AND expires_at >= ? ORDER BY created_at",
  ).bind(user.user_id, now).all();
  return {
    status: 'ok',
    pending: results.filter((r) => r.status === 'pending')
      .map((r) => ({ requestId: r.request_id, createdAt: iso(r.created_at), expiresAt: iso(r.expires_at) })),
    allowed: results.filter((r) => r.status === 'approved')
      .map((r) => ({ requestId: r.request_id, answeredAt: iso(r.answered_at), expiresAt: iso(r.expires_at) })),
  };
}

async function answer(d, ctx) {
  const user = await requireUser(ctx);
  const now = Date.now();
  const allow = d.allow === true;
  // 未回答で時間内のものだけ、1 回の UPDATE で変える（同時に押されても二重にならない）
  const res = await ctx.env.DB.prepare(
    "UPDATE requests SET status = ?, answered_at = ?, expires_at = CASE WHEN ? THEN ? ELSE expires_at END " +
    "WHERE request_id = ? AND owner_id = ? AND status = 'pending' AND expires_at >= ?",
  ).bind(allow ? 'approved' : 'denied', now, allow ? 1 : 0, now + VIEW_HOURS * 3600000, String(d.requestId || ''), user.user_id, now).run();
  if (!res.meta.changes) throw new AppError('この「見たい」はもう終わっています', 'gone');
  return { status: 'ok', state: allow ? 'approved' : 'denied' };
}

async function revoke(d, ctx) {
  const user = await requireUser(ctx);
  const res = await ctx.env.DB.prepare(
    "UPDATE requests SET status = 'revoked', expires_at = ? WHERE request_id = ? AND owner_id = ?",
  ).bind(Date.now(), String(d.requestId || ''), user.user_id).run();
  if (!res.meta.changes) throw new AppError('見つかりません');
  return { status: 'ok' };
}

// ───────────── 受付フォームとのつなぎ ─────────────

const validPickToken = (t) => /^[A-Za-z0-9_-]{16,64}$/.test(t);

/** 受付フォームから来た pick.html が、ログインのあとに呼ぶ。フォームが作った token にこのユーザーを結びつける */
async function pickDone(d, ctx) {
  const user = await requireUser(ctx);
  const token = String(d.token || '');
  if (!validPickToken(token)) throw new AppError('token が不正です');
  const now = Date.now();
  await ctx.env.DB.batch([
    ctx.env.DB.prepare('DELETE FROM pick_tokens WHERE expires_at < ?').bind(now),
    ctx.env.DB.prepare('INSERT OR REPLACE INTO pick_tokens (token, user_id, expires_at) VALUES (?, ?, ?)')
      .bind(token, user.user_id, now + PICK_SEC * 1000),
  ]);
  return { status: 'ok' };
}

/** token に結びついたユーザー。使うたびに有効時間を延ばす */
async function pickUser(env, token) {
  token = String(token || '');
  if (!validPickToken(token)) return null;
  const now = Date.now();
  const row = await env.DB.prepare(
    'SELECT u.* FROM pick_tokens p JOIN users u ON u.user_id = p.user_id WHERE p.token = ? AND p.expires_at >= ?',
  ).bind(token, now).first();
  if (row) await env.DB.prepare('UPDATE pick_tokens SET expires_at = ? WHERE token = ?').bind(now + PICK_SEC * 1000, token).run();
  return row;
}

const pickExpired = () => new AppError('ログインの有効時間が過ぎました。もう一度ログインしてください', 'pick');

async function pickStatus(d, { env }) {
  const u = await pickUser(env, d.token);
  if (!u) return { status: 'ok', done: false };
  return {
    status: 'ok', done: true, userId: u.user_id, userName: u.name || '',
    hasCharacter: !!u.character_id, characterId: u.character_id || '',
    characterName: u.character_name || '', characterThumb: u.character_thumb || '',
  };
}

async function pickCharacters(d, { env }) {
  const u = await pickUser(env, d.token);
  if (!u) throw pickExpired();
  return { status: 'ok', ...(await listCharacters(env, u.user_id, d.maxId)) };
}

async function pickSet(d, { env }) {
  const u = await pickUser(env, d.token);
  if (!u) throw pickExpired();
  const r = await setAvatarFor(env, u.user_id, d.characterId);
  return { status: 'ok', characterId: r.character_id, characterName: r.character_name || '', characterThumb: r.character_thumb || '' };
}



/**
 * 受付フォームの GAS が、注文が済んだあとに呼ぶ（サーバー同士。LINK_SECRET で守る）。
 * pickToken でユーザーを確かめ、表・裏の画像（data URL）を保存してキーホルダーとして登録する。
 */
async function linkKeychain(d, { env }) {
  if (!env.LINK_SECRET || !sameText(d.secret, env.LINK_SECRET)) throw new AppError('合言葉が違います', 'auth');
  const token = String(d.pickToken || '');
  const row = validPickToken(token)
    ? await env.DB.prepare('SELECT user_id FROM pick_tokens WHERE token = ? AND expires_at >= ?').bind(token, Date.now()).first()
    : null;
  if (!row) throw new AppError('キャラ選択の有効時間が過ぎています', 'pick');
  const owner = await findUser(env, row.user_id);
  if (!owner || !owner.character_id) throw new AppError('キャラが選ばれていません', 'pick');
  const linkUrl = safeLink(d.linkUrl, LINK_MAX);
  if (String(d.linkUrl || '').trim() && !linkUrl) throw new AppError('リンクは http:// か https:// で始まる URL にしてください', 'link');
  // 同じ選択で二重に登録しない
  const del = await env.DB.prepare('DELETE FROM pick_tokens WHERE token = ?').bind(token).run();
  if (!del.meta.changes) throw new AppError('キャラ選択の有効時間が過ぎています', 'pick');
  const kc = await createKeychain(env, {
    userId: owner.user_id, receiptNo: d.receiptNo, linkUrl,
    front: decodeDataUrl(d.imageFront), back: decodeDataUrl(d.imageBack),
  });
  return {
    status: 'ok', keychainId: kc.keychainId, userId: owner.user_id,
    characterName: owner.character_name || '', linkUrl,
    // タグに書く URL。k を付けると、そのキーホルダーのリンクも表示ページに出る
    viewUrl: kc.viewUrl,
  };
}


async function demoKeychain(d, ctx) {
  const user = await requireUser(ctx);
  const kc = await createDemoKeychain(ctx.env, user, new URL(ctx.request.url).origin);
  return { status: 'ok', ...kc };
}
