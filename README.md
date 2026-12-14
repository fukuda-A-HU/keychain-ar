# プリントキーホルダーAR

NFC（NTAG213）付きのプリントキーホルダーにスマホをタッチすると、持ち主が設定した VRoid Hub のキャラを 3D で見られ、
「ARで見る」でキーホルダーの絵（表・裏）の上にキャラが出る Web アプリです。

- **自分のキーホルダー**：そのまま 3D プレビュー → AR
- **他の人のキーホルダー**：持ち主に「見たい」が届き、持ち主がマイキーホルダー画面で「見せる」を押したときだけ見える（毎回承認、見られるのは 24 時間）
- **キャラの登録**：受付フォーム（ohatsui-square-uketsuke）の「ARキャラ（任意）」で VRoid Hub にログインして選ぶ。あとからマイキーホルダーで変えられる

## 画面

| ページ | 内容 |
| --- | --- |
| `/?u=ユーザーID&k=キーホルダーID` | タッチで開くページ。NFC タグと QR にはこの URL を書く |
| `/ar?u=…&k=…` | WebAR（MindAR の画像認識）。マーカーはそのキーホルダーの画像 |
| `/my` | マイキーホルダー。VRoid Hub ログイン、アバター変更、「見たい」への返事、取り消し、デモ用キーホルダー（`/my?demo=1`） |
| `/pick?pick=トークン&ret=注文画面のURL` | 受付フォームから開く。ログインしたら注文画面に戻る |
| `/admin` | 管理画面（Cloudflare Access で守る）。デモページの QR、ユーザー・キーホルダー一覧、QR 表示、削除、デモ追加 |

## しくみ

```
スマホ ── keyholder-ar.a-kun-xr.com（Cloudflare Worker 1つ）
          ├ site/（静的ファイル）
          ├ POST /api            ログイン(OAuth+PKCE)・承認・キーホルダー登録（受付フォームのGASからも）
          ├ GET  /api/image      マーカー画像（見てよい人だけ）
          ├ /oauth/callback      VRoid Hub から戻る先
          └ /admin, /admin/api   管理画面（Cloudflare Access のログインが必要）
          D1（keychain-ar）: users / sessions / keychains / requests / oauth_states / pick_tokens
          R2（keychain-ar-images）: kc/<キーホルダーID>/front|back
```

- ログイン状態は Cookie（`kar_sid` は HttpOnly、D1 にはハッシュだけ保存）
- 3D 表示は three.js + [@pixiv/three-vrm](https://github.com/pixiv/three-vrm)、AR は [MindAR](https://github.com/hiukim/mind-ar-js)、QR は qrcode-generator（`npm run build` で `site/vendor/` に入れる。CDN は使わない）
- AR のマーカー（.mind）は初回にスマホの中で作り、端末に保存して使い回す
- `npm run build:demo` で作るとサーバーなしの**デモモード**（ブラウザだけで試せる）

## VRoid Hub のキャラをブラウザで出してよいか（2026-12-11 時点で調べたこと）

- **自分のキャラをブラウザで表示するのは公式の使い方**。pixiv 公式の [VRoidHub-API-Example](https://github.com/pixiv/VRoidHub-API-Example) が、サーバーでダウンロード用の一時URLを取り、ブラウザで VRM を読み込んで three-vrm で表示している。このアプリも同じ流れ
- API の公開告知でも「ブラウザで動く 3D キャラ撮影アプリ」などが例に挙がっている。**審査前のアプリ**は「自分がアップロードしたモデル」と「ダウンロード許可のモデル」だけ。審査後は「投稿者以外の利用OK」のモデルも使える
- ログインには client_secret が要る（PKCE 必須）ので、トークンの交換はサーバー（Worker）で行う
- **他の人に見せる**のはマルチプレイ用ライセンス（`POST /api/download_licenses/multiplay`、発行者以外も使える）で実装した。ただし、これを **Web ブラウザで、マルチプレイSDK以外から使ってよいか**と、**非公開キャラでも使えるか**は、公開ドキュメントには書かれていない → pixiv に確認が必要
- 審査を受けるアプリは「モデルデータ利用条件」の表示が必要。3D プレビューの下に表示している
- 読めなかったもの：VRoid Hub 利用規約のページと開発者利用規約の本文（取得できず）

## ローカルで試す

```
npm ci --ignore-scripts
npx wrangler d1 migrations apply keychain-ar --local
npm run dev        # http://localhost:8787/my
```

`.dev.vars`（コミットしない）にテスト用の値を入れる：`VROID_CLIENT_ID` `VROID_CLIENT_SECRET` `LINK_SECRET` `APP_URL=http://localhost:8787/` `FORM_ORIGINS`、
管理画面を手元で開くなら `DEV_ADMIN_EMAIL`（localhost のときだけ効く）。VRoid Hub の代わりにモックを使うなら `HUB_URL`。

## 本番の準備（最初の1回）

1. `npx wrangler d1 create keychain-ar` → 出た `database_id` を `wrangler.jsonc` に書く
2. `npx wrangler r2 bucket create keychain-ar-images`
3. `npm run db:migrate`
4. 秘密を入れる（値は自分で入力）：`npx wrangler secret put VROID_CLIENT_ID` / `VROID_CLIENT_SECRET` / `LINK_SECRET` / `ADMIN_EMAILS`（管理画面を開けるメール。カンマ区切り）
5. Cloudflare Zero Trust → Access でアプリを作る：`keyholder-ar.a-kun-xr.com/admin*`、許可は自分のメール。チーム名と AUD を `wrangler.jsonc` の `ACCESS_TEAM` `ACCESS_AUD` に書く
6. VRoid Hub のアプリ設定のコールバック URL に `https://keyholder-ar.a-kun-xr.com/oauth/callback` を足す
7. `npm run deploy`（カスタムドメイン `keyholder-ar.a-kun-xr.com` も作られる）

## 受付フォーム側

- `index.html` の `AR_API_URL` を `https://keyholder-ar.a-kun-xr.com/api`、`AR_APP_URL` を `https://keyholder-ar.a-kun-xr.com/` にする
- フォームの GAS のスクリプト プロパティ `AR_LINK_URL` を `https://keyholder-ar.a-kun-xr.com/api` にする（`AR_LINK_SECRET` はこちらの `LINK_SECRET` と同じ値）
- 印刷アプリは変更なし（ログの「NFC URL」をそのまま使う）
- 旧 URL（github.io / GAS）との互換はない
