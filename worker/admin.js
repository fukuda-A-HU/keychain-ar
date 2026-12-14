// 管理画面の API（/admin/api）。入口で Cloudflare Access の確認を通った人だけがここに来る
import { AppError, json, iso } from './lib.js';
import { imageResponse, createDemoKeychain, DEMO_MAX } from './keychains.js';

export async function adminApi(request, env, url, email) {
  try {
    if (request.method === 'GET' && url.pathname === '/admin/api/image') {
      const k = url.searchParams.get('k') || '';
      const side = url.searchParams.get('side') || '';
      if (!/^[a-z0-9]{6,20}$/.test(k) || !['front', 'back'].includes(side)) return new Response('見つかりません', { status: 404 });
      return imageResponse(env, k, side);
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
  delete_keychain: deleteKeychain,
  demo_keychain: demoKeychain,
};

/** 一覧（ユーザー・キーホルダー）と数 */
async function overview(d, { env, email }) {
  const app = env.APP_URL.replace(/\/?$/, '/');
  const now = Date.now();
  const [users, keychains, pendingCount, approvedCount] = await Promise.all([
    env.DB.prepare(
      'SELECT u.user_id, u.name, u.icon_url, u.character_id, u.character_name, u.character_thumb, u.created_at, u.updated_at, ' +
      '(SELECT COUNT(*) FROM keychains k WHERE k.user_id = u.user_id) AS keychains ' +
      'FROM users u ORDER BY u.created_at DESC',
    ).all(),
    env.DB.prepare(
      'SELECT k.keychain_id, k.user_id, k.receipt_no, k.has_back, k.link_url, k.created_at, u.name AS user_name ' +
      'FROM keychains k LEFT JOIN users u ON u.user_id = k.user_id ORDER BY k.created_at DESC',
    ).all(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM requests WHERE status = 'pending' AND expires_at >= ?").bind(now).first(),
    env.DB.prepare("SELECT COUNT(*) AS n FROM requests WHERE status = 'approved' AND expires_at >= ?").bind(now).first(),
  ]);
  return {
    status: 'ok',
    email,
    appUrl: app,
    demoPageUrl: app + 'my.html?demo=1',
    demoMax: DEMO_MAX,
    counts: { pending: pendingCount.n, approved: approvedCount.n },
    users: users.results.map((u) => ({
      userId: u.user_id, name: u.name, iconUrl: u.icon_url,
      character: u.character_id ? { id: u.character_id, name: u.character_name, thumb: u.character_thumb } : null,
      keychains: u.keychains, createdAt: iso(u.created_at), updatedAt: iso(u.updated_at),
    })),
    keychains: keychains.results.map((k) => ({
      keychainId: k.keychain_id, userId: k.user_id, userName: k.user_name || '', receiptNo: k.receipt_no,
      hasBack: !!k.has_back, linkUrl: k.link_url, createdAt: iso(k.created_at),
      viewUrl: app + '?u=' + k.user_id + '&k=' + k.keychain_id,
    })),
  };
}

async function deleteKeychain(d, { env }) {
  const k = String(d.keychainId || '');
  const row = await env.DB.prepare('SELECT keychain_id FROM keychains WHERE keychain_id = ?').bind(k).first();
  if (!row) throw new AppError('見つかりません');
  await env.IMAGES.delete([`kc/${k}/front`, `kc/${k}/back`]);
  await env.DB.prepare('DELETE FROM keychains WHERE keychain_id = ?').bind(k).run();
  return { status: 'ok' };
}

/** 選んだユーザーに、標準マーカーのデモ用キーホルダーを作る */
async function demoKeychain(d, { env, url }) {
  const user = await env.DB.prepare('SELECT * FROM users WHERE user_id = ?').bind(String(d.userId || '')).first();
  if (!user) throw new AppError('ユーザーが見つかりません');
  const kc = await createDemoKeychain(env, user, url.origin);
  return { status: 'ok', ...kc };
}
