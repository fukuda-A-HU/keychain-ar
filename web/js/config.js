// 設定。API_URL を空にすると「デモモード」（サーバーなし、このブラウザの中だけで動く）
export const CONFIG = {
  // サーバー（同じサイトの Worker）。npm run build:demo では空になる
  API_URL: '/api',
  // 受付フォームから来たとき（pick.html）、ログイン後に戻ってよいページのオリジン（このサイト自身はいつでも可）
  RETURN_ORIGINS: ['https://fukuda-a-hu.github.io', 'https://print-form.a-kun-xr.com'],
  // 「見たい」の返事を待つあいだ、何秒ごとに確かめるか
  POLL_SEC: 3,
  // AR でキャラを置く位置（マーカーの横幅 = 1）。キーホルダーは 54×72mm なので高さは約 1.33
  // キャラはカードに垂直に立ち、足をカードの面に置く。OFFSET_Y はカードの中心から上下（+ が絵の上側）
  AR_CHARACTER_HEIGHT: 1.6,
  AR_OFFSET_Y: 0,
};
export const DEMO = !CONFIG.API_URL;
