// 設定
export const CONFIG = {
  // サーバー（同じサイトの Worker）
  API_URL: '/api',
  // AR でキャラを置く位置（マーカーの横幅 = 1）。キーホルダーは 54×72mm なので高さは約 1.33
  // キャラはカードに垂直に立ち、足をカードの面に置く。OFFSET_Y はカードの中心から上下（+ が絵の上側）
  AR_CHARACTER_HEIGHT: 1.6,
  AR_OFFSET_Y: 0,
  // ARの目印にする画像の大きさ（キーホルダーの縦横比 54:72 = 3:4）
  MARKER_W: 540,
  MARKER_H: 720,
  // プロフィール画像（正方形）の一辺
  THUMB_SIZE: 720,
  LINK_LABELS: ['X', 'Instagram', 'TikTok', 'YouTube', 'BOOTH', 'pixiv', 'VRChat', 'Webサイト', 'リンク'],
};
