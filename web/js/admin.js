// 管理画面：キーホルダーの一覧（キーホルダーごと／持ち主ごと）と 1 件の詳細。持ち主を外す・消すは詳細画面で、番号を入れてから
// 入口は Cloudflare Access が守る。ここの API（/admin/api）もサーバー側で同じ確認をする
import qrcode from '../vendor/qrcode/qrcode.mjs';

const $ = (id) => document.getElementById(id);
const el = (tag, props = {}, ...children) => {
  const e = Object.assign(document.createElement(tag), props);
  e.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
  return e;
};
const dash = () => el('span', { className: 'muted', textContent: '—' });

// ───────── 日時 ─────────
const sameDay = (a, b) => a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth() && a.getDate() === b.getDate();
const hm = (d) => d.toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit' });
const md = (d) => `${d.getMonth() + 1}/${d.getDate()}`;
/** 一覧用：今日なら時刻、ほかは日付 */
const fmtShort = (iso) => { if (!iso) return ''; const d = new Date(iso); return sameDay(d, new Date()) ? hm(d) : md(d); };
/** 詳細用：日付と時刻（今年でなければ年も） */
const fmtLong = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return (d.getFullYear() === new Date().getFullYear() ? '' : d.getFullYear() + '/') + md(d) + ' ' + hm(d);
};
const isToday = (iso) => !!iso && sameDay(new Date(iso), new Date());
/** 最後のタッチ。タグのキーホルダーは、作られたとき（最初のタッチ）も含める。デモは作っただけではタッチではない */
const lastTouch = (r) => (r.isDemo ? r.lastTapAt : [r.lastTapAt, r.createdAt].filter(Boolean).sort().pop() || '');
const arText = (iso) => (sameDay(new Date(iso), new Date()) ? '' : md(new Date(iso)) + ' ') + hm(new Date(iso)) + 'まで';

// ───────── 通信 ─────────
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
function setMsg(t) { $('msg').textContent = t || ''; $('msg').classList.toggle('hidden', !t); }
async function busy(btn, fn) {
  btn.disabled = true;
  setError('');
  try { await fn(); } catch (e) { setError(e); }
  btn.disabled = false;
}

// ───────── 状態 ─────────
let data = null;
const ui = { view: 'kc', filter: 'all', ownerFilter: 'all', open: new Set(), openAll: false };

async function load() {
  setError('');
  try {
    data = await call('overview');
  } catch (e) {
    return setError(e);
  }
  $('who').textContent = data.email;
  $('tagTemplate').textContent = data.tagTemplateUrl;
  $('tplQr').innerHTML = qrSvg(data.tagTemplateUrl);
  $('mailWarn').classList.toggle('hidden', !!data.mailFrom);
  $('loadedAt').textContent = hm(new Date()) + 'に更新';
  route();
}

const findRow = (id) => data && data.rows.find((r) => r.keychainId === id);
const matches = (r, q) => !q || [r.number, r.uid, r.email, r.name, r.linkUrl, r.character && r.character.name, r.vroid]
  .some((v) => v && String(v).toLowerCase().includes(q));

// ───────── 行（一覧の 1 件。キーホルダーごと・持ち主ごとで共通） ─────────
const KIND = { profile: ['プロフィール', 'kind-profile'], url: ['URLだけ', 'kind-url'], '': ['持ち主待ち', 'kind-wait'] };
const kindChip = (r) => el('span', { className: 'kind ' + KIND[r.kind || ''][1], textContent: KIND[r.kind || ''][0] });
const detailHref = (r) => '#k=' + r.keychainId;

