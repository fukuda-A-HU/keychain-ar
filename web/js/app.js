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
// プロフィールの画像は、白い地に角の丸い穴を開けた窓に入れる（3Dで見るの額縁と同じ見せ方）
const heroImg = (url, name, empty = '') => `<div class="hero-win">${url ? `<img src="${h(url)}" alt="">` : `<div class="hero-empty">${h(Array.from(name || '')[0] || empty)}</div>`}</div>`;
const ICON_CLOCK = '<svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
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

// トップ（ログイン前）の説明。文言は Sarashina で校正済み
const ABOUT_HTML = `<section id="about" lang="ja">
<style>
#about{--ac:#3B4FD8;--tx:#1C1C22;--sub:#55556A;--line:#E4E4EB;max-width:480px;margin:0 auto;padding:20px 16px 40px;display:flex;flex-direction:column;gap:16px;color:var(--tx);font-family:"Noto Sans JP",system-ui,sans-serif}
#about h1,#about h2,#about h3,#about p{margin:0}
#about a{color:var(--ac)}
#about .card{background:#fff;border:1px solid var(--line);border-radius:20px}
#about .hero{width:auto;aspect-ratio:auto;overflow:visible;padding:24px 20px;display:flex;flex-direction:column;gap:16px}
#about .hero h1{font-size:24px;line-height:1.45}
#about .lead{font-size:15px;line-height:1.8;color:#4A4A5A}
#about .hint{font-size:13px;line-height:1.7;color:var(--sub);background:#F4F4F8;border-radius:12px;padding:10px 12px}
#about .btn{display:flex;align-items:center;justify-content:center;min-height:50px;border-radius:999px;font:inherit;font-size:15px;text-decoration:none;cursor:pointer}
#about .btn.primary{border:none;background:var(--ac);color:#fff;font-weight:700}
#about .btn.ghost{border:1px solid #D6D6E0;background:#fff;color:var(--tx)}
#about .btns{display:flex;flex-direction:column;gap:10px}
#about h2{font-size:18px;padding:8px 4px 0}
#about .grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:10px}
#about .feat{border-radius:16px;padding:16px 14px;display:flex;flex-direction:column;gap:8px}
#about .feat h3{font-size:14px;line-height:1.5}
#about .feat p{font-size:12.5px;line-height:1.7;color:var(--sub)}
#about .list{padding:4px 18px}
#about .row{display:flex;gap:14px;padding:16px 0;border-bottom:1px solid #EDEDF2}
#about .row:last-child{border-bottom:none}
#about .num{flex:none;width:32px;height:32px;border-radius:999px;background:var(--ac);color:#fff;font-weight:700;display:flex;align-items:center;justify-content:center}
#about .row h3{font-size:15px;margin-bottom:4px}
#about .row p,#about .faq p{font-size:13px;line-height:1.75;color:var(--sub)}
#about .faq{padding:14px 0;border-bottom:1px solid #EDEDF2;display:flex;flex-direction:column;gap:6px}
#about .faq:last-child{border-bottom:none}
#about .faq h3{font-size:14px;line-height:1.6}
#about .get{padding:18px;display:flex;flex-direction:column;gap:12px;font-size:14px;line-height:1.8}
#about .next{font-size:13px;font-weight:500;background:#EEF0FC;border-radius:12px;padding:10px 12px}
#about footer{padding:12px 4px 0;font-size:11.5px;line-height:1.7;color:var(--sub);display:flex;flex-direction:column;gap:8px}
#about footer nav{display:flex;flex-wrap:wrap;gap:6px 16px}
main>#about{padding-left:0;padding-right:0}
@media (min-width:600px){#about{max-width:560px}}
</style>

<div class="card hero">
  <h1>好きな画像のキーホルダーから、キャラクターがARで飛び出す。</h1>
  <p class="lead">VketRealの会場で作れる写真入りのキーホルダーです。付いている電子タグにスマホをかざしてログインすると、キーホルダーの絵柄を目印にあなたのVRoidキャラクターが現れます。</p>
  <p class="hint">キーホルダーのタグにスマホをタッチすると、ページが開きます。</p>
  <div class="btns">
    <button type="button" id="aboutLogin" class="btn primary">持ち主の方はログイン</button>
    <a class="btn ghost" href="https://print-form.a-kun-xr.com/">受付フォームで作る</a>
  </div>
</div>

<h2>できること</h2>
<div class="grid">
  <div class="card feat"><h3>自分のキャラクターをARで表示</h3><p>VRoid Hubのモデルを選ぶと、キーホルダーの絵柄を目印にキャラクターが現れます。表面・裏面のどちらでも使えます。</p></div>
  <div class="card feat"><h3>モーションで動かす</h3><p>あいさつやVサインなど、7種類のモーションを切り替えられます。</p></div>
  <div class="card feat"><h3>画面の中で3D表示</h3><p>前面のカメラで顔の位置を追いかけて、画面の奥の箱にいるキャラクターを立体的に見られます。</p></div>
  <div class="card feat"><h3>友だちにも見せられる</h3><p>ほかの人がタグにタッチすると、持ち主が選んだキャラクターを見られます。</p></div>
</div>

<h2>使い方</h2>
<div class="card list">
  <div class="row"><span class="num">1</span><div><h3>タグにタッチ</h3><p>キーホルダーの電子タグにスマホをかざすと、このページが開きます。最初にタッチした人が持ち主として登録されます。</p></div></div>
  <div class="row"><span class="num">2</span><div><h3>キャラクターを選ぶ</h3><p>メールアドレスでログインし、VRoid Hubと連携して、表示するモデルを選びます。</p></div></div>
  <div class="row"><span class="num">3</span><div><h3>ARで見る</h3><p>「ARで表示」を押し、モデルの利用条件を確認してから、カメラをキーホルダーに向けます。</p></div></div>
</div>

<h2>キーホルダーの入手方法</h2>
<div class="card get">
  <p>VketRealのA-kun Factoryブースで、好きな画像を印刷して作れます。事前受付は<a href="https://print-form.a-kun-xr.com/">受付フォーム</a>からどうぞ。</p>
  <p class="next">次の出展：VketReal 2026 Winter（新宿）12月19日（土）</p>
</div>

<h2>よくある質問</h2>
<div class="card list">
  <div class="faq"><h3>VRoidのモデルを持っていなくても使えますか？</h3><p>VRoid Hubのアカウントが必要です。自分で投稿したモデルや、作者が利用を許可しているモデルを選べます。</p></div>
  <div class="faq"><h3>持ち主以外も見られますか？</h3><p>タグにタッチすると、持ち主が選んだキャラクターを見られます。pixivへのログインをお願いする場合があります。</p></div>
  <div class="faq"><h3>タグが反応しません</h3><p>iPhoneは本体の上部、Androidは背面の中央あたりをタグに近づけてください。AndroidはNFCをオンにしてください。</p></div>
  <div class="faq"><h3>持ち主を変えたいときは？</h3><p>運営に連絡いただければ、持ち主の登録を外せます。</p></div>
</div>

<footer>
  <p><b>クレジット</b></p>
  <p>キャラクターモデル：VRoid Hub（ピクシブ株式会社）<br>キャラクターアニメーション：ピクシブ株式会社 VRoidプロジェクト<br>AR：Powered by 8th Wall</p>
  <p>本サービスは個人が運営しており、ピクシブ株式会社の公式サービスではありません。</p>
  <nav><a href="/terms">利用規約</a><a href="/privacy">プライバシーポリシー</a><a href="/contact">お問い合わせ</a></nav>
</footer>
</section>`;

