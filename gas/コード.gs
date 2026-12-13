/**
 * プリントキーホルダーAR — サーバー（Google Apps Script）
 *
 * やること
 *   - VRoid Hub とのログイン（OAuth 2.0 + PKCE）。client_secret が要るのでブラウザではなくここで行う
 *   - 持ち主のアバター（VRoid Hub のキャラ）を記録する
 *   - キーホルダーにタッチした人の「見たい」を持ち主に回し、承認されたら VRM の一時URLを渡す
 *       自分 … 通常のダウンロードライセンス（POST /api/download_licenses）
 *       他の人 … マルチプレイ用ライセンス（POST /api/download_licenses/multiplay）※持ち主の承認ごとに発行
 *   - AR のマーカーにするキーホルダー画像（表・裏）を受付フォームの GAS から受け取って保存する
 *
 * Script Properties（gas/README.md 参照）
 *   VROID_CLIENT_ID / VROID_CLIENT_SECRET … VRoid Hub の連携アプリケーションの値（公開しない）
 *   APP_URL      … Web アプリの URL（例 https://fukuda-a-hu.github.io/keychain-ar/）。末尾 / あり
 *   REDIRECT_URI … VRoid Hub に登録したリダイレクトURI。空ならこのウェブアプリの /exec URL
 *   LINK_SECRET  … 受付フォームの GAS と共有する合言葉（keychain 登録用）
 *   DATA_SHEET_ID / IMAGE_FOLDER_ID … 空なら自動で作って保存する
 */

// ▼▼▼ 設定 ▼▼▼
const HUB = 'https://hub.vroid.com';
const API_VERSION = '11';
const SCOPE = 'default';
const REQUEST_WAIT_MIN = 5;      // 「見たい」に持ち主が答えられる時間（分）
const VIEW_HOURS = 24;           // 承認されたあと見られる時間（時間）
const MAX_PENDING_PER_OWNER = 5; // 持ち主ごとの未回答の「見たい」の上限
const SESSION_DAYS = 30;         // ログインが続く日数
const LINK_MAX = 500;            // お客さんが付けるリンクの最大文字数
// ▲▲▲ 設定 ▲▲▲

const HEADERS = {
  users: ['userId', 'vroidUserId', 'name', 'iconUrl', 'characterId', 'characterName', 'characterThumb', 'license', 'createdAt', 'updatedAt'],
  sessions: ['sid', 'userId', 'createdAt'],
  keychains: ['keychainId', 'userId', 'receiptNo', 'frontFileId', 'backFileId', 'createdAt', 'linkUrl'],
  requests: ['requestId', 'ownerId', 'viewerId', 'status', 'createdAt', 'answeredAt', 'expiresAt']
};

function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.code || p.error) return oauthCallback_(p);
  return jsonOut_({ status: 'ok', message: 'keychain-ar is running' });
}

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents || '{}');
    const fn = ACTIONS[d.action];
    if (!fn) return jsonOut_({ status: 'error', message: '不明な操作です' });
    return jsonOut_(fn(d));
  } catch (err) {
    console.error(err && err.stack || err);
    return jsonOut_({ status: 'error', message: String(err && err.message || err) });
  }
}

const ACTIONS = {
  login_url: loginUrl_,
  me: me_,
  logout: logout_,
  characters: characters_,
  set_avatar: setAvatar_,
  view: view_,
  model_url: modelUrl_,
  marker_images: markerImages_,
  pending: pending_,
  answer: answer_,
  revoke: revoke_,
  pick_done: pickDone_,
  pick_status: pickStatus_,
  pick_characters: pickCharacters_,
  pick_set: pickSet_,
  link_keychain: linkKeychain_,
  demo_keychain: demoKeychain_
};

// ───────────── ログイン ─────────────

