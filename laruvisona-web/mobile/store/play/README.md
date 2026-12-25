# LARU アプリ：Google Play（Android）へ出すための控え

2026-12-25 から。オーナーの決定「Android 版を今から始める」（iPhone 版 1.0 の審査待ちの間）。

## いまの形

- アプリ ID は `jp.laruvisona.laru`（iPhone 版と同じ値。ストアに出すと変えられない）。配るのは日本だけ。
- ビルドは Mac で行う（Android Studio の Java と `~/Library/Android/sdk`。クラウドの作業場からは Gradle・Google の倉庫に届かない）。
- **Play Console は 12/15 から使っている**：開発者アカウント＝株式会社LaruVisona（組織・本人確認ずみ・info@laruvisona.jp）。アプリ LARU を作り、
  内部テストに 1.0（番号 263491851・12/15）と、**1.0.1（番号 263592308・12/25 23:14 に内部テストへ公開。コミット bcad296＝通知つき・行き先の門入り）**。
  お支払いプロファイル（銀行口座）は登録ずみ。掲載の文（下書き）・申告は 12/25 に入れた（下）。
  **商品は 12/25 にそろえた：定期購入 21・1 回きり 2 が、どれも有効（ACTIVE）・決めた値段どおり**（`laru-play.py status`）。
  **12/25 23:46 に、サーバーの鍵を Render に入れた**（`GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`・`FCM_SERVICE_ACCOUNT_JSON`。本番は 23:51 から）。
  **12/26 00:15 に、購入の知らせ（RTDN）がつながった**（下の節）。**00:17 に、掲載の文と絵を下書きの掲載に入れた**（`laru-play.py listing --apply`。
  Play Console の表示は「審査のために送信する準備ができました」。審査へは送っていない）。
  **00:50 ごろ、内部テストにテスターを付けた**（メーリング リスト「LARU 社内」＝info@laruvisona.jp の 1 人。トラックは「有効」になった）。
  **製品版**：配る国は日本だけ（保存ずみ）。リリースの下書き「1.0.1 (263592308)」を作ってある（未公開。審査へは送っていない。下の「製品版へ出す前に」）。
  まだ：テスト購入の通し（エミュレーターの Google Play に、オーナーが info@ でサインインしてから）・審査への提出。
  263592151（12/25 22:46 に下書きで上げた分）は、行き先の門が入る前のもの。使わない
- **アップロード鍵は、12/15 に作ったものを使う**：`~/Documents/LARUVisona/機密/LARU_android_upload_key.p12`（別名 laru-upload）。合言葉は Mac の
  キーチェーン（項目名「LARU Android upload key」）。証明書の指紋（SHA-256）は `C4:C5:D7:AB:…:A8:DC`（`android-release.sh` に全部）。
  Google Play は、この鍵の署名しか受け付けない。**新しい鍵は作らない**（12/25 に、これを知らずに `~/.laru-release/android/` に別の鍵を作って
  しまった。Play には登録していないので使えない。`_使わない_20261225` へ寄せた）。
- 版の番号（versionCode）は、日本時間の「yy＋年内の日＋時分」（例 263491851）。前に上げた番号より大きくないと、上げられない。
- アプリ署名の鍵（Google が持つ。お客さまの端末に届く署名）の指紋：`0A:A9:0F:73:30:92:A8:53:BC:09:5A:42:2B:95:11:3A:11:C4:A4:B2:32:2D:A3:3F:FA:B2:57:60:69:63:47:B0`
  （Play Console の「アプリの署名」。larubot 側の `assetlinks.json` に要るのは、これ）。
- 鍵・合言葉・サービスアカウントの JSON は、リポジトリ・チャット・記録に出さない。

