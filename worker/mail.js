// 確認コードのメール。Gmail API（gmail.send）で、管理画面の /admin/gmail でつないだ Google アカウントから送る。
// 手元（wrangler dev）で MAIL_DEV=1 のときは送らず、コードをログと返事に出す（試験用）
import { AppError, escapeHtml, randomId, getSetting, setSetting, isLocal } from './lib.js';

const SCOPES = 'openid email https://www.googleapis.com/auth/gmail.send';
const FROM_NAME = 'プリントキーホルダー';
let cachedToken = null; // { token, exp } … 同じ isolate の中だけで使い回す

const enc = new TextEncoder();
function b64(text) {
  let bin = '';
  for (const b of enc.encode(text)) bin += String.fromCharCode(b);
  return btoa(bin);
}
const b64url = (text) => b64(text).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const mimeWord = (text) => '=?UTF-8?B?' + b64(text) + '?=';
const mimeBody = (text) => (b64(text).match(/.{1,76}/g) || []).join('\r\n');

export const mailAccount = (env) => getSetting(env, 'gmail_email');

// 差出人のアドレス。MAIL_FROM があればそれ、なければつないだアカウント。
// MAIL_FROM は、つないだ Gmail の「他のメールアドレスを追加」で確認済みのアドレスにする
// （確認していないアドレスだと、Gmail が差出人をつないだアカウントに書き換える）
export async function fromAddress(env) {
  const alias = (env.MAIL_FROM || '').trim();
  return alias || mailAccount(env);
}

async function accessToken(env) {
  if (cachedToken && cachedToken.exp > Date.now() + 60000) return cachedToken.token;
  const refresh = await getSetting(env, 'gmail_refresh_token');
  if (!refresh || !env.GMAIL_CLIENT_ID || !env.GMAIL_CLIENT_SECRET) throw new Error('Gmail がつながっていません');
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env.GMAIL_CLIENT_ID, client_secret: env.GMAIL_CLIENT_SECRET,
      refresh_token: refresh, grant_type: 'refresh_token',
    }),
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok || !d.access_token) throw new Error('Gmail のトークンを更新できません: ' + (d.error || res.status));
  cachedToken = { token: d.access_token, exp: Date.now() + (Number(d.expires_in) || 3000) * 1000 };
  return cachedToken.token;
}

export async function sendMail(env, to, subject, body) {
  if (!await mailAccount(env)) throw new Error('Gmail がつながっていません');
  const from = await fromAddress(env);
  const raw = [
    'From: ' + mimeWord(FROM_NAME) + ' <' + from + '>',
    'To: ' + to,
    'Subject: ' + mimeWord(subject),
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    mimeBody(body),
  ].join('\r\n');
  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: { Authorization: 'Bearer ' + await accessToken(env), 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw: b64url(raw) }),
  });
  if (!res.ok) throw new Error('Gmail で送れませんでした: HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200));
}

const PURPOSE = {
  signup: 'アカウントの作成',
  login: 'ログイン',
  reset: 'パスワードの再設定',
};

/**
 * 6 桁のコードを送る。返り値の devCode は手元の試験（MAIL_DEV=1 かつ localhost）のときだけ入る
 */
export async function sendCode(ctx, email, code, purpose) {
  const { env, request } = ctx;
  if (env.MAIL_DEV === '1' && isLocal(request)) {
    console.log('[MAIL_DEV]', purpose, email, code);
    return { devCode: code };
  }
  const subject = '【プリントキーホルダー】確認コード ' + code;
  const body = [
    PURPOSE[purpose] + 'の確認コードです。',
    '',
    '    ' + code,
    '',
    'このコードを画面に入れてください。10分で使えなくなります。',
    '心当たりがない場合は、このメールを無視してください。',
    '',
    FROM_NAME,
  ].join('\n');
  try {
    await sendMail(env, email, subject, body);
  } catch (e) {
    console.error('mail', e && e.message);
    throw new AppError('メールを送れませんでした。時間をおいてもう一度お試しください');
  }
  return {};
}

// ───────────── /admin/gmail（送信元の Gmail をつなぐ。Cloudflare Access の内側） ─────────────

function page(inner) {
  return new Response(`<!doctype html><html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex"><title>メールの送信元 | 管理画面</title><link rel="stylesheet" href="/css/app.css"></head>
<body><div class="app"><main><section class="card">${inner}</section><a class="pill" href="/admin">← 管理画面</a></main></div></body></html>`,
  { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } });
}

