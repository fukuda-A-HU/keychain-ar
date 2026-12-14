// キーホルダーの保存（D1 の keychains と R2 の画像）。/api と管理画面の両方から使う
import { AppError, randomId } from './lib.js';

const IMAGE_MAX_BYTES = 2_500_000;
export const DEMO_MAX = 3;       // 1人が作れるデモ用キーホルダーの数

const appUrl = (env) => env.APP_URL.replace(/\/?$/, '/');

/** 画像を R2 に置く。中身がなければ false */
async function putImage(env, keychainId, side, image) {
  if (!image) return false;
  if (image.bytes.length > IMAGE_MAX_BYTES) throw new AppError('画像が大きすぎます');
  await env.IMAGES.put(`kc/${keychainId}/${side}`, image.bytes, { httpMetadata: { contentType: image.type } });
  return true;
}

export async function createKeychain(env, { userId, receiptNo, front, back, linkUrl }) {
  if (!front) throw new AppError('表面の画像がありません');
  const keychainId = randomId(10).toLowerCase();
  await putImage(env, keychainId, 'front', front);
  const hasBack = await putImage(env, keychainId, 'back', back);
  await env.DB.prepare(
    'INSERT INTO keychains (keychain_id, user_id, receipt_no, has_back, link_url, created_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).bind(keychainId, userId, String(receiptNo || ''), hasBack ? 1 : 0, linkUrl || '', Date.now()).run();
  return { keychainId, viewUrl: appUrl(env) + '?u=' + userId + '&k=' + keychainId };
}

/** サイトに置いた標準マーカー（表・裏）で、試し用のキーホルダーを作る。受付番号は DEMO */
export async function createDemoKeychain(env, user, origin) {
  if (!user.character_id) throw new AppError('先に「アバターを変える」でキャラを選んでください');
  const { n } = await env.DB.prepare("SELECT COUNT(*) AS n FROM keychains WHERE user_id = ? AND receipt_no = 'DEMO'").bind(user.user_id).first();
  if (n >= DEMO_MAX) throw new AppError('デモ用はもう ' + DEMO_MAX + ' 件あります');
  const load = async (side) => {
    const res = await env.ASSETS.fetch(new Request(origin + '/markers/demo-' + side + '.png'));
    if (!res.ok) throw new AppError('標準マーカーの画像が見つかりません');
    return { type: 'image/png', bytes: new Uint8Array(await res.arrayBuffer()) };
  };
  return createKeychain(env, { userId: user.user_id, receiptNo: 'DEMO', front: await load('front'), back: await load('back'), linkUrl: '' });
}

export async function imageResponse(env, keychainId, side) {
  const obj = await env.IMAGES.get(`kc/${keychainId}/${side}`);
  if (!obj) return new Response('見つかりません', { status: 404 });
  return new Response(obj.body, {
    headers: {
      'Content-Type': obj.httpMetadata && obj.httpMetadata.contentType || 'image/png',
      'Cache-Control': 'private, max-age=300',
    },
  });
}