- **Google Cloud と Firebase（12/25 に作った。info@laruvisona.jp）**：プロジェクト `laruvisona-laru`（名前 LARU・番号 1043443116639・組織 laruvisona.jp）。
  請求先は付けていない（無料トライアルも始めていない）。Firebase は通知（FCM）だけに使う。Google アナリティクスは入れていない。
  - Android アプリ `jp.laruvisona.laru` を登録ずみ。設定ファイルは Mac の `~/.laru-release/android/google-services.json`（リポジトリには入れない。
    無くしたら、Firebase のコンソール → プロジェクトの設定 → マイアプリ から落とし直す）。`android-release.sh` が、ビルドの前に `android/app/` へ置く
  - 有効にした API：Google Play Android Developer API
  - サービスアカウント `laru-server@laruvisona-laru.iam.gserviceaccount.com`（役割：Firebase Cloud Messaging API 管理者）。
    Play Console の「ユーザーと権限」に招待ずみ。**LARU に付けている権限は、サーバーに要る分だけ（12/26 00:20 から）**：
    アプリ情報の閲覧・アプリの品質情報の閲覧（自動で付く）・売上データの表示・注文と定期購入の管理。
    同じ鍵が本番のサーバーにも入っているので、商品・掲載・リリースを変えられる権限は、ふだんは付けない。
    **API で商品・掲載・aab を変えるとき**：Play Console →「ユーザーと権限」→ このサービスアカウント →「アプリの権限」→ LARU の「権限を管理」で、
    「ストアでの表示の管理」（商品・掲載）・「テスト版トラックとしてのアプリのリリース」（aab）・公開前は「未公開のアプリの編集、削除」も足す →
    道具を流す → 同じ画面で外す → `laru-play.py access` で、サーバーの口に届くことを確かめる。
    （12/25 23:03〜12/26 00:20 は、商品 23 個・aab・掲載を入れるために、この 3 つを付けていた）
    減らしたあとの確かめ（12/26 00:26・`access`）：返金・取り消しの一覧 200／定期購入・1 回きりの商品の読み取りは、でたらめのトークンに 400（Invalid Value）
    ＝届いている。`status`（商品 23 個・トラック）も、読み取りの権限だけで読めた。本物の購入での確かめは、テスト購入のときに行う
    **鍵（JSON）は 1 つ**（12/25 22:23 に作った。期限なし）：Mac の `~/Documents/LARUVisona/機密/LARU_google_service_account.json`。
    Play（`laru-play.py` は `LARU_PLAY_SA` で渡す）と FCM（`--key`）の両方に、この 1 つを使う。Render にも、同じ鍵が入っている（12/25 23:46）
  - **鍵を作り直すとき**：組織（laruvisona.jp）には、Google が新しい組織へ最初から入れる決まり `iam.managed.disableServiceAccountKeyCreation`
    （サービスアカウントの鍵を作れない）がかかっている。12/25 は、オーナーに聞いたうえで、①組織の IAM で info@ に「組織ポリシー管理者」を付ける
    ②「組織のポリシー」で、プロジェクト LARU だけ「親のポリシーをオーバーライド → 適用オフ」③鍵を作る ④「親のポリシーを継承する」に戻す
    ⑤役割を外す、の順で行った（外していたのは 22:23〜22:27 の 4 分ほど）。いまは、決まりも役割も元のまま。鍵のページは、Google の本人確認
    （パスキー）を通したブラウザでしか開けない。ダウンロードは Mac の Chrome で行う（Claude の中のブラウザは、保存の窓に答えられない）
- **Play Console の申告（12/25 に入れた。どれも保存だけで、審査へは送っていない）**：
  - ストアの設定：カテゴリ「ビジネス」・連絡先 info@laruvisona.jp・https://laruvisona.jp
  - プライバシー ポリシー https://laruvisona.jp/privacy・広告なし・広告 ID を使わない・行政アプリでない・金融取引機能なし・健康の機能なし・事業者として出す
  - ログインの詳細：審査用アカウント（オーナーが入力）
  - コンテンツのレーティング（IARC。連絡先 info@laruvisona.jp・カテゴリ「その他のすべてのアプリの種類」）：
    同梱の内容に性・暴力・言葉は「いいえ」／ほかの人と文字などでやりとりできる「はい」（主な内容ではない・ヌードと暴力の公開は許可しない・
    ブロックできる・報告できる・チャット モデレートは無い・招待した人だけには絞れない）／アプリから開ける内容（AI が作るものなど）「はい」
    （暴力・性的な内容・不快な表現・違法な薬物は、どれも「いいえ」）／年齢制限のある商品の宣伝や販売が中心「いいえ」／現在地の共有「いいえ」／
    デジタル商品を買える「はい」（運任せの商品は「いいえ」）／現金の報酬・NFT「いいえ」／ブラウザ・検索「いいえ」／ニュース・教育「いいえ」。
    結果：IARC 3 歳以上・ESRB 全ユーザー対象・PEGI 3・USK すべての年齢・ブラジル 14 歳以上（ユーザー インタラクション・アプリ内購入）
  - ターゲット ユーザー：18 歳以上だけ（オーナーの決定）。「Google が未成年と判断したユーザーの使用を制限する（省略可）」は、入れていない
  - データ セーフティ：下の節のとおり 11 種類。「アカウントを消さずに、データの削除を頼めるか（任意）」は、答えていない
    （答えるには、頼み方・消えるデータ・残る期間を書いたページが要る。`/account-deletion` に節を足してから「はい」にする）

