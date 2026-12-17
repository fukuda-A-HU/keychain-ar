/**
 * プリントキーホルダーAR — サーバー（Cloudflare Workers + D1 + R2）
 *
 *   GET  /?k=…           … タグをタッチしたページ。URL だけのタグはここでそのまま転送する
 *   POST /api            … ページからの操作（{ action, ... } の JSON）
 *   GET  /api/image      … プロフィール画像・ARの目印（見てよい人だけ）
 *   GET  /oauth/callback … VRoid Hub の連携から戻るところ
 *   /admin・/admin/api・/admin/gmail … 管理画面（Cloudflare Access で守る。worker/access.js）
 *   それ以外             … site/ の静的ファイル
 *
 * ログインはクッキー pk_sid（HttpOnly）。pk_in=1 はページが「ログイン中か」を知るための目印だけ
 */
import { AppError, json, randomId, b64url, toQuery, escapeHtml } from './lib.js';
import { tokenRequest, saveTokens, hubGet, redirectUri, hubBase } from './vroid.js';
import { adminEmail } from './access.js';
import { adminApi } from './admin.js';
import { gmailPage } from './mail.js';
import {
  signupStart, signupFinish, loginStart, loginFinish, resetStart, resetFinish, logout, requireAccount, sessionAccount,
} from './auth.js';
import {
  findKeychain, countTap, isUid, TAG_PLACEHOLDER, tag, claim, claimUrl, claimAttach, mine, ownKeychainView, profileSave, thumbSave, markerSave,
  characters, previewModel, setCharacter, arSet, modelUrl, markerImages, imageEntry, appUrl,
} from './keychains.js';