function avatar(r, size = 'sm') {
  if (r.thumbUrl) return el('img', { className: 'av av-' + size, src: r.thumbUrl, alt: '', loading: 'lazy' });
  const t = (r.name || r.email || '?').trim().charAt(0) || '?';
  return el('span', { className: 'av av-' + size + ' av-text', textContent: t, ariaHidden: 'true' });
}
function safeHref(u) { return /^https?:\/\//i.test(u || '') ? u : ''; }
function extLink(u, text) {
  const href = safeHref(u);
  return href ? el('a', { href, target: '_blank', rel: 'noopener noreferrer', textContent: text || u, className: 'ext' }) : el('span', { textContent: text || u });
}

function ownerCell(r) {
  if (r.kind === 'url') return extLink(r.linkUrl);
  if (r.kind !== 'profile') return dash();
  return el('div', { className: 'who' }, avatar(r),
    el('div', { className: 'who-t' }, el('div', { textContent: r.name || '（名前なし）' }), el('div', { className: 'muted small', textContent: r.email })));
}
function charaCell(r) {
  if (r.kind !== 'profile') return dash();
  const marks = el('div', { className: 'muted small', textContent: `目印 表${r.hasFront ? '○' : '×'} 裏${r.hasBack ? '○' : '×'}` });
  if (r.character) return el('div', {}, el('div', { textContent: r.character.name || 'キャラ' }), marks);
  return el('div', {}, el('span', { className: 'muted', textContent: r.vroid ? 'キャラ未選択' : '連携なし' }), marks);
}
function arCell(r) {
  if (r.arUntil) return el('span', { className: 'ar-on', textContent: arText(r.arUntil) });
  return r.kind === 'profile' ? el('span', { className: 'muted', textContent: 'オフ' }) : dash();
}

const COLS = ['番号・UID', '種類', '持ち主', 'VRoid・キャラ', 'AR', '最後のタッチ', ''];
function headRow() {
  return el('div', { className: 'kr kr-head', role: 'row' }, COLS.map((c) => el('div', { role: 'columnheader', textContent: c })));
}
function rowEl(r) {
  const lt = lastTouch(r);
  const row = el('div', { className: 'kr', role: 'row' },
    el('div', { className: 'c-num', role: 'rowheader' },
      el('a', { href: detailHref(r), className: 'num', textContent: r.number }),
      r.isDemo ? el('span', { className: 'demo-tag', textContent: 'DEMO' }) : null,
      r.uid ? el('div', { className: 'uid muted small', textContent: r.uid }) : null),
    cell('c-kind', '', kindChip(r)),
    cell('c-owner', '', ownerCell(r)),
    cell('c-chara', 'VRoid・キャラ', charaCell(r)),
    cell('c-ar', 'AR', arCell(r)),
    cell('c-touch', '最後のタッチ', lt ? fmtShort(lt) : dash()),
    cell('c-go', '', el('a', { href: detailHref(r), textContent: '詳しく' })),
  );
  // 行のどこを押しても詳細へ（リンクや画像のリンクは、そのまま）
  row.addEventListener('click', (e) => { if (!e.target.closest('a')) location.hash = detailHref(r); });
  return row;
}
/** 一覧の 1 マス。スマホでは見出しを横に出す（data-label） */
function cell(cls, label, ...children) {
  const c = el('div', { className: cls }, ...children);
  c.setAttribute('role', 'cell');
  if (label) c.setAttribute('data-label', label);
  return c;
}
const emptyRow = (t) => el('p', { className: 'muted empty', textContent: t });

// ───────── 一覧：キーホルダーごと ─────────
const FILTERS = [
  ['all', 'すべて', () => true],
  ['wait', '持ち主待ち', (r) => !r.kind],
  ['today', '今日タッチ', (r) => isToday(lastTouch(r))],
  ['ar', 'AR公開中', (r) => !!r.arUntil],
  ['demo', 'デモ', (r) => r.isDemo],
];
// ───────── 一覧：持ち主ごと ─────────
function owners() {
  const map = new Map();
  for (const r of data.rows) {
    if (!r.accountId) continue;
    if (!map.has(r.accountId)) map.set(r.accountId, { id: r.accountId, email: r.email, vroid: r.vroid, verified: r.verified, rows: [] });
    map.get(r.accountId).rows.push(r);
  }
  const list = [...map.values()];
  const recent = (g) => g.rows.map(lastTouch).filter(Boolean).sort().pop() || '';
  list.sort((a, b) => recent(b).localeCompare(recent(a)));
  return list;
}
const OWNER_FILTERS = [
  ['all', 'すべて', () => true],
  ['multi', '2個以上', (g) => g.rows.length >= 2],
  ['unverified', 'メール未確認', (g) => !g.verified],
];

function chip(label, n, unit, on, onclick) {
  return el('button', { className: 'chip' + (on ? ' on' : ''), ariaPressed: String(on), textContent: `${label} ${n}${unit}`, onclick });
}

function renderList() {
  const q = $('q').value.trim().toLowerCase();
  const kc = ui.view === 'kc';
  $('tabKc').setAttribute('aria-selected', String(kc));
  $('tabOwner').setAttribute('aria-selected', String(!kc));
  $('openAll').classList.toggle('hidden', kc);
  $('openAll').textContent = ui.openAll ? 'すべて閉じる' : 'すべて開く';

  if (kc) {
    $('chips').replaceChildren(...FILTERS.map(([key, label, f]) =>
      chip(label, data.rows.filter(f).length, '', ui.filter === key, () => { ui.filter = key; renderList(); })));
    const f = FILTERS.find(([key]) => key === ui.filter)[2];
    const rows = data.rows.filter((r) => f(r) && matches(r, q));
    $('list').replaceChildren(el('div', { className: 'kt', role: 'table' }, headRow(), rows.map(rowEl)),
      rows.length ? null : emptyRow(q || ui.filter !== 'all' ? '見つかりません' : 'まだありません。タグを最初にタッチすると増えます'));
    return;
  }

  const groups = owners();
  $('chips').replaceChildren(...OWNER_FILTERS.map(([key, label, f]) =>
    chip(label, groups.filter(f).length, '人', ui.ownerFilter === key, () => { ui.ownerFilter = key; renderList(); })));
  const f = OWNER_FILTERS.find(([key]) => key === ui.ownerFilter)[2];
  const shown = groups.filter(f).map((g) => ({ ...g, hit: g.rows.filter((r) => matches(r, q)) })).filter((g) => g.hit.length);
  const noAccount = ui.ownerFilter === 'all' ? data.rows.filter((r) => !r.accountId && matches(r, q)) : [];
  const box = [];
  for (const g of shown) box.push(groupEl(g.id, g, q ? g.hit : g.rows, !!q));
  if (noAccount.length) box.push(groupEl('_none', null, noAccount, !!q));
  $('list').replaceChildren(...box, box.length ? null : emptyRow(q ? '見つかりません' : 'まだありません'));
}

function groupEl(id, g, rows, searching) {
  const open = searching || ui.openAll || ui.open.has(id);
  const head = g
    ? [el('span', { className: 'av av-sm av-text', textContent: (g.email || '?').charAt(0), ariaHidden: 'true' }),
      el('div', { className: 'g-t' },
        el('div', { className: 'g-mail', textContent: g.email }),
        el('div', { className: 'muted small' },
          'VRoid：' + (g.vroid ? g.vroid + '（連携済み）' : '連携なし') + '　・　',
          el('span', { className: g.verified ? 'ok' : 'err', textContent: g.verified ? 'メール確認済み' : 'メール未確認' }))),
      el('span', { className: 'muted small', textContent: `キーホルダー ${g.rows.length}個` })]
    : [el('div', { className: 'g-t' }, el('div', { className: 'g-mail', textContent: 'アカウントのないキーホルダー' }), el('div', { className: 'muted small', textContent: '持ち主待ちとURLだけ' })),
      el('span', { className: 'muted small', textContent: `${rows.length}個` })];
  const btn = el('button', { className: 'g-head', ariaExpanded: String(open), onclick: () => {
    if (ui.openAll) {
      // 「すべて開く」のあとで 1 つ閉じたときは、ほかを開いたままにする
      ui.openAll = false;
      for (const x of owners()) ui.open.add(x.id);
      ui.open.add('_none');
    }
    if (open) ui.open.delete(id); else ui.open.add(id);
    renderList();
  } }, ...head, el('span', { className: 'g-arrow', ariaHidden: 'true', textContent: open ? '▾' : '▸' }));
  return el('div', { className: 'group' }, btn, open ? el('div', { className: 'kt', role: 'table' }, rows.map(rowEl)) : null);
}

// ───────── 詳細 ─────────
function field(label, ...value) {
  return el('div', { className: 'f' }, el('div', { className: 'f-l', textContent: label }), el('div', { className: 'f-v' }, ...value));
}
const section = (title, ...children) => el('section', { className: 'card d-sec' }, el('h2', { textContent: title }), ...children);

function renderDetail(r) {
  const lt = lastTouch(r);
  const top = el('div', { className: 'd-nav' },
    el('a', { href: '#', textContent: '‹ 一覧に戻る' }),
    el('div', { className: 'grow' }),
    el('input', { className: 'input search', type: 'search', ariaLabel: 'ほかのタグを探す', placeholder: 'ほかのタグを探す（UID・番号）', onkeydown: (e) => {
      if (e.key !== 'Enter') return;
      const q = e.target.value.trim().toLowerCase();
      if (!q) return;
      const hits = data.rows.filter((x) => matches(x, q));
      if (hits.length === 1) { location.hash = detailHref(hits[0]); return; }
      $('q').value = q;
      location.hash = '';
    } }));

  const head = el('section', { className: 'card d-head' },
    r.kind === 'profile' ? avatar(r, 'lg') : null,
    el('div', { className: 'grow' },
      el('div', { className: 'd-title' }, el('h1', { textContent: r.number }), r.uid ? el('span', { className: 'uid muted', textContent: r.uid }) : null, kindChip(r),
        r.isDemo ? el('span', { className: 'demo-tag', textContent: 'DEMO' }) : null),
      r.kind === 'profile' ? el('div', {}, r.name || '（名前なし）', '　', el('span', { className: 'muted small', textContent: r.email })) : null,
      r.kind === 'url' ? el('div', {}, extLink(r.linkUrl)) : null,
      !r.kind ? el('div', { className: 'muted small', textContent: 'まだ持ち主がいません。次にタッチした人が持ち主になります。' }) : null),
    el('div', { className: 'd-stats' },
      el('div', {}, el('div', { className: 'muted small', textContent: '最後のタッチ' }), el('div', { className: 'stat', textContent: lt ? fmtShort(lt) : '—' })),
      r.kind === 'profile' ? el('div', {}, el('div', { className: 'muted small', textContent: 'AR' }), el('div', { className: 'stat' + (r.arUntil ? ' ar-on' : ''), textContent: r.arUntil ? arText(r.arUntil).replace(/まで$/, 'まで公開') : 'オフ' })) : null));

  const left = [];
  if (r.kind === 'profile') {
    left.push(section('プロフィール',
      field('名前', r.name || dash()),
      field('ひとこと', r.comment || dash()),
      field('リンク', r.links.length ? el('div', { className: 'links' }, r.links.map((l) => extLink(l.url, `${l.label}　${l.url}`))) : dash()),
      field('画像', r.thumbUrl ? el('a', { href: r.thumbUrl, target: '_blank', rel: 'noopener' }, el('img', { className: 'd-img', src: r.thumbUrl, alt: 'プロフィール画像' })) : dash())));
    const marker = (url, label) => el('figure', { className: 'mk' },
      url ? el('a', { href: url, target: '_blank', rel: 'noopener' }, el('img', { src: url, alt: '目印（' + label + '）' })) : el('div', { className: 'mk-none', textContent: 'なし' }),
      el('figcaption', { textContent: label }));
    left.push(section('AR',
      field('キャラ', r.character
        ? el('span', { className: 'chara-line' }, r.character.thumb ? el('img', { className: 'av av-sm', src: r.character.thumb, alt: '' }) : null, (r.character.name || 'キャラ') + '（VRoid Hub）')
        : el('span', { className: 'muted', textContent: r.vroid ? 'まだ選んでいません' : 'VRoid連携なし' })),
      field('公開', r.arUntil ? arText(r.arUntil) + '（持ち主が設定）' : 'オフ'),
      field('目印', el('div', { className: 'mks' }, marker(r.frontUrl, '表'), marker(r.backUrl, '裏')))));
  } else if (r.kind === 'url') {
    left.push(section('登録したURL', field('URL', extLink(r.linkUrl)), field('登録', fmtLong(r.registeredAt) || dash())));
  }
  left.push(section('タグ',
    field('タグのURL', el('code', { textContent: r.tagUrl })),
    r.kind === 'profile' ? field('登録', fmtLong(r.registeredAt) || dash()) : null,
    el('div', { className: 'btns' },
      el('button', { className: 'btn btn-ghost btn-small', textContent: 'タグのQRを出す', onclick: () => showQr(r.tagUrl) }),
      el('a', { className: 'btn btn-ghost btn-small', href: r.tagUrl, target: '_blank', rel: 'noopener', textContent: 'お客さんの画面を開く' })),
    r.kind ? el('p', { className: 'muted small', textContent: 'お客さんの画面を開くと、最後のタッチが今の時刻に変わります。' }) : null));

  const right = [section('タッチ',
    field('最後のタッチ', lt ? fmtLong(lt) : dash()),
    field(r.isDemo ? '作った日時' : '最初のタッチ', fmtLong(r.createdAt) || dash()))];
  if (r.accountId) {
    const others = data.rows.filter((x) => x.accountId === r.accountId && x.keychainId !== r.keychainId);
    right.push(section('持ち主のアカウント',
      field('メール', r.email),
      field('メール確認', el('span', { className: r.verified ? 'ok' : 'err', textContent: r.verified ? '済み' : 'まだ' })),
      field('VRoid連携', r.vroid || el('span', { className: 'muted', textContent: 'なし' })),
      el('div', { className: 'f-l others-l', textContent: 'この人のほかのキーホルダー' }),
      others.length
        ? others.map((x) => el('a', { className: 'other', href: detailHref(x) },
          el('span', {}, el('b', { textContent: x.number }), '　' + (x.character ? x.character.name : x.name || '')),
          el('span', { className: 'muted small', textContent: x.arUntil ? 'AR ' + arText(x.arUntil) : 'AR オフ' })))
        : el('p', { className: 'muted small', textContent: 'ありません' })));
  }

  const danger = el('section', { className: 'card danger' }, el('h2', { textContent: '取り消せない操作' }),
    el('div', { className: 'dz' },
      r.kind ? dangerBox(r, 'reset', '持ち主を外す', 'このキーホルダーのプロフィール・画像・キャラを消して、持ち主待ちに戻します。アカウントとほかのキーホルダーはそのままです。次にタッチした人が持ち主になります。', '持ち主を外す') : null,
      dangerBox(r, 'delete', 'キーホルダーを消す', 'この行を一覧から消します。プロフィール・画像・目印も消えます。アカウントとほかのキーホルダーはそのままです。同じタグをまたタッチすると、持ち主待ちとしてまた増えます。', '消す')));

  $('detailView').replaceChildren(top, head, el('div', { className: 'd-cols' }, el('div', { className: 'd-col' }, left), el('div', { className: 'd-col' }, right)), danger);
}

function dangerBox(r, action, title, text, label) {
  const id = 'c-' + action;
  const input = el('input', { className: 'input', id, placeholder: r.number, autocomplete: 'off', spellcheck: false });
  const btn = el('button', { className: 'btn btn-danger btn-small', textContent: label, disabled: true });
  input.oninput = () => { btn.disabled = input.value.trim().toUpperCase() !== r.number; };
  btn.onclick = () => busy(btn, async () => {
    await call(action, { keychainId: r.keychainId, confirm: input.value.trim() });
    if (action === 'delete') location.hash = '';
    await load();
    setMsg(action === 'delete' ? `${r.number} を消しました。` : `${r.number} の持ち主を外しました。`);
  });
  return el('div', { className: 'dz-box' },
    el('div', { className: 'dz-t', textContent: title }),
    el('p', { className: 'muted small', textContent: text }),
    el('label', { htmlFor: id, className: 'small', textContent: `確かめるため、番号 ${r.number} を入れてください` }),
    el('div', { className: 'dz-row' }, input, btn));
}

// ───────── タグにまとめて書き込む（Web NFC。Android の Chrome だけ） ─────────
// タグを読むと UID（serialNumber）がわかるので、そのタグ専用の URL（/t/<UID>）を書く。UID ミラーを使わない方法
const nfc = { reader: null, abort: null, busy: false, written: [] };
const hasNfc = () => 'NDEFReader' in window;
/** "04:a1:b2:…" → "04A1B2…"（NTAG213 は 7 バイト = 16 進 14 桁） */
const serialToUid = (s) => String(s || '').replace(/[^0-9a-f]/gi, '').toUpperCase();
const tagUrlFor = (uid) => data.appUrl.replace(/\/?$/, '/') + 't/' + uid;
function wrStatus(text, tone = '') { $('wrStatus').textContent = text; $('wrStatus').className = 'wr-status' + (tone ? ' wr-' + tone : ''); }
function urlInMessage(message) {
  const dec = new TextDecoder();
  for (const r of (message && message.records) || []) {
    if (r.recordType === 'url' || r.recordType === 'absolute-url') { try { return dec.decode(r.data); } catch (e) { /* 読めない */ } }
  }
  return '';
}
function renderWritten() {
  $('wrCount').textContent = nfc.written.length ? `${nfc.written.length}枚` : '';
  $('wrList').replaceChildren(nfc.written.length
    ? el('ol', { className: 'wr-list', reversed: true }, nfc.written.slice().reverse().map((w) =>
      el('li', {}, el('span', { className: 'uid', textContent: w.uid }), el('span', { className: 'muted small', textContent: hm(w.at) + (w.already ? '　前から書き込み済み' : '') }))))
    : emptyRow('まだありません'));
}
async function startWriting() {
  if (!hasNfc()) return;
  stopWriting();
  nfc.abort = new AbortController();
  nfc.reader = new NDEFReader();
  try {
    await nfc.reader.scan({ signal: nfc.abort.signal });
  } catch (e) {
    stopWriting();
    return wrStatus(e.name === 'NotAllowedError' ? 'NFC の使用が許可されませんでした。サイトの設定で NFC を許可してください。' : 'NFC を使えません。スマホの設定で NFC がオンか確かめてください。', 'ng');
  }
  $('wrStart').classList.add('hidden');
  $('wrStop').classList.remove('hidden');
  wrStatus('タグをスマホの背面に当ててください');
  nfc.reader.onreadingerror = () => { if (!nfc.busy) wrStatus('タグを読めませんでした。もう一度ゆっくり当ててください。', 'ng'); };
  nfc.reader.onreading = async (ev) => {
    if (nfc.busy) return;
    const uid = serialToUid(ev.serialNumber);
    if (!/^[0-9A-F]{14}$/.test(uid) || /^0+$/.test(uid)) return wrStatus('このタグは使えません（NTAG213 ではないようです）。', 'ng');
    const last = nfc.written[nfc.written.length - 1];
    if (last && last.uid === uid && Date.now() - last.at < 5000) return; // 書いた直後の読み直しは無視
    const url = tagUrlFor(uid);
    if (urlInMessage(ev.message) === url) {
      if (!nfc.written.some((w) => w.uid === uid)) { nfc.written.push({ uid, at: new Date(), already: true }); renderWritten(); }
      return wrStatus(`${uid} は書き込み済みです。次のタグを当ててください。`, 'ok');
    }
    nfc.busy = true;
    wrStatus('書き込み中です。タグを動かさないでください…');
    try {
      await nfc.reader.write({ records: [{ recordType: 'url', data: url }] }, { overwrite: true, signal: nfc.abort.signal });
      nfc.written.push({ uid, at: new Date(), already: false });
      renderWritten();
      if (navigator.vibrate) navigator.vibrate(150);
      wrStatus(`${uid} に書き込みました。次のタグを当ててください。`, 'ok');
    } catch (e) {
      if (e.name !== 'AbortError') wrStatus('書き込めませんでした。タグを当て直してください（ロック済みのタグには書けません）。', 'ng');
    } finally {
      nfc.busy = false;
    }
  };
}
function stopWriting() {
  if (nfc.abort) nfc.abort.abort();
  nfc.abort = null;
  nfc.reader = null;
  nfc.busy = false;
  $('wrStart').classList.remove('hidden');
  $('wrStop').classList.add('hidden');
}
$('wrStart').onclick = () => { startWriting(); };
$('wrStop').onclick = () => { stopWriting(); wrStatus('止めました。'); };

// ───────── 画面の切り替え（#k=… が詳細、#write が書き込み、それ以外が一覧） ─────────
let lastHash = null;
function route() {
  if (!data) return;
  const m = location.hash.match(/^#k=([a-z0-9]+)$/);
  const r = m && findRow(m[1]);
  const writing = location.hash === '#write';
  $('listView').classList.toggle('hidden', !!m || writing);
  $('detailView').classList.toggle('hidden', !m);
  $('writeView').classList.toggle('hidden', !writing);
  if (!writing && nfc.reader) { stopWriting(); wrStatus('止めました。'); }
  if (writing) {
    $('wrNoNfc').classList.toggle('hidden', hasNfc());
    $('wrStart').disabled = !hasNfc();
    renderWritten();
  } else if (m) {
    if (r) renderDetail(r);
    else $('detailView').replaceChildren(el('section', { className: 'card' }, el('p', { textContent: 'このキーホルダーは見つかりません。' }), el('a', { href: '#', textContent: '‹ 一覧に戻る' })));
  } else {
    renderList();
  }
  if (lastHash !== location.hash) { window.scrollTo(0, 0); lastHash = location.hash; }
}
addEventListener('hashchange', () => { if (lastHash !== null && lastHash !== location.hash) setMsg(''); route(); });

$('tabKc').onclick = () => { ui.view = 'kc'; renderList(); };
$('tabOwner').onclick = () => { ui.view = 'owner'; renderList(); };
$('openAll').onclick = () => { ui.openAll = !ui.openAll; ui.open.clear(); renderList(); };
$('demo').onclick = () => busy($('demo'), async () => {
  if (!confirm('デモ用のキーホルダーを1つ作りますか？（標準マーカー入り）')) return;
  const r = await call('demo');
  await load();
  showQr(r.made.tagUrl);
});
$('openTag').onclick = () => $('tagDialog').showModal();
$('copyTemplate').onclick = async () => {
  try { await navigator.clipboard.writeText($('tagTemplate').textContent); $('copyTemplate').textContent = 'コピーしました'; } catch (e) { setError(e); }
  setTimeout(() => { $('copyTemplate').textContent = 'コピー'; }, 1500);
};
$('reload').onclick = () => busy($('reload'), load);
$('q').oninput = () => data && renderList();
load();
