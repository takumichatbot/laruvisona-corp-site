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
| `95_checks.sql` | 当てたあとの確かめ（依存が残っていないか・権限・会社ごとの見え方・振る舞い） |
| `regressions-newdb.sed` | 今の回帰シナリオを新しい DB で流すための読み替え（`build.sh` が使う） |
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
3. 別の空のクラスタに、新しい DB の SQL だけを当てる。回帰シナリオ 12 本（`regressions-newdb.sed` で読み替え：`auth.users` への登録を `profiles` への登録に、1 人 1 店を「その人だけの会社（`user:<UUID>`）の admin」に）と `95_checks.sql` が通る。

2026-12-15 の結果：1〜3 すべて通過（`95_checks.sql` は 20 項目すべて OK）。表 44・関数 66（public 61・auth 5）・RLS の決まり 28・トリガー 12。

## 直したこと（Supabase に依存していた所）

1. **auth.uid()**：内部トークンの `sub`（利用者の UUID）を `request.jwt.claims` から読む形にした。`auth.role()`・`auth.jwt()` も同じ。本人だけのものの RLS は書き換えずに動く（サイトにつながるものは、下の「サイトは会社のもの」で付け替えた）。sub が UUID でなければ読む前に失敗する（別の人の行を見せない）。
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

## サイトは会社のもの（2026-12-15・larubot.tokyo 側と決めたこと）

`90_newdb_changes.sql` の 9。サイトは作った人ではなく、larubot の会社（トークンの `cid`＝会社の public_id）のもの。担当が替わっても（作った人の profiles を消しても）サイトと中身は残る。

- **会社での権限**（内部トークンの `perm`。larubot の会社の役割から決まる）
  - admin：すべて（公開・独自ドメイン・削除・請求の画面）
  - member：編集と下書きの保存（公開しない・消さない）
  - readonly：見るだけ
  - member に公開を開くかは、larubot 側と後で決める。
- **読む関数**：`auth.cid()`（会社）・`auth.perm()`（利用者の UUID と会社がそろい、3 つのどれかのときだけ返す。ほかは null）。
- **sites**：`company_public_id`（空にできない）を足した。`user_id` は作った人（created_by）として残し、空にできるようにした。作った人の profiles を消すと空になる（前は一緒に消えていた）。`hp_sequences`・`newsletter_campaigns`・`news_posts` の `user_id` も同じ。
- **RLS**：サイトにつながる決まり 23 本を、作った人（`auth.uid()`）から会社（`auth.cid()`）と権限（`auth.perm()`）で絞る形にした。見る＝3 つの権限・変える／作る＝admin と member・消す＝admin。利用者は sites を直接は作れない（今と同じ）。
  - 本人だけのもの（`profiles`・`hp_push_subscriptions`・`referrals`）は今のまま本人で絞る。
  - いつも「いま開いている会社」（トークンの `cid`）で絞る。1 人が複数の会社に入っていても、別の会社のものは混ざらない。
- **公開・独自ドメイン・slug・会社・作った人**は、利用者のトークンでは変えられない（`laruhp_guard_site_publication` に会社を足した）。サーバー（service_role）だけが変える。だから「公開は admin だけ」は HP サービスで確かめる。
- **サイトを作る**：`laruhp_create_site(p_company, p_user, p_limit, …)`。上限は会社ごとに数える（同じ会社で同時に作っても超えない）。
- **サーバーの関数**で持ち主を作った人（`p_owner uuid`）で確かめていた 7 つを、会社（`p_company text`）で確かめる形にした：`hp_schedule_change`・`hp_schedule_configure`・`laruhp_loyalty_add_stamp`・`laruhp_loyalty_configure`・`laruhp_newsletter_set_paused`・`laruhp_sequence_delete`・`laruhp_sequence_set_active`。本文は今の SQL のまま、確かめる所だけを置き換える（見つからなければ作り直しが止まる）。権限（admin・member）は呼ぶ前に HP サービスが確かめる。
- **予約の前払いの受け取り口座**（`hp_payment_accounts`）は、今はサイトを作った人のもの（`hp_schedule_book` と同じ）。作った人がいなくなると前払いは使えない（止まる側に倒れる）。会社ごとにするかは未決。

HP サービスをつなぎ替えるときにすること（コードはまだ今の DB 向けのまま）

