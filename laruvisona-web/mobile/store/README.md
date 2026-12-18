# App Store の掲載の情報（LARU アプリ・株式会社LaruVisona）

GitHub Actions（.github/workflows/laru-ios-testflight.yml）の `ios/asc-apply` に push すると、`apply.json` のとおりに App Store Connect をそろえます（審査への提出はしません）。`ios/asc-status` では、何が変わるかだけを見ます。

- `apply.json`：何をそろえるか（ビルド・掲載の文・審査のメモ・写真）
- `ja/description.txt`・`ja/keywords.txt`：掲載の文（ブランドの文言は変えない）
- `review-notes.txt`：審査の方へのメモ（英語・4000 字まで）。審査用アカウントの名前とパスワードは、ここに書かない
- `screenshots/67`（6.9 インチ 1320×2868）・`screenshots/61`（6.3 インチ 1206×2622）：`take-screenshots.mjs` で隔離環境の見本から撮る

初めてのアプリ内課金（サブスクリプション・追加の件数）は、Apple の決まりで、App Store Connect の画面から版と一緒に審査へ出します。

## 最後に審査へ出す手順（1 回で）

1. 最後のビルド：`ios/testflight` に push（GitHub の Mac で組み立て → TestFlight。処理の完了と「テストする内容」まで自動）
2. 写真：隔離環境で `node store/take-screenshots.mjs` → 目で確かめてコミット
3. 審査のメモ（`review-notes.txt`）を、larubot の審査用の会社の準備に合わせて直す（いまのメモは、larubot の出荷 346〜364 が本番に入った形＝見本の会話と見本の記事を操作できる・写真の返信・メモを直す消す、で書いてある。審査の前に、本番の審査用の会社で同じに動くかを確かめる）
4. `ios/asc-apply` に push：`apply.json` のとおりに、ビルド（latest）・掲載の文・審査のメモ・写真をそろえる（`ios/asc-status` で先に何が変わるかを見る）
5. App Store Connect の画面（オーナーのサインインが要る）：版 1.0 のページの「アプリ内課金とサブスクリプション」で、サブスクリプション 21 件と追加の件数 2 件を選ぶ → 「審査用に追加」→「審査へ提出」
6. 承認されたら、公開のしかたは手動（MANUAL）なので、「このバージョンをリリース」を押す

