// IndexedDB の小さなラッパー（VRM や AR マーカーのキャッシュ、デモ用のファイル置き場）
const DB = 'keychain-ar';
let dbp;
function db() {
  dbp ||= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB, 1);
    req.onupgradeneeded = () => req.result.createObjectStore('kv');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return dbp;
}
async function tx(mode, fn) {
  const d = await db();
  return new Promise((resolve, reject) => {
    const t = d.transaction('kv', mode);
    const r = fn(t.objectStore('kv'));
    t.oncomplete = () => resolve(r && r.result);
    t.onerror = () => reject(t.error);
  });
}
export const idbGet = (k) => tx('readonly', (s) => s.get(k));
export const idbSet = (k, v) => tx('readwrite', (s) => s.put(v, k));
export const idbDel = (k) => tx('readwrite', (s) => s.delete(k));

export function randomId(n = 24) {
  const a = new Uint8Array(n);
  crypto.getRandomValues(a);
  const c = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  return Array.from(a, (b) => c[b % 62]).join('');
}

/** この端末の「見る人ID」（持ち主に名前などは伝わらない） */
export function viewerId() {
  let v = localStorage.getItem('kar_vid');
  if (!v) { v = randomId(32); localStorage.setItem('kar_vid', v); }
  return v;
}

/** ログイン中か（サーバーが付ける目印のクッキー kar_in=1。本物のログイン情報は HttpOnly で見えない） */
export function loggedIn() {
  return /(?:^|;\s*)kar_in=1(?:;|$)/.test(document.cookie);
}
export function clearSession() {
  document.cookie = 'kar_in=; Path=/; Max-Age=0; Secure; SameSite=Lax';
}