async function home() {
  if (!api.isLoggedIn()) {
    return show(ABOUT_HTML) || on('#aboutLogin', () => loginScreen({ after: home }));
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

// SNS のロゴ（Simple Icons, CC0。各サービスのロゴはそれぞれの商標）
const BRAND_ICONS = {
  "X": ["#000000", "M14.234 10.162 22.977 0h-2.072l-7.591 8.824L7.251 0H.258l9.168 13.343L.258 24H2.33l8.016-9.318L16.749 24h6.993zm-2.837 3.299-.929-1.329L3.076 1.56h3.182l5.965 8.532.929 1.329 7.754 11.09h-3.182z"],
  "Instagram": ["#FF0069", "M7.0301.084c-1.2768.0602-2.1487.264-2.911.5634-.7888.3075-1.4575.72-2.1228 1.3877-.6652.6677-1.075 1.3368-1.3802 2.127-.2954.7638-.4956 1.6365-.552 2.914-.0564 1.2775-.0689 1.6882-.0626 4.947.0062 3.2586.0206 3.6671.0825 4.9473.061 1.2765.264 2.1482.5635 2.9107.308.7889.72 1.4573 1.388 2.1228.6679.6655 1.3365 1.0743 2.1285 1.38.7632.295 1.6361.4961 2.9134.552 1.2773.056 1.6884.069 4.9462.0627 3.2578-.0062 3.668-.0207 4.9478-.0814 1.28-.0607 2.147-.2652 2.9098-.5633.7889-.3086 1.4578-.72 2.1228-1.3881.665-.6682 1.0745-1.3378 1.3795-2.1284.2957-.7632.4966-1.636.552-2.9124.056-1.2809.0692-1.6898.063-4.948-.0063-3.2583-.021-3.6668-.0817-4.9465-.0607-1.2797-.264-2.1487-.5633-2.9117-.3084-.7889-.72-1.4568-1.3876-2.1228C21.2982 1.33 20.628.9208 19.8378.6165 19.074.321 18.2017.1197 16.9244.0645 15.6471.0093 15.236-.005 11.977.0014 8.718.0076 8.31.0215 7.0301.0839m.1402 21.6932c-1.17-.0509-1.8053-.2453-2.2287-.408-.5606-.216-.96-.4771-1.3819-.895-.422-.4178-.6811-.8186-.9-1.378-.1644-.4234-.3624-1.058-.4171-2.228-.0595-1.2645-.072-1.6442-.079-4.848-.007-3.2037.0053-3.583.0607-4.848.05-1.169.2456-1.805.408-2.2282.216-.5613.4762-.96.895-1.3816.4188-.4217.8184-.6814 1.3783-.9003.423-.1651 1.0575-.3614 2.227-.4171 1.2655-.06 1.6447-.072 4.848-.079 3.2033-.007 3.5835.005 4.8495.0608 1.169.0508 1.8053.2445 2.228.408.5608.216.96.4754 1.3816.895.4217.4194.6816.8176.9005 1.3787.1653.4217.3617 1.056.4169 2.2263.0602 1.2655.0739 1.645.0796 4.848.0058 3.203-.0055 3.5834-.061 4.848-.051 1.17-.245 1.8055-.408 2.2294-.216.5604-.4763.96-.8954 1.3814-.419.4215-.8181.6811-1.3783.9-.4224.1649-1.0577.3617-2.2262.4174-1.2656.0595-1.6448.072-4.8493.079-3.2045.007-3.5825-.006-4.848-.0608M16.953 5.5864A1.44 1.44 0 1 0 18.39 4.144a1.44 1.44 0 0 0-1.437 1.4424M5.8385 12.012c.0067 3.4032 2.7706 6.1557 6.173 6.1493 3.4026-.0065 6.157-2.7701 6.1506-6.1733-.0065-3.4032-2.771-6.1565-6.174-6.1498-3.403.0067-6.156 2.771-6.1496 6.1738M8 12.0077a4 4 0 1 1 4.008 3.9921A3.9996 3.9996 0 0 1 8 12.0077"],
  "TikTok": ["#000000", "M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"],
  "YouTube": ["#FF0000", "M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z"],
  "pixiv": ["#0096FA", "M4.94 0A4.953 4.953 0 0 0 0 4.94v14.12A4.953 4.953 0 0 0 4.94 24h14.12A4.953 4.953 0 0 0 24 19.06c-.014 1.355 0-14.12 0-14.12A4.953 4.953 0 0 0 19.06 0Zm1.783 5.465h.904a.37.37 0 0 1 .31.17l.752 1.17a6.172 6.172 0 0 1 10.01 4.834 6.172 6.172 0 0 1-9.394 5.265v2.016a.37.37 0 0 1-.37.367H6.724a.37.37 0 0 1-.37-.367V5.834a.37.37 0 0 1 .37-.37m5.804 2.951a3.222 3.222 0 1 0-.002 6.443 3.222 3.222 0 0 0 .002-6.443"],
  "VRChat": ["#000000", "M22.732 6.767H1.268A1.27 1.27 0 0 0 0 8.035v5.296c0 .7.57 1.268 1.268 1.268h18.594l1.725 2.22c.215.275.443.415.68.415.153 0 .296-.06.403-.167.128-.129.193-.308.193-.536l-.002-1.939A1.27 1.27 0 0 0 24 13.331V8.035c0-.7-.569-1.269-1.268-1.269Zm.8 6.564a.8.8 0 0 1-.8.801h-.34v.031l.004 2.371c0 .155-.05.233-.129.233s-.19-.079-.31-.235l-1.866-2.4H1.268a.8.8 0 0 1-.8-.8V8.064a.8.8 0 0 1 .8-.8h21.464a.8.8 0 0 1 .8.8v5.266ZM4.444 8.573c-.127 0-.225.041-.254.15l-.877 3.129-.883-3.128c-.03-.11-.127-.15-.254-.15-.202 0-.473.126-.473.311 0 .012.005.035.011.058l1.114 3.63c.058.173.265.254.485.254s.433-.08.484-.254l1.109-3.63c.005-.023.011-.04.011-.058 0-.179-.27-.312-.473-.312Zm2.925 2.36c.433-.132.757-.49.757-1.153 0-.918-.612-1.207-1.368-1.207H5.614a.234.234 0 0 0-.242.231v3.752c0 .156.184.237.374.237s.376-.081.376-.237V11.05h.484l.82 1.593c.058.115.156.179.26.179.219 0 .467-.203.467-.393a.155.155 0 0 0-.028-.092l-.756-1.403Zm-.61-.473h-.636V9.231h.635c.375 0 .618.162.618.618s-.242.612-.618.612Zm10.056.826h1.004l-.502-1.772-.502 1.772Zm4.684-3.095H9.366a.8.8 0 0 0-.8.8v3.383a.8.8 0 0 0 .8.8h12.132a.8.8 0 0 0 .8-.8V8.992a.8.8 0 0 0-.8-.801Zm-10.946 3.977c.525 0 .571-.374.589-.617.011-.179.173-.236.369-.236.26 0 .38.075.38.369 0 .698-.57 1.142-1.379 1.142-.727 0-1.327-.357-1.327-1.322v-1.61c0-.963.606-1.322 1.333-1.322.802 0 1.374.427 1.374 1.097 0 .3-.121.37-.375.37-.214 0-.37-.064-.375-.238-.012-.178-.052-.57-.6-.57-.387 0-.606.213-.606.663v1.61c0 .45.219.664.617.664Zm4.703.388c0 .156-.19.237-.375.237s-.375-.081-.375-.237V10.9h-1.299v1.656c0 .156-.19.237-.375.237s-.375-.081-.375-.237V8.804c0-.161.185-.23.375-.23s.375.069.375.23v1.507h1.299V8.804c0-.161.185-.23.375-.23s.375.069.375.23v3.752Zm3.198.236c-.127 0-.225-.04-.254-.15l-.22-.768h-1.322l-.219.768c-.029.11-.127.15-.254.15-.202 0-.473-.127-.473-.311 0-.012.006-.035.012-.058l1.114-3.63c.051-.173.265-.254.478-.254s.433.08.485.254l1.114 3.63c.006.023.012.04.012.058 0 .179-.272.311-.473.311Zm2.989-3.543h-.843v3.306c0 .156-.19.237-.375.237s-.375-.081-.375-.237V9.25h-.848c-.15 0-.237-.157-.237-.34 0-.162.075-.336.237-.336h2.44c.162 0 .238.173.238.335 0 .18-.087.34-.237.34Z"],
};
const GENERIC_ICONS = {
  BOOTH: '<path d="M5 8h14l-1 12H6z"/><path d="M9 8V6a3 3 0 0 1 6 0v2"/>',
  Webサイト: '<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18"/>',
  リンク: '<path d="M10 14a4 4 0 0 0 5.7 0l3-3a4 4 0 0 0-5.7-5.7l-1 1"/><path d="M14 10a4 4 0 0 0-5.7 0l-3 3a4 4 0 0 0 5.7 5.7l1-1"/>',
};
function linkIcon(label) {
  const b = BRAND_ICONS[label];
  if (b) return `<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="currentColor"><path d="${b[1]}"/></svg>`;
  return `<svg aria-hidden="true" width="26" height="26" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${GENERIC_ICONS[label] || GENERIC_ICONS['リンク']}</svg>`;
}
/** プロフィールのリンク1件：サービスのアイコンだけ（IDは見せず、読み上げ用の名前だけ付ける） */
function plink(l, rel = 'noopener noreferrer') {
  const b = BRAND_ICONS[l.label];
  const bg = b ? b[0] : 'var(--accent)';
  return `<a class="plink" href="${h(l.url)}" target="_blank" rel="${rel}" aria-label="${h(l.label)}" title="${h(l.label)}" style="background:${bg}">${linkIcon(l.label)}</a>`;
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
      const vrm = await loadVrm(url, (p) => { if (my === loadSeq && p != null) $('#pvMsg').textContent = 'モデルを読み込み中… ' + Math.round(p * 100) + '%'; });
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

const SHARE_MS = 12 * 3600000;

function remaining(isoUntil) {
  if (!isoUntil) return '';
  const end = new Date(isoUntil);
  const ms = end.getTime() - Date.now();
  if (ms <= 0) return '';
  const min = Math.ceil(ms / 60000);
  const hm = min >= 60 ? `${Math.floor(min / 60)}時間${min % 60 ? `${min % 60}分` : ''}` : `${min}分`;
  return `あと${hm}（${end.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' })}まで）`;
}

function leftRatio(isoUntil) {
  const ms = new Date(isoUntil).getTime() - Date.now();
  return Math.max(0, Math.min(1, ms / SHARE_MS));
}

// 確認の画面（画面の中央）。「見せる」で true、キャンセル・背景・Esc で false
function confirmBox({ title, points, ok, cancel = 'キャンセル', icon = '' }) {
  return new Promise((resolve) => {
    const back = document.createElement('div');
    back.className = 'dlg-back';
    back.innerHTML = `<div class="dlg" role="dialog" aria-modal="true" aria-labelledby="dlgTitle">
      ${icon ? `<div class="dlg-ico">${icon}</div>` : ''}<h2 id="dlgTitle">${h(title)}</h2>
      <ul class="dlg-pts">${points.map((p) => `<li>${h(p)}</li>`).join('')}</ul>
      <button class="btn btn-primary" type="button" data-a="ok">${h(ok)}</button>
      <button class="link-btn dlg-cancel" type="button" data-a="no">${h(cancel)}</button></div>`;
    const done = (v) => { removeEventListener('keydown', onKey); back.remove(); resolve(v); };
    const onKey = (e) => { if (e.key === 'Escape') done(false); };
    back.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]')?.dataset.a;
      if (a) done(a === 'ok'); else if (e.target === back) done(false);
    });
    addEventListener('keydown', onKey);
    document.body.appendChild(back);
    back.querySelector('[data-a="ok"]').focus();
  });
}

