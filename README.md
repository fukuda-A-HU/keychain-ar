# プリントキーホルダーAR

NFC（NTAG213）付きのプリントキーホルダーにスマホをタッチすると、持ち主のプロフィール（画像・名前・ひとこと・SNS）が開き、
持ち主が「ARを見せる」をオンにしている間だけ、キーホルダーの絵（表・裏）の上に VRoid Hub のキャラが出る Web アプリです。

- **タグ**：事前の発行はいらない。全タグに同じ URL `https://print-keyholder.a-kun-xr.com/t/00000000000000` を書き、NTAG213 の UID ミラーで読み取りのたびに 0 の部分へチップの UID（16進14桁）が入る。サーバーは知らない UID を、最初にタッチした人が登録をはじめたときに作る（通し番号 K-0001…）。注文とはつながない
- **はじめてのタッチ**：コードはいらない。最初にタッチした人が持ち主になり、「はじめて登録する」「アカウントを持っている」「URLだけつなぐ」から選ぶ。間違った人が登録したら、管理画面の「持ち主を外す」で未登録に戻す（URL は同じまま、次のタッチがはじめての画面になる。アカウントとほかのキーホルダーは残る）
- **アカウント**：メール＋パスワード、毎回メールの 6 桁コード。1 つのアカウントに複数のキーホルダー（それぞれ別のプロフィール）
- **最初の設定**：プロフィール → キーホルダーの表を撮る → 裏を撮る（スキップ可）→ VRoid Hub 連携とキャラ選び（スキップ可）
- **ARを見せる**：持ち主がオンにした時間（30分・1時間・今日いっぱい）だけ、タッチした人に「ARでキャラを見る」が出る
- **URLだけ**：タッチするとそのまま決めた URL に移る（プロフィールや AR はなし）。変えるときは管理画面で持ち主を外してから登録し直す

## 画面

| ページ | 内容 |
| --- | --- |
| `/t/<UID>` | タグから来る入口。URL だけのタグは転送、ほかは `/?k=<uid小文字>` へ。全部 0 は「タグの設定が終わっていません」 |
| `/?k=…` | タッチで開くページ（登録・ログイン・持ち主の画面・他の人の画面）。URL だけのタグはここで転送 |
| `/?k=…&setup=1` | 転送せずに開く（AR から戻るとき・持ち主のログイン）。タッチ数に数えない |
| `/` | 自分のキーホルダーの一覧（ログイン中） |
| `/ar.html?k=…` | WebAR（MindAR の画像認識）。マーカーは持ち主が撮った表・裏 |
| `/admin` | 管理画面（Cloudflare Access）。一覧（キーホルダーごと／持ち主ごと）、1 件の詳細、タグに書く URL（コピー・QR）、デモを 1 つ作る。持ち主を外す・キーホルダーを消すは詳細画面で番号を入れてから（消すと D1 の行と R2 の画像が消える。アカウントは残る） |
| `/admin/gmail` | 確認コードを送る Gmail をつなぐ（Cloudflare Access） |

## しくみ

```
スマホ ── print-keyholder.a-kun-xr.com（Cloudflare Worker 1つ）
          ├ site/（静的ファイル）
          ├ GET  /t/<UID>        タグの入口（UID ミラー）
          ├ GET  /?k=…           URL だけのタグは 302、ほかはページ
          ├ POST /api            登録・ログイン・プロフィール・AR の時間
          ├ GET  /api/image      プロフィール画像（誰でも）・目印の画像（持ち主か AR 公開中だけ）
          ├ /oauth/callback      VRoid Hub 連携から戻る先
          └ /admin, /admin/api, /admin/gmail   管理画面（Cloudflare Access のログインが必要）
          D1（print-keyholder）: accounts / sessions / email_codes / keychains / claims / oauth_states / settings
          R2（print-keyholder-images）: kc/<ID>/thumb|front|back
```

