// 手元の試験：wrangler dev（.dev.vars に MAIL_DEV=1・DEV_ADMIN_EMAIL・HUB_URL）と scripts/mock-hub.mjs を動かしてから
//   node scripts/test-api.mjs
import assert from 'node:assert/strict';

const BASE = process.env.BASE || 'http://localhost:8787';
const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

function jar() {
  const c = {};
  return {
    header: () => Object.entries(c).filter(([, v]) => v).map(([k, v]) => k + '=' + v).join('; '),
    take(res) {
      for (const sc of res.headers.getSetCookie?.() || []) {
        const [kv] = sc.split(';');
        const i = kv.indexOf('=');
        c[kv.slice(0, i)] = kv.slice(i + 1);
      }
    },
  };
}
async function api(j, action, body = {}) {
  const res = await fetch(BASE + '/api', { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: j.header() }, body: JSON.stringify({ action, ...body }) });
  j.take(res);
  return res.json();
}
const ok = (r) => { assert.equal(r.status, 'ok', JSON.stringify(r)); return r; };
const ng = (r, code) => { assert.equal(r.status, 'error', JSON.stringify(r)); if (code) assert.equal(r.code, code, JSON.stringify(r)); return r; };
async function admin(action, body = {}) {
  const res = await fetch(BASE + '/admin/api', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action, ...body }) });
  return res.json();
}
const get = (path, j, redirect = 'manual') => fetch(path.startsWith('http') ? path : BASE + path, { redirect, headers: j ? { Cookie: j.header() } : {} });

const step = (t) => console.log('・' + t);

step('タグのUID（事前の発行なし）とデモ');
const uid = (hex) => ({ keychainId: hex.toLowerCase(), uid: hex.toUpperCase() });
const [A, B, C] = [uid('04A1B2C3D4E5F6'), uid('04112233445566'), uid('04AABBCCDDEEFF')];
const demo = ok(await admin('demo')).made;
assert.match(demo.numberText, /^DEMO-/);
assert.match(demo.tagUrl, /\?k=/);
const anon = jar();
assert.equal(ok(await admin('overview')).tagTemplateUrl, BASE.replace(/\/?$/, '/') + 't/00000000000000');
// UID ミラーで来たタグ：小文字にそろえてタグのページへ
let r = await get('/t/' + A.uid);
assert.equal(r.status, 302);
assert.equal(r.headers.get('location'), BASE + '/?k=' + A.keychainId);
assert.match(r.headers.get('cache-control') || '', /no-store/);
// ミラーが効いていない（全部 0）・形がおかしい
r = await get('/t/00000000000000');
assert.equal(r.status, 200);
assert.match(await r.text(), /タグの設定が終わっていません/);
assert.equal((await get('/t/xyz')).status, 404);
assert.equal((await get('/t/04A1B2C3D4E5F')).status, 404);
assert.equal((await get('/t/04A1B2C3D4E5FG')).status, 404);

step('未登録のタグ');
assert.equal(ok(await api(anon, 'tag', { k: A.keychainId })).state, 'unregistered');
assert.equal(ok(await admin('overview')).rows.length, 1); // 見ただけでは作らない（デモだけ）
assert.equal(ok(await api(anon, 'tag', { k: 'nope123' })).state, 'unknown');
assert.equal(ok(await api(anon, 'tag', { k: '00000000000000' })).state, 'unknown');
ng(await api(anon, 'claim', { k: 'nope123' }));

step('URLだけ');
const ca = ok(await api(anon, 'claim', { k: A.keychainId }));
ok(await api(jar(), 'claim', { k: A.keychainId })); // 登録を終えるまでは、ほかの人もはじめられる（作り直さない）
assert.equal(ok(await admin('overview')).rows.length, 2);
ng(await api(anon, 'claim_url', { claimToken: ca.claimToken, url: 'javascript:alert(1)' }), 'url');
ok(await api(anon, 'claim_url', { claimToken: ca.claimToken, url: 'https://example.com/me' }));
r = await get('/?k=' + A.keychainId);
assert.equal(r.status, 302);
assert.equal(r.headers.get('location'), 'https://example.com/me');
r = await get('/t/' + A.uid);
assert.equal(r.status, 302);
assert.equal(r.headers.get('location'), 'https://example.com/me');
r = await get('/?k=' + A.keychainId + '&setup=1');
assert.equal(r.status, 200);
assert.equal(ok(await api(anon, 'tag', { k: A.keychainId, setup: true })).state, 'url');
// 登録したあとは、ほかの人がタッチしても変えられない（変えるのは管理画面で持ち主を外してから）
ng(await api(jar(), 'claim', { k: A.keychainId }), 'registered');
ng(await api(anon, 'claim_url', { claimToken: ca.claimToken, url: 'https://example.com/x' }), 'claim');