- 内部トークンに `cid`・`perm` を写す（`lib/laru-auth/internal-token.ts`・`lib/db/postgrest.ts` の `userDb({ sub, cid, perm })` はできている）。
- `laruhp_create_site` に `p_company` を渡す（`app/api/sites/route.ts`・`app/api/sites/[id]/duplicate/route.ts`）。
- 上の 7 つの関数に `p_owner: user.id` の代わりに `p_company: 会社` を渡す（`app/api/loyalty`・`app/api/sites/[id]/schedule`・`app/api/newsletter/settings`・`app/api/sequences`。`app/api/hp/scheduling` の `p_owner: null` は `p_company: null`）。
- サーバーで行う操作の前に権限を確かめる：公開・独自ドメイン・サイトの削除・請求の画面は admin、ほかの書き込みは admin と member。
- `sites.user_id` の名前を `created_by` に替えるか決める。

## larubot からの知らせ（2026-12-15・larubot.tokyo 側の 6 回目の返事の 2-1）

`90_newdb_changes.sql` の 10。larubot が HP の受け口（`app/api/laru/events`。RFC 8935 の形）へ送る、署名つきの知らせ（Security Event Token・RFC 8417）を控えて、その場で反映する。確かめ方は `lib/laru-auth/security-event.ts`（鍵はログインのトークンと同じ JWKS・typ は secevent+jwt・aud は laru-hp・exp なし）。

- **会社の削除**（company-deleted）：その会社のサイトを消す（DB の行はすぐ。子の表も一緒に消える）。独自ドメインは、今の仕組み（`site_domains` を消すと `domain_release_queue` に積まれる）で外す。公開の URL で「公開を終了しました」を出すための控え（`laruhp_site_tombstones`）を 30 日残す。その会社には、もうサイトを作れない。
- **所属の変更**（membership-changed）：その人のその会社のトークンのうち、知らせの時刻（toe）以前に出たものを受けない（`laruhp_token_revocations`）。作ったものは会社に残す。
- **利用者の削除**（user-deleted）：プロフィール（名前・メール）を消す。サイトは会社のものなので残る（作った人は空）。その人のプロフィールは作り直せず、前に出たトークンも受けない。
- 同じ jti は 30 日控えて 2 回処理しない（`laruhp_security_events`）。届く順番は決まらないので、どれも「足すだけ・消すだけ」にして、どの順でも同じ結果にする。
- `laruhp_token_allowed(sub, cid, iat)`：HP サービスが、larubot のトークンを確かめたあと、内部トークンを作る前に呼ぶ。
- `laruhp_security_events_prune()`：古い控えを消す（知らせ・消したサイトの控え・消した利用者と会社は 30 日、トークンの取り消しは 1 日）。1 日 1 回の定期の処理で呼ぶ。
- 表はサーバー（service_role）だけが読み書きする。関数も service_role だけ。

## Render で当てるとき

- **BYPASSRLS**：superuser しか付けられない。Render Postgres で付けられるかは未確認（付けられない見込み）。`00_bootstrap.sql` は付けられなければ警告を出して、付けずに作る。そのときは最後に `98_render_owner.sql` を当てる（表・関数の持ち主を service_role にする。持ち主は RLS を通らないので同じ動きになる）。
- この「superuser でない管理者＋BYPASSRLS の無い service_role」の形は、隔離環境 v2 の `--render-like` で通ることを確かめた（`tools/isolated/v2`）。
- 役割を作る権限（CREATEROLE）と、拡張 btree_gist が使えるかも未確認。
- `authenticator` のパスワードは配備のときに決める（SQL には書かない）。

### 本番の置き方（2026-12-16）

- DB：Render Postgres `laru-hp-db`（singapore・basic_256mb・PostgreSQL 17）。外からの接続の許可は空（Render の内側からだけ）。
- PostgREST：`render/postgrest.yaml`（Render の Blueprint。private service `laru-hp-postgrest`・postgrest v12.2.3・starter・singapore）。
  設定は隔離環境 v2 と同じ（db-anon-role なし＝トークンの無い要求は 401）。秘密の値はここに書かない。
