# App Store の掲載の情報（LARU アプリ・株式会社LaruVisona）

GitHub Actions（.github/workflows/laru-ios-testflight.yml）の `ios/asc-apply` に push すると、`apply.json` のとおりに App Store Connect をそろえます（審査への提出はしません）。`ios/asc-status` では、何が変わるかだけを見ます。

- `apply.json`：何をそろえるか（ビルド・掲載の文・年齢の区分の答え・審査のメモ・写真）
- `ja/description.txt`・`ja/keywords.txt`：掲載の文（ブランドの文言は変えない）
- `review-notes.txt`：審査の方へのメモ（英語・4000 字まで）。審査用アカウントの名前とパスワードは、ここに書かない
- `screenshots/67`（6.9 インチ 1320×2868）・`screenshots/61`（6.3 インチ 1206×2622）：`compose-screenshots.mjs` で、`screens/`（本物の iOS の部品で撮った中の画面）に見出しと枠を付けて作る（2026-12-23 から）
- `take-screenshots.mjs`：前の作り方（ブラウザで撮って、そのまま出す）。急ぐときの控え

初めてのアプリ内課金（サブスクリプション・追加の件数）は、Apple の決まりで、App Store Connect の画面から版と一緒に審査へ出します。

## 審査の決まりで、特に見られる所（2026-12-22 に、10/16 改定の決まりと照らし合わせた）

- **AI の会社へ送る内容の同意（5.1.2(i)）**：はじめてのログインのすぐあとに、送る内容・送り先を示して聞く（`src/ai-consent.ts`）。答えは端末ごと・アカウントごと（サーバーには置かない。審査の方の端末でも、必ず 1 回出る）。送る内容か送り先を変えたら、①`AI_NOTICE`と版 ②laruvisona.jp/privacy の LARU アプリの章 ③laruhp.com/privacy ④審査のメモ を、いっしょに直す
- **プライバシーポリシー（5.1.1(i)）**：https://laruvisona.jp/privacy（LARU アプリの章は #laru-app）。App Store Connect の URL もここ
- **「App のプライバシー」の答え**：`ios/App/App/PrivacyInfo.xcprivacy` に並べた 10 種類（名前・メール・電話番号・写真・メッセージ・サポート・そのほかの内容・ユーザー ID・デバイス ID・購入の履歴）と同じにする。使い道は「App の機能」だけ・本人に結びつく・追跡なし
- **報告の窓口（1.2）**：会話・受付・記事のいちばん下と、アカウントの「お問い合わせ・報告」（HP のサーバーの `hp.support`）
- **写真に値段を書かない（2.3.7）**：プランの画面は撮らない
- **コンテンツ配信権（アプリ情報）**：「はい（必要な権利を保有）」。写真素材（Unsplash）を表示するため（2026-12-23 に「いいえ」から直した。`apply.json` では扱わない）
- **年齢の区分**：`apply.json` の `ageRating`。会話の画面があるので「メッセージとチャット」は「はい」（区分は 4+ のまま）。2026-11-16 から増えた「位置情報の共有」「出会い」は「いいえ」。ほかの答えは「なし」のまま
- **規約の版**：`src/config.ts` の `laruTermsVersion`（larubot.tokyo/terms・/privacy の日付）。ビルドの前に、いまの日付と同じかを見る

## 最後に審査へ出す手順（1 回で）

1. 最後のビルド：`ios/testflight` に push（GitHub の Mac で組み立て → TestFlight。処理の完了と「テストする内容」まで自動）
2. 写真：画面が変わったとき。隔離環境で `tools/isolated/native/store-sample.mjs`（見本を整える）→ `hp-replay.mjs record` で控えながら `laru-store-shots.mjs --platform web` → Mac のシミュレーターで `laru-store-shots.mjs --platform ios`（時計は昼にずらす）→ `store/screens/*.webp` を入れ替えて `node store/compose-screenshots.mjs` → 目で確かめてコミット
3. 審査のメモ（`review-notes.txt`）を、larubot の審査用の会社の準備に合わせて直す（いまのメモは、larubot の出荷 346〜364 が本番に入った形＝見本の会話と見本の記事を操作できる・写真の返信・メモを直す消す、で書いてある。審査の前に、本番の審査用の会社で同じに動くかを確かめる）
4. `ios/asc-apply` に push：`apply.json` のとおりに、ビルド（latest）・掲載の文・審査のメモ・写真をそろえる（`ios/asc-status` で先に何が変わるかを見る）
5. App Store Connect の画面（オーナーのサインインが要る）：「App のプライバシー」を上の一覧とそろえる → 版 1.0 のページの「アプリ内課金とサブスクリプション」で、サブスクリプション 21 件と追加の件数 2 件を選ぶ → 「審査用に追加」→「審査へ提出」
6. 承認されたら、公開のしかたは手動（MANUAL）なので、「このバージョンをリリース」を押す
7. 次の版（1.0.1 から）：前の版を公開したあと、`apply.json` の `version` を次の版にして `ios/asc-apply` に push すると、版を作って、ビルド・掲載の文（「この版の新しいこと」は `ja/whats-new.txt`）・メモ・写真をそろえる。前の版が審査の途中のときは、作らずに止まる。課金は、もう承認されていれば選び直さなくてよい。あとは画面で「審査用に追加」→ 提出

## 提出の記録

- 2026-12-23 14:12：版 1.0（202612231245・ff04177）と課金の 30 件（グループ 7・サブスクリプション 21・追加の件数 2）を、まとめて審査へ提出（審査待ち）。公開は手動
- 2026-12-17 04:40：最初の提出（未完成の画面があったので、オーナーの判断で取り下げた）
