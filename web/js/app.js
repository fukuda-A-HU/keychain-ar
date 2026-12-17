// タグをタッチしたページ（/?k=…）。登録・ログイン・プロフィール・ARの目印・キャラ選び・持ち主の画面・他の人の画面
import { api } from './api.js';
import { CONFIG } from './config.js';
import { pickPhoto, fileToCanvas, detectCorners, warp, cornerEditor, squareCropper, toJpeg } from './capture.js';

const P = new URLSearchParams(location.search);
const K = (P.get('k') || '').toLowerCase();
const SETUP = P.has('setup');
const view = document.getElementById('view');
const appEl = document.getElementById('app');

// ───────────── 小さな道具 ─────────────

const h = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const $ = (sel) => view.querySelector(sel);
const $$ = (sel) => [...view.querySelectorAll(sel)];
let cleanup = [];

/** 画面を入れ替える */
function show(html, { full = false } = {}) {
  cleanup.forEach((f) => { try { f(); } catch (e) { /* 何もしない */ } });
  cleanup = [];
  appEl.classList.toggle('full', full);
  view.innerHTML = html;
  scrollTo(0, 0);
}
const on = (sel, fn, ev = 'click') => { const e = $(sel); if (e) e.addEventListener(ev, fn); };

/** ボタンを押している間は止め、エラーは #err に出す */
async function busy(btn, fn) {
  const err = $('.err');
  if (err) err.textContent = '';
  if (btn) btn.disabled = true;
  try {
    await fn();
  } catch (e) {
    console.error(e);
    if (e.code === 'login') return loginScreen({ title: 'ログインが切れました', after: () => location.reload() });
    if (err) err.textContent = e.message; else alert(e.message);
  } finally {
    if (btn && btn.isConnected) btn.disabled = false;
  }
}

const loading = (t = '読み込み中…') => show(`<section class="card center"><div class="spinner"></div><p class="muted">${h(t)}</p></section>`);
const errorScreen = (msg) => show(`<section class="card center"><p class="big">うまく開けませんでした</p><p class="err">${h(msg)}</p>
  <button class="btn btn-ghost" id="reload">もう一度読み込む</button></section>`) || on('#reload', () => location.reload());

