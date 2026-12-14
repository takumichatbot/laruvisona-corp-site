# 新しい DB の SQL（larubot のログインに替えたあとの LARU HP）

2026-12-14 作成。Supabase をやめて、LARU HP のデータを Render Postgres（HP サービス専用）に置くための SQL の下書き。
PostgREST は HP サービスの中からだけ使い、HP サービスが作る内部トークン（HS256・60 秒）だけを受け付ける（案 P）。

## ファイル

| ファイル | 中身 |
|---|---|
| `00_bootstrap.sql` | 最初に 1 回：役割（anon・authenticated・service_role・authenticator）と拡張（btree_gist を `extensions` に） |
| `newdb_schema.sql` | 表・関数・トリガー・RLS・権限の全部。**`build.sh` が作るもの。手で直さない** |
| `99_default_privileges.sql` | 最後に：これから作る表・関数に付く既定の権限 |
| `98_render_owner.sql` | BYPASSRLS を付けられない DB（Render の見込み）だけ：表・関数の持ち主を service_role にする |
| `90_newdb_changes.sql` | Supabase に依存する所の直し（`newdb_schema.sql` はこれを当てて作る）。**差分を見るならここ** |
| `95_checks.sql` | 当てたあとの確かめ（依存が残っていないか・権限・振る舞い） |
| `80_inventory.sql`・`inventory-before.txt`・`inventory-after.txt` | 直す前と後の棚卸し（表・関数と権限・RLS・外部キー・トリガー） |
| `build.sh` | 作り直しと確かめを、外につながない一時の PostgreSQL で行う |

当てる順：`00_bootstrap.sql` → `newdb_schema.sql` → `99_default_privileges.sql`（→ Render なら `98_render_owner.sql`）。どれも DB を作った管理用の利用者で当てる。

## 作り方と確かめ

```
supabase/newdb/build.sh          # 作り直して確かめる
supabase/newdb/build.sh --check  # 作り直さず、今の newdb_schema.sql を確かめる
```

1. リポジトリの `supabase/*.sql`（移行の SQL 37 本）を、Supabase の写し（`test-bootstrap.sql`）の上に当てる。今の回帰シナリオ 12 本が通る＝作り直しが正しい印。
2. `90_newdb_changes.sql` を当てて、`pg_dump` で 1 枚にする → `newdb_schema.sql`。
3. 別の空のクラスタに、新しい DB の SQL だけを当てる。回帰シナリオ 12 本（`auth.users` への登録を `profiles` への登録に読み替え）と `95_checks.sql` が通る。

2026-12-14 の結果：1〜3 すべて通過。表 39・関数 61（public 58・auth 3）・RLS の決まり 29・トリガー 12。

## 直したこと（Supabase に依存していた所）

1. **auth.uid()**：内部トークンの `sub`（利用者の UUID）を `request.jwt.claims` から読む形にした。`auth.role()`・`auth.jwt()` も同じ。今の RLS 29 本は書き換えずに動く。sub が UUID でなければ読む前に失敗する（別の人の行を見せない）。
2. **auth.users への外部キー 11 本**：`profiles(id)` への外部キーに付け替えた（消したときの動きは今と同じ cascade）。`profiles.id` 自身のものは外した。`auth.users` は無くした。
3. **profiles を作るトリガー（on_auth_user_created・handle_new_user）**：消した。代わりに HP サービスが、最初のログイン（と以後のログインのたび）に `laruhp_ensure_profile(p_id, p_larubot_user_id, p_email, p_company_public_id, p_display_name)` を service_role で呼ぶ。同じ UUID に別の larubot の利用者が来たら止める。

あわせて直したこと

- **profiles に足した列**：`email`・`larubot_user_id`（一意）・`larubot_company_public_id`・`display_name`・`last_login_at`、今 Supabase の user_metadata に置いているもの（`acq_source`・`acq_medium`・`acq_campaign`・`acq_landing`・`referred_by`・`signup_tracked_at`・`welcome_sent_at`）。
  - 「誰か」を表す列は、利用者が自分で変えられないようにした（`laruhp_guard_profile_identity`）。請求の列は今の `laruhp_guard_profile_billing` が守る。
- **関数を呼べる人を、決めて書く形にした**：既定は誰も呼べない。
  - service_role：トリガー以外の 48 個すべて
  - authenticated：`laruhp_ai_claim_usage` だけ（コードが利用者のトークンで `.rpc` しているのはこれだけ。`lib/ai-access.ts`）
  - anon：なし
  - リポジトリの SQL では、もともとほぼこの形（`revoke … from public, anon, authenticated`）だった。違ったのはトリガーの関数 5 個に PUBLIC が付いていた所だけ。
- **本番にあって、リポジトリの SQL に無かった列を足した**（表の写し `schema-snapshot.json` と突き合わせて見つけた。型は隔離環境の写しに合わせた・本番の型は未確認）：`profiles.plan`・`brand_logo_url`・`google_refresh_token`・`retention_emails_sent`・`search_console_site_url`、`ai_sessions.title`・`updated_at`。
  - 今のコードが使っていないので入れていないもの：`sites.preview_token`・`sites.site_type`・`sites.status`、表 `blog_posts`。
- pgcrypto は使わないので入れない（`gen_random_uuid()` は PostgreSQL 本体のもの）。Realtime の配信（publication）も無い。

## Render で当てるとき

- **BYPASSRLS**：superuser しか付けられない。Render Postgres で付けられるかは未確認（付けられない見込み）。`00_bootstrap.sql` は付けられなければ警告を出して、付けずに作る。そのときは最後に `98_render_owner.sql` を当てる（表・関数の持ち主を service_role にする。持ち主は RLS を通らないので同じ動きになる）。
- この「superuser でない管理者＋BYPASSRLS の無い service_role」の形は、隔離環境 v2 の `--render-like` で通ることを確かめた（`tools/isolated/v2`）。
- 役割を作る権限（CREATEROLE）と、拡張 btree_gist が使えるかも未確認。
- `authenticator` のパスワードは配備のときに決める（SQL には書かない）。

## 未確認

- 本番の列の型・既定値・制約（本番の dump が取れたら、`newdb_schema.sql` と突き合わせる）
- 本番の関数の権限（Supabase の画面で作った関数に、anon・authenticated の権限が付いていないか）
- `profiles.referred_by`：コード（`app/api/referral/stats`）は読んでいるが、リポジトリの SQL にも表の写しにも無い。今の本番では、この画面は空を返している見込み
- larubot の UUID v5 の名前空間と名前の形（`sub` の作り方）。HP 側は `sub` をそのまま profiles.id に使うので、決まっていれば足りる

## 残っていること

- anon の表の権限は、今は Supabase と同じに残してある。HP サービスのつなぎ替え（ログインのない要求は service_role で読む）が済んだら外す。
- 会社（`cid`）ごとにサイトを共有するかは、決まっていない（今は利用者ごと）。
- 運営の中継（`/api/bridge`）の表（`ai_*`・`watcher_*`）は、別のサービスに分けるときに外す。