| もの | 場所 |
|---|---|
| release の aab・apk を作る | `mobile/scripts/android-release.sh <結果のフォルダ>` |
| Play Console を API で読む・商品を作る・aab を上げる・掲載の文と絵をそろえる | `mobile/scripts/laru-play.py status｜products｜upload｜listing` |
| 鍵が、サーバーの使う口（購入の読み取り）に届くかを確かめる（読むだけ） | `mobile/scripts/laru-play.py access` |
| 商品の一覧（ID・値段・名前） | `mobile/store/play/products.json`（`tests/play-products.test.ts` が食い違いを見つける） |
| 掲載の文 | `mobile/store/play/ja-JP/`（title 30 字・short-description 80 字・full-description 4000 字まで） |
| 道具の確かめ（替え玉） | `tools/isolated/play/play-check.sh` |
| エミュレーターでの通し | `tools/isolated/native/run-native.sh`・`run-laru-native.sh`（android） |

## 掲載の絵（2026-12-25 に作った。12/26 00:17 に、文と一緒に Play Console の下書きの掲載へ入れた）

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

## 購入の知らせ（RTDN。2026-12-26 00:15 につながった）

Google Play → Pub/Sub のトピック → push の登録 → `https://laruvisona.jp/api/store/google/rtdn`（`app/api/store/google/rtdn/route.ts`）。

| もの | 値 |
|---|---|
| トピック | `projects/laruvisona-laru/topics/play-rtdn`（書き込めるのは `google-play-developer-notifications@system.gserviceaccount.com`＝Pub/Sub パブリッシャー） |
| 登録（サブスクリプション） | `play-rtdn-push`：push・宛先 `https://laruvisona.jp/api/store/google/rtdn`・認証あり（サービスアカウント `laru-server@…`・オーディエンスは宛先と同じ）・やり直しは指数バックオフ（10〜600 秒）・応答の期限 30 秒・保持 7 日・有効期限なし |
| 札を作る許し | Pub/Sub の係（`service-1043443116639@gcp-sa-pubsub.iam.gserviceaccount.com`）に、**`laru-server` のサービスアカウントに対してだけ**「サービス アカウント トークン作成者」（プロジェクト全体には付けていない） |
| Render | `GOOGLE_PLAY_RTDN_AUDIENCE=https://laruvisona.jp/api/store/google/rtdn`・`GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT=laru-server@laruvisona-laru.iam.gserviceaccount.com` |
| Play Console | 「収益化のセットアップ」→ リアルタイムの通知を有効にする・通知の内容「定期購入と取り消し済みの購入のみ」・トピック名は上のとおり |

- 通知の内容を「定期購入と取り消し済みの購入のみ」にしているわけ：サーバーが読むのは、定期購入の知らせと、返金・取り消し（1 回きりの商品の分も入る）だけ。
  1 回きりの商品を買ったときは、アプリが買った直後にサーバーへ届ける（知らせには頼らない）。
- 確かめ（12/26 00:15:03 に Play Console の「テスト通知を送信」）：2 秒後に、本番の `/api/store/google/rtdn` に POST が届いて 200
  （Render の記録。送り手の札＝`aud` と `email` が合わなければ 401、Render の鍵や設定が無ければ 404 になる口）。
