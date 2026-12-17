// 手元の試験用：VRoid Hub のふりをする小さなサーバー（node scripts/mock-hub.mjs → http://localhost:8788）
// .dev.vars に HUB_URL=http://localhost:8788 を入れると、Worker がここを呼ぶ
import { createServer } from 'node:http';

const PORT = Number(process.env.PORT || 8788);
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
const chars = [
  { id: '1001', name: 'テストキャラA', is_private: true, is_other_users_available: true },
  { id: '1002', name: 'テストキャラB', is_private: false, is_other_users_available: true },
].map((c) => ({ ...c, portrait_image: { sq300: { url: 'https://placehold.co/300x300?text=' + c.id } }, license: { characterization_allowed_user: 'everyone', credit: 'unnecessary' } }));
const issued = [];

createServer((req, res) => {
  const url = new URL(req.url, 'http://x');
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const p = url.pathname;
    if (p === '/oauth/authorize') {
      // 同意したことにして、すぐ戻す
      const back = url.searchParams.get('redirect_uri') + '?code=mockcode&state=' + url.searchParams.get('state');
      res.writeHead(302, { Location: back }); return res.end();
    }
    if (p === '/oauth/token') return json(res, 200, { access_token: 'mock-at', refresh_token: 'mock-rt', expires_in: 3600 });
    if (p === '/_issued') return json(res, 200, issued);
    if (req.headers.authorization !== 'Bearer mock-at') return json(res, 401, { error: { message: 'bad token' } });
    if (p === '/api/account') return json(res, 200, { data: { user_detail: { user: { id: 42, name: 'モック太郎' } } } });
    if (p === '/api/account/character_models') return json(res, 200, { data: chars, _links: {} });
    if (p === '/api/download_licenses' || p === '/api/download_licenses/multiplay') {
      const id = 'lic' + issued.length;
      issued.push({ id, multiplay: p.endsWith('multiplay'), body });
      return json(res, 200, { data: { id } });
    }
    const m = p.match(/^\/api\/download_licenses\/([^/]+)\/download$/);
    if (m) { res.writeHead(302, { Location: 'http://localhost:' + PORT + '/model/' + m[1] + '.vrm' }); return res.end(); }
    json(res, 404, { error: { message: 'not found ' + p } });
  });
}).listen(PORT, () => console.log('mock hub on', PORT));
