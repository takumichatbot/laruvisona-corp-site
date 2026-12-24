# LARU アプリ：Google Play（Android）へ出すための控え

2026-12-25 から。オーナーの決定「Android 版を今から始める」（iPhone 版 1.0 の審査待ちの間）。

## いまの形

- アプリ ID は `jp.laruvisona.laru`（iPhone 版と同じ値。ストアに出すと変えられない）。配るのは日本だけ。
- ビルドは Mac で行う（Android Studio の Java と `~/Library/Android/sdk`。クラウドの作業場からは Gradle・Google の倉庫に届かない）。
- 鍵と合言葉は Mac の `~/.laru-release/android/` にだけ置く。リポジトリ・チャット・記録に出さない。

| もの | 場所 |
|---|---|
| 署名の鍵（アップロード用）を作る | `mobile/scripts/android-keystore.sh <結果のフォルダ>` |
| release の aab・apk を作る | `mobile/scripts/android-release.sh <結果のフォルダ>` |
| Play Console を API で読む・商品を作る・aab を上げる | `mobile/scripts/laru-play.py status｜products｜upload` |
| 商品の一覧（ID・値段・名前） | `mobile/store/play/products.json`（`tests/play-products.test.ts` が食い違いを見つける） |
| 掲載の文 | `mobile/store/play/ja-JP/`（title 30 字・short-description 80 字・full-description 4000 字まで） |
| 道具の確かめ（替え玉） | `tools/isolated/play/play-check.sh` |
| エミュレーターでの通し | `tools/isolated/native/run-native.sh`・`run-laru-native.sh`（android） |

## 進める順番

1. エミュレーターで、今のアプリが動くかを確かめる（11 月の通しから 1 か月分の変更が入っている）。
2. 鍵を作って、release の aab を作る。
3. Play Console（オーナーのサインイン）：アプリを作る・掲載の文と写真・データセーフティ・対象年齢・審査用のログイン情報・配る国＝日本。
   **最初の 1 回の aab は、画面から内部テストへ上げる**（API は、1 つ上がっているアプリにしか使えない）。
4. Google Cloud：サービスアカウント（Play Developer API）を作り、Play Console の「ユーザーと権限」に招く。
   鍵（JSON）は Mac の `~/.laru-release/android/play-service-account.json` と、Render の `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON` に置く。
5. `laru-play.py products --apply` で、定期購入 21・1 回きり 2 を作る（課金の部品が入った aab が上がったあとでないと作れない）。
6. 購入の知らせ（RTDN）：Pub/Sub のトピックと push の登録（宛先 `https://laruvisona.jp/api/store/google/rtdn`・OIDC つき）。
   Render に `GOOGLE_PLAY_RTDN_AUDIENCE`・`GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT`。Play Console の「収益化のセットアップ」にトピックを入れる。
7. 通知：Firebase に Android アプリを足して `android/app/google-services.json` を置く（あれば `VITE_ANDROID_FCM=1` のビルドになる）。
   サーバーは `FCM_SERVICE_ACCOUNT_JSON`（`lib/app-push-senders.ts`）。そろうと config-check の `appPushAndroid` が ready になる。
8. 内部テスト：ライセンス テスターで購入（お金はかからない）→ 反映 → 解約までを通す。
9. Play の署名の指紋（アプリ署名の鍵とアップロード用の鍵の SHA-256）を larubot 側へ渡す（`assetlinks.json`。文書はオーナーが運ぶ）。
10. 審査へ提出 → 公開。

## Google Play Developer API の覚え書き（2026-12-25 に説明書で確かめた分）

- 定期購入を作る：`POST /androidpublisher/v3/applications/{pkg}/subscriptions?productId=…&regionsVersion.version=…`。
  体は Subscription（`listings[]`・`basePlans[]`）。基本プランは作っただけでは `DRAFT`。
  有効にする：`POST …/subscriptions/{productId}/basePlans/{basePlanId}:activate`。
- 基本プラン：`autoRenewingBasePlanType.billingPeriodDuration`（`P1M`）・`regionalConfigs[]`（`regionCode`・`newSubscriberAvailability`・`price`）。
  `otherRegionsConfig` を付けなければ、新しい国へ自動では出ない。値段は Money（`currencyCode`・`units`・`nanos`）。
- 1 回きりの商品：`PATCH …/onetimeproducts/{productId}?allowMissing=true&updateMask=…&regionsVersion.version=…`（無ければ作る）。
  買う選び方を有効にする：`POST …/oneTimeProducts/{productId}/purchaseOptions:batchUpdateStates`。
  消費するかどうかは、買ったあとに決める（`purchases.products.consume`）。
- aab を上げる：`POST …/edits` → `POST /upload/…/edits/{id}/bundles?uploadType=media` → `PUT …/edits/{id}/tracks/{track}` → `POST …/edits/{id}:commit`。
  内部テストのトラックの名前は、説明書では `qa`（これまでの道具では `internal`）。`laru-play.py` は、アプリにあるほうを使う。
- 掲載の文・写真・データセーフティにも API がある（`edits.listings`・`edits.images`・`applications.dataSafety`）。まだ使っていない。
- **まだ本物で確かめていないこと**：`regionsVersion.version` の値（道具の初めの値は `2022/02`。合わなければ API が断る）、
  1 回きりの商品の URL の大文字・小文字、内部テストのトラックの名前。最初に `status` を流して確かめる。

## iPhone 版との違い（アプリの中）

- 「この iPhone に保存」（Face ID でログイン）：`plugins/laru-keep` は iOS だけ。Android は、指紋・顔（BiometricPrompt）で同じことができるように作る。
- 通知の「設定を開く」：iOS だけ（`push.ts` の `canOpenSettings`）。Android は言葉で案内している。
- 料金の画面の言葉（Google Play・Google アカウント）は、出し分けが入っている。「iPhone の設定に合わせて変わる」（文字の大きさ）は直す。
- 値段：App Store の日本の値段と同じ（税込の円）。Google Play は細かい値段も付けられるが、2 つのストアでそろえる。
