// 管理画面の API（/admin/api）。入口で Cloudflare Access の確認を通った人だけがここに来る
import { AppError, json, iso } from './lib.js';
import { imageResponse, issueKeychains, resetKeychain, numberText, tagUrl, setupUrl, appUrl } from './keychains.js';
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
  issue,
  codes,
  reset: reset_,
};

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
    mailFrom: await mailAccount(env),
    rows: results.map((k) => ({
      keychainId: k.keychain_id,
      number: numberText(k.number, k.is_demo),
      isDemo: !!k.is_demo,
      kind: k.kind || '',
      kindText: kindText(k.kind),
      email: k.email || '',
      name: k.name || '',
      linkUrl: k.link_url || '',
      thumbUrl: k.has_thumb ? '/admin/api/image?k=' + k.keychain_id + '&side=thumb&v=' + k.updated_at : '',
      vroid: k.kind === 'profile' ? (k.vroid_linked ? (k.vroid_name || '連携済み') : '') : null,
      character: k.character_id ? { name: k.character_name, thumb: k.character_thumb } : null,
      hasFront: !!k.has_front,
      hasBack: !!k.has_back,
      arUntil: k.ar_until > now ? iso(k.ar_until) : '',
      verified: k.kind === 'profile' ? !!k.verified_at : null,
      taps: k.taps,
      lastTapAt: iso(k.last_tap_at),
      registeredAt: iso(k.registered_at),
      tagUrl: tagUrl(env, k.keychain_id),
      setupUrl: setupUrl(env, k.keychain_id),
    })),
  };
}

/** 番号と登録コードを発行する。印刷用の一覧（URL・コード・QR）を返す */
async function issue(d, { env, url }) {
  const made = await issueKeychains(env, d.count, { demo: !!d.demo, origin: url.origin });
  return { status: 'ok', issued: made };
}

/** まだ登録されていないキーホルダーの登録コード（印刷し直し用） */
async function codes(d, { env }) {
  const { results } = await env.DB.prepare("SELECT keychain_id, number, reg_code, is_demo FROM keychains WHERE kind = '' ORDER BY is_demo, number").all();
  return {
    status: 'ok',
    issued: results.map((k) => ({
      keychainId: k.keychain_id, number: k.number, numberText: numberText(k.number, k.is_demo), code: k.reg_code,
      tagUrl: tagUrl(env, k.keychain_id), setupUrl: setupUrl(env, k.keychain_id),
    })),
  };
}

/** 登録を消す（発行したばかりの状態に戻す） */
async function reset_(d, { env }) {
  await resetKeychain(env, String(d.keychainId || ''));
  return { status: 'ok' };
}
