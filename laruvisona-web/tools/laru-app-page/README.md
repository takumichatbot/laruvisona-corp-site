# アプリの紹介ページ（laruvisona.jp/app）

オーナーの答え（2026-12-26）：「アプリの公開と同じ日に出していいよ。超最高なページにしてね」。**アプリが公開されるまで、main に入れない。**

## 公開の日の手順

1. ストアで公開されたことを確かめる（App Store と Google Play は、別の日でもよい。片方だけ出た日は、もう片方は「審査中」のまま出る）。
2. `lib/laru-app.ts` の、出たほうの `released` を `true` にする。替わるのは、ストアのボタン 2 か所・スマホの下の入口・iPhone の Safari の上の帯・構造化データ。
3. 値段が変わっていないかを見る：`LARU_PRODUCTS_JSON=<アプリの mobile/store/play/products.json> node --import ./tests/_resolve-ts.mjs --test tests/laru-app-page.test.ts`
4. `npm test`・`npx tsc --noEmit -p .`・eslint・本番と同じ組み立て。最新の main の上に載せてから、早送りで出す。
5. 本番で見る：https://laruvisona.jp/app が 200、`/laru-app/og.jpg` が 200、`/sitemap.xml` に `/app` がある、会社のサイトの下の帯（トップ・ほかのページ）から開ける、ストアのボタンが本物のページへ行く、右下のチャットとスマホの下の入口が重ならない。
6. もう片方のストアが出た日は、2 と 4 と 5 だけ。

## 番号の用意代（LARU CALL・はじめの 1 回だけ ¥1,100）を、アプリで取り始めた日

`lib/laru-app.ts` の `CALL_NUMBER_FEE.live` を `true` にして出す（料金の「電話」の行と、開いた中の一覧に出る）。それより前には出さない。

## 中身を直すとき

- 文：各サービスのひとことは、公開ページ・ストアの説明文と同じ言葉のまま。できないこと・確かめていない数字は書かない。
- アプリの画面の写し：`tools/isolated/v2/app-page-shots.mjs`（隔離環境で撮る）→ `node tools/laru-app-page/build-screens.mjs <置き場所>`。押せる所の位置も、いっしょに替わる。
- 共有の画像：手元で `next dev` を立てて `node tools/laru-app-page/og.mjs http://localhost:3111`。
- 水のしずくと輪は `components/laru-app/water.ts`（WebGL）。描けない端末では、`ring-dark.webp` とガラス玉に替わる（`data-water="off"`）。手元では `?t=8` で、その秒の形のまま止まる。