step('新規登録');
const me = jar();
const cb = ok(await api(me, 'claim', { k: B.keychainId }));
// 同時に別の人も登録をはじめていた：先に終えた人が持ち主（あとの人は登録済みになる）
const late = jar();
const cbLate = ok(await api(late, 'claim', { k: B.keychainId }));
ng(await api(me, 'signup_start', { email: 'bad', password: 'password1' }), 'email');
ng(await api(me, 'signup_start', { email: 'hana@example.com', password: 'short' }), 'password');
const su = ok(await api(me, 'signup_start', { email: 'Hana@Example.com', password: 'password1' }));
assert.equal(su.email, 'hana@example.com');
assert.match(su.devCode, /^\d{6}$/);
ng(await api(me, 'signup_finish', { ticket: su.ticket, code: su.devCode === '000000' ? '111111' : '000000' }), 'code');
ok(await api(me, 'signup_finish', { ticket: su.ticket, code: su.devCode }));
ng(await api(me, 'signup_finish', { ticket: su.ticket, code: su.devCode }), 'expired');
ng(await api(jar(), 'signup_start', { email: 'hana@example.com', password: 'password1' }), 'exists');
let kc = ok(await api(me, 'claim_attach', { claimToken: cb.claimToken })).keychain;
assert.equal(kc.name, '');
ng(await api(anon, 'claim', { k: B.keychainId }), 'registered');
ng(await api(late, 'claim_url', { claimToken: cbLate.claimToken, url: 'https://example.com/steal' }), 'registered');

step('プロフィール・画像・目印');
ng(await api(me, 'profile_save', { k: B.keychainId, name: '', comment: '' }), 'name');
ng(await api(me, 'profile_save', { k: B.keychainId, name: 'はなこ', links: [{ label: 'X', url: 'ftp://x' }] }), 'links');
kc = ok(await api(me, 'profile_save', { k: B.keychainId, name: 'はなこ', comment: 'VRでイラスト描いてます。'.repeat(5), links: [{ label: 'X', url: 'https://x.com/hanako' }, { label: '悪い', url: 'https://booth.pm' }, { label: 'X', url: '' }] })).keychain;
assert.equal(Array.from(kc.comment).length, 40);
assert.deepEqual(kc.links, [{ label: 'X', url: 'https://x.com/hanako' }, { label: 'リンク', url: 'https://booth.pm' }]);
kc = ok(await api(me, 'thumb_save', { k: B.keychainId, image: PNG })).keychain;
assert.ok(kc.thumbUrl);
kc = ok(await api(me, 'marker_save', { k: B.keychainId, side: 'front', image: PNG })).keychain;
assert.ok(kc.hasFront && !kc.hasBack);
ng(await api(anon, 'profile_save', { k: B.keychainId, name: 'x' }), 'login');

step('持ち主と他の人の見え方');
let t = ok(await api(me, 'tag', { k: B.keychainId }));
assert.equal(t.state, 'own');
t = ok(await api(anon, 'tag', { k: B.keychainId }));
assert.equal(t.state, 'profile');
assert.equal(t.ready, true);
assert.equal(t.ar, null);
assert.equal(t.profile.name, 'はなこ');
assert.equal((await get(t.profile.thumbUrl)).status, 200);
assert.equal((await get('/api/image?k=' + B.keychainId + '&side=front')).status, 403);
assert.equal((await get('/api/image?k=' + B.keychainId + '&side=front', me)).status, 200);
ng(await api(anon, 'marker_images', { k: B.keychainId }), 'forbidden');
ng(await api(me, 'ar_set', { k: B.keychainId, mode: '60' }), 'notready');

