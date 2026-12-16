// 管理画面の API（/admin/api）。入口で Cloudflare Access の確認を通った人だけがここに来る
import { AppError, json, iso } from './lib.js';
import { imageResponse, issueKeychains, resetKeychain, deleteKeychain, findKeychain, numberText, tagUrl, tagTemplateUrl, uidText, appUrl } from './keychains.js';
import { mailAccount } from './mail.js';

export async function adminApi(request, env, url, email) {
  try {
    if (request.method === 'GET' && url.pathname === '/admin/api/image') {
      const k = url.searchParams.get('k') || '';
      const side = url.searchParams.get('side') || '';
      if (!/^[a-z0-9]{6,20}$/.test(k) || !['thumb', 'front', 'back'].includes(side)) return new Response('見つかりません', { status: 404 });
      return imageResponse(env, k, side, 'no-store');
    }
    if (request.method !== 'POST' || url.pathname !== '/admin/api') return json({ status: 'error', message: '不明な操作です' }, { status: 404 });
    // 管理画面のページ自身からの操作だけ受ける（よそのページから送らせない）
    const origin = request.headers.get('Origin');
    if (origin && origin !== url.origin) return json({ status: 'error', message: '不明な操作です' }, { status: 403 });
    const d = JSON.parse(await request.text() || '{}');
    const fn = Object.prototype.hasOwnProperty.call(ACTIONS, d.action) ? ACTIONS[d.action] : null;
    if (!fn) return json({ status: 'error', message: '不明な操作です' });
    return json(await fn(d, { env, url, email }));
  } catch (e) {
    if (!(e instanceof AppError)) console.error(e && e.stack || e);
    return json({ status: 'error', message: e instanceof AppError ? e.message : 'エラーが起きました' });
  }
}

const ACTIONS = {
  overview,
  demo,
  reset: reset_,
  delete: delete_,
};

const adminImage = (k, side, v) => '/admin/api/image?k=' + k.keychain_id + '&side=' + side + '&v=' + v;
const parseLinks = (s) => { try { const a = JSON.parse(s || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; } };

/** 取り消せない操作の前に、画面で番号を入れてもらい、ここでも合っているか確かめる */
async function confirmed(env, d) {
  const kc = await findKeychain(env, String(d.keychainId || ''));
  if (!kc) throw new AppError('見つかりません。一覧を更新してください。');
  const want = numberText(kc.number, kc.is_demo);
  if (String(d.confirm || '').trim().toUpperCase() !== want) throw new AppError(`確かめるための番号が違います（${want} と入れてください）。`);
  return kc;
}

const kindText = (k) => ({ url: 'URLだけ', profile: 'プロフィール' }[k] || '未登録');

/** 表（キーホルダー 1 行ずつ） */
async function overview(d, { env, email }) {
  const now = Date.now();
  const { results } = await env.DB.prepare(
    'SELECT k.*, a.email, a.verified_at, a.vroid_name, a.refresh_token <> \'\' AS vroid_linked ' +
    'FROM keychains k LEFT JOIN accounts a ON a.account_id = k.account_id ORDER BY k.is_demo, k.number DESC',
  ).all();
  return {
    status: 'ok',
    email,
    appUrl: appUrl(env),
    tagTemplateUrl: tagTemplateUrl(env),
    mailFrom: await mailAccount(env),
    rows: results.map((k) => ({
      keychainId: k.keychain_id,
      accountId: k.account_id || '',
      number: numberText(k.number, k.is_demo),
      uid: uidText(k.keychain_id),
      isDemo: !!k.is_demo,
      kind: k.kind || '',
      kindText: kindText(k.kind),
      email: k.email || '',
      name: k.name || '',
      comment: k.comment || '',
      links: parseLinks(k.links),
      linkUrl: k.link_url || '',
      thumbUrl: k.has_thumb ? adminImage(k, 'thumb', k.updated_at) : '',
      frontUrl: k.has_front ? adminImage(k, 'front', k.marker_ver) : '',
      backUrl: k.has_back ? adminImage(k, 'back', k.marker_ver) : '',
      vroid: k.account_id ? (k.vroid_linked ? (k.vroid_name || '連携済み') : '') : null,
      character: k.character_id ? { name: k.character_name, thumb: k.character_thumb } : null,
      hasFront: !!k.has_front,
      hasBack: !!k.has_back,
      arUntil: k.ar_until > now ? iso(k.ar_until) : '',
      verified: k.account_id ? !!k.verified_at : null,
      createdAt: iso(k.created_at),
      lastTapAt: iso(k.last_tap_at),
      registeredAt: iso(k.registered_at),
      tagUrl: tagUrl(env, k.keychain_id),
    })),
  };
}

/** デモ用のキーホルダーを 1 つ作る（標準マーカー入り。タグは使わず、QR の URL で開く） */
async function demo(d, { env, url }) {
  const [made] = await issueKeychains(env, 1, { demo: true, origin: url.origin });
  return { status: 'ok', made };
}

/** 持ち主を外す（このキーホルダーだけ発行したばかりの状態に戻す。アカウントは消さない） */
async function reset_(d, { env }) {
  const kc = await confirmed(env, d);
  await resetKeychain(env, kc.keychain_id);
  return { status: 'ok' };
}

/** キーホルダーを消す（行と画像を消す。アカウントは消さない。同じタグをまたタッチすると新しい番号で増える） */
async function delete_(d, { env }) {
  const kc = await confirmed(env, d);
  await deleteKeychain(env, kc.keychain_id);
  return { status: 'ok' };
}
