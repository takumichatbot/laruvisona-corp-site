# LARU HP 隔離環境（ストアアプリの検証用）

2026-11-08 作成。ストアアプリ（`mobile/`）と Web 版を、**本番に一切つながない手元の環境**で、ログインから公開まで通すための道具。
本番の Supabase・Stripe・Resend・AI・Web Push には接続しない。待ち受けは `127.0.0.1` だけ。

## 何が本物で、何が代わりか

| 部分 | 中身 | 本物／代わり |
|---|---|---|
| DB | PostgreSQL（Mac：Homebrew の postgresql@17、Linux：16） | 本物（ただし表は試作に要る最小の写し：`sql/20_public_schema.sql`） |
| 認証 | GoTrue `v2.180.0`（Supabase Auth） | 本物（Mac はタグを固定してソースからビルド） |
| REST | PostgREST（Linux：`v12.2.3`／Mac：Homebrew の版。`status` に出す） | 本物 |
| API | このリポジトリの Next（`next build` → `next start`、:3320） | 本物 |
| 入口 | `gateway.cjs`（:54321。`/auth/v1`→GoTrue、`/rest/v1`→PostgREST） | 中継は本物どおり／**`/storage/v1` は代わり**（ファイル置き場。CDN・Supabase Storage の削除や配信とは別物） |
| メール | `smtp.py`（:2500。届いたメールを `~/.laruhp-isolated/mail/` にファイルで置く） | **代わり**（GoTrue のメールだけ。アプリの再設定メールは Resend の鍵がないため送られない） |
| 通知 | `lib/app-push.ts`・`lib/push-notification.ts` の送り手を差し替えた試験 | **代わり**（APNs・FCM・Web Push の実配送はしない） |

## 置き場所・秘密の値

- 置き場所：`~/.laruhp-isolated`（`LARUHP_ISOLATED_STATE` で変えられる。リポジトリの外。権限 700）
- 鍵：`keys.mjs` がこの端末の中で作る（`jwt-secret`・`keys.env`、権限 600）。共有ファイル・リポジトリには入れない。画面にも出さない。
- 試験の利用者：`seed.mjs`（`user-a@local.test`／`user-b@local.test`／Google で作った `user-g@local.test`）。パスワードは手元の試験専用の値。

## 本番へ向かないための確認（`preflight`。setup・start・app のたびに自動）

- 検証するコミットを固定（`setup --sha`）。worktree の HEAD がそれと違えば止める。API のビルドもそのコミットのものだけ使う。
- worktree は `~/.laruhp-isolated/worktree`（専用。`.env.local` 等があれば止める＝本番の値が混ざらない）。
- 接続先（`NEXT_PUBLIC_SUPABASE_URL` 等）が `127.0.0.1`／`localhost` 以外なら止める。
- `STRIPE_SECRET_KEY`・`RESEND_API_KEY`・AI・`VAPID_PRIVATE_KEY` 等は空にして動かす（残っていれば止める）。
- アプリの同梱画面は `--mode debug-local` でしか手元のアドレスを受け付けない。release は https の公開ホストだけで、未設定ならビルドを止める（`mobile/vite.config.ts`）。

## SQL の順番

1. `sql/00_roles.sql`（anon・authenticated・service_role・authenticator・supabase_auth_admin、`auth` スキーマ）
2. GoTrue の起動時の移行（`auth.*` を GoTrue が作る）
3. `sql/20_public_schema.sql`（public の表・関数・RLS）
4. `supabase/hp_push_claim.sql`（通知の宛先を 1 回の処理で登録する関数・アプリの端末トークンの表）
5. `tests/http/isolated/faults.sql`（失敗の注入。試験用。本番には入れない）
6. `seed.mjs`（利用者・契約・サイト）

## 使い方（Mac）

```
tools/isolated/isolated.sh setup --sha <検証するコミット>   # 初回：GoTrue のビルド・DB・試験データ・API のビルド（数分〜十数分）
tools/isolated/isolated.sh start                           # 起動（:3320 が API）
tools/isolated/isolated.sh app ios                         # 同梱画面を 127.0.0.1 向けに作り、iOS へ同期
tools/isolated/isolated.sh app android                     # 10.0.2.2 向けに作り、Android へ同期
open ~/.laruhp-isolated/worktree/laruvisona-web/mobile/ios/App/App.xcodeproj   # Xcode で Debug をシミュレーターへ
tools/isolated/isolated.sh status | stop | clean
```

- 必要なもの：Xcode・Android Studio・Homebrew の postgresql@17・Node・`mise`（Go をタグの版で入れる）。いずれも費用なし。
- Android エミュレーターから Mac の `127.0.0.1` へは `10.0.2.2` で届く。API はそのホストも受け付ける（`LARUHP_APP_API_HOSTS`）。
  平文の通信は debug ビルドだけ（`android/app/src/debug`）、WebView の混在コンテンツの許可も `debug-local` の同期のときだけ。
- iOS は Debug 構成だけ `Info-Debug.plist`（`NSAllowsLocalNetworking`）。Release は `Info.plist`（例外なし）。
- ストア向けのビルドの前は `cd mobile && npm run sync:release`（release の確認 `scripts/check-release.mjs --synced` まで）。

## 後片付け

`clean` は、`~/.laruhp-isolated`（この環境の DB・鍵・ビルド・worktree）だけを消す。リポジトリ本体・本番には触れない。