step('VRoid Hub 連携とキャラ');
ng(await api(me, 'characters'), 'vroid');
const linkUrl = ok(await api(me, 'vroid_link_url', { back: BASE + '/?k=' + B.keychainId + '&step=pick' })).url;
r = await fetch(linkUrl, { redirect: 'manual' });
const cbUrl = r.headers.get('location');
assert.ok(cbUrl.startsWith(BASE + '/oauth/callback'));
// 別の人のクッキーでは保存しない
const other = jar();
r = await get(cbUrl.replace('mockcode', 'mockcode'), other);
assert.equal(r.status, 200); // メッセージのページ（state はここで使い切る）
const linkUrl2 = ok(await api(me, 'vroid_link_url', { back: BASE + '/?k=' + B.keychainId + '&step=pick' })).url;
r = await fetch(linkUrl2, { redirect: 'manual' });
r = await get(r.headers.get('location'), me);
assert.equal(r.status, 302);
assert.equal(r.headers.get('location'), BASE + '/?k=' + B.keychainId + '&step=pick');
const ch = ok(await api(me, 'characters'));
assert.equal(ch.characters.length, 2);
assert.ok(ok(await api(me, 'preview_model', { characterId: '1001' })).url.includes('/model/'));
ng(await api(me, 'set_character', { k: B.keychainId, characterId: '9999' }));
kc = ok(await api(me, 'set_character', { k: B.keychainId, characterId: '1001' })).keychain;
assert.equal(kc.character.name, 'テストキャラA');
assert.equal(kc.arReady, true);

step('ARを見せる');
ng(await api(me, 'ar_set', { k: B.keychainId, mode: '15' }));
kc = ok(await api(me, 'ar_set', { k: B.keychainId, mode: '60' })).keychain;
const until = new Date(kc.arUntil).getTime() - Date.now();
assert.ok(until > 59 * 60000 && until <= 60 * 60000, String(until));
t = ok(await api(anon, 'tag', { k: B.keychainId }));
assert.ok(t.ar);
const mi = ok(await api(anon, 'marker_images', { k: B.keychainId }));
assert.equal(mi.images.length, 1);
assert.equal((await get(mi.images[0].url)).status, 200);
ok(await api(anon, 'model_url', { k: B.keychainId }));
const lic = await (await fetch('http://localhost:8788/_issued')).json();
assert.equal(lic.at(-1).multiplay, true);
ok(await api(me, 'model_url', { k: B.keychainId }));
assert.equal((await (await fetch('http://localhost:8788/_issued')).json()).at(-1).multiplay, false);
kc = ok(await api(me, 'ar_set', { k: B.keychainId, mode: 'today' })).keychain;
const end = new Date(kc.arUntil);
assert.equal(end.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }), '00:00');
kc = ok(await api(me, 'ar_set', { k: B.keychainId, mode: 'off' })).keychain;
assert.equal(kc.arUntil, '');
ng(await api(anon, 'model_url', { k: B.keychainId }), 'forbidden');

step('ログインして 2 個目を同じ内容で追加');
const me2 = jar();
ng(await api(me2, 'login_start', { email: 'hana@example.com', password: 'wrongpass' }), 'credentials');
ng(await api(me2, 'login_start', { email: 'nobody@example.com', password: 'password1' }), 'credentials');
const li = ok(await api(me2, 'login_start', { email: 'hana@example.com', password: 'password1' }));
ok(await api(me2, 'login_finish', { ticket: li.ticket, code: li.devCode }));
const cc = ok(await api(me2, 'claim', { k: C.keychainId }));
kc = ok(await api(me2, 'claim_attach', { claimToken: cc.claimToken, copyFrom: B.keychainId })).keychain;
assert.equal(kc.name, 'はなこ');
assert.equal(kc.character.name, 'テストキャラA');
assert.ok(kc.thumbUrl);
assert.equal(kc.hasFront, false);
const mine = ok(await api(me2, 'mine'));
assert.equal(mine.keychains.length, 2);
assert.equal(ok(await api(me2, 'tag', { k: C.keychainId })).keychainCount, 2);

step('パスワードの決め直し');
const rs = ok(await api(jar(), 'reset_start', { email: 'nobody@example.com' }));
assert.equal(rs.devCode, undefined);
const me3 = jar();
const rs2 = ok(await api(me3, 'reset_start', { email: 'hana@example.com' }));
ok(await api(me3, 'reset_finish', { ticket: rs2.ticket, code: rs2.devCode, password: 'newpassword' }));
ng(await api(me, 'mine'), 'login'); // 前のログインは消える
ok(await api(me3, 'mine'));

