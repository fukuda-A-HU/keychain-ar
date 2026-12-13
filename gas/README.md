# GAS（ログイン・承認・VRM の一時URL）

## 1. VRoid Hub に連携アプリケーションを登録

1. <https://hub.vroid.com/developer/registration> で開発者登録
2. <https://hub.vroid.com/oauth/applications> で「新しいアプリケーション」
   - スコープ：`default`
   - リダイレクトURI：この GAS のウェブアプリの `/exec` URL（手順 2 のあとで入れる）
3. アプリケーションID（client_id）とシークレット（client_secret）を控える

## 2. GAS をデプロイ

1. <https://script.google.com/> で新しいプロジェクトを作り、`コード.gs` と `appsscript.json` を貼る（clasp でも可）
2. 「デプロイ」→「新しいデプロイ」→ ウェブアプリ、実行ユーザー「自分」、アクセス「全員」
3. 表示された `/exec` URL を、VRoid Hub のリダイレクトURI と Web 側の `KAR_API_URL`（または `web/js/config.js` の `API_URL`）に入れる

## 3. Script Properties

| プロパティ | 値 |
| --- | --- |
| `VROID_CLIENT_ID` | VRoid Hub のアプリケーションID |
| `VROID_CLIENT_SECRET` | シークレット（**公開しない**） |
| `APP_URL` | Web アプリの URL（例 `https://fukuda-a-hu.github.io/keychain-ar/`） |
| `REDIRECT_URI` | 空でよい（このウェブアプリの /exec を使う）。違う URL を登録したときだけ |
| `LINK_SECRET` | 受付フォームの GAS と同じ合言葉（長いランダム文字列） |

`DATA_SHEET_ID`（スプレッドシート「keychain-ar_データ」）と `IMAGE_FOLDER_ID`（Drive「keychain-ar_マーカー画像」）は初回に自動で作られる。
VRoid Hub のトークンは Script Properties（`tok_ユーザーID`）に保存する。

## 操作（POST、JSON を text/plain で送る）

| action | 誰が | 内容 |
| --- | --- | --- |
| `login_url` | 持ち主 | VRoid Hub の認可画面 URL。戻り先は `doGet` → `my.html#sid=…` |
| `me` / `logout` | 持ち主 | 自分の情報 / ログアウト |
| `characters` / `set_avatar` | 持ち主 | 自分のキャラ一覧 / アバターに設定 |
| `view` | 誰でも | タッチしたとき。他の人なら「見たい」を作る（5 分）。`k`（キーホルダーID）があれば、お客さんが付けたリンクを `link` で返す（承認なしでも返す） |
| `model_url` | 自分・承認された人 | VRM の一時URL（自分は通常、他の人はマルチプレイ用ライセンス） |
| `marker_images` | 自分・承認された人 | AR のマーカー画像 |
| `pending` / `answer` / `revoke` | 持ち主 | 「見たい」の一覧 / 返事 / 見せるのをやめる |
| `pick_done` | pick.html | ログインしたユーザーを、フォームが作ったトークンに結びつける |
| `pick_status` / `pick_characters` / `pick_set` | 受付フォーム | トークンでログイン済みかを見る / キャラ一覧 / キャラを選ぶ |
| `demo_keychain` | my.html?demo=1 | ログインした本人が、標準マーカーでデモ用キーホルダーを作る（受付番号 DEMO、1人3件まで） |
| `link_keychain` | 受付フォームの GAS | 注文が済んだキーホルダーの表・裏画像と、お客さんのリンク（`linkUrl`、任意・http/https のみ）を登録（`LINK_SECRET`）。返す `viewUrl`（`?u=…&k=…`）をタグに書く |
