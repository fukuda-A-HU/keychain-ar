// サーバー（GAS）とのやりとり。CONFIG.API_URL が空ならデモ実装（このブラウザの中だけで完結）を使う
import { CONFIG, DEMO } from './config.js';
import { idbGet, idbSet, randomId, viewerId, sessionId, clearSession } from './store.js';

async function call(action, body = {}) {
  // text/plain で送ると CORS のプリフライトが起きない（GAS はプリフライトに答えられない）
  const res = await fetch(CONFIG.API_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify({ action, ...body }),
  });
  const json = await res.json();
  if (json.status !== 'ok') {
    const err = new Error(json.message || 'エラーが起きました');
    err.code = json.code;
    throw err;
  }
  return json;
}

const asOther = () => new URLSearchParams(location.search).get('as') === 'other';
const vid = () => (DEMO && asOther() ? 'demo-other-viewer-0000' : viewerId());
const sid = () => (DEMO && asOther() ? '' : sessionId());

// ───── 本番 ─────
const real = {
  loginUrl: (back) => call('login_url', { back }).then((r) => r.url),
  me: () => call('me', { sid: sid() }),
  logout: async () => { try { await call('logout', { sid: sid() }); } finally { clearSession(); } },
  characters: (maxId) => call('characters', { sid: sid(), maxId }),
  setAvatar: (characterId) => call('set_avatar', { sid: sid(), characterId }),
  view: (u, again = false, k = '') => call('view', { u, k, sid: sid(), vid: vid(), again }),
  modelUrl: (u) => call('model_url', { u, sid: sid(), vid: vid() }).then((r) => r.url),
  markerImages: (u) => call('marker_images', { u, sid: sid(), vid: vid() }),
  pending: () => call('pending', { sid: sid() }),
  answer: (requestId, allow) => call('answer', { sid: sid(), requestId, allow }),
  revoke: (requestId) => call('revoke', { sid: sid(), requestId }),
  pickDone: (token) => call('pick_done', { sid: sid(), token }),
  demoKeychain: (imageFront, imageBack) => call('demo_keychain', { sid: sid(), imageFront, imageBack }),
  isLoggedIn: () => !!sid(),
};

// ───── デモ ─────
const DEMO_USER = 'demo';
const load = () => JSON.parse(localStorage.getItem('kar_demo') || 'null') || {
  loggedIn: false, avatar: null, characters: [], keychains: [], requests: [],
};
const save = (s) => localStorage.setItem('kar_demo', JSON.stringify(s));
const iso = (t) => new Date(t).toISOString();
const statusOf = (r, now = Date.now()) => {
  const exp = new Date(r.expiresAt).getTime();
  if (r.status === 'pending' || r.status === 'approved') return exp < now ? 'expired' : r.status;
  return r.status === 'revoked' ? 'expired' : r.status;
};
const demoIsOwner = () => load().loggedIn && !asOther();
const demoCanView = (s) => demoIsOwner() || s.requests.some((r) => r.viewerId === vid() && statusOf(r) === 'approved');
const err = (message, code) => Object.assign(new Error(message), { code });