- 秘密の値と SQL：`render/setup.mjs`（Mac で流す。Render の API キーは端末に貼る）。
  1. DB の接続情報を Render から読む（メモリにだけ置く）
  2. この Mac の IP（/32）だけを一時的に許す（終わったら・途中で止まっても、元の空に戻す）
  3. `00_bootstrap.sql` → `newdb_schema.sql` → `99_default_privileges.sql` →（BYPASSRLS が無ければ）`98_render_owner.sql`。当たっている所は飛ばす
  4. `95_checks.sql` の A〜C（読むだけ）で確かめる
  5. `authenticator` のパスワード（DB には SCRAM の形で渡す）・内部トークンの鍵を作り、PostgREST（`PGRST_DB_URI`・`PGRST_JWT_SECRET`）に入れて配備し、DB につながるまで待つ
  6. HP のサービスに `LARUBOT_ISSUER`・`LARUHP_PGRST_URL`・`LARUHP_PGRST_JWT_SECRET`・`LARU_HP_PRIVATE_JWKS`・`LARU_HP_SESSION_KEY` を置く（配備しない。`LARUHP_ACCOUNTS` は置かない＝今の Supabase の形のまま）
  - 秘密の値は画面・ログ・ファイルに出さない。HP の今の環境変数の値は読まない。
  - 試し：`tools/isolated/render-setup/check.sh`（偽物の Render API・Render と同じ形の PostgreSQL・PostgREST で 4 場面。キー違い・初回・流し直し・途中で止まる）

## 未確認

- 本番の列の型・既定値・制約（本番の dump が取れたら、`newdb_schema.sql` と突き合わせる）
- 本番の関数の権限（Supabase の画面で作った関数に、anon・authenticated の権限が付いていないか）
- `profiles.referred_by`：コード（`app/api/referral/stats`）は読んでいるが、リポジトリの SQL にも表の写しにも無い。今の本番では、この画面は空を返している見込み

## 残っていること

- anon の表の権限は、今は Supabase と同じに残してある。HP サービスのつなぎ替え（ログインのない要求は service_role で読む）が済んだら外す。
- authenticated の表の権限に、今の Supabase と同じく TRUNCATE・TRIGGER・REFERENCES が付いている（TRUNCATE は RLS を通らない）。PostgREST からは使えないが、つなぎ替えのときに外す。
- 会社のものにしたときの決めごとは、larubot 側の 6 回目の返事で決まった：受け取り口座は会社に 1 つで larubot が正本（HP の DB に口座の ID を正本として持たない。`hp_payment_accounts` はつなぎ替えのときに外す）・プランと AI の回数は会社ごと（月は日本時間の 1 日から。数えるのと記録を 1 つのトランザクションで）・サイトの上限は会社ごと（数は今のプランのまま）。
  - プラン：会社ごとの契約の表 `laruhp_company_plans`（90 の 11。列は profiles の契約の列と同じ意味。書くのは service_role だけ・会社の人は自分の会社の行を読める）を作った（2026-12-15）。公開・契約の状態・写真の追加は、LARU アカウントの形ではこれを見る（`lib/hp-account/plan.ts`）。Stripe（申し込み・Webhook・請求の画面）がこの表に書くようにするのは、これから。
  - AI の回数（`laruhp_ai_claim_usage`）は、まだ人ごと。会社ごとにするのは、これから。サイトの上限も同じ。
