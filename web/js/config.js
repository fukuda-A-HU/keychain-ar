// 設定。API_URL が空のあいだは「デモモード」（サーバーなし、このブラウザの中だけで動く）
export const CONFIG = {
  // GAS ウェブアプリの /exec URL（gas/README.md）。ビルド時に KAR_API_URL でも差し替えられる
  API_URL: '',
  // 受付フォームから来たとき（pick.html）、ログイン後に戻ってよいページのオリジン（このサイト自身はいつでも可）
  RETURN_ORIGINS: ['https://fukuda-a-hu.github.io', 'https://print-form.a-kun-xr.com'],
  // 「見たい」の返事を待つあいだ、何秒ごとに確かめるか
  POLL_SEC: 3,
  // AR でキャラを置く位置（マーカーの横幅 = 1）。キーホルダーは 54×72mm なので高さは約 1.33
  AR_CHARACTER_HEIGHT: 1.6,
  AR_OFFSET_Y: -0.66,
  AR_OFFSET_Z: 0.05,
};
export const DEMO = !CONFIG.API_URL;
