# プリントキーホルダーAR

NFC（NTAG213）付きのプリントキーホルダーにスマホをタッチすると、持ち主が設定した VRoid Hub のキャラを 3D で見られ、
「ARで見る」でキーホルダーの絵（表・裏）の上にキャラが出る Web アプリです。

- **自分のキーホルダー**：そのまま 3D プレビュー → AR
- **他の人のキーホルダー**：持ち主に「見たい」が届き、持ち主がマイキーホルダー画面で「見せる」を押したときだけ見える（毎回承認、見られるのは 24 時間）
- **キャラの登録**：受付フォーム（ohatsui-square-uketsuke）の「ARキャラ（任意）」で VRoid Hub にログインして選ぶ。あとからマイキーホルダーで変えられる

## 画面

| ページ | 内容 |
| --- | --- |
| `index.html?u=ユーザーID` | タッチで開くページ。NFC タグにはこの URL を書く（固定・署名なし） |
| `ar.html?u=ユーザーID` | WebAR（MindAR の画像認識）。マーカーはそのユーザーのキーホルダー画像 |
| `my.html` | マイキーホルダー。VRoid Hub ログイン、アバター変更、「見たい」への返事、見せている人の取り消し |
| `pick.html?pick=トークン&ret=注文画面のURL` | 受付フォームから開く。VRoid Hub にログインしたらすぐ注文画面に戻る（キャラは注文画面の中で選ぶ） |

## しくみ

```
スマホ（GitHub Pages など）            GAS（gas/コード.gs）                 VRoid Hub
index / ar / my.html  ── POST ──▶  ログイン(OAuth+PKCE)・承認・記録  ── API ──▶  download_licenses
        ▲                              │ 一時URL（S3）を返す                      （自分）
        └──────── VRM を直接ダウンロード ◀┘                                       /multiplay（他の人）
```

- 3D 表示は three.js + [@pixiv/three-vrm](https://github.com/pixiv/three-vrm)、AR は [MindAR](https://github.com/hiukim/mind-ar-js)（ライブラリは `npm run build` で `site/vendor/` に入れる。CDN は使わない）
- AR のマーカー（.mind）は初回にスマホの中で作り、端末に保存して使い回す
- `config.js` の `API_URL` が空のあいだは**デモモード**（サーバーなし。マイキーホルダーのデモ欄で VRM と画像を選んで試せる）

## VRoid Hub のキャラをブラウザで出してよいか（2026-12-11 時点で調べたこと）

- **自分のキャラをブラウザで表示するのは公式の使い方**。pixiv 公式の [VRoidHub-API-Example](https://github.com/pixiv/VRoidHub-API-Example) が、サーバーでダウンロード用の一時URLを取り、ブラウザで VRM を読み込んで three-vrm で表示している。このアプリも同じ流れ
- API の公開告知でも「ブラウザで動く 3D キャラ撮影アプリ」などが例に挙がっている。**審査前のアプリ**は「自分がアップロードしたモデル」と「ダウンロード許可のモデル」だけ。審査後は「投稿者以外の利用OK」のモデルも使える
- ログインには client_secret が要る（PKCE 必須）ので、トークンの交換はサーバー（GAS）で行う
- **他の人に見せる**のはマルチプレイ用ライセンス（`POST /api/download_licenses/multiplay`、発行者以外も使える）で実装した。ただし、これを **Web ブラウザで、マルチプレイSDK以外から使ってよいか**と、**非公開キャラでも使えるか**は、公開ドキュメントには書かれていない → pixiv に確認が必要
- 審査を受けるアプリは「モデルデータ利用条件」の表示が必要。3D プレビューの下に表示している
- 読めなかったもの：VRoid Hub 利用規約のページと開発者利用規約の本文（取得できず）

## ローカルで試す

```
npm ci --ignore-scripts
npm run build
npm run serve   # http://localhost:8080/my.html
```

デモ：マイキーホルダーのデモ欄で VRM ファイルとキーホルダー画像を追加 →「VRoid Hubでログイン」（デモでは押すだけ）→ キャラを選ぶ →
「他の人として見る」を別タブで開くと「見たい」が届く。

## 公開

- `.github/workflows/deploy-pages.yml`：リポジトリ変数 `PAGES_ENABLED=true` で main への push ごとに GitHub Pages へ公開。`KAR_API_URL` に GAS の /exec URL
- 非公開リポジトリの GitHub Pages は有料プランが必要。使えない場合はリポジトリを公開にするか、別の静的ホスティングに `site/` を置く
- カメラを使うので https 必須

## サーバー（GAS）

`gas/README.md` を参照。
