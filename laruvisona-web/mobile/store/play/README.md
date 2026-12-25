# LARU アプリ：Google Play（Android）へ出すための控え

2026-12-25 から。オーナーの決定「Android 版を今から始める」（iPhone 版 1.0 の審査待ちの間）。

## いまの形

- アプリ ID は `jp.laruvisona.laru`（iPhone 版と同じ値。ストアに出すと変えられない）。配るのは日本だけ。
- ビルドは Mac で行う（Android Studio の Java と `~/Library/Android/sdk`。クラウドの作業場からは Gradle・Google の倉庫に届かない）。
- **Play Console は 12/15 から使っている**：開発者アカウント＝株式会社LaruVisona（組織・本人確認ずみ・info@laruvisona.jp）。アプリ LARU を作り、
  内部テストに 1.0（番号 263491851）を 1 回上げてある。掲載情報・申告・定期購入・お支払い情報は、まだ（12/25 に確かめた）。
- **アップロード鍵は、12/15 に作ったものを使う**：`~/Documents/LARUVisona/機密/LARU_android_upload_key.p12`（別名 laru-upload）。合言葉は Mac の
  キーチェーン（項目名「LARU Android upload key」）。証明書の指紋（SHA-256）は `C4:C5:D7:AB:…:A8:DC`（`android-release.sh` に全部）。
  Google Play は、この鍵の署名しか受け付けない。**新しい鍵は作らない**（12/25 に、これを知らずに `~/.laru-release/android/` に別の鍵を作って
  しまった。Play には登録していないので使えない。`_使わない_20261225` へ寄せた）。
- 版の番号（versionCode）は、日本時間の「yy＋年内の日＋時分」（例 263491851）。前に上げた番号より大きくないと、上げられない。
- アプリ署名の鍵（Google が持つ。お客さまの端末に届く署名）の指紋：`0A:A9:0F:73:30:92:A8:53:BC:09:5A:42:2B:95:11:3A:11:C4:A4:B2:32:2D:A3:3F:FA:B2:57:60:69:63:47:B0`
  （Play Console の「アプリの署名」。larubot 側の `assetlinks.json` に要るのは、これ）。
- 鍵・合言葉・サービスアカウントの JSON は、リポジトリ・チャット・記録に出さない。

| もの | 場所 |
|---|---|
| release の aab・apk を作る | `mobile/scripts/android-release.sh <結果のフォルダ>` |
| Play Console を API で読む・商品を作る・aab を上げる | `mobile/scripts/laru-play.py status｜products｜upload` |
| 商品の一覧（ID・値段・名前） | `mobile/store/play/products.json`（`tests/play-products.test.ts` が食い違いを見つける） |
| 掲載の文 | `mobile/store/play/ja-JP/`（title 30 字・short-description 80 字・full-description 4000 字まで） |
| 道具の確かめ（替え玉） | `tools/isolated/play/play-check.sh` |
| エミュレーターでの通し | `tools/isolated/native/run-native.sh`・`run-laru-native.sh`（android） |

## 掲載の絵（2026-12-25 に作った。Play Console へは、まだ入れていない）

- `graphics/phone/01〜08.png`：スマートフォンの写真（1080×1920・9:16・透明なし）。見出しは、App Store の写真と同じ言葉
- `graphics/feature-graphic.png`：フィーチャー グラフィック（1024×500）。ロゴと「電話・チャット・HP・SEO を、ひとつに。」と、4 つのサービスの名前だけ
- `graphics/icon-512.png`：アイコン（iOS と同じ絵）
- 作り直す：`node store/play/compose-play.mjs`。中の画面（`screens/*.webp`）は、見本の会社で撮ったもの：
  隔離環境で `tools/isolated/native/store-sample.mjs`（見本を整える）→ アプリを、S3 の代わり（127.0.0.1:9820）の写真が出る形で組み立てて
  （`VITE_SUPABASE_URL=http://127.0.0.1:9820`）、縦 760 の画面で、ホーム → 電話 → 受付票 → 会話 → HP → 編集 → プレビュー → 予約管理 → SEO → 記事の順に撮る
- 決まり（Play Console ヘルプ「Add preview assets to showcase your app」。2026-12-25 に確かめた）：
  写真は 2〜8 枚・各辺 320〜3840px・長い辺は短い辺の 2.3 倍まで。おすすめに出るには 1080px 以上を 4 枚以上。
  順位・値段・「無料」・誘う言葉（いますぐ入手 など）・端末の絵は入れない。見出しは絵の 2 割まで。`tests/play-products.test.ts` が大きさを見る
- タブレットの写真は、まだ作っていない（無くても公開できる）

## データ セーフティの答えの下書き（Play Console の「アプリのコンテンツ」。2026-12-25）

iOS の「App のプライバシー」（`ios/App/App/PrivacyInfo.xcprivacy` の 10 種類）と同じ中身を、Google Play の分け方で書く。
どれも「アプリの機能」のため・本人にひも付く・広告や追跡には使わない。画面で入れる前に、Play Console の今の選択肢と見比べる（選択肢の名前は、まだ本物で確かめていない）。

