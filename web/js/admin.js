// 管理画面：キーホルダーの表、タグに書くURL、デモの作成、持ち主を外す
// 入口は Cloudflare Access が守る。ここの API（/admin/api）もサーバー側で同じ確認をする
import qrcode from '../vendor/qrcode/qrcode.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter((c) => c !== null && c !== undefined && c !== false));
  return e;
};
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' }) : '');
const fmtTime = (iso) => (iso ? new Date(iso).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' }) : '');

async function call(action, body = {}) {
  const res = await fetch('admin/api', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    credentials: 'same-origin',
    body: JSON.stringify({ action, ...body }),
  });
  if (!res.ok && res.headers.get('Content-Type')?.includes('text/plain')) throw new Error(await res.text());
  const json = await res.json();
  if (json.status !== 'ok') throw new Error(json.message || 'エラーが起きました');
  return json;
}

function qrSvg(text, cell = 4) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: cell, margin: 2, scalable: true });
}

function showQr(url) {
  $('qrBig').innerHTML = qrSvg(url);
  $('qrUrl').href = url;
  $('qrUrl').textContent = url;
  $('qrDialog').showModal();
}

function setError(e) { $('err').textContent = e ? e.message || String(e) : ''; }

async function busy(btn, fn) {
  btn.disabled = true;
  setError('');
  try { await fn(); } catch (e) { setError(e); }
  btn.disabled = false;
}

let data = null;

async function load() {
  setError('');
  try {
    data = await call('overview');
  } catch (e) {
    return setError(e);
  }
  $('who').textContent = data.email;
  $('tagTemplate').textContent = data.tagTemplateUrl;
  $('mailWarn').classList.toggle('hidden', !!data.mailFrom);
  const n = (f) => data.rows.filter(f).length;
  $('counts').textContent = `全${data.rows.length} ・ プロフィール${n((r) => r.kind === 'profile')} ・ URLだけ${n((r) => r.kind === 'url')} ・ 未登録${n((r) => !r.kind)} ・ AR公開中${n((r) => r.arUntil)}`;
  render();
}

const dash = () => el('span', { className: 'muted', textContent: '—' });

function render() {
  const q = $('q').value.trim().toLowerCase();
  const rows = data.rows.filter((r) => !q || [r.number, r.uid, r.email, r.name, r.linkUrl, r.character && r.character.name].some((v) => v && String(v).toLowerCase().includes(q)));
  const trs = rows.map((r) => {
    const qrBtn = el('button', { className: 'btn btn-ghost btn-small', textContent: 'QR', onclick: () => showQr(r.tagUrl) });
    const reset = el('button', { className: 'btn btn-danger btn-small', textContent: '持ち主を外す' });
    reset.disabled = !r.kind;
    reset.onclick = () => {
      if (!confirm(`${r.number} の持ち主を外して、未登録に戻しますか？\nこのキーホルダーのプロフィール・画像・キャラ・URLが消え、元に戻せません。\nアカウントと、その人のほかのキーホルダーはそのままです。次にタッチした人が持ち主になります。`)) return;
      busy(reset, async () => { await call('reset', { keychainId: r.keychainId }); await load(); });
    };
    const kindCell = el('td', {}, el('span', { className: 'kind kind-' + (r.kind || 'none'), textContent: r.kindText }));
    const nameCell = r.kind === 'url'
      ? el('td', {}, el('a', { href: r.linkUrl, target: '_blank', rel: 'noopener noreferrer', textContent: r.linkUrl }))
      : el('td', {}, r.thumbUrl ? el('img', { className: 'mini', src: r.thumbUrl, alt: '', loading: 'lazy' }) : null, r.name || (r.kind ? '（名前なし）' : dash()));
    return el('tr', {},
      el('td', {}, el('b', { textContent: r.number }), r.isDemo ? el('span', { className: 'demo-tag', textContent: 'DEMO' }) : null,
        r.uid ? el('div', { className: 'muted small uid', textContent: r.uid }) : null),
      kindCell,
      el('td', {}, r.email || dash()),
      nameCell,
      el('td', {}, r.vroid === null ? dash() : (r.vroid || el('span', { className: 'muted', textContent: 'なし' }))),
      el('td', {}, r.character
        ? el('span', {}, r.character.thumb ? el('img', { className: 'mini', src: r.character.thumb, alt: '', loading: 'lazy' }) : null, r.character.name || 'キャラ')
        : dash(),
      r.kind === 'profile' ? el('div', { className: 'muted small', textContent: `目印 表${r.hasFront ? '○' : '×'} 裏${r.hasBack ? '○' : '×'}` }) : null),
      el('td', {}, r.arUntil ? el('span', { className: 'ar-on', textContent: fmtTime(r.arUntil) + ' まで' }) : (r.kind === 'profile' ? el('span', { className: 'muted', textContent: 'オフ' }) : dash())),
      el('td', {}, r.verified === null ? dash() : (r.verified ? '済み' : el('span', { className: 'err', textContent: 'まだ' }))),
      el('td', { title: r.lastTapAt ? '最後：' + fmtDate(r.lastTapAt) : '' }, String(r.taps || 0)),
      el('td', { className: 'actions' }, qrBtn, reset),
    );
  });
  $('table').querySelector('tbody').replaceChildren(...(trs.length ? trs : [el('tr', {}, el('td', { colSpan: 10, className: 'muted', textContent: q ? '見つかりません' : 'まだありません。タグを最初にタッチすると増えます' }))]));
}

$('demo').onclick = () => busy($('demo'), async () => {
  if (!confirm('デモ用のキーホルダーを1つ作りますか？（標準マーカー入り）')) return;
  const r = await call('demo');
  await load();
  showQr(r.made.tagUrl);
});
$('copyTemplate').onclick = async () => {
  try { await navigator.clipboard.writeText($('tagTemplate').textContent); $('copyTemplate').textContent = 'コピーしました'; } catch (e) { setError(e); }
  setTimeout(() => { $('copyTemplate').textContent = 'コピー'; }, 1500);
};
$('reload').onclick = () => busy($('reload'), load);
$('q').oninput = () => data && render();
load();
