// マイキーホルダー：ログイン、アバター設定、「見たい」への返事、受付フォームからのキャラ選び
import { api, DEMO } from './api.js';
import { CONFIG } from './config.js';
import { sessionId } from './store.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const pickToken = params.get('pick') || '';
// 受付フォームに戻る先。決めたオリジンのページだけ（よそへ飛ばされないように）
const returnUrl = (() => {
  const raw = params.get('ret');
  if (!pickToken || !raw) return '';
  try {
    const u = new URL(raw);
    const ok = u.origin === location.origin || (CONFIG.RETURN_ORIGINS || []).includes(u.origin);
    return ok && /^https?:$/.test(u.protocol) ? u.href.split('#')[0] : '';
  } catch (e) { return ''; }
})();
const fmtLeft = (iso) => {
  const ms = new Date(iso) - Date.now();
  if (ms <= 0) return 'まもなく終わり';
  const h = Math.floor(ms / 3600000), m = Math.ceil((ms % 3600000) / 60000);
  return h ? `あと${h}時間` : `あと${m}分`;
};

let me = null;
let selected = '';
let pollTimer = null;

sessionId(); // #sid=... で戻ってきたら保存
if (pickToken) $('pickNote').classList.remove('hidden');
if (returnUrl) {
  $('pickNoReturn').href = returnUrl;
  $('pickNoReturn').classList.remove('hidden');
}
if (DEMO) setupDemo();

async function start() {
  if (!api.isLoggedIn()) return showLogin();
  try {
    me = await api.me();
  } catch (e) {
    return showLogin(e.message === 'ログインしてください' ? '' : e.message);
  }
  $('s-login').classList.add('hidden');
  $('s-main').classList.remove('hidden');
  renderMe();
  poll();
}

function showLogin(errMsg = '') {
  $('s-main').classList.add('hidden');
  $('s-login').classList.remove('hidden');
  $('loginErr').textContent = errMsg;
}

$('loginBtn').onclick = async () => {
  $('loginBtn').disabled = true;
  try {
    const back = location.href.split('#')[0];
    const url = await api.loginUrl(back);
    if (DEMO) { $('loginBtn').disabled = false; start(); } else location.href = url;
  } catch (e) {
    $('loginErr').textContent = e.message;
    $('loginBtn').disabled = false;
  }
};

function renderMe() {
  const a = me.user.avatar;
  $('avatarName').textContent = a ? (a.name || 'キャラ') : '未設定';
  if (a && a.thumb) { $('avatarThumb').src = a.thumb; $('avatarThumb').classList.remove('hidden'); }
  else $('avatarThumb').removeAttribute('src');
  $('toView').href = './?u=' + encodeURIComponent(me.user.userId);
  $('view3d').href = './?u=' + encodeURIComponent(me.user.userId);
  $('pickBack').classList.toggle('hidden', !(pickToken && a));
  const kc = me.keychains || [];
  if (kc.length) {
    $('keychains').replaceChildren(...kc.map((k) => {
      const d = document.createElement('div');
      d.textContent = (k.receiptNo || k.keychainId) + (k.hasBack ? '（表・裏）' : '（表）');
      return d;
    }));
  }
  if (!a) openPicker();
}

// ───── 「見たい」 ─────
async function poll() {
  clearTimeout(pollTimer);
  try {
    const r = await api.pending();
    renderRequests(r.pending || []);
    renderAllowed(r.allowed || []);
  } catch (e) { /* 一時的な失敗は次の回に */ }
  pollTimer = setTimeout(poll, document.hidden ? 15000 : 4000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden && me) poll(); });

function renderRequests(list) {
  const name = (me.user.avatar && me.user.avatar.name) || 'キャラ';
  $('requests').replaceChildren(...list.map((r) => {
    const card = document.createElement('div');
    card.className = 'card req';
    card.innerHTML = `<div class="big"></div><div class="muted"></div>
      <div class="row" style="margin-top:12px"><button class="btn btn-ghost grow" data-a="0">見せない</button><button class="btn btn-primary grow" data-a="1">見せる</button></div>`;
    card.querySelector('.big').textContent = `${name}を見たい人がいます`;
    card.querySelector('.muted').textContent = '答えられるのは' + fmtLeft(r.expiresAt) + '。見せると24時間見られます。';
    card.querySelectorAll('button').forEach((b) => {
      b.onclick = async () => {
        card.querySelectorAll('button').forEach((x) => { x.disabled = true; });
        try { await api.answer(r.requestId, b.dataset.a === '1'); } catch (e) { alert(e.message); }
        poll();
      };
    });
    return card;
  }));
}