- Pub/Sub は、請求先（カード）が無くても使えた（無料の枠の中）。
- **組織の決まり「共有先のドメインを制限」（`iam.allowedPolicyMemberDomains`。許可は自分の組織 C02ouqtxx だけ）**のため、Google の送り手
  （`…@system.gserviceaccount.com`）は、そのままではトピックに足せない。12/25 は、オーナーに聞いたうえで、①組織の IAM で info@ に
  「組織ポリシー管理者」を付ける ②「組織のポリシー」で、プロジェクト LARU だけ「親のポリシーをオーバーライド → 交換 → すべて許可」
  ③トピックに送り手を足す・Pub/Sub の係に上の許しを付ける ④「親のポリシーを継承する」に戻す ⑤役割を外す、の順で行った
  （役割は 23:55 ごろ〜00:13、決まりを外していたのは 23:58 ごろ〜00:13 の 15 分ほど）。いまは、決まりも役割も元のまま。
  付けた許しは、決まりを戻しても残る（決まりは、あとから足す分にだけ効く）。
- トピックや登録を作り直すときは、同じ手順が要る。オーナーに、そのつど聞く。

## 製品版へ出す前に（2026-12-26 に、下書きを作って確かめた分）

- **テスト購入には、ライセンス テスターの登録が要る**（12/26 に確かめた）：Play Console ヘルプ（answer/6062777）には「開発者のアカウントは、
  いつもライセンス テスターとして扱われる」とあるが、info@（アカウントの持ち主）でも、登録の前は
  「このバージョンのアプリには、Google Play を通じたお支払いはご利用になれません」になった（手元で入れた apk＝署名が Play のものと違う）。
  「アカウントの管理 → ライセンス テスト」で、メーリング リスト「LARU 社内」（info@）にチェックを入れて保存（03:21）→ エミュレーターで
  Play ストアの控えを消して（`pm clear com.android.vending`）数分 → 「テストカード、常に承認」「請求が行われることはありません」の窓が出た。
  月ごとの定期購入は 5 分ごとに更新され、6 回で終わる。**アプリ（サーバー）が 3 分以内に確認（acknowledge）しないと、Google が自動で払い戻す。**
- **テスト購入の通し（12/26 03:19〜03:45・LARU_Play・release の apk 263592308・運営の試し用のアカウントの会社「テスト」）**：
  - プランの画面：LARU HP は「App Store でご購入いただいたもの。変更・解約は、購入した方の端末で」と出て、ほかの段のボタンは押せない（二重の契約を防ぐ表示）。
    LARUbot の値段（￥5,500・￥27,400・￥55,000）は、Google Play から読めた
  - LARUbot Starter を購入（￥5,500/5 分・テストカード。押したのはオーナー）：`/api/laru/store/intent` 200 → Google の窓 → 知らせ（RTDN）03:27:14 に 200 →
    アプリからの受け渡し `/api/laru/store/google` 03:27:38 に 200（Google に確かめて、確認＝acknowledge まで）
  - larubot の答えは `sandbox_not_allowed`（larubot がテスト購入を写すのは、審査用の会社と、larubot 側で「試し用」の印の付いた会社だけ。「Web の返事 04」）。
    アプリは「試しの購入なので、この会社には反映されません（料金はかかりません）」と出す。**larubot がプランを実際に付ける所は、まだ確かめていない**
    （larubot 側で会社に印を付けてもらってから、アプリの「購入を復元」で確かめる）
  - 自動更新：03:32:19・03:37:18 に知らせ 200（＝確認が済んでいる。済んでいなければ、3 分で払い戻されて更新は来ない）
  - 解約：アプリの「サブスクリプションの管理」→ Google Play の「定期購入」→「定期購入を解約」。知らせ 03:41:33（解約）・03:42:15（終了）に 200。
    アプリは「無料プラン」「購入する」の表示に戻った。サーバーの記録に、エラーは 1 つも無い
  - まだ：larubot での反映・LARU HP のプランを Google で買う道・追加の件数（1 回きり）・返金の知らせ・Google Play から入れた版（署名が Google のもの）での通し
