// サーバー（同じサイトの Worker の /api）とのやりとり
// ログインはクッキー（HttpOnly）で、このページからは見えない。kar_in=1 の目印だけで「ログイン中か」を判断する
import { CONFIG } from './config.js';
import { loggedIn, clearSession } from './store.js';

export async function call(action, body = {}) {
  let res;
  try {
    res = await fetch(CONFIG.API_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'same-origin',
      body: JSON.stringify({ action, ...body }),
    });
  } catch (e) {
    throw Object.assign(new Error('通信できませんでした。電波のよいところでもう一度お試しください'), { code: 'network' });
  }
  const json = await res.json().catch(() => ({ status: 'error', message: 'サーバーの返事が読めませんでした' }));
  if (json.status !== 'ok') {
    if (json.code === 'login') clearSession();
    throw Object.assign(new Error(json.message || 'エラーが起きました'), { code: json.code });
  }
  return json;
}

export const api = {
  // アカウント
  signupStart: (email, password) => call('signup_start', { email, password }),
  signupFinish: (ticket, code) => call('signup_finish', { ticket, code }),
  loginStart: (email, password) => call('login_start', { email, password }),
  loginFinish: (ticket, code) => call('login_finish', { ticket, code }),
  resetStart: (email) => call('reset_start', { email }),
  resetFinish: (ticket, code, password) => call('reset_finish', { ticket, code, password }),
  logout: async () => { try { await call('logout'); } finally { clearSession(); } },
  isLoggedIn: () => loggedIn(),
  // タグ
  tag: (k, setup = false) => call('tag', { k, setup }),
  claim: (k, code) => call('claim', { k, code }),
  claimUrl: (claimToken, url) => call('claim_url', { claimToken, url }),
  claimAttach: (claimToken, copyFrom = '') => call('claim_attach', { claimToken, copyFrom }),
  // 持ち主
  mine: () => call('mine'),
  keychain: (k) => call('keychain', { k }),
  profileSave: (k, p) => call('profile_save', { k, ...p }),
  thumbSave: (k, image) => call('thumb_save', { k, image }),
  markerSave: (k, side, image) => call('marker_save', { k, side, image }),
  vroidLinkUrl: (back) => call('vroid_link_url', { back }).then((r) => r.url),
  vroidUnlink: () => call('vroid_unlink'),
  characters: (maxId = '') => call('characters', { maxId }),
  previewModel: (characterId) => call('preview_model', { characterId }).then((r) => r.url),
  setCharacter: (k, characterId) => call('set_character', { k, characterId }),
  arSet: (k, mode) => call('ar_set', { k, mode }),
  // AR
  modelUrl: (k) => call('model_url', { k }).then((r) => r.url),
  markerImages: (k) => call('marker_images', { k }),
};
