// キーホルダー（タグ）。NTAG213 の UID ミラーで、全タグに同じ URL（/t/00000000000000）を書き、読まれるたびに UID が入る。
// 知らない UID は最初にタッチした人が登録をはじめたときに作り、その人が「URL だけ」か「プロフィール・AR」として登録する。
// 間違った人が登録したときは、管理画面で持ち主を外す（未登録に戻す）
import { AppError, randomId, sha256, safeLink, decodeDataUrl, cleanText, iso } from './lib.js';
import { requireAccount, sessionAccount } from './auth.js';
import { listCharacters, findOwnCharacter, modelDownloadUrl } from './vroid.js';

// ▼▼▼ 設定 ▼▼▼
const LINK_MAX = 500;          // URL の最大文字数
const NAME_MAX = 30;
const COMMENT_MAX = 40;
const LINKS_MAX = 5;           // プロフィールのリンクの数
const CLAIM_MIN = 30;          // 登録をはじめてから終えるまでの時間（分）
const IMAGE_MAX_BYTES = 2_500_000;
export const AR_CHOICES = { 30: 30, 60: 60, '12h': 720 };   // 分。ほかに today（今日いっぱい・日本時間）。画面は 12h だけを使う
export const LINK_LABELS = ['X', 'Instagram', 'TikTok', 'YouTube', 'BOOTH', 'pixiv', 'VRChat', 'Webサイト', 'リンク'];
// ▲▲▲ 設定 ▲▲▲

export const appUrl = (env) => env.APP_URL.replace(/\/?$/, '/');
export const TAG_PLACEHOLDER = '00000000000000';
/** タグの UID（16 進 14 桁。小文字にそろえて keychain_id にする）。全部 0 はミラーが効いていない */
export const isUid = (k) => /^[0-9a-f]{14}$/.test(String(k || '')) && String(k) !== TAG_PLACEHOLDER;
export const uidText = (k) => (isUid(k) ? String(k).toUpperCase() : '');
export const tagTemplateUrl = (env) => appUrl(env) + 't/' + TAG_PLACEHOLDER;
export const tagUrl = (env, id) => (isUid(id) ? appUrl(env) + 't/' + uidText(id) : appUrl(env) + '?k=' + id);
export const numberText = (n, demo) => (demo ? 'DEMO-' : 'K-') + String(n).padStart(4, '0');
const validId = (k) => /^[a-z0-9]{6,20}$/.test(String(k || ''));

export async function findKeychain(env, k) {
  if (!validId(k)) return null;
  return env.DB.prepare('SELECT * FROM keychains WHERE keychain_id = ?').bind(String(k)).first();
}

/** はじめての UID のキーホルダーをつくる（番号は通し番号。すでにあればそのまま） */
async function createForUid(env, k) {
  const now = Date.now();
  for (let i = 0; i < 3; i++) {
    try {
      await env.DB.prepare(
        'INSERT INTO keychains (keychain_id, number, created_at, updated_at) ' +
        'SELECT ?, COALESCE(MAX(number), 0) + 1, ?, ? FROM keychains WHERE true ON CONFLICT(keychain_id) DO NOTHING',
      ).bind(k, now, now).run();
      break;
    } catch (e) {
      if (i === 2) throw e; // 番号がぶつかったときだけ、もう一度
    }
  }
  return findKeychain(env, k);
}

/** ログイン中の人が持ち主のキーホルダー（違えば例外） */
async function ownKeychain(ctx, k) {
  const account = await requireAccount(ctx);
  const kc = await findKeychain(ctx.env, k);
  if (!kc || kc.kind !== 'profile' || kc.account_id !== account.account_id) throw new AppError('このキーホルダーの持ち主ではありません', 'forbidden');
  return { account, kc };
}

const parseLinks = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };
const arOn = (kc, now = Date.now()) => kc.kind === 'profile' && !!kc.character_id && !!kc.has_front && kc.ar_until > now;
const imageUrl = (kc, side) => '/api/image?k=' + kc.keychain_id + '&side=' + side + '&v=' + (side === 'thumb' ? kc.updated_at : kc.marker_ver);