/** VRoid Hub の認可画面の URL を返す。state と code_verifier は 10 分だけ覚えておく */
function loginUrl_(d) {
  const props = PropertiesService.getScriptProperties();
  const clientId = props.getProperty('VROID_CLIENT_ID');
  if (!clientId) return { status: 'error', message: 'VRoid Hub の設定が未完了です' };
  const state = randomId_(24);
  const verifier = randomId_(64);
  const challenge = Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, verifier, Utilities.Charset.US_ASCII)).replace(/=+$/, '');
  CacheService.getScriptCache().put('st_' + state, JSON.stringify({ v: verifier, back: safeBack_(d.back) }), 600);
  const q = {
    response_type: 'code', client_id: clientId, redirect_uri: redirectUri_(), scope: SCOPE,
    state: state, code_challenge: challenge, code_challenge_method: 'S256'
  };
  return { status: 'ok', url: HUB + '/oauth/authorize?' + toQuery_(q) };
}

/** VRoid Hub から戻ってきたところ。トークンを取り、ユーザーを作り、アプリに戻すページを返す */
function oauthCallback_(p) {
  const appUrl = appUrl_();
  const cache = CacheService.getScriptCache();
  const raw = p.state ? cache.get('st_' + p.state) : null;
  if (!raw) return backPage_(appUrl + 'my.html', '', 'ログインの有効時間が過ぎました。もう一度お試しください');
  cache.remove('st_' + p.state);
  const st = JSON.parse(raw);
  if (p.error) return backPage_(st.back || (appUrl + 'my.html'), '', 'ログインをやめました');

  const tok = tokenRequest_({
    grant_type: 'authorization_code', code: p.code, code_verifier: st.v, redirect_uri: redirectUri_()
  });
  const account = hubGet_('/api/account', tok.access_token);
  const u = (account.data && account.data.user_detail && account.data.user_detail.user) || {};
  if (!u.id) throw new Error('VRoid Hub のアカウントが読めませんでした');

  const users = table_('users');
  let row = users.find('vroidUserId', String(u.id));
  const now = new Date();
  const icon = u.icon && u.icon.sq170 ? u.icon.sq170.url : '';
  let userId;
  if (row) {
    userId = row.userId;
    users.update(row._row, { name: u.name || '', iconUrl: icon, updatedAt: now });
  } else {
    userId = randomId_(8).toLowerCase();
    users.append({ userId: userId, vroidUserId: String(u.id), name: u.name || '', iconUrl: icon, createdAt: now, updatedAt: now });
  }
  saveTokens_(userId, tok);

  const sid = randomId_(32);
  table_('sessions').append({ sid: sid, userId: userId, createdAt: now });
  return backPage_(st.back || (appUrl + 'my.html'), sid, 'ログインしました');
}