function renderAllowed(list) {
  if (!list.length) { $('allowed').textContent = 'いません'; return; }
  $('allowed').replaceChildren(...list.map((r, i) => {
    const row = document.createElement('div');
    row.className = 'row';
    row.style.marginTop = '8px';
    row.innerHTML = '<div class="grow"></div><button class="btn btn-ghost btn-small">やめる</button>';
    row.firstChild.textContent = `見ている人 ${i + 1}（${fmtLeft(r.expiresAt)}）`;
    row.querySelector('button').onclick = async () => { await api.revoke(r.requestId); poll(); };
    return row;
  }));
}

// ───── アバター選び ─────
let nextMaxId = '';
$('changeAvatar').onclick = () => openPicker();
$('pickCancel').onclick = () => $('picker').classList.add('hidden');
$('moreChara').onclick = () => loadCharacters(nextMaxId);

function openPicker() {
  $('picker').classList.remove('hidden');
  $('charaList').replaceChildren();
  selected = '';
  $('pickSave').disabled = true;
  loadCharacters('');
}

async function loadCharacters(maxId) {
  $('pickerErr').textContent = '';
  try {
    const r = await api.characters(maxId);
    nextMaxId = r.nextMaxId || '';
    $('moreChara').classList.toggle('hidden', !nextMaxId);
    if (!r.characters.length && !maxId) {
      $('pickerErr').textContent = DEMO ? '下のデモ欄で VRM ファイルを追加してください' : 'VRoid Hub に自分のキャラがありません';
    }
    for (const c of r.characters) {
      const el = document.createElement('div');
      el.className = 'chara';
      el.innerHTML = (c.thumb ? '<img alt="">' : '<div class="noimg"></div>') + '<div></div>';
      if (c.thumb) el.querySelector('img').src = c.thumb;
      el.lastChild.textContent = (c.name || '名前なし') + (c.isPrivate ? '（非公開）' : '');
      el.onclick = () => {
        document.querySelectorAll('.chara.sel').forEach((x) => x.classList.remove('sel'));
        el.classList.add('sel');
        selected = c.id;
        $('pickSave').disabled = false;
      };
      $('charaList').append(el);
    }
  } catch (e) {
    $('pickerErr').textContent = e.message;
  }
}

$('pickSave').onclick = async () => {
  $('pickSave').disabled = true;
  try {
    const r = await api.setAvatar(selected);
    me.user.avatar = r.user.avatar;
    $('picker').classList.add('hidden');
    renderMe();
  } catch (e) {
    $('pickerErr').textContent = e.message;
    $('pickSave').disabled = false;
  }
};

// ───── 受付フォームに戻る ─────
$('pickBack').onclick = async () => {
  $('pickBack').disabled = true;
  try {
    await api.pickDone(pickToken);
    if (returnUrl) { location.replace(returnUrl); return; }   // 同じタブで受付フォームに戻る
    $('pickBack').classList.add('hidden');
    $('pickDone').classList.remove('hidden');
    setTimeout(() => { try { window.close(); } catch (e) {} }, 800);
  } catch (e) {
    alert(e.message);
    $('pickBack').disabled = false;
  }
};

$('logout').onclick = async () => { await api.logout(); location.reload(); };

// ───── デモ ─────
function setupDemo() {
  $('demo').classList.remove('hidden');
  $('demoVrm').onchange = async (e) => {
    const f = e.target.files[0];
    if (!f) return;
    await api.addCharacter(f);
    e.target.value = '';
    if (me) openPicker();
  };
  $('demoAddKc').onclick = async () => {
    const f = $('demoFront').files[0];
    if (!f) { alert('表面の画像を選んでください'); return; }
    await api.addKeychain(f, $('demoBack').files[0], $('demoLink').value.trim());
    location.reload();
  };
  $('demoReset').onclick = async () => { await api.reset(); location.reload(); };
}

start();