function publicProfile(kc) {
  let license = null;
  try { license = kc.license ? JSON.parse(kc.license) : null; } catch (e) { /* なし */ }
  return {
    keychainId: kc.keychain_id,
    name: kc.name,
    comment: kc.comment,
    links: parseLinks(kc.links),
    thumbUrl: kc.has_thumb ? imageUrl(kc, 'thumb') : '',
    character: kc.character_id ? { id: kc.character_id, name: kc.character_name, thumb: kc.character_thumb, license } : null,
  };
}

function ownerView(kc, account) {
  return {
    ...publicProfile(kc),
    number: numberText(kc.number, kc.is_demo),
    hasFront: !!kc.has_front,
    hasBack: !!kc.has_back,
    markerUrls: { front: kc.has_front ? imageUrl(kc, 'front') : '', back: kc.has_back ? imageUrl(kc, 'back') : '' },
    isDemo: !!kc.is_demo,
    arUntil: iso(kc.ar_until > Date.now() ? kc.ar_until : 0),
    arReady: !!kc.character_id && !!kc.has_front,
    vroidLinked: !!account.refresh_token,
    vroidName: account.vroid_name,
  };
}

// ───────────── 発行（管理画面から） ─────────────

/** デモ用など、タグの UID を使わないキーホルダーを n 個つくる。demo なら標準マーカー（表・裏）を先に入れておく */
export async function issueKeychains(env, n, { demo = false, origin = '' } = {}) {
  n = Math.max(1, Math.min(200, Number(n) || 1));
  const { last } = await env.DB.prepare('SELECT COALESCE(MAX(number), 0) AS last FROM keychains').first();
  const now = Date.now();
  const made = [];
  const stmts = [];
  for (let i = 0; i < n; i++) {
    const id = randomId(10).toLowerCase();
    made.push({ keychainId: id, number: last + 1 + i });
    stmts.push(env.DB.prepare('INSERT INTO keychains (keychain_id, number, is_demo, has_front, has_back, marker_ver, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(id, last + 1 + i, demo ? 1 : 0, demo ? 1 : 0, demo ? 1 : 0, demo ? 1 : 0, now, now));
  }
  if (demo) {
    for (const side of ['front', 'back']) {
      const res = await env.ASSETS.fetch(new Request(origin + '/markers/demo-' + side + '.png'));
      if (!res.ok) throw new AppError('標準マーカーの画像が見つかりません');
      const bytes = new Uint8Array(await res.arrayBuffer());
      for (const m of made) await env.IMAGES.put(`kc/${m.keychainId}/${side}`, bytes, { httpMetadata: { contentType: 'image/png' } });
    }
  }
  await env.DB.batch(stmts);
  return made.map((m) => ({ ...m, numberText: numberText(m.number, demo), tagUrl: tagUrl(env, m.keychainId) }));
}

/** 持ち主を外して、発行したばかりの状態に戻す（番号・タグの URL はそのまま。アカウントとその人のほかのキーホルダーは残る） */
export async function resetKeychain(env, k) {
  const kc = await findKeychain(env, k);
  if (!kc) throw new AppError('見つかりません');
  const sides = kc.is_demo ? ['thumb'] : ['thumb', 'front', 'back'];
  await env.IMAGES.delete(sides.map((s) => `kc/${kc.keychain_id}/${s}`));
  await env.DB.prepare(
    "UPDATE keychains SET kind = '', account_id = NULL, link_url = '', name = '', comment = '', links = '[]', has_thumb = 0, " +
    "has_front = ?, has_back = ?, marker_ver = marker_ver + 1, character_id = '', character_name = '', character_thumb = '', license = '', " +
    'ar_until = 0, registered_at = 0, updated_at = ? WHERE keychain_id = ?',
  ).bind(kc.is_demo ? 1 : 0, kc.is_demo ? 1 : 0, Date.now(), kc.keychain_id).run();
}

/**
 * キーホルダーを消す（D1 の行と登録途中の受付、R2 の画像 thumb・front・back を消す。アカウントとその人のほかのキーホルダーは残る）。
 * 同じタグをまたタッチすると、未登録としてまた作られる（番号はそのときの通し番号）
 */
export async function deleteKeychain(env, k) {
  const kc = await findKeychain(env, k);
  if (!kc) throw new AppError('見つかりません');
  await env.IMAGES.delete(['thumb', 'front', 'back'].map((s) => `kc/${kc.keychain_id}/${s}`));
  await env.DB.batch([
    env.DB.prepare('DELETE FROM claims WHERE keychain_id = ?').bind(kc.keychain_id),
    env.DB.prepare('DELETE FROM keychains WHERE keychain_id = ?').bind(kc.keychain_id),
  ]);
}

// ───────────── タッチしたページ ─────────────

/**
 * タッチしたページが最初に呼ぶ。state:
 *   unknown（ない）/ unregistered（未登録）/ url（URL だけ。setup のときだけ来る）/ profile（他の人）/ own（持ち主）
 */
export async function tag(d, ctx) {
  const { env } = ctx;
  const kc = await findKeychain(env, d.k);
  const account = await sessionAccount(env, ctx.request);
  const base = { status: 'ok', loggedIn: !!account, email: account ? account.email : '' };
  if (!kc) return isUid(d.k) ? { ...base, state: 'unregistered' } : { status: 'ok', state: 'unknown' };
  if (!kc.kind) return { ...base, state: 'unregistered' };
  if (kc.kind === 'url') return { ...base, state: 'url', linkUrl: kc.link_url };
  if (account && account.account_id === kc.account_id) {
    const others = await env.DB.prepare("SELECT COUNT(*) AS n FROM keychains WHERE account_id = ? AND kind = 'profile'").bind(account.account_id).first();
    return { ...base, state: 'own', keychain: ownerView(kc, account), keychainCount: others.n };
  }
  if (!d.setup) await countTap(env, kc.keychain_id);
  return {
    ...base,
    state: 'profile',
    ready: !!kc.name,
    profile: publicProfile(kc),
    ar: arOn(kc) ? { until: iso(kc.ar_until) } : null,
  };
}

export async function countTap(env, k) {
  await env.DB.prepare('UPDATE keychains SET taps = taps + 1, last_tap_at = ? WHERE keychain_id = ?').bind(Date.now(), k).run();
}

// ───────────── 登録をはじめる ─────────────

/** 未登録のキーホルダーの登録をはじめる。30 分だけ使える claimToken を返す（コードはいらない。最初にタッチした人が持ち主） */
export async function claim(d, ctx) {
  const { env } = ctx;
  let kc = await findKeychain(env, d.k);
  if (!kc && isUid(d.k)) kc = await createForUid(env, String(d.k));
  if (!kc) throw new AppError('このキーホルダーは見つかりません');
  if (kc.kind) throw new AppError('このキーホルダーは登録済みです。持ち主の方はログインしてください', 'registered');
  const now = Date.now();
  const token = randomId(32);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM claims WHERE expires_at < ?').bind(now),
    env.DB.prepare('INSERT INTO claims (token_hash, keychain_id, expires_at) VALUES (?, ?, ?)').bind(await sha256(token), kc.keychain_id, now + CLAIM_MIN * 60000),
  ]);
  return { status: 'ok', claimToken: token };
}