function backPage_(url, sid, message) {
  const href = url + (sid ? '#sid=' + encodeURIComponent(sid) : '');
  const label = /\/pick\.html(\?|$)/.test(url) ? '戻る' : 'マイキーホルダーに戻る';
  const html = '<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<div style="font-family:sans-serif;text-align:center;padding:48px 16px">' +
    '<p>' + escapeHtml_(message) + '</p>' +
    '<p><a href="' + escapeHtml_(href) + '" target="_top" style="display:inline-block;padding:14px 28px;background:#5B3FE0;color:#fff;border-radius:999px;text-decoration:none">' + escapeHtml_(label) + '</a></p></div>' +
    '<script>try{window.top.location.replace(' + JSON.stringify(href) + ')}catch(e){}</script>';
  return HtmlService.createHtmlOutput(html).setTitle('マイキーホルダー')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

function me_(d) {
  const user = requireUser_(d.sid);
  const kcs = table_('keychains').all().filter(r => r.userId === user.userId).map(r => ({
    keychainId: r.keychainId, receiptNo: r.receiptNo, hasBack: !!r.backFileId
  }));
  return { status: 'ok', user: publicUser_(user), keychains: kcs, viewUrl: appUrl_() + '?u=' + user.userId };
}

function logout_(d) {
  const s = table_('sessions');
  const row = s.find('sid', String(d.sid || ''));
  if (row) s.remove(row._row);
  return { status: 'ok' };
}

// ───────────── アバター ─────────────

/** 持ち主自身のキャラ一覧（VRoid Hub にアップロードしたもの） */
function characters_(d) {
  const user = requireUser_(d.sid);
  return listCharacters_(user.userId, d.maxId);
}

function listCharacters_(userId, maxId) {
  const q = { count: 30 };
  if (maxId) q.max_id = maxId;
  const res = hubGet_('/api/account/character_models?' + toQuery_(q), accessToken_(userId));
  let next = '';
  if (res._links && res._links.next && res._links.next.href) {
    const m = String(res._links.next.href).match(/[?&]max_id=([^&]+)/);
    if (m) next = decodeURIComponent(m[1]);
  }
  const list = (res.data || []).map(m => ({
    id: m.id,
    name: m.name || (m.character && m.character.name) || '',
    thumb: m.portrait_image && m.portrait_image.sq300 ? m.portrait_image.sq300.url : '',
    isPrivate: !!m.is_private,
    otherUsersAvailable: !!m.is_other_users_available,
    license: m.license || null
  }));
  return { status: 'ok', characters: list, nextMaxId: next };
}

function setAvatar_(d) {
  const user = requireUser_(d.sid);
  const r = setAvatarFor_(user, d.characterId);
  return r.status === 'ok' ? { status: 'ok', user: publicUser_(r.user) } : r;
}

function setAvatarFor_(user, characterId) {
  // 一覧に本当にあるキャラかを確かめてから保存する（ブラウザの値をそのまま信じない）
  const found = findOwnCharacter_(user.userId, String(characterId || ''));
  if (!found) return { status: 'error', message: 'このキャラは選べません' };
  table_('users').update(user._row, {
    characterId: found.id,
    characterName: found.name || (found.character && found.character.name) || '',
    characterThumb: found.portrait_image && found.portrait_image.sq300 ? found.portrait_image.sq300.url : '',
    license: JSON.stringify(found.license || {}),
    updatedAt: new Date()
  });
  return { status: 'ok', user: table_('users').find('userId', user.userId) };
}

function findOwnCharacter_(userId, characterId) {
  if (!characterId) return null;
  const token = accessToken_(userId);
  let maxId = '';
  for (let i = 0; i < 10; i++) {
    const q = { count: 100 };
    if (maxId) q.max_id = maxId;
    const res = hubGet_('/api/account/character_models?' + toQuery_(q), token);
    const hit = (res.data || []).filter(m => String(m.id) === characterId)[0];
    if (hit) return hit;
    const href = res._links && res._links.next && res._links.next.href;
    const m = href && String(href).match(/[?&]max_id=([^&]+)/);
    if (!m) return null;
    maxId = decodeURIComponent(m[1]);
  }
  return null;
}

// ───────────── 見る ─────────────

/**
 * タッチしたページが最初に呼ぶ。返す state:
 *   unknown（そんなキーホルダーはない）/ unregistered（キャラ未設定）/ own（自分の）
 *   waiting（持ち主の返事待ち）/ approved / denied / expired（返事がないまま時間切れ）
 * again: true なら、断られた・時間切れのあとにもう一度頼む
 */
function view_(d) {
  const r = viewState_(d);
  const link = r.state === 'unknown' ? '' : keychainLink_(String(d.u || ''), String(d.k || ''));
  if (link) r.link = link;
  return r;
}

/** タグの URL の k（キーホルダーID）に、お客さんが付けたリンクがあれば返す。承認とは関係なく誰にでも見せる */
function keychainLink_(userId, keychainId) {
  if (!keychainId) return '';
  const kc = table_('keychains').find('keychainId', keychainId);
  if (!kc || kc.userId !== userId) return '';
  return safeLink_(kc.linkUrl);
}

/** http / https のリンクだけ通す。それ以外は空にする */
function safeLink_(url) {
  const s = String(url || '').trim();
  return (s.length <= LINK_MAX && /^https?:\/\/[^\s<>"]+$/i.test(s)) ? s : '';
}

function viewState_(d) {
  const owner = table_('users').find('userId', String(d.u || ''));
  if (!owner) return { status: 'ok', state: 'unknown' };
  if (!owner.characterId) return { status: 'ok', state: 'unregistered' };
  const me = d.sid ? sessionUser_(d.sid) : null;
  const avatar = publicAvatar_(owner);
  if (me && me.userId === owner.userId) return { status: 'ok', state: 'own', avatar: avatar };

  const viewerId = viewerId_(d.vid);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const reqs = table_('requests');
    const now = new Date();
    const mine = reqs.all().filter(r => r.ownerId === owner.userId && r.viewerId === viewerId)
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    const last = mine[0];
    if (last) {
      const st = effectiveStatus_(last, now);
      if (st === 'approved') return { status: 'ok', state: 'approved', avatar: avatar, expiresAt: iso_(last.expiresAt) };
      if (st === 'pending') return { status: 'ok', state: 'waiting', ownerName: owner.characterName, expiresAt: iso_(last.expiresAt) };
      if (!d.again) return { status: 'ok', state: st, ownerName: owner.characterName };
    }
    const pendingCount = reqs.all().filter(r => r.ownerId === owner.userId && effectiveStatus_(r, now) === 'pending').length;
    if (pendingCount >= MAX_PENDING_PER_OWNER) return { status: 'ok', state: 'busy' };
    const exp = new Date(now.getTime() + REQUEST_WAIT_MIN * 60000);
    reqs.append({ requestId: randomId_(16), ownerId: owner.userId, viewerId: viewerId, status: 'pending', createdAt: now, answeredAt: '', expiresAt: exp });
    return { status: 'ok', state: 'waiting', ownerName: owner.characterName, expiresAt: exp.toISOString() };
  } finally {
    lock.releaseLock();
  }
}

/** VRM の一時ダウンロードURL。自分なら通常、承認された他の人ならマルチプレイ用ライセンスで発行する */
function modelUrl_(d) {
  const access = viewAccess_(d);
  if (!access.ok) return { status: 'error', code: 'forbidden', message: access.message };
  const token = accessToken_(access.owner.userId);
  const path = access.own ? '/api/download_licenses' : '/api/download_licenses/multiplay';
  const lic = hubPost_(path, token, { character_model_id: access.owner.characterId });
  const licenseId = lic.data && lic.data.id;
  if (!licenseId) throw new Error('ライセンスを発行できませんでした');
  const res = UrlFetchApp.fetch(HUB + '/api/download_licenses/' + encodeURIComponent(licenseId) + '/download', {
    method: 'get', followRedirects: false, muteHttpExceptions: true,
    headers: { 'X-Api-Version': API_VERSION, 'Authorization': 'Bearer ' + token }
  });
  const h = res.getAllHeaders();
  const loc = h.Location || h.location;
  if (res.getResponseCode() !== 302 || !loc) {
    console.error('download ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
    throw new Error('モデルのURLを取得できませんでした');
  }
  return { status: 'ok', url: String(loc), multiplay: !access.own };
}

/** AR のマーカー画像（その持ち主のキーホルダーの表・裏）。見てよい人だけに返す */
function markerImages_(d) {
  const access = viewAccess_(d);
  if (!access.ok) return { status: 'error', code: 'forbidden', message: access.message };
  const kcs = table_('keychains').all().filter(r => r.userId === access.owner.userId);
  const images = [];
  kcs.forEach(k => {
    [['front', k.frontFileId], ['back', k.backFileId]].forEach(pair => {
      if (!pair[1]) return;
      const blob = DriveApp.getFileById(pair[1]).getBlob();
      images.push({ keychainId: k.keychainId, side: pair[0], dataUrl: 'data:' + blob.getContentType() + ';base64,' + Utilities.base64Encode(blob.getBytes()) });
    });
  });
  const key = kcs.map(k => k.keychainId + ':' + (k.frontFileId || '') + ':' + (k.backFileId || '')).join('|');
  return { status: 'ok', images: images, markerKey: Utilities.base64EncodeWebSafe(
    Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, key)).slice(0, 22) };
}

function viewAccess_(d) {
  const owner = table_('users').find('userId', String(d.u || ''));
  if (!owner || !owner.characterId) return { ok: false, message: 'キャラが登録されていません' };
  const me = d.sid ? sessionUser_(d.sid) : null;
  if (me && me.userId === owner.userId) return { ok: true, own: true, owner: owner };
  const viewerId = viewerId_(d.vid);
  const now = new Date();
  const ok = table_('requests').all().some(r =>
    r.ownerId === owner.userId && r.viewerId === viewerId && effectiveStatus_(r, now) === 'approved');
  return ok ? { ok: true, own: false, owner: owner } : { ok: false, message: '持ち主の承認がありません' };
}

// ───────────── 承認（マイキーホルダー） ─────────────

function pending_(d) {
  const user = requireUser_(d.sid);
  const now = new Date();
  const mine = table_('requests').all().filter(r => r.ownerId === user.userId);
  const pending = mine.filter(r => effectiveStatus_(r, now) === 'pending')
    .map(r => ({ requestId: r.requestId, createdAt: iso_(r.createdAt), expiresAt: iso_(r.expiresAt) }));
  const allowed = mine.filter(r => effectiveStatus_(r, now) === 'approved')
    .map(r => ({ requestId: r.requestId, answeredAt: iso_(r.answeredAt), expiresAt: iso_(r.expiresAt) }));
  return { status: 'ok', pending: pending, allowed: allowed };
}

function answer_(d) {
  const user = requireUser_(d.sid);
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const reqs = table_('requests');
    const r = reqs.find('requestId', String(d.requestId || ''));
    if (!r || r.ownerId !== user.userId) return { status: 'error', message: '見つかりません' };
    const now = new Date();
    if (effectiveStatus_(r, now) !== 'pending') return { status: 'error', code: 'gone', message: 'この「見たい」はもう終わっています' };
    const allow = d.allow === true;
    reqs.update(r._row, {
      status: allow ? 'approved' : 'denied', answeredAt: now,
      expiresAt: allow ? new Date(now.getTime() + VIEW_HOURS * 3600000) : r.expiresAt
    });
    return { status: 'ok', state: allow ? 'approved' : 'denied' };
  } finally {
    lock.releaseLock();
  }
}

/** 見せている人を途中でやめる */
function revoke_(d) {
  const user = requireUser_(d.sid);
  const reqs = table_('requests');
  const r = reqs.find('requestId', String(d.requestId || ''));
  if (!r || r.ownerId !== user.userId) return { status: 'error', message: '見つかりません' };
  reqs.update(r._row, { status: 'revoked', expiresAt: new Date() });
  return { status: 'ok' };
}

function effectiveStatus_(r, now) {
  const exp = r.expiresAt ? new Date(r.expiresAt) : null;
  if (r.status === 'pending') return exp && exp < now ? 'expired' : 'pending';
  if (r.status === 'approved') return exp && exp < now ? 'expired' : 'approved';
  return r.status === 'revoked' ? 'expired' : r.status; // denied
}

// ───────────── 受付フォームとのつなぎ ─────────────

const PICK_SEC = 1800;   // 受付フォームのキャラ選びが続く時間（秒）。使うたびに延びる

/**
 * 受付フォームの「ARキャラ（任意）」でログインしたあと、pick.html が呼ぶ。
 * フォームが作った token にこのユーザーを結びつける。キャラはこのあとフォームの中で選ぶ。
 */
function pickDone_(d) {
  const user = requireUser_(d.sid);
  const token = String(d.token || '');
  if (!validPickToken_(token)) return { status: 'error', message: 'token が不正です' };
  CacheService.getScriptCache().put('pk_' + token, user.userId, PICK_SEC);
  return { status: 'ok' };
}

function validPickToken_(token) { return /^[A-Za-z0-9_-]{16,64}$/.test(token); }

/** token に結びついたユーザー。使うたびに有効時間を延ばす */
function pickUser_(token) {
  token = String(token || '');
  if (!validPickToken_(token)) return null;
  const cache = CacheService.getScriptCache();
  const userId = cache.get('pk_' + token);
  if (!userId) return null;
  const u = table_('users').find('userId', userId);
  if (u) cache.put('pk_' + token, userId, PICK_SEC);
  return u;
}

/** 受付フォームが呼ぶ。ログイン済みなら、いま選ばれているキャラの名前とサムネだけ返す */
function pickStatus_(d) {
  const u = pickUser_(d.token);
  if (!u) return { status: 'ok', done: false };
  return {
    status: 'ok', done: true, userId: u.userId, userName: u.name || '',
    hasCharacter: !!u.characterId, characterId: u.characterId || '',
    characterName: u.characterName || '', characterThumb: u.characterThumb || ''
  };
}

/** 受付フォームの中でキャラ一覧を出すため */
function pickCharacters_(d) {
  const u = pickUser_(d.token);
  if (!u) return { status: 'error', code: 'pick', message: 'ログインの有効時間が過ぎました。もう一度ログインしてください' };
  return listCharacters_(u.userId, d.maxId);
}

/** 受付フォームの中でキャラを選んだとき。持ち主のアバターとして保存する */
function pickSet_(d) {
  const u = pickUser_(d.token);
  if (!u) return { status: 'error', code: 'pick', message: 'ログインの有効時間が過ぎました。もう一度ログインしてください' };
  const r = setAvatarFor_(u, d.characterId);
  if (r.status !== 'ok') return r;
  return { status: 'ok', characterId: r.user.characterId, characterName: r.user.characterName || '', characterThumb: r.user.characterThumb || '' };
}

/**
 * 受付フォームの GAS が、注文が済んだあとに呼ぶ（サーバー同士。LINK_SECRET で守る）。
 * pickToken でユーザーを確かめ、表・裏の画像（data URL）を保存してキーホルダーとして登録する。
 */
function linkKeychain_(d) {
  const secret = PropertiesService.getScriptProperties().getProperty('LINK_SECRET');
  if (!secret || String(d.secret || '') !== secret) return { status: 'error', code: 'auth', message: '合言葉が違います' };
  const token = String(d.pickToken || '');
  const userId = validPickToken_(token) ? CacheService.getScriptCache().get('pk_' + token) : null;
  if (!userId) return { status: 'error', code: 'pick', message: 'キャラ選択の有効時間が過ぎています' };
  const owner = table_('users').find('userId', userId);
  if (!owner || !owner.characterId) return { status: 'error', code: 'pick', message: 'キャラが選ばれていません' };
  const linkUrl = safeLink_(d.linkUrl);
  if (String(d.linkUrl || '').trim() && !linkUrl) return { status: 'error', code: 'link', message: 'リンクは http:// か https:// で始まる URL にしてください' };
  const frontFileId = saveKeychainImage_(d.imageFront, d.receiptNo, 'front');
  if (!frontFileId) return { status: 'error', message: '表面の画像がありません' };
  const backFileId = saveKeychainImage_(d.imageBack, d.receiptNo, 'back');
  const keychainId = randomId_(10).toLowerCase();
  CacheService.getScriptCache().remove('pk_' + token);   // 同じ選択で二重に登録しない
  table_('keychains').append({
    keychainId: keychainId, userId: userId, receiptNo: String(d.receiptNo || ''),
    frontFileId: frontFileId, backFileId: backFileId, createdAt: new Date(), linkUrl: linkUrl
  });
  const u = table_('users').find('userId', userId) || {};
  return {
    status: 'ok', keychainId: keychainId, userId: userId,
    characterName: u.characterName || '', linkUrl: linkUrl,
    // タグに書く URL。k を付けると、そのキーホルダーのリンクも表示ページに出る
    viewUrl: appUrl_() + '?u=' + userId + '&k=' + keychainId
  };
}

function saveKeychainImage_(dataUrl, receiptNo, side) {
  const m = String(dataUrl || '').match(/^data:(image\/[\w.+-]+);base64,(.+)$/);
  if (!m) return '';
  const name = String(receiptNo || 'kc').replace(/[^\w-]/g, '_') + '_' + side + '.png';
  return imageFolder_().createFile(Utilities.newBlob(Utilities.base64Decode(m[2]), m[1], name)).getId();
}

const DEMO_MAX = 3;   // 1人が作れるデモ用キーホルダーの数

/**
 * マイキーホルダー（my.html?demo=1）から、ログインした本人が試し用のキーホルダーを作る。
 * 注文とは関係なく、受付番号は DEMO。画像はサイトに置いた標準マーカー（ブラウザが送る）
 */
function demoKeychain_(d) {
  const user = requireUser_(d.sid);
  if (!user.characterId) return { status: 'error', message: '先に「アバターを変える」でキャラを選んでください' };
  const kcs = table_('keychains');
  if (kcs.all().filter(r => r.userId === user.userId && r.receiptNo === 'DEMO').length >= DEMO_MAX) {
    return { status: 'error', message: 'デモ用はもう ' + DEMO_MAX + ' 件あります' };
  }
  const tooBig = (x) => String(x || '').length > 3000000;
  if (tooBig(d.imageFront) || tooBig(d.imageBack)) return { status: 'error', message: '画像が大きすぎます' };
  const frontFileId = saveKeychainImage_(d.imageFront, 'DEMO', 'front');
  if (!frontFileId) return { status: 'error', message: '表面の画像がありません' };
  const backFileId = saveKeychainImage_(d.imageBack, 'DEMO', 'back');
  const keychainId = randomId_(10).toLowerCase();
  kcs.append({
    keychainId: keychainId, userId: user.userId, receiptNo: 'DEMO',
    frontFileId: frontFileId, backFileId: backFileId, createdAt: new Date(), linkUrl: ''
  });
  return { status: 'ok', keychainId: keychainId, viewUrl: appUrl_() + '?u=' + user.userId + '&k=' + keychainId };
}

// ───────────── VRoid Hub API ─────────────

function tokenRequest_(params) {
  const props = PropertiesService.getScriptProperties();
  const body = Object.assign({
    client_id: props.getProperty('VROID_CLIENT_ID'),
    client_secret: props.getProperty('VROID_CLIENT_SECRET')
  }, params);
  const res = UrlFetchApp.fetch(HUB + '/oauth/token', {
    method: 'post', payload: body, muteHttpExceptions: true, headers: { 'X-Api-Version': API_VERSION }
  });
  const json = JSON.parse(res.getContentText() || '{}');
  if (res.getResponseCode() >= 300 || !json.access_token) {
    console.error('token ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
    throw new Error('VRoid Hub のログインに失敗しました');
  }
  return json;
}

function saveTokens_(userId, tok) {
  PropertiesService.getScriptProperties().setProperty('tok_' + userId, JSON.stringify({
    a: tok.access_token, r: tok.refresh_token,
    exp: Date.now() + (Number(tok.expires_in) || 3600) * 1000 - 60000
  }));
}

function accessToken_(userId) {
  const raw = PropertiesService.getScriptProperties().getProperty('tok_' + userId);
  if (!raw) throw new Error('VRoid Hub にもう一度ログインしてください');
  const t = JSON.parse(raw);
  if (t.exp > Date.now()) return t.a;
  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const again = JSON.parse(PropertiesService.getScriptProperties().getProperty('tok_' + userId) || '{}');
    if (again.exp > Date.now()) return again.a;
    const tok = tokenRequest_({ grant_type: 'refresh_token', refresh_token: again.r || t.r, redirect_uri: redirectUri_() });
    if (!tok.refresh_token) tok.refresh_token = again.r || t.r;
    saveTokens_(userId, tok);
    return tok.access_token;
  } finally {
    lock.releaseLock();
  }
}

function hubGet_(path, token) {
  return hubFetch_(path, token, { method: 'get' });
}
function hubPost_(path, token, body) {
  return hubFetch_(path, token, { method: 'post', contentType: 'application/json', payload: JSON.stringify(body) });
}
function hubFetch_(path, token, opt) {
  opt.muteHttpExceptions = true;
  opt.headers = { 'X-Api-Version': API_VERSION, 'Authorization': 'Bearer ' + token };
  const res = UrlFetchApp.fetch(HUB + path, opt);
  const code = res.getResponseCode();
  const text = res.getContentText();
  if (code >= 300) {
    console.error(path + ' ' + code + ' ' + text.slice(0, 300));
    let msg = 'VRoid Hub の呼び出しに失敗しました（' + code + '）';
    try { const j = JSON.parse(text); if (j.error && j.error.message) msg += '：' + j.error.message; } catch (e) {}
    throw new Error(msg);
  }
  return JSON.parse(text || '{}');
}

// ───────────── 保存まわり ─────────────

function table_(name) {
  const ss = dataSpreadsheet_();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(HEADERS[name]);
  }
  const header = HEADERS[name];
  if (sh.getLastColumn() < header.length) sh.getRange(1, 1, 1, header.length).setValues([header]); // あとから足した列の見出し
  const rows = () => {
    const n = sh.getLastRow();
    if (n < 2) return [];
    return sh.getRange(2, 1, n - 1, header.length).getValues().map((v, i) => {
      const o = { _row: i + 2 };
      header.forEach((h, j) => { o[h] = v[j] instanceof Date ? v[j] : String(v[j]); });
      return o;
    });
  };
  return {
    all: rows,
    find: (col, val) => rows().filter(r => r[col] === val)[0] || null,
    append: (obj) => sh.appendRow(header.map(h => obj[h] === undefined ? '' : obj[h])),
    update: (row, obj) => header.forEach((h, j) => { if (obj[h] !== undefined) sh.getRange(row, j + 1).setValue(obj[h]); }),
    remove: (row) => sh.deleteRow(row)
  };
}