function demoViewState(u, again) {
  const s = load();
  if (u !== DEMO_USER) return { state: 'unknown' };
  if (!s.avatar) return { state: 'unregistered' };
  if (demoIsOwner()) return { state: 'own', avatar: s.avatar };
  const mine = s.requests.filter((r) => r.viewerId === vid()).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const last = mine[0];
  if (last) {
    const st = statusOf(last);
    if (st === 'approved') return { state: 'approved', avatar: s.avatar, expiresAt: last.expiresAt };
    if (st === 'pending') return { state: 'waiting', expiresAt: last.expiresAt };
    if (!again) return { state: st };
  }
  const now = Date.now();
  s.requests.push({ requestId: randomId(16), viewerId: vid(), status: 'pending', createdAt: iso(now), answeredAt: '', expiresAt: iso(now + 5 * 60000) });
  save(s);
  return { state: 'waiting', expiresAt: iso(now + 5 * 60000) };
}
const demo = {
  loginUrl: async (back) => {
    const s = load(); s.loggedIn = true; save(s);
    return (back || 'my.html').split('#')[0];
  },
  me: async () => {
    const s = load();
    if (!s.loggedIn || asOther()) throw err('ログインしてください');
    return {
      user: { userId: DEMO_USER, name: 'デモユーザー', avatar: s.avatar },
      keychains: s.keychains,
      viewUrl: new URL('./?u=' + DEMO_USER, location.href).href,
    };
  },
  logout: async () => { const s = load(); s.loggedIn = false; save(s); },
  characters: async () => ({ characters: load().characters, nextMaxId: '' }),
  setAvatar: async (characterId) => {
    const s = load();
    const c = s.characters.find((x) => x.id === characterId);
    if (!c) throw err('このキャラは選べません');
    s.avatar = { characterId: c.id, name: c.name, thumb: c.thumb || '', license: null };
    save(s);
    return { user: { userId: DEMO_USER, avatar: s.avatar } };
  },
  view: async (u, again = false, k = '') => {
    const r = demoViewState(u, again);
    const kc = r.state !== 'unknown' && k ? load().keychains.find((x) => x.keychainId === k) : null;
    if (kc && kc.linkUrl) r.link = kc.linkUrl;
    return r;
  },
  modelUrl: async (u) => {
    const s = load();
    if (u !== DEMO_USER || !s.avatar || !demoCanView(s)) throw err('持ち主の承認がありません', 'forbidden');
    const blob = await idbGet('demo_vrm_' + s.avatar.characterId);
    if (!blob) throw err('デモ用の VRM がありません。マイキーホルダーで選び直してください');
    return URL.createObjectURL(blob);
  },
  markerImages: async (u) => {
    const s = load();
    if (u !== DEMO_USER || !demoCanView(s)) throw err('持ち主の承認がありません', 'forbidden');
    const images = [];
    for (const k of s.keychains) {
      for (const side of ['front', 'back']) {
        const dataUrl = await idbGet(`demo_img_${k.keychainId}_${side}`);
        if (dataUrl) images.push({ keychainId: k.keychainId, side, dataUrl });
      }
    }
    return { images, markerKey: 'demo-' + s.keychains.map((k) => k.keychainId).join('-') };
  },
  pending: async () => {
    const s = load();
    return {
      pending: s.requests.filter((r) => statusOf(r) === 'pending'),
      allowed: s.requests.filter((r) => statusOf(r) === 'approved'),
    };
  },
  answer: async (requestId, allow) => {
    const s = load();
    const r = s.requests.find((x) => x.requestId === requestId);
    if (!r || statusOf(r) !== 'pending') throw err('この「見たい」はもう終わっています', 'gone');
    r.status = allow ? 'approved' : 'denied';
    r.answeredAt = iso(Date.now());
    if (allow) r.expiresAt = iso(Date.now() + 24 * 3600000);
    save(s);
    return { state: r.status };
  },
  revoke: async (requestId) => {
    const s = load();
    const r = s.requests.find((x) => x.requestId === requestId);
    if (r) { r.status = 'revoked'; r.expiresAt = iso(Date.now()); save(s); }
  },
  pickDone: async () => ({}),
  isLoggedIn: () => load().loggedIn && !asOther(),

  // デモだけの操作（マイキーホルダーのデモ欄から使う）
  addCharacter: async (file, name) => {
    const s = load();
    const id = randomId(8);
    await idbSet('demo_vrm_' + id, file);
    s.characters.push({ id, name: name || file.name.replace(/\.vrm$/i, ''), thumb: '', isPrivate: true });
    save(s);
    return id;
  },
  addKeychain: async (front, back, linkUrl = '') => {
    const s = load();
    const id = randomId(8);
    await idbSet(`demo_img_${id}_front`, await fileToDataUrl(front));
    if (back) await idbSet(`demo_img_${id}_back`, await fileToDataUrl(back));
    s.keychains.push({ keychainId: id, receiptNo: 'DEMO-' + id.slice(0, 4), hasBack: !!back, linkUrl: /^https?:\/\//i.test(linkUrl) ? linkUrl : '' });
    save(s);
  },
  reset: async () => { localStorage.removeItem('kar_demo'); },
};

function fileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.readAsDataURL(file);
  });
}

export const api = DEMO ? demo : real;
export { DEMO };