// マルチプレイ用ライセンスはこのスコープで連携したトークンでないと発行できない（OAUTH_FORBIDDEN になる）
const scopeOf = (env) => env.VROID_SCOPE || 'default multiplay';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    try {
      if ((path === '/' || path === '/index.html') && request.method === 'GET') return await tagPage(request, env, url);
      if (path.startsWith('/t/') && request.method === 'GET') return await uidEntry(request, env, url);
      if (path === '/api' || path === '/api/') return await apiEntry(request, env);
      if (path === '/api/image' && request.method === 'GET') return await imageEntry(request, env, url);
      if (path === '/oauth/callback') return await oauthCallback(request, env, url);
      if (path === '/admin' || path === '/admin.html' || path.startsWith('/admin/')) {
        const email = await adminEmail(request, env);
        if (!email) return new Response('管理画面に入る権限がありません', { status: 403, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
        if (path.startsWith('/admin/api')) return await adminApi(request, env, url, email);
        if (path === '/admin/gmail' || path === '/admin/gmail/callback') return await gmailPage(request, env, url);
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

// ───────────── タグのページ ─────────────

const plainPage = (title, body, status = 200) => new Response(
  `<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title}</title><link rel="stylesheet" href="/css/app.css"></head>` +
  `<body><div class="app"><main><section class="card center"><p class="big">${title}</p><p class="muted">${body}</p></section></main></div></body></html>`,
  { status, headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });

/** NTAG213 の UID ミラーで来る /t/<UID 14 桁>。URL だけのタグは転送、それ以外はタグのページへ */
async function uidEntry(request, env, url) {
  const raw = decodeURIComponent(url.pathname.slice(3)).replace(/\/$/, '');
  const k = raw.toLowerCase();
  if (k === TAG_PLACEHOLDER) return plainPage('タグの設定が終わっていません', 'このタグは UID ミラーがまだ有効になっていません。お店のスタッフに伝えてください。');
  if (!isUid(k)) return plainPage('このキーホルダーは読み取れません', 'もう一度タッチしてください。', 404);
  const kc = await findKeychain(env, k);
  if (kc && kc.kind === 'url' && kc.link_url) {
    await countTap(env, kc.keychain_id);
    return new Response(null, { status: 302, headers: { Location: kc.link_url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
  }
  return new Response(null, { status: 302, headers: { Location: url.origin + '/?k=' + k, 'Cache-Control': 'no-store' } });
}

/** URL だけのタグ（setup なし）はそのまま転送。それ以外はページを返す */
async function tagPage(request, env, url) {
  const k = (url.searchParams.get('k') || '').toLowerCase();
  if (k && !url.searchParams.has('setup')) {
    const kc = await findKeychain(env, k);
    if (kc && kc.kind === 'url' && kc.link_url) {
      await countTap(env, kc.keychain_id);
      return new Response(null, { status: 302, headers: { Location: kc.link_url, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' } });
    }
  }
  const res = await env.ASSETS.fetch(new Request(url.origin + '/', request));
  const out = new Response(res.body, res);
  out.headers.set('Cache-Control', 'no-store');
  return out;
}

// ───────────── /api ─────────────

const ACTIONS = {
  signup_start: signupStart,
  signup_finish: signupFinish,
  login_start: loginStart,
  login_finish: loginFinish,
  reset_start: resetStart,
  reset_finish: resetFinish,
  logout,
  tag,
  claim,
  claim_url: claimUrl,
  claim_attach: claimAttach,
  mine,
  keychain: ownKeychainView,
  profile_save: profileSave,
  thumb_save: thumbSave,
  marker_save: markerSave,
  vroid_link_url: vroidLinkUrl,
  vroid_unlink: vroidUnlink,
  characters,
  preview_model: previewModel,
  set_character: setCharacter,
  ar_set: arSet,
  model_url: modelUrl,
  marker_images: markerImages,
};

async function apiEntry(request, env) {
  if (request.method !== 'POST') return json({ status: 'ok', message: 'print-keyholder is running' });
  // このサイトのページからの操作だけ受ける
  const origin = request.headers.get('Origin');
  if (origin && origin !== new URL(request.url).origin) return json({ status: 'error', message: '不明な操作です' }, { status: 403 });
  let d;
  try {
    d = JSON.parse(await request.text() || '{}');
  } catch (e) {
    return json({ status: 'error', message: '送られた内容が読めません' }, { status: 400 });
  }
  const fn = Object.prototype.hasOwnProperty.call(ACTIONS, d.action) ? ACTIONS[d.action] : null;
  if (!fn) return json({ status: 'error', message: '不明な操作です' });
  const ctx = { request, env, cookies: [] };
  let out;
  try {
    out = await fn(d, ctx);
  } catch (e) {
    if (!(e instanceof AppError)) console.error(e && e.stack || e);
    out = { status: 'error', message: e instanceof AppError ? e.message : 'エラーが起きました', ...(e.code ? { code: e.code } : {}) };
  }
  const headers = new Headers({ 'Cache-Control': 'no-store' });
  for (const c of ctx.cookies) headers.append('Set-Cookie', c);
  return json(out, { headers });
}

// ───────────── VRoid Hub 連携 ─────────────

/** 連携から戻す先は、このサイトの中だけ */
function safeBack(env, back) {
  const app = appUrl(env);
  return back && String(back).startsWith(app) ? String(back).split('#')[0] : '';
}

async function vroidLinkUrl(d, ctx) {
  const { env } = ctx;
  const account = await requireAccount(ctx);
  if (!env.VROID_CLIENT_ID) throw new AppError('VRoid Hub の設定が未完了です');
  const state = randomId(24);
  const verifier = randomId(64);
  const challenge = b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO oauth_states (state, verifier, account_id, back, expires_at) VALUES (?, ?, ?, ?, ?)')
      .bind(state, verifier, account.account_id, safeBack(env, d.back), now + 600000),
  ]);
  const q = {
    response_type: 'code', client_id: env.VROID_CLIENT_ID, redirect_uri: redirectUri(env), scope: scopeOf(env),
    state, code_challenge: challenge, code_challenge_method: 'S256',
  };
  return { status: 'ok', url: hubBase(env) + '/oauth/authorize?' + toQuery(q) };
}

/** 連携をやめる。キャラを選んでいたキーホルダーは AR を止める */
async function vroidUnlink(d, ctx) {
  const account = await requireAccount(ctx);
  const now = Date.now();
  await ctx.env.DB.batch([
    ctx.env.DB.prepare("UPDATE accounts SET vroid_user_id = '', vroid_name = '', access_token = '', refresh_token = '', token_exp = 0, updated_at = ? WHERE account_id = ?").bind(now, account.account_id),
    ctx.env.DB.prepare("UPDATE keychains SET character_id = '', character_name = '', character_thumb = '', license = '', ar_until = 0, updated_at = ? WHERE account_id = ?").bind(now, account.account_id),
  ]);
  return { status: 'ok' };
}

/** VRoid Hub から戻ってきたところ。ログイン中のアカウントにトークンを保存して元のページへ戻す */
async function oauthCallback(request, env, url) {
  const p = Object.fromEntries(url.searchParams);
  const fallback = appUrl(env);
  const st = p.state
    ? await env.DB.prepare("SELECT verifier, account_id, back, expires_at FROM oauth_states WHERE state = ? AND account_id <> 'gmail'").bind(p.state).first()
    : null;
  if (p.state) await env.DB.prepare("DELETE FROM oauth_states WHERE state = ? AND account_id <> 'gmail'").bind(p.state).run();
  if (!st || st.expires_at < Date.now()) return messagePage(fallback, '連携の有効時間が過ぎました。もう一度お試しください');
  const back = st.back || fallback;
  if (p.error || !p.code) return redirect(back);

  // 連携を始めた人と、いまログインしている人が同じときだけ保存する
  const me = await sessionAccount(env, request);
  if (!me || me.account_id !== st.account_id) return messagePage(back, 'ログインが切れました。ログインしてからもう一度お試しください');

  let tok;
  let hubAccount;
  try {
    tok = await tokenRequest(env, { grant_type: 'authorization_code', code: p.code, code_verifier: st.verifier, redirect_uri: redirectUri(env) });
    hubAccount = await hubGet(env, '/api/account', tok.access_token);
  } catch (e) {
    return messagePage(back, e instanceof AppError ? e.message : '連携に失敗しました');
  }
  const u = (hubAccount.data && hubAccount.data.user_detail && hubAccount.data.user_detail.user) || {};
  if (!u.id) return messagePage(back, 'VRoid Hub のアカウントが読めませんでした');
  // 連携し直すときは、キャラを選んだときと同じ VRoid Hub アカウントに限る
  const prev = await env.DB.prepare('SELECT vroid_user_id FROM accounts WHERE account_id = ?').bind(me.account_id).first();
  if (prev && prev.vroid_user_id && prev.vroid_user_id !== String(u.id)) {
    return messagePage(back, '前と同じ VRoid Hub アカウントで連携してください');
  }
  await env.DB.prepare('UPDATE accounts SET vroid_user_id = ?, vroid_name = ?, updated_at = ? WHERE account_id = ?')
    .bind(String(u.id), u.name || '', Date.now(), me.account_id).run();
  await saveTokens(env, me.account_id, tok);
  return redirect(back);
}

const redirect = (to) => new Response(null, { status: 302, headers: { Location: to, 'Cache-Control': 'no-store' } });

function messagePage(back, message) {
  const html = '<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>プリントキーホルダー</title>' +
    '<div style="font-family:sans-serif;text-align:center;padding:48px 16px"><p>' + escapeHtml(message) + '</p>' +
    '<p><a href="' + escapeHtml(back) + '" style="display:inline-block;padding:14px 28px;background:#111;color:#fff;border-radius:999px;text-decoration:none">戻る</a></p></div>';
  return new Response(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}