step('デモ用タグ・管理画面');
const ov = ok(await admin('overview'));
assert.equal(ov.rows.length, 4);
const rowB = ov.rows.find((x) => x.keychainId === B.keychainId);
assert.equal(rowB.kind, 'profile');
assert.equal(rowB.email, 'hana@example.com');
assert.equal(rowB.verified, true);
assert.equal(rowB.vroid, 'モック太郎');
assert.equal(ov.rows.find((x) => x.keychainId === A.keychainId).linkUrl, 'https://example.com/me');
assert.equal((await fetch(BASE + '/admin/api/image?k=' + demo.keychainId + '&side=front')).status, 200);
assert.equal(rowB.uid, B.uid);
assert.equal(rowB.tagUrl, BASE.replace(/\/?$/, '/') + 't/' + B.uid);
assert.deepEqual(ov.rows.filter((x) => x.isDemo).map((x) => x.keychainId), [demo.keychainId]);
assert.equal(ov.rows.find((x) => x.isDemo).uid, '');
assert.equal((await admin('issue', { count: 3 })).status, 'error'); // 番号の発行はもうない
assert.equal((await admin('codes')).status, 'error');
// 番号は通し番号
assert.deepEqual(ov.rows.filter((x) => !x.isDemo).map((x) => x.number).sort(), ['K-0002', 'K-0003', 'K-0004']);
const numOf = (id) => ov.rows.find((x) => x.keychainId === id).number;
assert.ok(rowB.createdAt && rowB.accountId && rowB.frontUrl !== undefined);
// 持ち主を外す：番号を入れないと動かない
assert.equal((await admin('reset', { keychainId: C.keychainId })).status, 'error');
assert.equal((await admin('reset', { keychainId: C.keychainId, confirm: 'K-9999' })).status, 'error');
// 持ち主を外す：このキーホルダーだけ未登録に戻り、アカウントともう 1 個は残る
ok(await admin('reset', { keychainId: C.keychainId, confirm: numOf(C.keychainId) }));
const tc = ok(await api(anon, 'tag', { k: C.keychainId }));
assert.equal(tc.state, 'unregistered');
assert.equal(tc.profile, undefined); // 前の持ち主のプロフィールは返さない
assert.notEqual((await get('/api/image?k=' + C.keychainId + '&side=thumb')).status, 200);
assert.equal(ok(await api(me3, 'mine')).keychains.length, 1);
assert.equal(ok(await api(me3, 'tag', { k: B.keychainId })).state, 'own');
// 外したあとは、次にタッチした人が持ち主になれる
const next = jar();
const cn = ok(await api(next, 'claim', { k: C.keychainId }));
ok(await api(next, 'claim_url', { claimToken: cn.claimToken, url: 'https://example.com/next' }));
// URLだけのものも、外せばまた登録できる
ok(await admin('reset', { keychainId: A.keychainId, confirm: numOf(A.keychainId).toLowerCase() }));
assert.equal(ok(await api(anon, 'tag', { k: A.keychainId })).state, 'unregistered');
// 外したタグに触ると、前の URL へは飛ばず、はじめての画面が出る（キャッシュもしない）
r = await get('/?k=' + A.keychainId);
assert.equal(r.status, 200);
assert.match(r.headers.get('cache-control') || '', /no-store/);
r = await get('/t/' + A.uid);
assert.equal(r.headers.get('location'), BASE + '/?k=' + A.keychainId);
// キーホルダーを消す：行と画像が消え、アカウントともう 1 個は残る。同じタグをまたタッチすると持ち主待ちとしてまた増える
assert.equal((await admin('delete', { keychainId: C.keychainId })).status, 'error');
ok(await admin('delete', { keychainId: C.keychainId, confirm: numOf(C.keychainId) }));
assert.equal(ok(await admin('overview')).rows.some((x) => x.keychainId === C.keychainId), false);
assert.equal((await admin('delete', { keychainId: C.keychainId, confirm: numOf(C.keychainId) })).status, 'error');
assert.equal(ok(await api(me3, 'mine')).keychains.length, 1);
ok(await api(jar(), 'claim', { k: C.keychainId }));
const again = ok(await admin('overview')).rows.find((x) => x.keychainId === C.keychainId);
assert.equal(again.kind, '');
assert.equal(again.name, '');
// デモも消せる（標準マーカーの画像ごと）
ok(await admin('delete', { keychainId: demo.keychainId, confirm: numOf(demo.keychainId) }));
assert.equal((await fetch(BASE + '/admin/api/image?k=' + demo.keychainId + '&side=front')).status, 404);
assert.equal((await fetch(BASE + '/admin/api', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{"action":"overview"}' })).status, 403);
assert.equal((await fetch(BASE + '/api', { method: 'POST', headers: { Origin: 'https://evil.example', 'Content-Type': 'application/json' }, body: '{"action":"tag"}' })).status, 403);

console.log('\nぜんぶ OK');