async function claimedKeychain(env, token) {
  token = String(token || '');
  const row = /^[A-Za-z0-9]{32}$/.test(token)
    ? await env.DB.prepare('SELECT keychain_id FROM claims WHERE token_hash = ? AND expires_at >= ?').bind(await sha256(token), Date.now()).first()
    : null;
  if (!row) throw new AppError('時間が過ぎました。もう一度キーホルダーにタッチしてください', 'claim');
  const kc = await findKeychain(env, row.keychain_id);
  if (!kc || kc.kind) throw new AppError('このキーホルダーは登録済みです', 'registered');
  return kc;
}

/** URL だけつなぐ（あとから変えるときは、管理画面で持ち主を外してから） */
export async function claimUrl(d, ctx) {
  const { env } = ctx;
  const kc = await claimedKeychain(env, d.claimToken);
  const url = safeLink(d.url, LINK_MAX);
  if (!url) throw new AppError('http:// か https:// で始まる URL を入れてください', 'url');
  const now = Date.now();
  const [res] = await env.DB.batch([
    env.DB.prepare("UPDATE keychains SET kind = 'url', link_url = ?, registered_at = ?, updated_at = ? WHERE keychain_id = ? AND kind = ''")
      .bind(url, now, now, kc.keychain_id),
    env.DB.prepare('DELETE FROM claims WHERE token_hash = ?').bind(await sha256(String(d.claimToken))),
  ]);
  if (!res.meta.changes) throw new AppError('このキーホルダーは登録済みです', 'registered');
  return { status: 'ok', linkUrl: url };
}

