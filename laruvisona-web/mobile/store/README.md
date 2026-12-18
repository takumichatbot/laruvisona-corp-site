# App Store の掲載の情報（LARU アプリ・株式会社LaruVisona）

GitHub Actions（.github/workflows/laru-ios-testflight.yml）の `ios/asc-apply` に push すると、`apply.json` のとおりに App Store Connect をそろえます（審査への提出はしません）。`ios/asc-status` では、何が変わるかだけを見ます。

- `apply.json`：何をそろえるか（ビルド・掲載の文・審査のメモ・写真）
- `ja/description.txt`・`ja/keywords.txt`：掲載の文（ブランドの文言は変えない）
- `review-notes.txt`：審査の方へのメモ（英語・4000 字まで）。審査用アカウントの名前とパスワードは、ここに書かない
- `screenshots/67`（6.9 インチ 1320×2868）・`screenshots/61`（6.3 インチ 1206×2622）：`take-screenshots.mjs` で隔離環境の見本から撮る

初めてのアプリ内課金（サブスクリプション・追加の件数）は、Apple の決まりで、App Store Connect の画面から版と一緒に審査へ出します。
