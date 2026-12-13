// タッチして開くページ：自分の・承認された → 3Dプレビュー、他の人の → 持ち主に確認
import { api, DEMO } from './api.js';
import { CONFIG } from './config.js';
import { loadVrm, preview } from './vrm.js';
import { renderLicense } from './license.js';

const $ = (id) => document.getElementById(id);
const params = new URLSearchParams(location.search);
const u = params.get('u') || (DEMO ? 'demo' : '');
const k = params.get('k') || '';
const sections = ['loading', 'unknown', 'waiting', 'denied', 'busy', 'error', 'show'];
const show = (name) => sections.forEach((s) => $('s-' + s).classList.toggle('hidden', s !== name));

if (DEMO) {
  $('demoNote').classList.remove('hidden');
  const other = params.get('as') === 'other';
  const link = $('asOtherLink');
  const p = new URLSearchParams(location.search);
  other ? p.delete('as') : p.set('as', 'other');
  link.textContent = other ? '自分として見る' : '他の人として見る';
  link.href = '?' + p.toString();
}

let pollTimer = null;
let shown = false;

async function check(again = false) {
  if (!u) { show('unknown'); return; }
  try {
    const r = await api.view(u, again, k);
    showLink(r.link);
    handle(r);
  } catch (e) {
    $('errMsg').textContent = e.message;
    show('error');
  }
}

// お客さんが付けたリンク。http / https だけ、文字のまま出す（承認と関係なく出す）
function showLink(link) {
  let ok = false;
  try { ok = !!link && ['http:', 'https:'].includes(new URL(link).protocol); } catch (e) { ok = false; }
  $('linkCard').classList.toggle('hidden', !ok);
  if (!ok) return;
  $('linkA').href = link;
  $('linkA').textContent = link;
}

function handle(r) {
  clearTimeout(pollTimer);
  switch (r.state) {
    case 'own':
    case 'approved':
      return showCharacter(r);
    case 'waiting':
      show('waiting');
      pollTimer = setTimeout(() => check(), CONFIG.POLL_SEC * 1000);
      return;
    case 'denied':
      $('deniedMsg').textContent = '持ち主が今回は見せませんでした。';
      return show('denied');
    case 'expired':
      $('deniedMsg').textContent = '時間内に返事がありませんでした。';
      return show('denied');
    case 'busy':
      return show('busy');
    default:
      return show('unknown');
  }
}

async function showCharacter(r) {
  show('show');
  if (shown) return;
  shown = true;
  const a = r.avatar || {};
  $('avatarName').textContent = a.name || 'キャラ';
  if (a.thumb) $('avatarThumb').src = a.thumb; else $('avatarThumb').classList.add('hidden');
  $('showSub').textContent = r.state === 'own'
    ? '自分のキャラです'
    : 'あと' + Math.max(1, Math.round((new Date(r.expiresAt) - Date.now()) / 3600000)) + '時間見られます';
  $('arBtn').href = 'ar.html?' + params.toString();
  if (!renderLicense($('licenseTable'), a.license)) $('license').classList.add('hidden');
  try {
    const url = await api.modelUrl(u);
    const vrm = await loadVrm(url, (p) => { $('stageProgress').textContent = 'モデルを読み込み中… ' + Math.round(p * 100) + '%'; });
    $('stageLoading').classList.add('hidden');
    const view = preview($('stage'), vrm);
    $('rotL').onclick = () => view.rotate(Math.PI / 4);
    $('rotR').onclick = () => view.rotate(-Math.PI / 4);
  } catch (e) {
    $('stageProgress').textContent = e.message;
  }
}

$('askAgain').onclick = () => { show('loading'); check(true); };
check();