/**
 * ログイン中のアカウントにつなぐ（プロフィール・AR）。
 * copyFrom があれば、そのキーホルダーと同じ名前・ひとこと・リンク・画像・キャラにする（ARの目印は撮る）
 */
export async function claimAttach(d, ctx) {
  const { env } = ctx;
  const account = await requireAccount(ctx);
  const kc = await claimedKeychain(env, d.claimToken);
  const now = Date.now();
  let src = null;
  if (d.copyFrom) {
    src = await findKeychain(env, d.copyFrom);
    if (!src || src.account_id !== account.account_id || src.kind !== 'profile') throw new AppError('コピー元が見つかりません');
  }
  const links = src ? src.links : '[]';
  const res = await env.DB.prepare(
    "UPDATE keychains SET kind = 'profile', account_id = ?, link_url = '', name = ?, comment = ?, links = ?, " +
    'character_id = ?, character_name = ?, character_thumb = ?, license = ?, registered_at = ?, updated_at = ? ' +
    "WHERE keychain_id = ? AND kind = ''",
  ).bind(
    account.account_id, src ? src.name : '', src ? src.comment : '', links,
    src ? src.character_id : '', src ? src.character_name : '', src ? src.character_thumb : '', src ? src.license : '',
    now, now, kc.keychain_id,
  ).run();
  if (!res.meta.changes) throw new AppError('このキーホルダーは登録済みです', 'registered');
  if (src && src.has_thumb) {
    const obj = await env.IMAGES.get(`kc/${src.keychain_id}/thumb`);
    if (obj) {
      await env.IMAGES.put(`kc/${kc.keychain_id}/thumb`, await obj.arrayBuffer(), { httpMetadata: obj.httpMetadata });
      await env.DB.prepare('UPDATE keychains SET has_thumb = 1 WHERE keychain_id = ?').bind(kc.keychain_id).run();
    }
  }
  await env.DB.prepare('DELETE FROM claims WHERE token_hash = ?').bind(await sha256(String(d.claimToken))).run();
  const fresh = await findKeychain(env, kc.keychain_id);
  return { status: 'ok', keychain: ownerView(fresh, account) };
}

// ───────────── 持ち主の操作 ─────────────

/** 自分のキーホルダーの一覧 */
export async function mine(d, ctx) {
  const account = await requireAccount(ctx);
  const { results } = await ctx.env.DB.prepare("SELECT * FROM keychains WHERE account_id = ? AND kind = 'profile' ORDER BY registered_at").bind(account.account_id).all();
  return {
    status: 'ok',
    email: account.email,
    vroidLinked: !!account.refresh_token,
    vroidName: account.vroid_name,
    keychains: results.map((kc) => ({ ...ownerView(kc, account), arOn: arOn(kc) })),
  };
}

export async function ownKeychainView(d, ctx) {
  const { account, kc } = await ownKeychain(ctx, d.k);
  return { status: 'ok', keychain: ownerView(kc, account) };
}

function cleanLinks(list) {
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const l of list.slice(0, LINKS_MAX)) {
    const url = safeLink(l && l.url, LINK_MAX);
    if (!url) {
      if (l && String(l.url || '').trim()) throw new AppError('リンクは http:// か https:// で始まる URL にしてください', 'links');
      continue;
    }
    out.push({ label: LINK_LABELS.includes(l.label) ? l.label : 'リンク', url });
  }
  return out;
}