- ログインは Cookie（`pk_sid` は HttpOnly、D1 にはハッシュだけ保存）。パスワードは PBKDF2-SHA256（回数は `PW_ITERATIONS`、既定 100000）
- 確認コードのメールは Gmail API で送る（送信元は `/admin/gmail` でつなぐ。トークンは D1 の settings）
- 差出人は `wrangler.jsonc` の `MAIL_FROM`（いまは a-kun@vsnap.jp）。つないだ Gmail の設定「アカウント → 他のメールアドレスを追加」で確認済みのアドレスにする。空にすると、つないだアカウントから送る
- 3D 表示は three.js + [@pixiv/three-vrm](https://github.com/pixiv/three-vrm)、AR は [MindAR](https://github.com/hiukim/mind-ar-js)、QR は qrcode-generator（`npm run build` で `site/vendor/` に入れる。CDN は使わない）
- AR のマーカー（.mind）は初回にスマホの中で作り、端末に保存して使い回す（撮り直すと作り直す）
- 他の人のスマホでは VRoid Hub のマルチプレイ用ライセンスでモデルを取る（自分のスマホでは通常のライセンス）

## ローカルで試す

```
npm ci --ignore-scripts
npx wrangler d1 migrations apply print-keyholder --local
node scripts/mock-hub.mjs &   # VRoid Hub のふり（http://localhost:8788）
npm run dev                   # http://localhost:8787/t/04A1B2C3D4E5F6 などでタッチのかわり
node scripts/test-api.mjs     # API の一通りの試験
```

`.dev.vars`（コミットしない）の例：`APP_URL=http://localhost:8787/` `HUB_URL=http://localhost:8788` `VROID_CLIENT_ID=test` `VROID_CLIENT_SECRET=test`
`MAIL_DEV=1`（確認コードを画面に出す。localhost のときだけ効く）`DEV_ADMIN_EMAIL=…`（管理画面。localhost のときだけ効く）`PW_ITERATIONS=10000`

## 本番の準備

1. D1 `print-keyholder` と R2 `print-keyholder-images`。`npm run db:migrate`
2. 秘密（値は自分で入力）：`VROID_CLIENT_ID` `VROID_CLIENT_SECRET` `ADMIN_EMAILS` `GMAIL_CLIENT_ID` `GMAIL_CLIENT_SECRET`
3. Google Cloud で OAuth クライアント（ウェブ アプリ）を作り、承認済みリダイレクト URI に `https://print-keyholder.a-kun-xr.com/admin/gmail/callback`。Gmail API を有効にする
4. Cloudflare Access のアプリ（`print-keyholder.a-kun-xr.com/admin*`）。チーム名と AUD は `wrangler.jsonc`
5. VRoid Hub のアプリ設定のコールバック URL：`https://print-keyholder.a-kun-xr.com/oauth/callback`
6. `npm run deploy` → `/admin/gmail` で Gmail をつなぐ

## NFC タグに書く（管理画面から・Android の Chrome）

UID ミラーが効かないタグでも使える方法。管理画面の「タグに書き込む」→「書き込みを始める」で、タグを 1 枚ずつ当てると、そのタグの UID 入りの URL（`/t/<UID>`）を書く（Web NFC）。書き終わると震えるので次のタグに替える。サーバー側の受け方は UID ミラーと同じ（最初にタッチした人が持ち主）。ロックはしないので、必要なら TagWriter などで別にかける

## NFC タグに書く（NXP TagWriter・Android / iPhone）

1. 「Write tags」→「New dataset」→「Link」（URL）を選び、`https://print-keyholder.a-kun-xr.com/t/00000000000000` を入れる（0 は 14 個）
2. 書き込みの設定（Configure / Advanced）で「Enable UID mirror」をオンにし、ミラーの位置を URL 末尾の 0 の先頭に合わせる（TagWriter は URL に 0 を 14 個置けば自動で選ぶことが多い）。カウンタのミラーはオフ
3. タグに書く → スマホでタッチして、URL の 0 がタグごとの英数字に変わり、はじめての画面が出るのを確かめる
4. 問題なければ書き込み保護（Lock / Password protect）をかける。**ロックするとやり直せない**ので、試してからにする
5. 0 のまま開く（「タグの設定が終わっていません」）なら、UID ミラーがオンになっていない
