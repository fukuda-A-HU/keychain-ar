// 小さな道具（乱数・ハッシュ・JSON・クッキー）

const CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** 英数字のランダムな文字列（偏りが出ないよう 248 以上は捨てる） */
export function randomId(n) {
  let s = '';
  while (s.length < n) {
    const bytes = crypto.getRandomValues(new Uint8Array(n * 2));
    for (const b of bytes) {
      if (b < 248 && s.length < n) s += CHARS[b % 62];
    }
  }
  return s;
}

export function b64url(bytes) {
  let bin = '';
  for (const b of new Uint8Array(bytes)) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function sha256(text) {
  return b64url(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)));
}

/** 長さに関係なく同じ時間で比べる（合言葉の比較用） */
export function sameText(a, b) {
  a = String(a || '');
  b = String(b || '');
  let diff = a.length ^ b.length;
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  }
  return diff === 0;
}

export class AppError extends Error {
  constructor(message, code = '') {
    super(message);
    this.code = code;
  }
}

export function json(obj, init = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('Content-Type', 'application/json; charset=utf-8');
  headers.set('Cache-Control', 'no-store');
  return new Response(JSON.stringify(obj), { status: init.status || 200, headers });
}

export function readCookie(request, name) {
  const all = request.headers.get('Cookie') || '';
  for (const part of all.split(';')) {
    const i = part.indexOf('=');
    if (i > 0 && part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return '';
}

export function toQuery(o) {
  return Object.entries(o).map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v)).join('&');
}

/** http / https のリンクだけ通す。それ以外は空にする */
export function safeLink(url, max) {
  const s = String(url || '').trim();
  return s.length <= max && /^https?:\/\/[^\s<>"]+$/i.test(s) ? s : '';
}

/** data:image/...;base64,... を中身とContent-Typeに分ける */
export function decodeDataUrl(dataUrl) {
  const m = String(dataUrl || '').match(/^data:(image\/[\w.+-]+);base64,(.+)$/);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { type: m[1], bytes };
}

export const iso = (ms) => (ms ? new Date(Number(ms)).toISOString() : '');

/** 0〜9 の数字 n 桁（偏りが出ないよう 250 以上は捨てる） */
export function randomDigits(n) {
  let s = '';
  while (s.length < n) {
    for (const b of crypto.getRandomValues(new Uint8Array(n * 2))) {
      if (b < 250 && s.length < n) s += String(b % 10);
    }
  }
  return s;
}

export function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

/** 文字数（サロゲートペアを 1 文字と数える）で切る。改行は消す */
export function cleanText(s, max) {
  return Array.from(String(s || '').replace(/[\r\n\t]+/g, ' ').trim()).slice(0, max).join('');
}

export function getSetting(env, key) {
  return env.DB.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first().then((r) => (r ? r.value : ''));
}
export function setSetting(env, key, value) {
  return env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(key, value).run();
}

/** 手元（wrangler dev）で動いているか */
export function isLocal(request) {
  const host = new URL(request.url).hostname;
  return host === 'localhost' || host === '127.0.0.1';
}