- larubot からの知らせ：会社の削除のときの、画像（`site-images/company/<cid>/`）・HP の Web の契約（Stripe。満了の日に解約する予約）・会社ごとの控えの片付けは `lib/hp-account/company-gone.ts`（2026-12-22。知らせを受けたあとと、毎日の `/api/cron/laru-companies` が、30 日のあいだやり直す）。DB のサイトの行と独自ドメインは、今までどおり SQL がその場で。`laruhp_token_allowed` は、larubot のトークンを受ける所（`lib/hp-account/context.ts` の hpContext）に入れた（2026-12-15）。`laruhp_security_events_prune` と、消えた会社の確かめ（larubot 側の 10 回目の返事の 2 章。larubot に無い・閉じた会社は company-deleted と同じに消す。多すぎるときは止める）は `/api/cron/laru-companies`（2026-12-16）。定期の処理への登録は、LARU アカウントの形に切り替えるときに行う。
- 書き込みのときの会社の取り違え（画面の cid とトークンの cid が違えば 409）：決まりは `lib/laru-auth/company.ts`・`lib/hp-account/scope.ts`。つなぎ替えた API（下）には入れた。
- `site_members`（会話を見るだけの招待）は、会社の readonly と重なる。残すかは、つなぎ替えのときに決める。
- 運営の中継（`/api/bridge`）の表（`ai_*`・`watcher_*`）は、別のサービスに分けるときに外す。
- 段階 1 のログイン（larubot 側の 7 回目の返事）：HP の鍵と公開鍵（`lib/laru-auth/hp-keys.ts`・`/api/laru/jwks`）、larubot につなぐ道具（`lib/laru-auth/oauth-client.ts`）、サーバー同士の API（`lib/laru-auth/hp-server-client.ts`）は作った。つなぎ替えのときに、HP のサービスの環境変数 `LARU_HP_PRIVATE_JWKS`（秘密鍵。値はログに出さない）を置く。Web のログイン（`/api/laru/auth/*`）とアプリのネイティブのログインは、これから作る。HP の API が受けるのは `typ=at+jwt` のアクセストークンだけ。
- HP サービスのつなぎ替え（2026-12-15〜）：切り替えは `LARUHP_ACCOUNTS=larubot`（`lib/hp-account/mode.ts`。設定が足りなければ 503 で断り、Supabase へ黙って戻さない）。
  各 API は `hpContext()`（`lib/hp-account/context.ts`）で「だれが・どの会社として・どの DB に」を決め、自分のサイトは `siteOwner()` で絞る（今の形は user_id、LARU アカウントの形は company_public_id）。権限（保存は admin・member、公開・削除は admin、readonly は見るだけ）は `lib/hp-account/scope.ts`。
  - 済み：アプリが使う API（サイトの一覧・読む・保存・URL の変更・公開と非公開・問い合わせ・契約の状態・写真の追加・通知の端末）。隔離環境 v2 で本物の Next を立てて確かめた（`tools/isolated/v2/isolated-v2.sh api`。ふつう・Render 似のどちらも 16 通過／0 失敗）。今の形（Supabase）の動きは変えていない（単体の試験 1690 件が通る）。
  - 済み（2026-12-15）：Web（ブラウザの管理画面）のログイン（`/api/laru/auth/login・callback・logout・switch・session`。`lib/hp-account/web-*.ts`）。
    larubot のログインの画面へ行って戻る形（アプリは、アプリの中で完結するログインのまま）。private_key_jwt・PKCE・state・nonce・ID トークンを確かめる。
    ブラウザには意味のない値の cookie だけ（HttpOnly・SameSite=Lax・https では __Host-）。セッションは `laruhp_web_sessions`（90 の 12。cookie の SHA-256 と、暗号にしたトークン。
    鍵は `LARU_HP_SESSION_KEY`）。更新は同時に 1 本だけ（refreshing_until を取れた要求だけが larubot に頼む）。hpContext は Bearer が無ければ、この cookie を見る。
    隔離環境 v2 で、本物のブラウザで確かめた（`isolated-v2.sh api` の後半・web-check.mjs。ふつう・Render 似のどちらも 10 通過／0 失敗。同時に 6 本来てもログアウトにならない）。
    配備のときに置く環境変数：`LARU_HP_SESSION_KEY`（32 バイト・base64url。入れ替えのときは前の鍵を `LARU_HP_SESSION_KEY_PREVIOUS`）。
  - 済み（2026-12-15・3 つ目）：サイトの作成と複製（会社の admin だけ・上限と契約は会社ごと：`createSiteArgs`）・版の一覧と戻し・プレビューの URL・お知らせ（news_posts）・
    Webhook の記録・SEO の状態・PageSpeed・書き出し・閲覧数・注文・商品・スタンプカード（新しい DB の関数は `ownerArg` で p_company を渡す）。
    サイトごとの招待（site_members）は、LARU アカウントの形では使わない（410。会社の人は larubot の会社の画面で招待する。決め直すときは members の API と、この README）。
    `isolated-v2.sh api` は 20 通過／0 失敗（作成・複製・商品・スタンプカード・版の一覧を足した）。
  - これから：管理画面のログインの画面（「LARU アカウントでログイン」のボタン・`laru_error` の表示）、残りの API（サイトの作成・削除・独自ドメイン・決済・AI など。`.eq('user_id', …)` の約 70 か所）、画面から Supabase を直接呼んでいる所（27 ファイル）、公開ページの LARUbot・SEO の判定（持ち主の人ではなく会社の契約で）、1 日 1 回の掃除（会社の削除のときの写真と Stripe の片付けは、2026-12-22 に足した）。