function toast(msg) {
  document.querySelector('.toast')?.remove();
  const t = document.createElement('div');
  t.className = 'toast'; t.setAttribute('role', 'status'); t.textContent = msg;
  document.body.appendChild(t);
  requestAnimationFrame(() => t.classList.add('show'));
  setTimeout(() => { t.classList.remove('show'); setTimeout(() => t.remove(), 300); }, 4200);
}

function ownerScreen(kc, count) {
  setSetup(false);
  const arOn = !!remaining(kc.arUntil);
  const todo = [];
  if (!kc.hasFront) todo.push('<button class="btn btn-ghost btn-small" id="doFront">ARの目印（表）を撮る</button>');
  if (!kc.character) todo.push('<button class="btn btn-ghost btn-small" id="doChara">キャラを選ぶ</button>');
  const row = (id, label, sub = '', img = '', cls = '') => `<button class="mi${cls}" id="${id}" type="button">${img}<span class="ml">${h(label)}${sub ? `<small>${h(sub)}</small>` : ''}</span>${cls ? '' : ICON_CHEV}</button>`;
  show(`<div class="hero">${heroImg(kc.thumbUrl, kc.name, '？')}
</div>
    <div class="profile">
      <div class="phead"><div class="pname">${h(kc.name || '（名前なし）')}</div><button class="edit-btn" id="edit" type="button">${ICON_PEN}編集</button></div>
      ${kc.comment ? `<p class="pcomment">${h(kc.comment)}</p>` : ''}
      ${kc.links.length ? `<div class="plinks">${kc.links.map((l) => plink(l)).join('')}</div>` : ''}
      <div class="osec">持ち主だけに見えています</div>
      ${todo.length ? `<section class="opanel"><div class="big-s">みんなにキャラを見せる</div><p class="muted small">見せるには、先にこれを済ませてください。</p><div class="row wrap todo">${todo.join('')}</div></section>` : ''}
      <div class="omenu">
        ${row('chara', kc.character ? 'キャラを変える' : 'キャラを選ぶ', kc.character ? `今は ${kc.character.name}` : '', kc.character ? `<img src="${h(kc.character.thumb)}" alt="">` : '')}
        ${!kc.isDemo ? row('front', 'ARの目印（表）を撮り直す') + row('back', 'ARの目印（裏）を撮り直す') : ''}
        ${kc.vroidLinked ? row('relink', 'VRoid Hubと連携し直す') : ''}
        ${kc.vroidLinked ? row('unlink', 'VRoid Hubの連携を外す', kc.vroidName || '', '', ' danger') : ''}
      </div>
      <p class="err"></p>
      <div class="kfoot">キーホルダー番号 ${h(kc.number)}${kc.isDemo ? '（デモ）' : ''}<br>
        <a href="/">${count > 1 ? `ほかのキーホルダー（${count - 1}個）を見る` : '自分のキーホルダーを見る'}${ICON_CHEV}</a></div>
    </div>
    <div class="bottom">
      ${kc.character && kc.hasFront ? (arOn ? `<div class="share on"><span class="dot"></span><span class="grow"><b>みんなに見せています</b><small id="left">${h(remaining(kc.arUntil))}</small></span><button class="share-stop" id="stop" type="button">やめる</button><i class="sbar"><i id="sbar" style="width:${Math.round(leftRatio(kc.arUntil) * 100)}%"></i></i></div>`
        : `<button class="share" id="share" type="button">${ICON_CLOCK}みんなにキャラを見せる</button>`) : ''}
      ${kc.character && kc.hasFront ? `<div class="ar-pair"><a class="ar-btn" href="ar.html?k=${h(kc.keychainId)}">${ICON_CUBE}ARで自分のキャラを見る</a>
      <a class="ar-btn ar-btn-sub" href="ar.html?k=${h(kc.keychainId)}&engine=window">3Dで見る</a></div>` : ''}
      <button class="link-btn" id="logout">ログアウト</button>
    </div>`, { full: true });
  const setAr = (m, btn, msg) => busy(btn, async () => {
    const r = await api.arSet(kc.keychainId, m);
    ownerScreen(r.keychain, count);
    if (msg) toast(msg);
  });
  on('#share', async (e) => {
    const btn = e.currentTarget;
    const yes = await confirmBox({
      icon: ICON_CLOCK,
      title: '12時間、みんなにキャラを見せますか？',
      points: ['キーホルダーにタッチした人が、キャラをARと3Dで見られます', '12時間たつと、自動で見せるのをやめます', 'いつでも取り消せます'],
      ok: '見せる',
    });
    if (yes) setAr('12h', btn, '');
  });
  on('#stop', (e) => setAr('off', e.currentTarget, 'キャラを見せるのをやめました。'));
  if (arOn) {
    const tick = setInterval(() => {
      const t = remaining(kc.arUntil);
      if (!t) { clearInterval(tick); return start(); }
      const left = $('#left'); if (left) left.textContent = t;
      const bar = $('#sbar'); if (bar) bar.style.width = `${Math.round(leftRatio(kc.arUntil) * 100)}%`;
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
  show(`<div class="hero">${heroImg(p.thumbUrl, p.name)}</div>
    <div class="profile">
      <div class="pname">${h(p.name)}</div>
      ${p.comment ? `<p class="pcomment">${h(p.comment)}</p>` : ''}
      <div class="plinks">${p.links.map((l) => plink(l, 'noopener noreferrer nofollow')).join('')}</div>
    </div>
    <div class="bottom">
      ${t.ar ? `<div class="ar-pair"><a class="ar-btn" id="arGo" href="ar.html?k=${h(K)}">${ICON_CUBE}ARでキャラを見る</a>
      <a class="ar-btn ar-btn-sub" id="view3d" href="ar.html?k=${h(K)}&engine=window">3Dで見る</a></div>`
    : `<div class="ar-off">${ICON_CUBE}<span>持ち主に許可をもらうとARでキャラクターを表示できます</span></div>`}
      <button class="link-btn" id="owner">持ち主の方はログイン</button>
    </div>
    ${t.ar && p.character && p.character.license ? `<dialog class="terms" id="terms">
      <h2>モデルデータ利用条件</h2>
      <p class="muted small">${h(p.character.name || 'このキャラ')}のモデルは、作者が決めた次の条件で使えます。確認してから、ARで表示してください。</p>
      <table id="lic"></table>
      <div class="terms-btns"><button class="btn btn-ghost" id="termsNo" type="button">やめる</button>
        <a class="btn btn-primary" id="termsGo" href="ar.html?k=${h(K)}">確認してARで表示</a></div>
    </dialog>` : ''}`, { full: true });
  on('#owner', ownerLogin);
  const terms = $('#terms');
  if (terms) {
    import('./license.js').then(({ renderLicense }) => renderLicense($('#lic'), p.character.license));
    // ARでも3Dでも、モデルを表示する前に利用条件を確かめてもらう
    const ask = (label) => (e) => {
      e.preventDefault();
      $('#termsGo').href = e.currentTarget.href;
      $('#termsGo').textContent = label;
      terms.showModal();
    };
    on('#arGo', ask('確認してARで表示'));
    on('#view3d', ask('確認して3Dで表示'));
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