export async function gmailPage(request, env, url) {
  const redirectUri = url.origin + '/admin/gmail/callback';
  if (url.pathname === '/admin/gmail/callback') {
    const state = url.searchParams.get('state') || '';
    const code = url.searchParams.get('code') || '';
    const del = await env.DB.prepare("DELETE FROM oauth_states WHERE state = ? AND account_id = 'gmail' AND expires_at >= ?").bind(state, Date.now()).run();
    if (!state || !code || !del.meta.changes) return page('<p class="big">つなげませんでした</p><p class="muted">時間が切れたか、操作が正しくありません。</p><a href="/admin/gmail">もう一度</a>');
    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code, client_id: env.GMAIL_CLIENT_ID, client_secret: env.GMAIL_CLIENT_SECRET,
        redirect_uri: redirectUri, grant_type: 'authorization_code',
      }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok || !d.refresh_token || !d.id_token) {
      return page('<p class="big">つなげませんでした</p><p class="muted">Google から必要な返事がありませんでした（' + escapeHtml(d.error || res.status) + '）。</p><a href="/admin/gmail">もう一度</a>');
    }
    // id_token は Google から TLS で直接受け取ったものなので、中のメールアドレスだけ読む
    let email = '';
    try { email = JSON.parse(atob(d.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/'))).email || ''; } catch (e) { /* 空 */ }
    if (!/^[^@\s]+@[^@\s]+$/.test(email)) return page('<p class="big">つなげませんでした</p><p class="muted">メールアドレスを読めませんでした。</p>');
    await setSetting(env, 'gmail_refresh_token', d.refresh_token);
    await setSetting(env, 'gmail_email', email);
    cachedToken = null;
    return page(`<p class="big">Gmail をつなぎました</p><p class="muted">確認コードは <b>${escapeHtml(await fromAddress(env))}</b> から送ります。</p>`);
  }

  if (request.method === 'POST') {
    // 管理画面のページ自身からの操作だけ受ける
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return new Response('不明な操作です', { status: 403 });
    const form = await request.formData();
    if (form.get('op') === 'test') {
      const me = await mailAccount(env);
      if (!me) return page('<p class="big">まだつながっていません</p>');
      try {
        await sendMail(env, me, '[見本] 【プリントキーホルダー】確認コード 123456', 'これは見本です。確認コードのメールはこの差出人から届きます。');
        return page(`<p class="big">見本を送りました</p><p class="muted">${escapeHtml(me)} の受信箱を見てください。</p>`);
      } catch (e) {
        return page('<p class="big">送れませんでした</p><p class="err">' + escapeHtml(e.message) + '</p>');
      }
    }
    if (!env.GMAIL_CLIENT_ID || !env.GMAIL_CLIENT_SECRET) return page('<p class="big">Google の OAuth クライアントが未設定です</p><p class="muted">GMAIL_CLIENT_ID と GMAIL_CLIENT_SECRET を入れてください（README）。</p>');
    const state = randomId(24);
    await env.DB.prepare('DELETE FROM oauth_states WHERE expires_at < ?').bind(Date.now()).run();
    await env.DB.prepare("INSERT INTO oauth_states (state, verifier, account_id, back, expires_at) VALUES (?, '', 'gmail', '', ?)").bind(state, Date.now() + 10 * 60000).run();
    const q = new URLSearchParams({
      client_id: env.GMAIL_CLIENT_ID, redirect_uri: redirectUri, response_type: 'code', scope: SCOPES,
      access_type: 'offline', prompt: 'consent', state,
    });
    return Response.redirect('https://accounts.google.com/o/oauth2/v2/auth?' + q.toString(), 303);
  }

  const me = await mailAccount(env);
  const from = me ? await fromAddress(env) : '';
  const via = me && from !== me ? '（つないだアカウントは ' + escapeHtml(me) + '）' : '';
  return page(`<p class="big">メールの送信元</p>
<p class="muted">${me ? 'いまは <b>' + escapeHtml(from) + '</b> から確認コードを送っています' + via + '。' : 'まだ Gmail がつながっていません。つなぐまで、新規登録とログインのコードが送れません。'}</p>
<form method="post" style="display:flex;flex-direction:column;gap:8px;margin-top:12px">
<button class="btn btn-primary" name="op" value="connect">${me ? 'Gmail をつなぎ直す' : 'Gmail をつなぐ'}</button>
${me ? '<button class="btn btn-ghost" name="op" value="test">見本を自分に送る</button>' : ''}</form>`);
}