const tagHref = (extra = '') => '/?k=' + encodeURIComponent(K) + (extra ? '&' + extra : '');
const devNote = (r) => (r && r.devCode ? `<p class="dev">開発用：コードは <b>${h(r.devCode)}</b></p>` : '');
const linkText = (url) => String(url).replace(/^https?:\/\//, '').replace(/\/$/, '');
const codeInput = (id) => `<input id="${id}" class="input code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000">`;
const ICON_CUBE = '<svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M12 2l9 5v10l-9 5-9-5V7z"/><path d="M3 7l9 5 9-5M12 12v10"/></svg>';
const ICON_PEN = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4 20h4L19 9l-4-4L4 16z"/></svg>';
const ICON_BACK = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M15 6l-6 6 6 6"/></svg>';
const ICON_CAM = '<svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"><path d="M4 8h3l2-3h6l2 3h3v11H4z"/><circle cx="12" cy="13" r="3.5"/></svg>';
/** 公開プロフィールと同じ正方形の大きな写真（写真がなければ名前の1文字目） */
const heroImg = (url, name, empty = '') => (url ? `<img src="${h(url)}" alt="">` : `<div class="hero-empty">${h(Array.from(name || '')[0] || empty)}</div>`);
const ICON_CHEV = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg>';

// 登録をはじめたときの合札（30 分だけ有効。タブを閉じると消える）
const claimKey = () => 'pk_claim_' + K;
const getClaim = () => sessionStorage.getItem(claimKey()) || '';
const setClaim = (t) => (t ? sessionStorage.setItem(claimKey(), t) : sessionStorage.removeItem(claimKey()));
// 最初の設定の途中か（このタブの中だけ）
const setupKey = () => 'pk_setup_' + K;
const inSetup = () => sessionStorage.getItem(setupKey()) === '1';
const setSetup = (v) => (v ? sessionStorage.setItem(setupKey(), '1') : sessionStorage.removeItem(setupKey()));
const skipKey = (what) => 'pk_skip_' + what + '_' + K;
const skipped = (what) => sessionStorage.getItem(skipKey(what)) === '1';
const skip = (what) => sessionStorage.setItem(skipKey(what), '1');

// ───────────── はじまり ─────────────

async function start() {
  if (!K) return home();
  loading();
  let t;
  try {
    t = await api.tag(K, SETUP);
  } catch (e) {
    return errorScreen(e.message);
  }
  route(t);
}

function route(t) {
  if (t.state === 'unknown') {
    return show(`<section class="card center"><p class="big">このキーホルダーは見つかりません</p>
      <p class="muted">タグの読み取りがうまくいかなかったかもしれません。もう一度タッチしてください。</p></section>`);
  }
  if (t.state === 'unregistered') return beginClaim();
  if (t.state === 'url') return urlInfoScreen(t.linkUrl);
  if (t.state === 'own') return ownRoute(t.keychain, t.keychainCount);
  return othersScreen(t);
}

// ───────────── 自分のキーホルダーの一覧（k なし） ─────────────

async function home() {
  if (!api.isLoggedIn()) {
    return show(`<section class="card center"><p class="big">プリントキーホルダー</p>
      <p class="muted">キーホルダーのタグにスマホをタッチすると開きます。</p></section>
      <button class="btn btn-ghost" id="login">持ち主の方はログイン</button>`) || on('#login', () => loginScreen({ after: home }));
  }
  loading();
  let r;
  try { r = await api.mine(); } catch (e) {
    if (e.code === 'login') return home();
    return errorScreen(e.message);
  }
  show(`<div class="mine-head"><div class="mine-title">自分のキーホルダー</div><div class="muted small">${h(r.email)}</div></div>
    ${r.keychains.length ? `<div class="kc-grid">${r.keychains.map((k) => `
      <a class="kc-card" href="/?k=${h(k.keychainId)}">
        ${k.thumbUrl ? `<img src="${h(k.thumbUrl)}" alt="">` : `<span class="kc-empty">${h(Array.from(k.name || '')[0] || '？')}</span>`}
        ${k.arOn ? `<span class="kc-badge">${ICON_CUBE}AR公開中</span>` : ''}
        <span class="kc-tx"><b>${h(k.name || '（名前なし）')}</b><small>${h(k.number)}</small></span></a>`).join('')}</div>`
    : '<p class="muted mine-empty">まだありません。キーホルダーのタグにタッチして登録してください。</p>'}
    <div class="bottom"><button class="link-btn" id="logout">ログアウト</button></div>`, { full: true });
  on('#logout', (e) => busy(e.currentTarget, async () => { await api.logout(); home(); }));
}

// ───────────── 登録をはじめる（A1） ─────────────

/** 未登録のキーホルダー：最初にタッチした人が持ち主になる */
async function beginClaim() {
  loading();
  let r;
  try { r = await api.claim(K); } catch (e) {
    if (e.code === 'registered') return start();
    return errorScreen(e.message);
  }
  setClaim(r.claimToken);
  chooseScreen();
}

/** URL だけつないであるキーホルダー（台紙の QR から開いたとき） */
function urlInfoScreen(linkUrl) {
  show(`<h1 class="title">URLにつないであります</h1>
    <section class="card"><div class="muted">いまのURL</div><a class="linkout" href="${h(linkUrl)}" target="_blank" rel="noopener noreferrer">${h(linkText(linkUrl))}</a></section>
    <p class="muted small center">URLを変えたいときや、プロフィールとARを使いたいときは、お店のスタッフに伝えてください。</p>`);
}

/** アカウントにつなぐか、URL だけつなぐか */
function chooseScreen() {
  if (api.isLoggedIn()) return addScreen();
  show(`<h1 class="title">登録のしかたを選んでください</h1>
    <section class="card stack">
      <div class="big">プロフィールとARを使う</div>
      <p class="muted small">タッチした人に、名前・ひとこと・SNSを見せます。許可した時間だけ、ARで自分のキャラを見せられます。</p>
      <button class="btn btn-primary" id="signup">はじめて登録する</button>
      <button class="btn btn-ghost" id="login">アカウントを持っている</button>
    </section>
    <section class="card stack">
      <div class="big">URLだけつなぐ</div>
      <p class="muted small">タッチした人を、決めたURLにそのまま案内します。アカウントはいりません。</p>
      <button class="btn btn-ghost" id="url">URLだけつなぐ</button>
    </section>`);
  on('#signup', () => signupScreen());
  on('#login', () => loginScreen({ title: 'ログインしてこのキーホルダーを追加', after: addScreen }));
  on('#url', () => urlScreen());
}

// ───────────── URL だけ（U1・U2） ─────────────

function urlScreen() {
  show(`<h1 class="title">つなぐURL</h1>
    <section class="card stack">
      <label class="label" for="url">URL</label>
      <input id="url" class="input" type="url" inputmode="url" placeholder="https://">
      <p class="muted small">X や Instagram のプロフィール、お店のページなど。http:// か https:// で始まるURLにしてください。</p>
      <button class="btn btn-primary" id="save">つなぐ</button>
      <p class="err"></p>
    </section>
    <button class="btn btn-ghost" id="back">戻る</button>`);
  on('#back', () => chooseScreen());
  on('#save', (e) => busy(e.currentTarget, async () => {
    const r = await api.claimUrl(getClaim(), $('#url').value.trim());
    setClaim('');
    show(`<section class="card center stack"><p class="big">つなぎました</p>
      <p class="muted">次からタッチすると、このURLが開きます。</p>
      <a class="linkout" href="${h(r.linkUrl)}" target="_blank" rel="noopener noreferrer">${h(linkText(r.linkUrl))}</a></section>
      <a class="btn btn-ghost" href="${h(r.linkUrl)}" rel="noopener noreferrer">開いてみる</a>
      <p class="muted small center">あとから変えるときは、お店のスタッフに伝えてください。</p>`);
  }));
}

// ───────────── 新規登録（A2・A3） ─────────────

function signupScreen() {
  show(`<h1 class="title">アカウントをつくる</h1>
    <section class="card stack">
      <label class="label" for="email">メールアドレス</label>
      <input id="email" class="input" type="email" autocomplete="email" placeholder="name@example.com">
      <label class="label" for="pw">パスワード（8文字以上）</label>
      <input id="pw" class="input" type="password" autocomplete="new-password">
      <p class="muted small">ログインのたびに、メールに6桁のコードを送ります。</p>
      <button class="btn btn-primary" id="send">コードを送る</button>
      <p class="err"></p>
    </section>
    <button class="btn btn-ghost" id="back">戻る</button>`);
  on('#back', () => chooseScreen());
  on('#send', (e) => busy(e.currentTarget, async () => {
    const email = $('#email').value, pw = $('#pw').value;
    const r = await api.signupStart(email, pw);
    codeEntry({
      email: r.email, first: r,
      resend: () => api.signupStart(email, pw),
      finish: (ticket, code) => api.signupFinish(ticket, code),
      done: async () => attach(''),
      button: '登録する',
    });
  }));
}

/** 届いたコードを入れる画面（新規登録・ログイン共通） */
function codeEntry({ email, first, resend, finish, done, button = 'ログイン', title = '届いたコードを入れてください' }) {
  let ticket = first.ticket;
  show(`<h1 class="title">${h(title)}</h1>
    <section class="card stack">
      <p class="muted">${h(email)} に6桁のコードを送りました。10分以内に入れてください。</p>
      ${codeInput('code')}
      <div id="dev">${devNote(first)}</div>
      <button class="btn btn-primary" id="ok">${h(button)}</button>
      <p class="err"></p>
      <button class="link-btn" id="resend">コードをもう一度送る</button>
    </section>`);
  const go = () => busy($('#ok'), async () => {
    await finish(ticket, $('#code').value);
    await done();
  });
  on('#ok', go);
  on('#code', (e) => { if (e.key === 'Enter') go(); }, 'keydown');
  on('#resend', (e) => busy(e.currentTarget, async () => {
    const r = await resend();
    ticket = r.ticket;
    $('#dev').innerHTML = devNote(r);
    $('.err').textContent = 'コードを送り直しました';
  }));
}

// ───────────── ログイン（L0・L1） ─────────────

function loginScreen({ title = '持ち主の方のログイン', after }) {
  show(`<h1 class="title">${h(title)}</h1>
    <section class="card stack">
      <label class="label" for="email">メールアドレス</label>
      <input id="email" class="input" type="email" autocomplete="email" placeholder="name@example.com">
      <label class="label" for="pw">パスワード</label>
      <input id="pw" class="input" type="password" autocomplete="current-password">
      <p class="muted small">メールに6桁のコードを送ります。</p>
      <button class="btn btn-primary" id="send">コードを送る</button>
      <p class="err"></p>
      <button class="link-btn" id="forgot">パスワードを忘れた</button>
    </section>
    <button class="btn btn-ghost" id="back">戻る</button>`);
  on('#back', () => (getClaim() ? chooseScreen() : start()));
  on('#forgot', () => resetScreen({ after }));
  const go = () => busy($('#send'), async () => {
    const email = $('#email').value, pw = $('#pw').value;
    const r = await api.loginStart(email, pw);
    codeEntry({
      email: r.email, first: r,
      resend: () => api.loginStart(email, pw),
      finish: (ticket, code) => api.loginFinish(ticket, code),
      done: after,
    });
  });
  on('#send', go);
  on('#pw', (e) => { if (e.key === 'Enter') go(); }, 'keydown');
}

function resetScreen({ after }) {
  show(`<h1 class="title">パスワードを決め直す</h1>
    <section class="card stack">
      <label class="label" for="email">登録したメールアドレス</label>
      <input id="email" class="input" type="email" autocomplete="email">
      <button class="btn btn-primary" id="send">コードを送る</button>
      <p class="err"></p>
    </section>
    <button class="btn btn-ghost" id="back">戻る</button>`);
  on('#back', () => loginScreen({ after }));
  on('#send', (e) => busy(e.currentTarget, async () => {
    const email = $('#email').value;
    const r = await api.resetStart(email);
    show(`<h1 class="title">コードと新しいパスワード</h1>
      <section class="card stack">
        <p class="muted">${h(r.email)} が登録されていれば、6桁のコードを送りました。</p>
        ${codeInput('code')}
        ${devNote(r)}
        <label class="label" for="pw">新しいパスワード（8文字以上）</label>
        <input id="pw" class="input" type="password" autocomplete="new-password">
        <button class="btn btn-primary" id="ok">決め直してログイン</button>
        <p class="err"></p>
      </section>`);
    on('#ok', (ev) => busy(ev.currentTarget, async () => {
      await api.resetFinish(r.ticket, $('#code').value, $('#pw').value);
      await after();
    }));
  }));
}

// ───────────── アカウントに追加（L2） ─────────────

async function addScreen() {
  if (!getClaim()) return start();
  loading();
  let r;
  try { r = await api.mine(); } catch (e) {
    if (e.code === 'login') return loginScreen({ title: 'ログインしてこのキーホルダーを追加', after: addScreen });
    return errorScreen(e.message);
  }
  if (!r.keychains.length) return attach('');
  show(`<h1 class="title">このキーホルダーを追加しますか？</h1>
    <section class="card stack">
      <div class="muted small">追加先のアカウント</div>
      <b>${h(r.email)}</b>
      <p class="muted small">いまのキーホルダー ${r.keychains.length}個（${h(r.keychains.map((k) => k.name || '名前なし').join('、'))}）</p>
    </section>
    <p class="muted small">このキーホルダーには、別のプロフィールとキャラを設定できます。</p>
    <button class="btn btn-primary" id="fresh">追加して内容を決める</button>
    ${r.keychains.slice(0, 5).map((k) => `<button class="btn btn-ghost copy" data-k="${h(k.keychainId)}">「${h(k.name || k.number)}」と同じ内容で追加</button>`).join('')}
    <button class="btn btn-ghost" id="other">別のアカウントにする</button>
    <p class="err"></p>`);
  on('#fresh', (e) => busy(e.currentTarget, () => attach('')));
  $$('.copy').forEach((b) => b.addEventListener('click', () => busy(b, () => attach(b.dataset.k))));
  on('#other', (e) => busy(e.currentTarget, async () => {
    await api.logout();
    loginScreen({ title: 'ログインしてこのキーホルダーを追加', after: addScreen });
  }));
}

async function attach(copyFrom) {
  const r = await api.claimAttach(getClaim(), copyFrom);
  setClaim('');
  setSetup(true);
  nextSetupStep(r.keychain);
}

// ───────────── 最初の設定（プロフィール → 表 → 裏 → キャラ） ─────────────

function nextSetupStep(kc) {
  if (!kc.name) return profileScreen(kc);
  if (!kc.hasFront) return captureScreen(kc, 'front');
  if (!kc.hasBack && !skipped('back')) return captureScreen(kc, 'back');
  if (!kc.character && !skipped('chara')) return kc.vroidLinked ? pickScreen(kc) : vroidScreen(kc);
  setSetup(false);
  return ownerScreen(kc);
}

function ownRoute(kc, count) {
  if (P.get('step') === 'pick') {
    history.replaceState(null, '', tagHref());
    if (kc.vroidLinked) return pickScreen(kc);
  }
  if (inSetup()) return nextSetupStep(kc);
  return ownerScreen(kc, count);
}

const afterStep = (kc) => (inSetup() ? nextSetupStep(kc) : ownerScreen(kc));

// ───────────── プロフィール（A4） ─────────────

/** URL や入力から SNS の ID を取り出す。空なら ''、決まった形でなければ null */
function linkId(label, url, strict = false) {
  const s = CONFIG.LINK_SITES[label];
  if (!s) return null;
  const v = String(url || '').trim();
  if (!v) return '';
  const m = v.match(s.re);
  // strict：ID のあとに続きがある URL（BOOTH の商品ページなど）は ID にしない
  if (m) return strict && !/^\/?(?:[?#].*)?$/.test(v.slice(m[0].length)) ? null : m[1];
  if (/^https?:\/\//i.test(v) || v.includes('/')) return null;
  return s.at ? v.replace(/^[@＠]/, '') : v;
}

/** SNS は ID を入れる欄（URL の決まった部分は表示だけ）、それ以外は URL の欄 */
function linkField(label, value) {
  const s = CONFIG.LINK_SITES[label];
  if (!s) return `<input class="input lurl" type="url" inputmode="url" placeholder="https://" value="${h(value)}" aria-label="URL">`;
  const pre = s.pre.replace(/^https:\/\//, '');
  const post = s.post.replace(/\/$/, '');
  return `<div class="lid-wrap">${pre ? `<span class="lfix">${h(pre)}</span>` : ''}<input class="lid" type="text" autocapitalize="off" autocomplete="off" spellcheck="false" placeholder="${h(s.ph)}" value="${h(value)}" aria-label="${h(label)}のID">${post ? `<span class="lfix">${h(post)}</span>` : ''}</div>`;
}

function linkRow(l = { label: 'X', url: '' }) {
  const id = linkId(l.label, l.url, true);
  // 決まった形でない URL が入っていたら、消えないよう「リンク」として URL のまま出す
  const label = id === null && CONFIG.LINK_SITES[l.label] ? 'リンク' : l.label;
  return `<div class="link-row">
    <div class="link-top"><select class="input lbl" aria-label="種類">${CONFIG.LINK_LABELS.map((x) => `<option${x === label ? ' selected' : ''}>${h(x)}</option>`).join('')}</select>
    <button class="icon-btn del" type="button" aria-label="このリンクを消す">×</button></div>
    <div class="lfield">${linkField(label, id === null ? l.url : id)}</div></div>`;
}

/** 入力欄から URL を作る。SNS の欄に URL ごと貼られても ID を取り出す */
function rowLink(r) {
  const label = r.querySelector('.lbl').value;
  const s = CONFIG.LINK_SITES[label];
  if (!s) return { label, url: r.querySelector('.lurl').value.trim() };
  const raw = r.querySelector('.lid').value.trim();
  const id = linkId(label, raw);
  if (id === null) return { label, url: raw, bad: true };
  return { label, url: id ? s.pre + id + s.post : '' };
}

/** 種類を変えたら、入れてあった値を新しい種類の欄に移す */
function bindLinkRows() {
  $$('.link-row').forEach((r) => {
    const sel = r.querySelector('.lbl');
    if (sel.dataset.bound) return;
    sel.dataset.bound = '1';
    sel.dataset.prev = sel.value;
    sel.onchange = () => {
      const old = r.querySelector('.lid, .lurl');
      const prev = CONFIG.LINK_SITES[sel.dataset.prev];
      const next = CONFIG.LINK_SITES[sel.value];
      let v = old ? old.value.trim() : '';
      if (prev && !next && v) { const id = linkId(sel.dataset.prev, v); if (id) v = prev.pre + id + prev.post; }
      if (next && v) { const id = linkId(sel.value, v); v = id === null ? '' : id; }
      r.querySelector('.lfield').innerHTML = linkField(sel.value, v);
      sel.dataset.prev = sel.value;
    };
  });
}

function profileScreen(kc, pendingThumb = null, draft = null) {
  const d = draft || { name: kc.name, comment: kc.comment, links: kc.links.length ? kc.links : [{ label: 'X', url: '' }] };
  const thumb = pendingThumb || kc.thumbUrl;
  show(`<div class="hero">${heroImg(thumb, d.name, '？')}
      <div class="hero-top">${inSetup() ? '<span class="chip dark">はじめの設定 1/4</span>' : `<button class="chip dark" id="cancel" type="button">${ICON_BACK}やめる</button>`}</div>
      <button class="chip hero-pick" id="pick" type="button">${ICON_CAM}${thumb ? '写真を変える' : '写真を選ぶ'}</button></div>
    <div class="profile">
      <p class="muted small pnote">キーホルダーごとに別のプロフィールにできます。</p>
      <div class="pfield"><label class="pfl" for="name">名前</label><input id="name" class="pin pin-name" maxlength="30" value="${h(d.name)}"></div>
      <div class="pfield"><label class="pfl" for="comment">ひとこと（40文字まで） <span id="cnt"></span></label><input id="comment" class="pin" maxlength="40" value="${h(d.comment)}"></div>
      <div class="pfield"><div class="pfl">SNS・リンク（5件まで）</div>
        <div id="links" class="plinks pedit">${d.links.map(linkRow).join('')}</div>
        <button class="dashed" id="add" type="button">＋ リンクを追加</button></div>
      <p class="err"></p>
    </div>
    <div class="bottom"><button class="ar-btn" id="save" type="button">${inSetup() ? '次へ' : '保存'}</button></div>`, { full: true });
  const count = () => { $('#cnt').textContent = Array.from($('#comment').value).length + '/40'; };
  count();
  on('#comment', count, 'input');
  const bindDel = () => $$('.del').forEach((b) => { b.onclick = () => { b.closest('.link-row').remove(); toggleAdd(); }; });
  const toggleAdd = () => { $('#add').classList.toggle('hidden', $$('.link-row').length >= 5); };
  bindDel(); toggleAdd(); bindLinkRows();
  on('#add', () => { $('#links').insertAdjacentHTML('beforeend', linkRow({ label: 'X', url: '' })); bindDel(); toggleAdd(); bindLinkRows(); });
  const current = () => ({
    name: $('#name').value,
    comment: $('#comment').value,
    links: $$('.link-row').map(rowLink),
  });
  on('#pick', async () => {
    const file = await pickPhoto({ camera: false });
    if (!file) return;
    const d2 = current();
    try {
      const canvas = await fileToCanvas(file);
      thumbCropScreen(canvas, (dataUrl) => profileScreen(kc, dataUrl || pendingThumb, d2));
    } catch (e) { alert(e.message); }
  });
  on('#cancel', () => ownerScreen(kc));
  on('#save', (e) => busy(e.currentTarget, async () => {
    const p = current();
    const bad = p.links.find((l) => l.bad);
    if (bad) throw new Error(bad.label + 'のIDを読み取れませんでした。IDだけを入力してください。');
    p.links = p.links.filter((l) => l.url).map(({ label, url }) => ({ label, url }));
    if (pendingThumb) await api.thumbSave(kc.keychainId, pendingThumb);
    const r = await api.profileSave(kc.keychainId, p);
    afterStep(r.keychain);
  }));
}

function thumbCropScreen(canvas, done) {
  show(`<h1 class="title">画像の切り抜き</h1>
    <p class="muted small">指で動かして、四角の中に入れたいところを合わせてください。</p>
    <div class="square-stage" id="stage"></div>
    <label class="label" for="zoom">大きさ</label>
    <input id="zoom" type="range" min="1" max="4" step="0.01" value="1">
    <button class="btn btn-primary" id="ok">これにする</button>
    <button class="btn btn-ghost" id="cancel">やめる</button>`);
  const cr = squareCropper($('#stage'), canvas, $('#zoom'));
  cleanup.push(cr.dispose);
  on('#ok', () => done(toJpeg(cr.result())));
  on('#cancel', () => done(null));
}

// ───────────── ARの目印を撮る（C1〜C4） ─────────────

function captureScreen(kc, side) {
  const name = side === 'front' ? '表' : '裏';
  const n = side === 'front' ? 1 : 2;
  const stepNo = side === 'front' ? 2 : 3;
  show(`${inSetup() ? `<div class="step">はじめの設定 ${stepNo}/4</div>` : ''}
    <div class="muted small">ARの目印を登録 ${n}/2</div>
    <h1 class="title">キーホルダーの${name}を撮る</h1>
    <section class="card stack">
      <p class="muted small">無地の机などに置いて、真上から撮ってください。キーホルダー全体が写るように。光が反射しないよう、照明の真下は避けてください。</p>
    </section>
    <button class="btn btn-primary" id="camera">カメラで撮る</button>
    <button class="btn btn-ghost" id="file">写真を選ぶ</button>
    ${side === 'back' ? '<button class="btn btn-ghost" id="skip">裏はスキップ</button>' : ''}
    ${!inSetup() ? '<button class="btn btn-ghost" id="cancel">やめる</button>' : ''}
    <p class="err"></p>`);
  const take = (camera) => async () => {
    const file = await pickPhoto({ camera });
    if (!file) return;
    loading('写真を読み込み中…');
    try {
      const canvas = await fileToCanvas(file);
      cropScreen(kc, side, canvas);
    } catch (e) {
      captureScreen(kc, side);
      $('.err').textContent = e.message;
    }
  };
  on('#camera', take(true));
  on('#file', take(false));
  on('#skip', () => { skip('back'); afterStep(kc); });
  on('#cancel', () => ownerScreen(kc));
}

function cropScreen(kc, side, canvas) {
  const name = side === 'front' ? '表' : '裏';
  show(`<div class="muted small">ARの目印を登録 ${side === 'front' ? 1 : 2}/2</div>
    <h1 class="title">${name}の切り取りを確かめる</h1>
    <p class="muted small">四隅は自動で合わせています。ずれていたら丸を動かしてください。紫の丸が絵の左上です。</p>
    <div class="corner-stage" id="stage"></div>
    <div class="row">
      <canvas id="out" class="warp-preview" width="${CONFIG.MARKER_W}" height="${CONFIG.MARKER_H}"></canvas>
      <div class="grow stack">
        <p class="muted small">まっすぐに直した画像。これがARの目印になります。</p>
        <button class="btn btn-ghost btn-small" id="rot">向きを回す</button>
      </div>
    </div>
    <button class="btn btn-primary" id="ok">これでOK</button>
    <button class="btn btn-ghost" id="retake">撮り直す</button>
    <p class="err"></p>`);
  const ed = cornerEditor($('#stage'), canvas, detectCorners(canvas));
  cleanup.push(ed.dispose);
  let result = null;
  const render = () => {
    result = warp(canvas, ed.corners());
    $('#out').getContext('2d').drawImage(result, 0, 0);
  };
  ed.onChange = render;
  render();
  on('#rot', () => ed.rotate());
  on('#retake', () => captureScreen(kc, side));
  on('#ok', (e) => busy(e.currentTarget, async () => {
    const r = await api.markerSave(kc.keychainId, side, toJpeg(result, 0.9));
    if (inSetup()) return nextSetupStep(r.keychain);
    if (side === 'front' && !r.keychain.hasBack) return captureScreen(r.keychain, 'back');
    ownerScreen(r.keychain);
  }));
}

// ───────────── VRoid Hub（A5・A5b） ─────────────

function vroidScreen(kc) {
  show(`${inSetup() ? '<div class="step">はじめの設定 4/4</div>' : ''}
    <h1 class="title">ARで出すキャラ</h1>
    <p class="muted">VRoid Hubと連携すると、自分のキャラを選べます。</p>
    <button class="btn btn-primary" id="link">VRoid Hubと連携する</button>
    <button class="btn btn-ghost" id="skip">${inSetup() ? 'スキップ' : 'やめる'}</button>
    <p class="err"></p>`);
  on('#link', (e) => busy(e.currentTarget, async () => {
    location.href = await api.vroidLinkUrl(location.origin + tagHref('step=pick'));
  }));
  on('#skip', () => { skip('chara'); afterStep(kc); });
}

async function pickScreen(kc) {
  show(`<div class="preview-stage"><canvas id="pv"></canvas><div class="pv-msg" id="pvMsg">キャラを選ぶと、ここで動きます</div></div>
    <div class="muted small" id="count">VRoid Hubのキャラを読み込み中…</div>
    <div class="chara-list" id="list"><div class="spinner"></div></div>
    <button class="btn btn-primary" id="ok" disabled>決定</button>
    <button class="btn btn-ghost" id="skip">${inSetup() ? 'スキップ' : 'やめる'}</button>
    <p class="err"></p>`);
  let selected = kc.character ? String(kc.character.id) : '';
  let pv = null;
  let loadSeq = 0;
  cleanup.push(() => { if (pv) pv.dispose(); loadSeq++; });
  const { loadVrm, preview } = await import('./vrm.js');

  async function showPreview(id) {
    const my = ++loadSeq;
    $('#pvMsg').textContent = 'モデルを読み込み中…';
    $('#pvMsg').classList.remove('hidden');
    try {
      const url = await api.previewModel(id);
      const vrm = await loadVrm(url, (p) => { if (my === loadSeq) $('#pvMsg').textContent = 'モデルを読み込み中… ' + Math.round(p * 100) + '%'; });
      if (my !== loadSeq) return;
      if (pv) pv.dispose();
      const old = $('#pv');
      const fresh = document.createElement('canvas');
      fresh.id = 'pv';
      old.replaceWith(fresh);
      pv = preview(fresh, vrm);
      $('#pvMsg').classList.add('hidden');
    } catch (e) {
      if (my === loadSeq) $('#pvMsg').textContent = e.message;
    }
  }

  const all = [];
  async function loadMore(maxId) {
    const r = await api.characters(maxId);
    all.push(...r.characters);
    $('#count').textContent = `VRoid Hubのキャラ（${all.length}体）`;
    $('#list').innerHTML = all.map((c) => `<button class="crow${String(c.id) === selected ? ' sel' : ''}" data-id="${h(c.id)}">
      ${c.thumb ? `<img src="${h(c.thumb)}" alt="">` : '<span class="noimg"></span>'}
      <span class="grow"><b>${h(c.name || '名前なし')}</b><span class="muted small">${c.isPrivate ? '非公開' : '公開'}${c.otherUsersAvailable ? '' : ' ・ 他の人のARで使えないかも'}</span></span>
      <span class="mark">選択中</span></button>`).join('')
      + (r.nextMaxId ? '<button class="btn btn-ghost btn-small" id="more">もっと見る</button>' : '')
      || '<p class="muted">VRoid Hubにキャラがありません。VRoid Hubにアップロードしてから選んでください。</p>';
    $$('.crow').forEach((b) => b.addEventListener('click', () => {
      selected = b.dataset.id;
      $$('.crow').forEach((x) => x.classList.toggle('sel', x === b));
      $('#ok').disabled = false;
      showPreview(selected);
    }));
    on('#more', (e) => busy(e.currentTarget, () => loadMore(r.nextMaxId)));
  }
  try {
    await loadMore('');
  } catch (e) {
    if (e.code === 'vroid') return vroidScreen(kc);
    $('#list').innerHTML = '';
    $('.err').textContent = e.message;
  }
  if (selected) { $('#ok').disabled = false; showPreview(selected); }
  on('#ok', (e) => busy(e.currentTarget, async () => {
    const r = await api.setCharacter(kc.keychainId, selected);
    if (inSetup()) skip('chara');
    afterStep(r.keychain);
  }));
  on('#skip', () => { skip('chara'); afterStep(kc); });
}

// ───────────── 持ち主の画面（A6） ─────────────

function remaining(isoUntil) {
  if (!isoUntil) return '';
  const ms = new Date(isoUntil).getTime() - Date.now();
  if (ms <= 0) return '';
  const min = Math.ceil(ms / 60000);
  const end = new Date(isoUntil);
  if (min > 90) return `${end.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })} まで見せています`;
  return `あと ${min}分 でオフになります`;
}

function ownerScreen(kc, count) {
  setSetup(false);
  const arOn = !!kc.arUntil;
  const todo = [];
  if (!kc.hasFront) todo.push('<button class="btn btn-ghost btn-small" id="doFront">ARの目印（表）を撮る</button>');
  if (!kc.character) todo.push('<button class="btn btn-ghost btn-small" id="doChara">キャラを選ぶ</button>');
  const row = (id, label, sub = '', img = '', cls = '') => `<button class="mi${cls}" id="${id}" type="button">${img}<span class="ml">${h(label)}${sub ? `<small>${h(sub)}</small>` : ''}</span>${cls ? '' : ICON_CHEV}</button>`;
  show(`<div class="hero">${heroImg(kc.thumbUrl, kc.name, '？')}
      <div class="hero-top"><span class="chip dark">${h(kc.number)}${kc.isDemo ? '（デモ）' : ''}</span>
        <a class="chip" href="/">${count > 1 ? `ほかのキーホルダー（${count - 1}個）` : '自分のキーホルダー'}${ICON_CHEV}</a></div></div>
    <div class="profile">
      <div class="phead"><div class="pname">${h(kc.name || '（名前なし）')}</div><button class="edit-btn" id="edit" type="button">${ICON_PEN}編集</button></div>
      ${kc.comment ? `<p class="pcomment">${h(kc.comment)}</p>` : ''}
      ${kc.links.length ? `<div class="plinks">${kc.links.map((l) => `<a class="plink" href="${h(l.url)}" target="_blank" rel="noopener noreferrer">
        <span class="plabel">${h(l.label)}</span><span class="purl">${h(linkText(l.url))}</span>${ICON_CHEV}</a>`).join('')}</div>` : ''}
      <div class="osec">持ち主だけに見えています</div>
      <section class="opanel${arOn ? ' on' : ''}">
        <div class="row">
          <div class="grow"><div class="big-s">ARを見せる</div><p class="muted small">オンの間、タッチした人に「ARでキャラを見る」が出ます。</p></div>
          <button class="switch${arOn ? ' on' : ''}" id="toggle" role="switch" aria-checked="${arOn}" aria-label="ARを見せる" ${todo.length ? 'disabled' : ''}><span></span></button>
        </div>
        ${todo.length ? `<p class="muted small">ARを見せるには、先にこれを済ませてください。</p><div class="row wrap todo">${todo.join('')}</div>` : `
        <div class="seg" role="group" aria-label="見せる時間">
          <button data-m="30">30分</button><button data-m="60">1時間</button><button data-m="today">今日いっぱい</button>
        </div>
        <p class="accent small" id="left">${h(remaining(kc.arUntil))}</p>`}
      </section>
      <div class="omenu">
        ${row('chara', kc.character ? 'キャラを変える' : 'キャラを選ぶ', kc.character ? `今は ${kc.character.name}` : '', kc.character ? `<img src="${h(kc.character.thumb)}" alt="">` : '')}
        ${!kc.isDemo ? row('front', 'ARの目印（表）を撮り直す') + row('back', 'ARの目印（裏）を撮り直す') : ''}
        ${kc.vroidLinked ? row('relink', 'VRoid Hubと連携し直す') : ''}
        ${kc.vroidLinked ? row('unlink', 'VRoid Hubの連携を外す', kc.vroidName || '', '', ' danger') : ''}
      </div>
      <p class="err"></p>
    </div>
    <div class="bottom">
      ${kc.character && kc.hasFront ? `<a class="ar-btn" href="ar.html?k=${h(kc.keychainId)}">${ICON_CUBE}ARで自分のキャラを見る</a>` : ''}
      <button class="link-btn" id="logout">ログアウト</button>
    </div>`, { full: true });
  let mode = sessionStorage.getItem('pk_armode') || '60';
  const markSeg = () => $$('.seg button').forEach((b) => b.classList.toggle('sel', arOn && b.dataset.m === mode));
  markSeg();
  const setAr = (m, btn) => busy(btn, async () => {
    const r = await api.arSet(kc.keychainId, m);
    if (m !== 'off') { mode = m; sessionStorage.setItem('pk_armode', m); }
    ownerScreen(r.keychain, count);
  });
  on('#toggle', (e) => setAr(arOn ? 'off' : mode, e.currentTarget));
  $$('.seg button').forEach((b) => b.addEventListener('click', () => setAr(b.dataset.m, b)));
  if (arOn) {
    const tick = setInterval(() => {
      const t = remaining(kc.arUntil);
      if (!t) { clearInterval(tick); return start(); }
      const left = $('#left'); if (left) left.textContent = t;
    }, 30000);
    cleanup.push(() => clearInterval(tick));
  }
  const chara = () => (kc.vroidLinked ? pickScreen(kc) : vroidScreen(kc));
  on('#doFront', () => captureScreen(kc, 'front'));
  on('#doChara', chara);
  on('#chara', chara);
  on('#front', () => captureScreen(kc, 'front'));
  on('#back', () => captureScreen(kc, 'back'));
  on('#edit', () => profileScreen(kc));
  on('#relink', (e) => busy(e.currentTarget, async () => {
    location.href = await api.vroidLinkUrl(location.origin + tagHref());
  }));
  on('#unlink', (e) => busy(e.currentTarget, async () => {
    if (!confirm('VRoid Hubの連携を外すと、すべてのキーホルダーでARが止まります。外しますか？')) return;
    await api.vroidUnlink();
    location.reload();
  }));
  on('#logout', (e) => busy(e.currentTarget, async () => { await api.logout(); start(); }));
}

// ───────────── 他の人の画面（B1・B2） ─────────────

function othersScreen(t) {
  const p = t.profile;
  if (!t.ready) {
    return show(`<section class="card center"><p class="big">準備中のキーホルダーです</p>
      <p class="muted">持ち主がプロフィールを入れると見られるようになります。</p></section>
      <button class="link-btn center" id="owner">持ち主の方はログイン</button>`) || on('#owner', ownerLogin);
  }
  show(`<div class="hero">${p.thumbUrl ? `<img src="${h(p.thumbUrl)}" alt="">` : `<div class="hero-empty">${h(Array.from(p.name)[0] || '')}</div>`}</div>
    <div class="profile">
      <div class="pname">${h(p.name)}</div>
      ${p.comment ? `<p class="pcomment">${h(p.comment)}</p>` : ''}
      <div class="plinks">${p.links.map((l) => `<a class="plink" href="${h(l.url)}" target="_blank" rel="noopener noreferrer nofollow">
        <span class="plabel">${h(l.label)}</span><span class="purl">${h(linkText(l.url))}</span>${ICON_CHEV}</a>`).join('')}</div>
    </div>
    <div class="bottom">
      ${t.ar ? `<a class="ar-btn" id="arGo" href="ar.html?k=${h(K)}">${ICON_CUBE}ARでキャラを見る</a>`
    : `<div class="ar-off">${ICON_CUBE}<span>持ち主に許可をもらうとARでキャラクターを表示できます</span></div>`}
      <button class="link-btn" id="owner">持ち主の方はログイン</button>
    </div>
    ${t.ar && p.character && p.character.license ? `<dialog class="terms" id="terms">
      <h2>モデルデータ利用条件</h2>
      <p class="muted small">${h(p.character.name || 'このキャラ')}のモデルは、作者が決めた次の条件で使えます。確認してから、ARで表示してください。</p>
      <table id="lic"></table>
      <div class="terms-btns"><button class="btn btn-ghost" id="termsNo" type="button">やめる</button>
        <a class="btn btn-primary" href="ar.html?k=${h(K)}">確認してARで表示</a></div>
    </dialog>` : ''}`, { full: true });
  on('#owner', ownerLogin);
  const terms = $('#terms');
  if (terms) {
    import('./license.js').then(({ renderLicense }) => renderLicense($('#lic'), p.character.license));
    on('#arGo', (e) => { e.preventDefault(); terms.showModal(); });
    on('#termsNo', () => terms.close());
  }
  // ARのオン・オフが変わったら出し分けを変える（タッチの数は数えない）
  const poll = setInterval(async () => {
    if (document.hidden) return;
    try {
      const n = await api.tag(K, true);
      if (n.state !== 'profile' || !!n.ar !== !!t.ar) { clearInterval(poll); route(n); }
    } catch (e) { /* 次に */ }
  }, 20000);
  cleanup.push(() => clearInterval(poll));
}

function ownerLogin() {
  loginScreen({ after: () => start() });
}

start();