| iOS の種類 | Google Play の分け方（見込み） | 集める | 必須か |
| --- | --- | --- | --- |
| 名前 | 個人情報 → 名前 | はい | 必須（アカウント） |
| メールアドレス | 個人情報 → メールアドレス | はい | 必須（アカウント） |
| ユーザー ID | 個人情報 → ユーザー ID | はい | 必須（アカウント） |
| 電話番号 | 個人情報 → 電話番号 | はい | 任意（受付・サイトに入れたとき） |
| 写真 | 写真と動画 → 写真 | はい | 任意（サイトに写真を入れたとき） |
| メッセージ・お客さま対応 | メッセージ → その他のアプリ内メッセージ | はい | 任意（会話・問い合わせ・お問い合わせの報告） |
| そのほかの内容 | アプリのアクティビティ → その他のユーザー作成コンテンツ | はい | 任意（サイトの文章・記事） |
| デバイス ID | デバイスまたはその他の ID | はい | 任意（通知をオンにしたとき。通知の宛先） |
| 購入の履歴 | 財務情報 → 購入履歴 | はい | 任意（アプリ内課金をしたとき） |

- 第三者との共有：なし（委託先・AI の会社は、当社の代わりに処理する会社。プライバシーポリシーの「情報を預ける会社」）。
- 通信は暗号化している：はい。削除を頼める：はい（アプリの中と、Web のページ）。
- アカウントの削除の URL：`https://laruvisona.jp/account-deletion`
  （オーナーの確認ずみ・2026-12-25。サーバー cb39618。**本番に出した（12/25 18:52）。本番で開けること・プライバシーポリシーからのリンク・サイトマップを確かめた。**
  Google Play は、アプリを使わずに削除を頼める Web のページを求める＝Play Console ヘルプ「Understanding Google Play's app account deletion requirements」）
- プライバシーポリシーの URL：`https://laruvisona.jp/privacy`（LARU アプリの章は `#laru-app`）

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

2026-12-25 に、下の 4 つを Android にも入れた（**Mac の release ビルドは通った＝12/25・aab 516653。エミュレーターでの確かめは `tools/isolated/native/laru-android-check.mjs`**）。

- 「この端末に保存する」（iPhone の「この iPhone に保存」と同じ）：`plugins/laru-keep/android`。
  ログインの控えを、Android Keystore の鍵（使うたびに本人の確かめが要る）で包んで置く。取り出すときは、指紋・顔（強い生体認証）。
  Android 11 からは、画面ロック（PIN・パターン・パスワード）でもよい。置くときは、確かめを出さない（公開鍵で包む）。
  画面の言葉は「生体認証でログイン」「画面ロックでログイン」、端末は「この端末」（`src/device.ts`・`src/keep.ts`）。
- 文字の大きさ：端末の「フォントサイズ」を聞いて、iPhone と同じ仕組み（`--text-k`・0.9〜1.35 倍）で合わせる
  （`LaruDevicePlugin.textScale`・`src/text-size.ts` の `scaleToK`）。WebView が自分で行う拡大は切った（`MainActivity` の `setTextZoom(100)`）。
- 通知の「端末の設定を開く」：このアプリの通知の設定を開く（`LaruDevicePlugin.openNotificationSettings`）。
- バックアップ：端末の中のデータは、バックアップにも機種変更の引っ越しにも入れない（`allowBackup="false"`・`res/xml/data_extraction_rules.xml`）。

そのほか：

- 料金の画面の言葉（Google Play・Google アカウント）は、出し分けが入っている。
- 値段：App Store の日本の値段と同じ（税込の円）。Google Play は細かい値段も付けられるが、2 つのストアでそろえる。

### Mac のエミュレーターで確かめること（上の 4 つ）

道具：`tools/isolated/native/laru-android-check.mjs`（debug-local の apk・偽物の larubot・控えた HP の答え。エミュレーターは `-read-only`）。
画面ロック（PIN）は adb（`locksettings`）で付け外しする。指紋は、設定の画面を adb で進めて登録できたときだけ確かめる。
全部の画面の写真は `laru-screens-walk.mjs --platform android`（控えは `hp-replay.mjs replay --as http://10.0.2.2:3341`）。
この Mac の AVD：Pixel_10（Android 17・API 37・Play ストアつき・16KB ページ）。開発者アカウントは組織用（D-U-N-S は取得ずみ）で作る。


1. ビルドが通る（`scripts/android-release.sh`、または debug の `./gradlew assembleDebug`）。`androidx.biometric:biometric:1.1.0` を取りに行く。
2. この端末に保存する
   - 指紋を登録したエミュレーター（設定 → セキュリティ → 指紋。確かめは `adb -e emu finger touch 1`）：
     スイッチを入れてログイン → ログアウト →「生体認証でログイン」→ 指紋で入れる。やめる（キャンセル）と、ログインの画面のまま。
   - 画面ロック（PIN）だけの端末（Android 11 以上）：「画面ロックでログイン」→ PIN で入れる。
   - 画面ロックの無い端末：スイッチもボタンも出ない。
   - 保存したあとで画面ロックを外す・指紋を登録し直す →「もう無い」として片付けて、メールアドレスとパスワードの欄に戻る。
   - `adb logcat` に、メールアドレス・パスワードが出ていないこと。
3. 文字の大きさ：`adb shell settings put system font_scale 1.3`（戻すときは 1.0）。本文が大きくなり、上の帯と下のタブは崩れない。
   1.0 のとき、これまでと同じ大きさで出る（WebView の拡大を切ったので、ここが変わっていないか）。
4. 通知：通知を止めた状態で、アカウントの画面の「端末の設定を開く」→ このアプリの通知の設定が開く。戻ると、状態が読み直される。
5. バックアップ：`adb shell bmgr backupnow jp.laruvisona.laru` が、対象外（または空）と答える。