export async function profileSave(d, ctx) {
  const { account, kc } = await ownKeychain(ctx, d.k);
  const name = cleanText(d.name, NAME_MAX);
  if (!name) throw new AppError('名前を入れてください', 'name');
  const links = cleanLinks(d.links);
  await ctx.env.DB.prepare('UPDATE keychains SET name = ?, comment = ?, links = ?, updated_at = ? WHERE keychain_id = ?')
    .bind(name, cleanText(d.comment, COMMENT_MAX), JSON.stringify(links), Date.now(), kc.keychain_id).run();
  return { status: 'ok', keychain: ownerView(await findKeychain(ctx.env, kc.keychain_id), account) };
}

async function putImage(env, k, side, dataUrl) {
  const img = decodeDataUrl(dataUrl);
  if (!img || !/^image\/(jpeg|png|webp)$/.test(img.type)) throw new AppError('画像が読めませんでした');
  if (img.bytes.length > IMAGE_MAX_BYTES) throw new AppError('画像が大きすぎます');
  await env.IMAGES.put(`kc/${k}/${side}`, img.bytes, { httpMetadata: { contentType: img.type } });
}

/** プロフィール画像（正方形。ブラウザで切り抜いてから送る） */
export async function thumbSave(d, ctx) {
  const { account, kc } = await ownKeychain(ctx, d.k);
  await putImage(ctx.env, kc.keychain_id, 'thumb', d.image);
  await ctx.env.DB.prepare('UPDATE keychains SET has_thumb = 1, updated_at = ? WHERE keychain_id = ?').bind(Date.now(), kc.keychain_id).run();
  return { status: 'ok', keychain: ownerView(await findKeychain(ctx.env, kc.keychain_id), account) };
}

/** ARの目印（持ち主が撮って、まっすぐに直した表・裏） */
export async function markerSave(d, ctx) {
  const { account, kc } = await ownKeychain(ctx, d.k);
  const side = d.side === 'back' ? 'back' : 'front';
  await putImage(ctx.env, kc.keychain_id, side, d.image);
  await ctx.env.DB.prepare(`UPDATE keychains SET has_${side} = 1, marker_ver = marker_ver + 1, updated_at = ? WHERE keychain_id = ?`).bind(Date.now(), kc.keychain_id).run();
  return { status: 'ok', keychain: ownerView(await findKeychain(ctx.env, kc.keychain_id), account) };
}

export async function characters(d, ctx) {
  const account = await requireAccount(ctx);
  if (!account.refresh_token) throw new AppError('VRoid Hub と連携してください', 'vroid');
  return { status: 'ok', ...(await listCharacters(ctx.env, account.account_id, d.maxId)) };
}

/** キャラを選ぶ画面の 3D プレビュー用（自分のキャラなので通常のライセンス） */
export async function previewModel(d, ctx) {
  const account = await requireAccount(ctx);
  const id = String(d.characterId || '');
  if (!/^\d{1,30}$/.test(id)) throw new AppError('キャラが選ばれていません');
  return { status: 'ok', url: await modelDownloadUrl(ctx.env, account.account_id, id, true) };
}

export async function setCharacter(d, ctx) {
  const { account, kc } = await ownKeychain(ctx, d.k);
  const id = String(d.characterId || '');
  if (!id) {
    await ctx.env.DB.prepare("UPDATE keychains SET character_id = '', character_name = '', character_thumb = '', license = '', ar_until = 0, updated_at = ? WHERE keychain_id = ?")
      .bind(Date.now(), kc.keychain_id).run();
  } else {
    const found = await findOwnCharacter(ctx.env, account.account_id, id);
    if (!found) throw new AppError('このキャラは選べません');
    await ctx.env.DB.prepare('UPDATE keychains SET character_id = ?, character_name = ?, character_thumb = ?, license = ?, updated_at = ? WHERE keychain_id = ?')
      .bind(found.id, found.name, found.thumb, JSON.stringify(found.license || {}), Date.now(), kc.keychain_id).run();
  }
  return { status: 'ok', keychain: ownerView(await findKeychain(ctx.env, kc.keychain_id), account) };
}