- **テスト購入用のエミュレーター「LARU_Play」**（12/26 00:45 に作った）：いつもの確かめ用の Pixel_10 と同じ設定（Android 17・Play ストアつき）で、
  中身は新品。Google アカウントを入れるのは、こちらだけ（Pixel_10 は、read-only で使い続ける）。release の apk（263592308）を入れてある。
  **開くときは `-gpu swangle_indirect`（ソフトウェア描画）**：Mac の GPU（`-gpu host`。窓ありの `auto` も同じ）だと、Google のサインインの画面
  （開発者サービスの中の WebView）が、出た直後に落ちる（記録：`Chrome runs only on top of OpenGL ES through either ANGLE or native: VERSION =`（空））。
  ソフトウェア描画なら落ちない。LARU の画面も、この描き方で正しく出た（ログイン・ホーム・プラン）。メモリは 2GB → 4GB にした。
  画面の言葉は、設定の画面を adb で進めて日本語にした（`-change-locale ja-JP` は効かなかった）。Google アカウント（info@）は、オーナーがサインインずみ。
  Mac の道具：`LARU_141`（描き方を変えて開き直す。`play-emu-shots/gpu-mode.txt` で描き方を替えられる）・`LARU_139`＋`play-emu-shots/emu-step.py`
  （`emu-actions.txt` の手順で押して、画面の文字と写真を書き出す。サインインや本人確認の画面では止まり、文字も写真も読まない）・`LARU_142`（閉じる）。
- **リリース前レポートは、内部テストでは作られない**（クローズド テストか公開テストへ上げたときだけ。画面の案内どおり）。
  クローズド テストは審査が入るので、製品版と同じく、オーナーに掲載を見せてから。
- **管理対象の公開（承認されても、こちらが押すまで公開しない）は、はじめての公開には使えない**（Play Console ヘルプ answer/9859654：
  「アプリが、もう公開されていること。はじめて公開するときには使えない」。画面でも「現在、管理対象の公開をオンにすることはできません」）。
  オフのままだと、承認された時点で自動で公開される。**だから、製品版をいきなり審査へ出さない。** Google が勧めるとおり、先にクローズド テストへ出す：
  1. クローズド テスト（Alpha・テスターは LARU 社内＝info@ だけ・日本）を審査へ → **12/26 01:19 に送った**（オーナーの承認ずみ。14 件の変更：
     リリース 1.0.1 (263592308)・テスター・掲載・申告・カテゴリ・製品版の国＝日本。送る前に、Google の「クイック チェック」が 15 分ほど走る）
  2. 承認されると、テスターにだけ公開される（一般には出ない）→ **01:38 までに承認・公開された（送ってから 20 分かからなかった）。**
     **「管理対象の公開」は、02:39 ごろオンにした**（この時点から、オンにできるようになった）
  3. テスト購入の通し（12/26 03:27〜03:45。上の節）のあと、**製品版（1.0.1・263592308）を 12/26 04:59 に審査へ送った**（1 件の変更。
     版の番号の確認は「続行」を押した＝オーナーの承認ずみ）。承認されると「変更の公開準備完了」に並ぶ → オーナーの合図で「変更を公開」
  ※ リリース前レポートは、出ていない：クローズド テストのリリースを、ライブラリにあった版（内部テストへ上げてあった 263592308）から作ったため。
     レポートは「トラックへ新しく上げたとき」に作られる。次の版を、クローズド テストへ直接上げたときに見る
  審査は「通常 7 日以内。それより長くなることもある」（送るときの窓の文）。
- **製品版のリリースの確認の画面に出たもの**（1.0.1・263592308）：
  - エラー 1：「このリリースのバージョン コードは、以前のバージョン コードよりも大幅に大きくなっています」。「このまま続行」→ 確認の窓
    （「後でバージョン コードを下げることはできません」）で進められる。番号の付け方（下）は、上限 2,100,000,000 まで 183 年分あるので、
    変えずに進める。クローズド テストのリリースでは、オーナーに伝えたうえで「続行」を押した（12/26 01:18。「このリリースでは無視されます」に変わる）。
    製品版の下書きでは、まだ押していない（製品版を審査へ送るときに押す）。
  - 警告 2：難読化解除ファイルが無い（R8 を使っていない）／ネイティブのデバッグ シンボルが無い（AndroidX の部品の .so）。どちらも、出すことはできる。
  - 大きさ：新しく入れるとき 6.98 MB。対象 SDK 36・API 24 以上。
  - App Bundle の拡張：Google Play の署名・自動保護はオン。自動翻訳・「最適化された APK の生成」は使っていない。
