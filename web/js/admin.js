// 管理画面：キーホルダーの表、番号と登録コードの発行（印刷用の一覧）、登録を消す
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
  $('mailWarn').classList.toggle('hidden', !!data.mailFrom);
  const n = (f) => data.rows.filter(f).length;
  $('counts').textContent = `全${data.rows.length} ・ プロフィール${n((r) => r.kind === 'profile')} ・ URLだけ${n((r) => r.kind === 'url')} ・ 未登録${n((r) => !r.kind)} ・ AR公開中${n((r) => r.arUntil)}`;
  render();
}

const dash = () => el('span', { className: 'muted', textContent: '—' });

function render() {
  const q = $('q').value.trim().toLowerCase();
  const rows = data.rows.filter((r) => !q || [r.number, r.email, r.name, r.linkUrl, r.character && r.character.name].some((v) => v && String(v).toLowerCase().includes(q)));
  const trs = rows.map((r) => {
    const qrBtn = el('button', { className: 'btn btn-ghost btn-small', textContent: 'タグのQR', onclick: () => showQr(r.tagUrl) });
    const reset = el('button', { className: 'btn btn-danger btn-small', textContent: '登録を消す' });
    reset.disabled = !r.kind;
    reset.onclick = () => {
      if (!confirm(`${r.number} の登録を消して、未登録に戻しますか？\nプロフィール・画像・URLが消え、元に戻せません。番号と登録コードはそのままです。`)) return;
      busy(reset, async () => { await call('reset', { keychainId: r.keychainId }); await load(); });
    };
    const kindCell = el('td', {}, el('span', { className: 'kind kind-' + (r.kind || 'none'), textContent: r.kindText }));
    const nameCell = r.kind === 'url'
      ? el('td', {}, el('a', { href: r.linkUrl, target: '_blank', rel: 'noopener noreferrer', textContent: r.linkUrl }))
      : el('td', {}, r.thumbUrl ? el('img', { className: 'mini', src: r.thumbUrl, alt: '', loading: 'lazy' }) : null, r.name || (r.kind ? '（名前なし）' : dash()));
    return el('tr', {},
      el('td', {}, el('b', { textContent: r.number }), r.isDemo ? el('span', { className: 'demo-tag', textContent: 'DEMO' }) : null),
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
  $('table').querySelector('tbody').replaceChildren(...(trs.length ? trs : [el('tr', {}, el('td', { colSpan: 10, className: 'muted', textContent: q ? '見つかりません' : 'まだありません。「番号を発行」から作ってください' }))]));
}

/** 印刷用の一覧（番号・登録コード・台紙のQR・タグに書くURL） */
function showSheet(title, items) {
  $('sheetTitle').textContent = title;
  $('sheetBody').replaceChildren(...items.map((m) => {
    const qr = el('div', { className: 'qr sheet-qr' });
    qr.innerHTML = qrSvg(m.setupUrl, 3);
    return el('div', { className: 'sheet-item' },
      qr,
      el('div', { className: 'sheet-text' },
        el('div', { className: 'sheet-no', textContent: m.numberText }),
        el('div', {}, '登録コード ', el('b', { className: 'sheet-code', textContent: m.code })),
        el('div', { className: 'sheet-url' }, 'タグに書くURL', el('br'), el('code', { textContent: m.tagUrl })),
      ));
  }));
  if (!items.length) $('sheetBody').append(el('p', { className: 'muted', textContent: '未登録のキーホルダーはありません' }));
  $('sheet').classList.remove('hidden');
  $('sheet').scrollIntoView({ behavior: 'smooth' });
}

$('issue').onclick = () => busy($('issue'), async () => {
  const count = Math.max(1, Math.min(200, Number($('count').value) || 1));
  const demo = $('demo').checked;
  if (!confirm(`${demo ? 'デモ用の' : ''}番号を ${count}個 発行しますか？`)) return;
  const r = await call('issue', { count, demo });
  showSheet(`発行した番号（${r.issued.length}個）`, r.issued);
  await load();
});
$('codes').onclick = () => busy($('codes'), async () => {
  const r = await call('codes');
  showSheet(`未登録のキーホルダー（${r.issued.length}個）`, r.issued);
});
$('print').onclick = () => print();
$('closeSheet').onclick = () => $('sheet').classList.add('hidden');
$('reload').onclick = () => busy($('reload'), load);
$('q').oninput = () => data && render();
load();