/** 今日（日本時間）の終わり */
function endOfTodayJst(now) {
  const day = 86400000;
  const jst = 9 * 3600000;
  return Math.floor((now + jst) / day) * day + day - jst;
}

/** ARを見せる：mode = 12h / 30 / 60 / today / off */
export async function arSet(d, ctx) {
  const { account, kc } = await ownKeychain(ctx, d.k);
  const now = Date.now();
  let until = 0;
  const mode = String(d.mode || '');
  if (mode !== 'off') {
    if (!kc.character_id || !kc.has_front) throw new AppError('先にARの目印とキャラを登録してください', 'notready');
    if (mode === 'today') until = endOfTodayJst(now);
    else if (Object.prototype.hasOwnProperty.call(AR_CHOICES, mode)) until = now + AR_CHOICES[mode] * 60000;
    else throw new AppError('時間を選んでください');
  }
  await ctx.env.DB.prepare('UPDATE keychains SET ar_until = ?, updated_at = ? WHERE keychain_id = ?').bind(until, now, kc.keychain_id).run();
  return { status: 'ok', keychain: ownerView(await findKeychain(ctx.env, kc.keychain_id), account) };
}

// ───────────── AR（見てよい人だけ） ─────────────

/** 持ち主か、ARがオンの間の人だけ。own は持ち主かどうか */
async function arAccess(ctx, k) {
  const kc = await findKeychain(ctx.env, k);
  if (!kc || kc.kind !== 'profile') throw new AppError('見つかりません', 'forbidden');
  const account = await sessionAccount(ctx.env, ctx.request);
  const own = !!account && account.account_id === kc.account_id;
  if (!own && !arOn(kc)) throw new AppError('いまはARお休み中です', 'forbidden');
  return { kc, own };
}

export async function modelUrl(d, ctx) {
  const { kc, own } = await arAccess(ctx, d.k);
  if (!kc.character_id) throw new AppError('キャラがまだ選ばれていません', 'nochara');
  const url = await modelDownloadUrl(ctx.env, kc.account_id, kc.character_id, own);
  return { status: 'ok', url, multiplay: !own };
}

export async function markerImages(d, ctx) {
  const { kc } = await arAccess(ctx, d.k);
  if (!kc.has_front) throw new AppError('ARの目印がまだ登録されていません', 'nomarker');
  const images = [{ side: 'front', url: imageUrl(kc, 'front') }];
  if (kc.has_back) images.push({ side: 'back', url: imageUrl(kc, 'back') });
  let license = null;
  try { license = kc.license ? JSON.parse(kc.license) : null; } catch (e) { /* なし */ }
  return { status: 'ok', images, markerKey: kc.keychain_id + '-' + kc.marker_ver, character: { name: kc.character_name, license } };
}

/** GET /api/image?k=&side=thumb|front|back */
export async function imageEntry(request, env, url) {
  const k = url.searchParams.get('k') || '';
  const side = url.searchParams.get('side') || '';
  if (!['thumb', 'front', 'back'].includes(side)) return new Response('見つかりません', { status: 404 });
  const ctx = { request, env, cookies: [] };
  try {
    if (side === 'thumb') {
      const kc = await findKeychain(env, k);
      if (!kc || kc.kind !== 'profile' || !kc.has_thumb) throw new AppError('見つかりません');
    } else {
      await arAccess(ctx, k);
    }
  } catch (e) {
    return new Response(e instanceof AppError ? e.message : 'エラー', { status: 403 });
  }
  return imageResponse(env, k, side, side === 'thumb' ? 'public, max-age=300' : 'private, max-age=300');
}

export async function imageResponse(env, k, side, cache = 'private, max-age=300') {
  const obj = await env.IMAGES.get(`kc/${k}/${side}`);
  if (!obj) return new Response('見つかりません', { status: 404 });
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata && obj.httpMetadata.contentType || 'image/png',
      'Cache-Control': cache,
      'X-Content-Type-Options': 'nosniff',
    },
  });
}
