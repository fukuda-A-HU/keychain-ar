// VRoid Hub API。トークンは D1 の accounts にだけ置く（ブラウザには出さない）
import { AppError, toQuery } from './lib.js';

const API_VERSION = '11';
export const hubBase = (env) => (env.HUB_URL || 'https://hub.vroid.com').replace(/\/$/, '');

export async function tokenRequest(env, params) {
  const body = new URLSearchParams({
    client_id: env.VROID_CLIENT_ID || '',
    client_secret: env.VROID_CLIENT_SECRET || '',
    ...params,
  });
  const res = await fetch(hubBase(env) + '/oauth/token', {
    method: 'POST',
    headers: { 'X-Api-Version': API_VERSION, 'Content-Type': 'application/x-www-form-urlencoded' },
    body,
  });
  const text = await res.text();
  let tok = {};
  try { tok = JSON.parse(text || '{}'); } catch (e) { /* 下で失敗にする */ }
  if (!res.ok || !tok.access_token) {
    console.error('token', res.status, text.slice(0, 300));
    throw new AppError('VRoid Hub のログインに失敗しました');
  }
  return tok;
}

export async function saveTokens(env, accountId, tok) {
  const exp = Date.now() + (Number(tok.expires_in) || 3600) * 1000 - 60000;
  await env.DB.prepare('UPDATE accounts SET access_token = ?, refresh_token = ?, token_exp = ? WHERE account_id = ?')
    .bind(tok.access_token, tok.refresh_token || '', exp, accountId).run();
}

/** 持ち主のアクセストークン。切れていたら更新する */
export async function accessToken(env, accountId) {
  const row = await env.DB.prepare('SELECT access_token, refresh_token, token_exp FROM accounts WHERE account_id = ?')
    .bind(accountId).first();
  if (!row || !row.refresh_token) throw new AppError('VRoid Hub ともう一度連携してください', 'vroid');
  if (row.token_exp > Date.now() && row.access_token) return row.access_token;
  const tok = await tokenRequest(env, {
    grant_type: 'refresh_token', refresh_token: row.refresh_token, redirect_uri: redirectUri(env),
  });
  if (!tok.refresh_token) tok.refresh_token = row.refresh_token;
  await saveTokens(env, accountId, tok);
  return tok.access_token;
}

export function redirectUri(env) {
  return env.APP_URL.replace(/\/?$/, '/') + 'oauth/callback';
}

export async function hubFetch(env, path, token, init = {}) {
  const res = await fetch(hubBase(env) + path, {
    ...init,
    headers: { 'X-Api-Version': API_VERSION, Authorization: 'Bearer ' + token, ...(init.headers || {}) },
  });
  const text = await res.text();
  if (!res.ok) {
    console.error(path, res.status, text.slice(0, 300));
    let msg = 'VRoid Hub の呼び出しに失敗しました（' + res.status + '）';
    let hubCode = '';
    try {
      const j = JSON.parse(text);
      if (j.error && j.error.message) msg += '：' + j.error.message;
      if (j.error && j.error.code) hubCode = String(j.error.code);
    } catch (e) { /* そのまま */ }
    const err = new AppError(msg);
    err.status = res.status;
    err.hubCode = hubCode;
    throw err;
  }
  return JSON.parse(text || '{}');
}

export const hubGet = (env, path, token) => hubFetch(env, path, token, { method: 'GET' });
export const hubPost = (env, path, token, body) => hubFetch(env, path, token, {
  method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
});

function nextMaxId(res) {
  const href = res._links && res._links.next && res._links.next.href;
  const m = href && String(href).match(/[?&]max_id=([^&]+)/);
  return m ? decodeURIComponent(m[1]) : '';
}

const thumbOf = (m) => (m.portrait_image && m.portrait_image.sq300 ? m.portrait_image.sq300.url : '');
const nameOf = (m) => m.name || (m.character && m.character.name) || '';

/** 持ち主が VRoid Hub にアップロードしたキャラの一覧 */
export async function listCharacters(env, accountId, maxId) {
  const q = { count: 30 };
  if (maxId) q.max_id = maxId;
  const res = await hubGet(env, '/api/account/character_models?' + toQuery(q), await accessToken(env, accountId));
  return {
    characters: (res.data || []).map((m) => ({
      id: m.id,
      name: nameOf(m),
      thumb: thumbOf(m),
      isPrivate: !!m.is_private,
      otherUsersAvailable: !!m.is_other_users_available,
      license: m.license || null,
    })),
    nextMaxId: nextMaxId(res),
  };
}

/** 一覧に本当にあるキャラかを確かめる（ブラウザの値をそのまま信じない） */
export async function findOwnCharacter(env, accountId, characterId) {
  if (!characterId) return null;
  const token = await accessToken(env, accountId);
  let maxId = '';
  for (let i = 0; i < 10; i++) {
    const q = { count: 100 };
    if (maxId) q.max_id = maxId;
    const res = await hubGet(env, '/api/account/character_models?' + toQuery(q), token);
    const hit = (res.data || []).find((m) => String(m.id) === characterId);
    if (hit) return { id: String(hit.id), name: nameOf(hit), thumb: thumbOf(hit), license: hit.license || {} };
    maxId = nextMaxId(res);
    if (!maxId) return null;
  }
  return null;
}

/** VRM の一時ダウンロード URL。自分なら通常、他の人ならマルチプレイ用ライセンスで発行する */
export async function modelDownloadUrl(env, accountId, characterId, own) {
  const token = await accessToken(env, accountId);
  const path = own ? '/api/download_licenses' : '/api/download_licenses/multiplay';
  let lic;
  try {
    lic = await hubPost(env, path, token, { character_model_id: characterId });
  } catch (e) {
    // 古いスコープのトークンや、他の人の利用を許可していないモデルだと 403 になる
    if (!own && e.status === 403) {
      // どの理由で断られたかを残す（wrangler tail で見る。トークンは出さない）
      console.error('multiplay 403', JSON.stringify({ character: characterId, hubCode: e.hubCode || '', message: e.message }));
      throw new AppError('いまはこのキャラをARで表示できません。持ち主がVRoid Hubと連携し直すと表示できるようになります。', 'relink');
    }
    throw e;
  }
  const licenseId = lic.data && lic.data.id;
  if (!licenseId) throw new AppError('ライセンスを発行できませんでした');
  const res = await fetch(hubBase(env) + '/api/download_licenses/' + encodeURIComponent(licenseId) + '/download', {
    redirect: 'manual',
    headers: { 'X-Api-Version': API_VERSION, Authorization: 'Bearer ' + token },
  });
  const loc = res.headers.get('Location');
  if (res.status !== 302 || !loc) {
    console.error('download', res.status, (await res.text()).slice(0, 300));
    throw new AppError('モデルのURLを取得できませんでした');
  }
  return loc;
}
