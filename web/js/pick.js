// 受付フォームからのキャラ選び：ここではログインだけして、すぐ注文画面に戻す（キャラは注文画面の中で選ぶ）
import { api } from './api.js';
import { CONFIG } from './config.js';
import { sessionId, clearSession } from './store.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const token = params.get('pick') || '';
// 戻る先。決めたオリジンのページだけ（よそへ飛ばされないように）
const returnUrl = (() => {
  const raw = params.get('ret');
  if (!raw) return '';
  try {
    const u = new URL(raw);
    const ok = u.origin === location.origin || (CONFIG.RETURN_ORIGINS || []).includes(u.origin);
    return ok && /^https?:$/.test(u.protocol) ? u.href.split('#')[0] : '';
  } catch (e) { return ''; }
})();
const show = (id) => ['s-login', 's-back', 's-bad'].forEach((x) => $(x).classList.toggle('hidden', x !== id));

sessionId(); // VRoid Hub から #sid=... で戻ってきたら保存

async function start() {
  if (!returnUrl || !/^[A-Za-z0-9_-]{16,64}$/.test(token)) return show('s-bad');
  $('noAr').href = returnUrl;
  $('noAr').classList.remove('hidden');
  if (!api.isLoggedIn()) return show('s-login');
  show('s-back');
  try {
    await api.pickDone(token);
    location.replace(returnUrl);   // 同じタブで受付フォームに戻る
  } catch (e) {
    if (e.message === 'ログインしてください') { clearSession(); return show('s-login'); }
    $('backErr').textContent = e.message;
  }
}

$('loginBtn').onclick = async () => {
  $('loginBtn').disabled = true;
  $('loginErr').textContent = '';
  try {
    const url = await api.loginUrl(location.href.split('#')[0]);
    if (api.isLoggedIn()) { $('loginBtn').disabled = false; return start(); }   // デモ
    location.href = url;
  } catch (e) {
    $('loginErr').textContent = e.message;
    $('loginBtn').disabled = false;
  }
};

start();