- 配る端末：スマートフォン・タブレット・Desktop（ChromeOS など）・Android XR（最初のまま。絞っていない）。
- リリースノート（下書き・ja-JP）：「LARU アプリの最初のバージョンです。」
- 版の番号（versionCode）＝ 年の下 2 桁 × 10,000,000 ＋ 年内の日 × 10,000 ＋ 時分。1 年で 10,000,000 ずつ進む。2026 年は 26x,xxx,xxx。

## データ セーフティの答え（Play Console の「アプリのコンテンツ」に 12/25 に入れた）

iOS の「App のプライバシー」（`ios/App/App/PrivacyInfo.xcprivacy` の 10 種類）と同じ中身を、Google Play の分け方で入れた。
どれも「収集する・共有しない・一時的な処理ではない（保存する）」。目的は「アプリの機能」（名前・メールアドレス・ユーザー ID は「アカウント管理」も）。広告や追跡には使わない。

| Google Play の種類 | 必須か | iOS の種類 |
| --- | --- | --- |
| 個人情報 → 名前 | 必須 | 名前 |
| 個人情報 → メールアドレス | 必須 | メールアドレス |
| 個人情報 → ユーザー ID | 必須 | ユーザー ID |
| 個人情報 → 電話番号 | 任意 | 電話番号 |
| 財務情報 → 購入履歴 | 任意（アプリ内課金をしたとき） | 購入の履歴 |
| メッセージ → メール | 任意（メールの受信箱を使うとき） | メール・メッセージ |
| メッセージ → その他のアプリ内メッセージ | 任意（会話・問い合わせ・報告） | メール・メッセージ／お客さま対応 |
| 写真と動画 → 写真 | 任意（サイトや会話に写真を入れたとき） | 写真 |
| ファイル、ドキュメント | 任意（資料・CSV などを送ったとき。iOS には、この分け方が無い） | そのほかの内容 |
| アプリのアクティビティ → その他のユーザー作成コンテンツ | 任意（サイトの文章・記事） | そのほかの内容 |
| デバイスまたはその他の ID | 任意（通知をオンにしたとき。通知の宛先） | デバイス ID |

- 「デバイス ID は任意」を本当にするために、通知（FCM）は、利用者がオンにするまで端末の登録を作らない
  （`AndroidManifest.xml` の `firebase_messaging_auto_init_enabled=false`。オンにしたときに、プラグインの `register()` が有効にする。
  オフにすると `unregister()` で消す＝`src/push.ts`）。`check-release.mjs` が、この設定を見る
- 転送時の暗号化：はい。アカウントの作り方：ユーザー名とパスワード。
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
   鍵（JSON）は Mac の `~/Documents/LARUVisona/機密/LARU_google_service_account.json`（道具へは `LARU_PLAY_SA` で渡す）と、
   Render の `GOOGLE_PLAY_SERVICE_ACCOUNT_JSON`・`FCM_SERVICE_ACCOUNT_JSON`（同じ鍵）に置く。
5. `laru-play.py products --apply` で、定期購入 21・1 回きり 2 を作る（課金の部品が入った aab が上がったあとでないと作れない）。
6. 購入の知らせ（RTDN）：Pub/Sub のトピックと push の登録（宛先 `https://laruvisona.jp/api/store/google/rtdn`・OIDC つき）。
   Render に `GOOGLE_PLAY_RTDN_AUDIENCE`・`GOOGLE_PLAY_RTDN_SERVICE_ACCOUNT`。Play Console の「収益化のセットアップ」にトピックを入れる。
   **→ 12/26 00:15 に済んだ（上の「購入の知らせ」の節）。** 4・5・7 も済んでいる。残りは 8〜10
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
- **本物で確かめたこと（12/25 22:27・`status`）**：鍵で読める（招待から 2 時間ほど）。商品は 0・トラックは `production`・`beta`・`alpha`・`internal`
  （内部テストの名前は `internal`。263491851 が completed）。1 回きりの商品の一覧は `/oneTimeProducts`（大文字まじり）で読めた。
- 説明書で確かめ直したこと（12/25）：作る・直すは `PATCH …/onetimeproducts/{productId}`（小文字）、一覧・状態は `…/oneTimeProducts…`（大文字まじり）。
  `regionsVersion` は、定期購入を作るときも、1 回きりの商品を直すときも必須。名前（title）は 55 字まで・説明は 200 字まで。
  定期購入の `listings[]` には、アプリの既定の言葉（ja-JP）が要る。買う選び方は、buyOption か rentOption のどちらか 1 つ。