function dataSpreadsheet_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('DATA_SHEET_ID');
  if (id) return SpreadsheetApp.openById(id);
  const ss = SpreadsheetApp.create('keychain-ar_データ');
  props.setProperty('DATA_SHEET_ID', ss.getId());
  return ss;
}

function imageFolder_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('IMAGE_FOLDER_ID');
  if (id) return DriveApp.getFolderById(id);
  const f = DriveApp.createFolder('keychain-ar_マーカー画像');
  props.setProperty('IMAGE_FOLDER_ID', f.getId());
  return f;
}

function sessionUser_(sid) {
  if (!sid) return null;
  const s = table_('sessions').find('sid', String(sid));
  if (!s) return null;
  if (new Date(s.createdAt).getTime() + SESSION_DAYS * 86400000 < Date.now()) return null;
  return table_('users').find('userId', s.userId);
}

function requireUser_(sid) {
  const u = sessionUser_(sid);
  if (!u) throw new Error('ログインしてください');
  return u;
}

function publicUser_(u) {
  return { userId: u.userId, name: u.name, iconUrl: u.iconUrl, avatar: u.characterId ? publicAvatar_(u) : null };
}
function publicAvatar_(u) {
  let license = null;
  try { license = u.license ? JSON.parse(u.license) : null; } catch (e) {}
  return { characterId: u.characterId, name: u.characterName, thumb: u.characterThumb, license: license };
}

