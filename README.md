# プリントキーホルダーAR

NFC（NTAG213）付きのプリントキーホルダーにスマホをタッチすると、持ち主のプロフィール（画像・名前・ひとこと・SNS）が開き、
持ち主が「ARを見せる」をオンにしている間だけ、キーホルダーの絵（表・裏）の上に VRoid Hub のキャラが出る Web アプリです。

- **番号**：管理画面で発行する（注文とはつながない）。タグに `/?k=<番号のID>` を書いてロック、台紙に QR（`/?k=…&setup=1`）
- **はじめてのタッチ**：コードはいらない。最初にタッチした人が持ち主になり、「はじめて登録する」「アカウントを持っている」「URLだけつなぐ」から選ぶ。間違った人が登録したら、管理画面の「持ち主を外す」で未登録に戻す（URL は同じまま、次のタッチがはじめての画面になる。アカウントとほかのキーホルダーは残る）
- **アカウント**：メール＋パスワード、毎回メールの 6 桁コード。1 つのアカウントに複数のキーホルダー（それぞれ別のプロフィール）
- **最初の設定**：プロフィール → キーホルダーの表を撮る → 裏を撮る（スキップ可）→ VRoid Hub 連携とキャラ選び（スキップ可）
- **ARを見せる**：持ち主がオンにした時間（30分・1時間・今日いっぱい）だけ、タッチした人に「ARでキャラを見る」が出る
- **URLだけ**：タッチするとそのまま決めた URL に移る（プロフィールや AR はなし）。変えるときは管理画面で持ち主を外してから登録し直す

## 画面

| ページ | 内容 |
| --- | --- |
| `/?k=…` | タッチで開くページ（登録・ログイン・持ち主の画面・他の人の画面）。URL だけのタグはここで転送 |
| `/?k=…&setup=1` | 台紙の QR。転送せずに開く（URL の変更・持ち主のログイン）。タッチ数に数えない |
| `/` | 自分のキーホルダーの一覧（ログイン中） |
| `/ar.html?k=…` | WebAR（MindAR の画像認識）。マーカーは持ち主が撮った表・裏 |
| `/admin` | 管理画面（Cloudflare Access）。表、番号の発行と印刷用の一覧、未登録の一覧、持ち主を外す |
| `/admin/gmail` | 確認コードを送る Gmail をつなぐ（Cloudflare Access） |

## しくみ

```
スマホ ── keyholder-ar.a-kun-xr.com（Cloudflare Worker 1つ）
          ├ site/（静的ファイル）
          ├ GET  /?k=…           URL だけのタグは 302、ほかはページ
          ├ POST /api            登録・ログイン・プロフィール・AR の時間
          ├ GET  /api/image      プロフィール画像（誰でも）・目印の画像（持ち主か AR 公開中だけ）
          ├ /oauth/callback      VRoid Hub 連携から戻る先
          └ /admin, /admin/api, /admin/gmail   管理画面（Cloudflare Access のログインが必要）
          D1（keychain-ar）: accounts / sessions / email_codes / keychains / claims / oauth_states / settings
          R2（keychain-ar-images）: kc/<ID>/thumb|front|back
```

- ログインは Cookie（`kar_sid` は HttpOnly、D1 にはハッシュだけ保存）。パスワードは PBKDF2-SHA256（回数は `PW_ITERATIONS`、既定 100000）
- 確認コードのメールは Gmail API で送る（送信元は `/admin/gmail` でつなぐ。トークンは D1 の settings）
- 3D 表示は three.js + [@pixiv/three-vrm](https://github.com/pixiv/three-vrm)、AR は [MindAR](https://github.com/hiukim/mind-ar-js)、QR は qrcode-generator（`npm run build` で `site/vendor/` に入れる。CDN は使わない）
- AR のマーカー（.mind）は初回にスマホの中で作り、端末に保存して使い回す（撮り直すと作り直す）
- 他の人のスマホでは VRoid Hub のマルチプレイ用ライセンスでモデルを取る（自分のスマホでは通常のライセンス）

## ローカルで試す

```
npm ci --ignore-scripts
npx wrangler d1 migrations apply keychain-ar --local
node scripts/mock-hub.mjs &   # VRoid Hub のふり（http://localhost:8788）
npm run dev                   # http://localhost:8787/admin で番号を発行 → /?k=…
node scripts/test-api.mjs     # API の一通りの試験
```

`.dev.vars`（コミットしない）の例：`APP_URL=http://localhost:8787/` `HUB_URL=http://localhost:8788` `VROID_CLIENT_ID=test` `VROID_CLIENT_SECRET=test`
`MAIL_DEV=1`（確認コードを画面に出す。localhost のときだけ効く）`DEV_ADMIN_EMAIL=…`（管理画面。localhost のときだけ効く）`PW_ITERATIONS=10000`

## 本番の準備

1. D1 `keychain-ar` と R2 `keychain-ar-images`（作成済み）。`npm run db:migrate`（0002 は前の表を消して作り直す）
2. 秘密（値は自分で入力）：`VROID_CLIENT_ID` `VROID_CLIENT_SECRET` `ADMIN_EMAILS` `GMAIL_CLIENT_ID` `GMAIL_CLIENT_SECRET`
3. Google Cloud で OAuth クライアント（ウェブ アプリ）を作り、承認済みリダイレクト URI に `https://keyholder-ar.a-kun-xr.com/admin/gmail/callback`。Gmail API を有効にする
4. Cloudflare Access のアプリ（`keyholder-ar.a-kun-xr.com/admin*`）。チーム名と AUD は `wrangler.jsonc`
5. VRoid Hub のアプリ設定のコールバック URL：`https://keyholder-ar.a-kun-xr.com/oauth/callback`
6. `npm run deploy` → `/admin/gmail` で Gmail をつなぐ → `/admin` で番号を発行