- **まだ本物で確かめていないこと**：`regionsVersion.version` の値（道具の初めの値は `2022/02`。Google のヘルプには、いまは値が書かれていない。
  合わなければ API が断るので、そのときは `LARU_PLAY_REGIONS_VERSION` で渡す）、商品を作る・有効にする・aab を上げる（`--apply`）。
  日本の円の値段の上限も、まだ分かっていない（Google の国ごとの表は、画面でしか読めなかった）。いちばん高い商品は LARUbot LARU Cloud の ¥55,000。
  上限を超えていれば、その商品だけ断られる（`products` は、1 つ断られても残りを続けて、できなかった商品を最後に出す）。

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

### 通知（Android）

- 送り手は FCM（サーバーの `lib/app-push-senders.ts`・`FCM_SERVICE_ACCOUNT_JSON`）。アプリは `@capacitor/push-notifications`。
- 小さなアイコンは白 1 色のマーク（`res/drawable/ic_stat_laru.xml`。点の場所は `scripts/make-app-icons.mjs` と同じ）・色はロゴの青・
  チャンネルは `laru_default`（名前「お知らせ」・起動のときに作る）。決めておかないと、アイコンが灰色の四角に、チャンネルが「その他」になる。
- エミュレーターでの確かめ：`tools/isolated/native/laru-android-push.mjs`（本物の FCM から、エミュレーターの登録へ送る。
  送り方は、サーバーと同じコード＝`fcm-send-test.mjs`。通知の登録の口は、`hp-replay.mjs --push` の替え玉）。

### エミュレーターでの確かめの結果（12/25）

- 1・2 回目（ソフトウェア描画）：チャット・電話・SEO の最初の画面の写真に、絵の乱れ（行が二重に写る）が出た。
  3 回目に `-gpu host`（Mac の GPU）で起動すると出なかった＝エミュレーターの描画（swangle）のせい。確かめは `-gpu host` で行う。
- 4 回目（`-gpu host`・1b92f2b）：Android だけの部品 24／24。全部の画面は 2 回目に 308 枚＋ダーク 45 枚。
- release の apk（263592116・通知つき）：起動する・落ちない・記録（logcat）に出る Capacitor の行は「Starting BridgeActivity」の 1 行だけ
  （設定を読む前に出る行。中身は無い）。機内モードで作り物のアカウントを打ってログインを押すと（`laru-android-release-log.mjs`）、
  記録に、メールアドレスの入った行が 1・パスワードの入った行が 1。メールアドレスの行の出どころは adbd（道具の打ち込み `input text` を、
  端末の adb の係が記録したもの＝アプリの記録ではない）。パスワードの行の出どころは、この回は残していない（**未確認**。同じ adbd の見込み）。
  道具を、adbd の行を分けて数え、出どころを全部出すように直した。
- 5 回目（`-gpu host`・cadf0d6・通知つきの debug）：Android だけの部品 24／24。
  release の apk（263592151）：機内モードで作り物のアカウントを打ってログインを押すと、記録の 2716 行のうち、パスワード・メールアドレスの入った行は、
  adbd（道具の打ち込み）の 1 行ずつだけ。**アプリが書いた行は 0**。落ちた記録 0。
  通知（本物の FCM。Firebase のコンソールの「テスト メッセージを送信」から、エミュレーターの登録へ 1 通）：オンにする前は登録を作らない／
  オンにすると許可の窓が出て、登録（142 文字）がサーバーへ届く／裏にいるときに届いて、チャンネル laru_default・アイコン・色（#0EA5E9）で出る／
  押すと、行き先（`/laru/call`＝電話のタブ）が開く。
- 6 回目（`-gpu host`・97a1313・鍵あり＝サーバーと同じ送り方 `lib/app-push-senders.ts` で、本物の FCM へ）：通知 10／10。
  開いているときに届いて出る／裏にいるときに出る／押すと電話のタブ／オフにすると、サーバーの結び付きが外れ、端末の登録も消える
  （古い登録へ送ると、FCM が「もう無い（unregistered）」と答え、通知は出ない）／落ちた記録 0。
  **「止まっているとき」は、この回は確かめられていない**：裏へ回した直後の `am kill` では、端末がプロセスを終わらせず、裏にいるときと同じ場面になった
  （通知は出て、押すとチャットのタブが開いた）。道具を直した：`am kill` で終わらなければ `am stop-app`（設定の「実行中のアプリ」の「停止」と同じ。
  強制停止ではない）で終わらせ、プロセスが無いのを見てから送る。終わらせられなければ、通ったことにしない。次の回で見る。