/** 見る人の ID。ブラウザが作ったランダム値をそのまま使わず、ハッシュにしてから記録する */
function viewerId_(vid) {
  const v = String(vid || '');
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(v)) throw new Error('ページを開き直してください');
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, 'viewer:' + v)).slice(0, 22);
}

function appUrl_() {
  const u = PropertiesService.getScriptProperties().getProperty('APP_URL') || '';
  return u && !/\/$/.test(u) ? u + '/' : u;
}
function redirectUri_() {
  return PropertiesService.getScriptProperties().getProperty('REDIRECT_URI') || ScriptApp.getService().getUrl();
}
/** ログイン後に戻す先は APP_URL の中だけ（よそのサイトには戻さない） */
function safeBack_(back) {
  const app = appUrl_();
  return back && app && String(back).indexOf(app) === 0 ? String(back).split('#')[0] : '';
}

function randomId_(n) {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let s = '';
  while (s.length < n) {
    const bytes = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, Utilities.getUuid() + Math.random() + Date.now());
    for (let i = 0; i < bytes.length && s.length < n; i++) {
      const b = bytes[i] & 0xff;
      if (b < 248) s += chars[b % 62];
    }
  }
  return s;
}

function toQuery_(o) {
  return Object.keys(o).map(k => encodeURIComponent(k) + '=' + encodeURIComponent(o[k])).join('&');
}
function iso_(v) { return v ? new Date(v).toISOString() : ''; }
function escapeHtml_(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function jsonOut_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/** 初回セットアップ補助：値を入れて1回だけ実行し、そのあと値を消す（秘密をコードに残さない） */
function setupProperties() {
  const values = { VROID_CLIENT_ID: '', VROID_CLIENT_SECRET: '', APP_URL: '', REDIRECT_URI: '', LINK_SECRET: '' };
  const props = PropertiesService.getScriptProperties();
  Object.keys(values).forEach(k => { if (values[k]) props.setProperty(k, values[k]); });
  Logger.log('redirect_uri = ' + redirectUri_());
}
