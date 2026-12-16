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
  // SNS ごとの URL の決まった部分。ID だけ入れれば pre + ID + post の URL になる（ここにないものは URL をそのまま入れる）
  // re は URL から ID を取り出す（編集のときや、URL ごと貼られたとき）。at は先頭の @ を外す
  LINK_SITES: {
    X: { pre: 'https://x.com/', post: '', ph: 'ID（@なし）', re: /^(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/@?([A-Za-z0-9_]+)/i, at: true },
    Instagram: { pre: 'https://www.instagram.com/', post: '/', ph: 'ユーザーネーム', re: /^(?:https?:\/\/)?(?:www\.)?instagram\.com\/@?([A-Za-z0-9_.]+)/i, at: true },
    TikTok: { pre: 'https://www.tiktok.com/@', post: '', ph: 'ユーザー名', re: /^(?:https?:\/\/)?(?:www\.)?tiktok\.com\/@([A-Za-z0-9_.]+)/i, at: true },
    YouTube: { pre: 'https://www.youtube.com/@', post: '', ph: 'ハンドル', re: /^(?:https?:\/\/)?(?:www\.|m\.)?youtube\.com\/@([A-Za-z0-9_.\-]+)/i, at: true },
    BOOTH: { pre: 'https://', post: '.booth.pm/', ph: 'ショップのID', re: /^(?:https?:\/\/)?([a-z0-9\-]+)\.booth\.pm/i },
    pixiv: { pre: 'https://www.pixiv.net/users/', post: '', ph: 'ユーザーID（数字）', re: /^(?:https?:\/\/)?(?:www\.)?pixiv\.net\/(?:[a-z]{2}\/)?users\/(\d+)/i },
    VRChat: { pre: 'https://vrchat.com/home/user/', post: '', ph: 'usr_で始まるID', re: /^(?:https?:\/\/)?(?:www\.)?vrchat\.com\/home\/user\/(usr_[A-Za-z0-9\-]+)/i },
  },
};
