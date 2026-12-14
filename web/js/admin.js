// 管理画面：一覧、デモ用ページのQR、デモ用キーホルダーの作成と削除
// 入口は Cloudflare Access が守る。ここの API（/admin/api）もサーバー側で同じ確認をする
import qrcode from '../vendor/qrcode/qrcode.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.filter((c) => c !== null && c !== undefined));
  return e;
};
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleString('ja-JP', { dateStyle: 'short', timeStyle: 'short' }) : '');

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

/** QR コードを SVG で描く */
function drawQr(target, text) {
  const qr = qrcode(0, 'M');
  qr.addData(text);
  qr.make();
  target.innerHTML = qr.createSvgTag({ cellSize: 4, margin: 2, scalable: true });
}

function showQr(url) {
  drawQr($('qrBig'), url);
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
  drawQr($('demoQr'), data.demoPageUrl);
  $('demoUrl').href = data.demoPageUrl;
  $('demoUrl').textContent = data.demoPageUrl;
  $('nUsers').textContent = data.users.length;
  $('nKeychains').textContent = data.keychains.length;
  $('nPending').textContent = data.counts.pending;
  $('nApproved').textContent = data.counts.approved;
  renderUsers();
  renderKeychains();
}

function renderUsers() {
  const demoCount = (u) => data.keychains.filter((k) => k.userId === u.userId && k.receiptNo === 'DEMO').length;
  const rows = data.users.map((u) => {
    const add = el('button', { className: 'btn btn-ghost btn-small', textContent: 'デモ用を追加' });
    add.disabled = !u.character || demoCount(u) >= data.demoMax;
    add.title = !u.character ? 'アバターが未設定です' : '';
    add.onclick = () => busy(add, async () => {
      const r = await call('demo_keychain', { userId: u.userId });
      await load();
      showQr(r.viewUrl);
    });
    return el('tr', {},
      el('td', {}, u.iconUrl ? el('img', { className: 'mini', src: u.iconUrl, alt: '' }) : null, u.name || '(名前なし)'),
      el('td', {}, u.character
        ? el('span', {}, u.character.thumb ? el('img', { className: 'mini', src: u.character.thumb, alt: '' }) : null, u.character.name || 'キャラ')
        : el('span', { className: 'muted', textContent: '未設定' })),
      el('td', { textContent: String(u.keychains) }),
      el('td', { textContent: fmtDate(u.createdAt) }),
      el('td', { className: 'actions' }, add),
    );
  });
  $('users').querySelector('tbody').replaceChildren(...(rows.length ? rows : [el('tr', {}, el('td', { colSpan: 5, className: 'muted', textContent: 'まだいません' }))]));
}

function renderKeychains() {
  const img = (k, side) => el('a', { href: `admin/api/image?k=${k.keychainId}&side=${side}`, target: '_blank' },
    el('img', { className: 'mini', src: `admin/api/image?k=${k.keychainId}&side=${side}`, alt: side === 'front' ? '表' : '裏', loading: 'lazy' }));
  const rows = data.keychains.map((k) => {
    const qrBtn = el('button', { className: 'btn btn-ghost btn-small', textContent: 'QR', onclick: () => showQr(k.viewUrl) });
    const open = el('a', { className: 'btn btn-ghost btn-small', textContent: '開く', href: k.viewUrl, target: '_blank', rel: 'noopener' });
    const del = el('button', { className: 'btn btn-danger btn-small', textContent: '削除' });
    del.onclick = () => {
      if (!confirm(`キーホルダー「${k.receiptNo || k.keychainId}」を削除しますか？画像も消え、元に戻せません。`)) return;
      busy(del, async () => { await call('delete_keychain', { keychainId: k.keychainId }); await load(); });
    };
    return el('tr', {},
      el('td', {}, k.receiptNo === 'DEMO' ? el('span', { className: 'demo-tag', textContent: 'DEMO' }) : k.receiptNo || '-'),
      el('td', { textContent: k.userName || k.userId }),
      el('td', {}, img(k, 'front'), k.hasBack ? img(k, 'back') : null),
      el('td', {}, k.linkUrl ? el('a', { href: k.linkUrl, target: '_blank', rel: 'noopener noreferrer', textContent: k.linkUrl }) : null),
      el('td', { textContent: fmtDate(k.createdAt) }),
      el('td', { className: 'actions' }, qrBtn, open, del),
    );
  });
  $('keychains').querySelector('tbody').replaceChildren(...(rows.length ? rows : [el('tr', {}, el('td', { colSpan: 6, className: 'muted', textContent: 'まだありません' }))]));
}

$('reload').onclick = () => busy($('reload'), load);
load();