- 7 回目（01a69ec・鍵あり）：通知 8／10。**止まっているアプリ（プロセスが無い）を通知から開くと、行き先（チャットのタブ）ではなく、ホームが出た**
  （通知は出た。押すと起動した）。もう 1 つは、道具の読み取りの失敗（通知の行を読めなかった）。写真で分かったこと：Android 17 は、同じアプリの
  通知が 2 通になると 1 つの束にまとめる（前の通知を消さずに送っていたため、3 通が束になっていた）。
  直したこと：
  - アプリ（`src/entry-gate.ts`）：通知の行き先を「門」に通す。ログインのあとの流れ（afterLogin）が走っている途中に行き先が来たら、終わるのを待ち、
    その流れが開いていなければ開く。前は、通知の知らせが、ログインのあとの流れをもう 1 本走らせることがあり、あとの 1 本がホームを開いて上書きし得た。
    （8 回目で分かったこと：ふつうの順番は「行き先が来る → まだログインしていない → ログインのあとの流れが取り出して開く」で、これは前の作りでも通る。
    7 回目にホームが出たのは、束になった 3 通の所を押したため、と見ている（束を押すと、行き先を持たない起動になる）。門は、順番が入れ替わった
    ときの備えとして残す）
  - 道具：送る前に通知の引き出しを空にする／行の読み取りを 4 回までやり直す／止まっているときを 3 回（チャット・電話・チャット）見る／
    うまくいかない回は、起動のときにアプリが受け取ったもの（Intent）と、プラグインの記録を残す
- 8 回目（`-gpu host`・7a71cc3・鍵あり）：Android だけの部品 24／24・通知 10／10。止まっているアプリ（`am kill` でプロセスを終わらせた）を
  通知から開くのを 3 回（チャット・電話・チャット）：3 回とも、起動して行き先が開いた。門の控えは 3 回とも
  「行き先が来る → まだログインしていない → ログインのあとの流れ → 取り出す → 終わり」。
- **Google Play の商品（12/25 23:00）**：定期購入 20／21 が有効（値段どおり。いちばん高い ¥55,000 も通った）・1 回きり 1／2 が有効。
  残りの 2 つ（hp_hp を作る・call_extra_50 を有効にする）は、Google が 503（一時的な不調）を返した。道具を、503 などは間をあけて 3 回までやり直す
  ように直した。23:09 にもう一度 `products --apply` を流して、残りだけを行った（3 件）。**23 個とも有効。**
- 9 回目（bcad296・release の apk 263592308）：起動する・落ちた記録 0・debuggable でない・権限に `com.android.vending.BILLING` と通知。
  機内モードで作り物のアカウントを打ってログインを押すと、記録 42,449 行のうち、アプリが書いたパスワード・メールアドレスの行は 0
  （adbd＝道具の打ち込みの行が 1 つずつ）。この aab を、内部テストへ下書きで上げ（API）、Play Console の画面で「保存して公開」を押した。
  画面の警告は 3 つ：テスターがまだいない／難読化解除ファイルが無い（難読化していない）／ネイティブのデバッグ シンボルが無い（AndroidX の部品の .so）。
  リリース名「1.0.1 (263592308)」・リリースノート（ja-JP）「通知（お知らせ）に対応しました。公開とプランの画面を、分かりやすくしました。」
  **未公開のアプリ（まだ製品版に出していない）では、商品を作るのに「ストアでの表示の管理」だけでは足りなかった**（403）。
  サービスアカウントに「未公開のアプリの編集、削除」を足すと通った（12/25 23:03 に足した）。
  **12/26 00:20 に、この 2 つと「テスト版トラックとしてのアプリのリリース」を外した**（掲載の文と絵を API で入れ終えたので）。
  残したのは、サーバーに要る「売上データの表示」「注文と定期購入の管理」と、読み取りだけ。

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
