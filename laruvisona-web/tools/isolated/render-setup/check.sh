#!/bin/bash
# supabase/newdb/render/setup.mjs（Render の新しい DB と PostgREST を本番用に整える手順）を、この機械の中だけで試す。2026-12-16
#
#   tools/isolated/render-setup/check.sh
#
# 本物の Render・larubot には一切つながない。偽物の Render API（fake-render-api.mjs）・この機械の PostgreSQL
# （Render と同じく superuser でも BYPASSRLS でもない管理者が DB を持つ。SSL あり・TCP は SCRAM）・PostgREST（v12.2.3）で、
#   1. キーが違う → 何もせずに止まる（DB の外からの接続も開けない）
#   2. 初めて流す → SQL 4 本・authenticator・PostgREST の配備・HP の環境変数。秘密の値はどこにも出ない
#   3. 流し直す → SQL は飛ばし、秘密の値は作り直す（前の内部トークンの鍵は通らない）
#   3-2. 表を足すだけ（--migrate-only）→ 90 の 13〜21 だけを当てる。秘密の値・PostgREST・HP には触れない
#   4. 途中で止まる → FAILED。DB の外からの接続は必ず閉じる。HP には触れない
#   3-3. いまの本番の形（90 の 21 だけが無い）→ 21 だけを当てる。関数の持ち主もそろう。空き・予約が動く
# を確かめる。置き場所：$LARU_RENDER_SETUP_STATE（既定 ~/.laru-render-setup-check。毎回消して作り直す）
set -uo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
WEB="$(cd "$HERE/../../.." && pwd)"
SETUP="$WEB/supabase/newdb/render/setup.mjs"
NEWDB="$WEB/supabase/newdb"
STATE="${LARU_RENDER_SETUP_STATE:-$HOME/.laru-render-setup-check}"
PG_PORT=55462 PGRST_PORT=55463 API_PORT=55470

say() { printf '%s\n' "$*"; }
die() { printf '止めました：%s\n' "$*" >&2; cleanup; exit 1; }
is_root() { [ "$(id -u)" = 0 ]; }
pgsrv() { if is_root; then su postgres -c "$(printf '%q ' "$@")"; else "$@"; fi; }
pg_bin() {
  for c in /opt/homebrew/opt/postgresql@17/bin /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@17/bin /usr/lib/postgresql/17/bin /usr/lib/postgresql/16/bin; do
    [ -x "$c/initdb" ] && { echo "$c"; return; }
  done
  command -v initdb >/dev/null && { dirname "$(command -v initdb)"; return; }
  echo ""
}
B="$(pg_bin)"; [ -n "$B" ] || { echo "PostgreSQL（initdb）が見つかりません" >&2; exit 1; }
POSTGREST="${POSTGREST_BIN:-}"
for c in "$POSTGREST" "${LARUHP_ISOLATED_V2_STATE:-$HOME/.laruhp-isolated-v2}/bin/postgrest" "$(command -v postgrest 2>/dev/null)"; do
  [ -n "$c" ] && [ -x "$c" ] && { POSTGREST="$c"; break; }
done
[ -x "$POSTGREST" ] || { echo "PostgREST が見つかりません（隔離環境 v2 の setup を先に流すか、POSTGREST_BIN を指定）" >&2; exit 1; }

API_PID=""
cleanup() {
  [ -n "$API_PID" ] && kill "$API_PID" 2>/dev/null; API_PID=""
  [ -d "$STATE/pgdata" ] && pgsrv "$B/pg_ctl" -D "$STATE/pgdata" -m fast stop >/dev/null 2>&1 || true
}
trap cleanup EXIT

# ── PostgreSQL（Render の形）──
cleanup
rm -rf "$STATE"; mkdir -p "$STATE/pgdata" "$STATE/pgsock"; chmod 700 "$STATE"
KEY="rnd_test_$(openssl rand -hex 16)"
OWNER_PW="$(openssl rand -hex 16)"
openssl req -new -x509 -days 1 -nodes -subj "/CN=localhost" -keyout "$STATE/server.key" -out "$STATE/server.crt" >/dev/null 2>&1 || die "証明書を作れません"
chmod 600 "$STATE/server.key"
if is_root; then chown postgres "$STATE/pgdata" "$STATE/pgsock" "$STATE/server.key" "$STATE/server.crt"; chmod 755 "$STATE"; fi
pgsrv "$B/initdb" -D "$STATE/pgdata" -U postgres --auth-local=trust --auth-host=scram-sha-256 -E UTF8 --locale=C >"$STATE/initdb.log" 2>&1 || { cat "$STATE/initdb.log" >&2; die "initdb"; }
cat >>"$STATE/pgdata/postgresql.conf" <<EOF
ssl = on
ssl_cert_file = '$STATE/server.crt'
ssl_key_file = '$STATE/server.key'
log_statement = 'all'
EOF
touch "$STATE/postgres.log"; is_root && chown postgres "$STATE/postgres.log"
pgsrv "$B/pg_ctl" -D "$STATE/pgdata" -o "-p $PG_PORT -h 127.0.0.1 -k $STATE/pgsock" -l "$STATE/postgres.log" -w start >/dev/null || die "PostgreSQL を起動できません"
SUPER=("$B/psql" -X -q -h "$STATE/pgsock" -p "$PG_PORT" -U postgres)
"${SUPER[@]}" -d postgres -v ON_ERROR_STOP=1 -c "create role render_owner login password '$OWNER_PW' createrole createdb;" >/dev/null || die "管理者を作れません"
"${SUPER[@]}" -d postgres -v ON_ERROR_STOP=1 -c "create database laru_hp_db owner render_owner;" >/dev/null || die "DB を作れません"
PSQL_SUPER="$B/psql -X -q -h $STATE/pgsock -p $PG_PORT -U postgres -d laru_hp_db"

start_api() {
  [ -n "$API_PID" ] && { kill "$API_PID" 2>/dev/null; wait "$API_PID" 2>/dev/null; API_PID=""; }
  node "$HERE/fake-render-api.mjs" --port "$API_PORT" --state "$STATE" --key "$KEY" --pg-port "$PG_PORT" \
    --owner-password "$OWNER_PW" --postgrest "$POSTGREST" --pgrst-port "$PGRST_PORT" "$@" >>"$STATE/fake-api.log" 2>&1 &
  API_PID=$!
  for _ in $(seq 1 50); do curl -fs -o /dev/null "http://127.0.0.1:$API_PORT/ip" && return 0; sleep 0.1; done
  die "偽物の Render API が起動しません"
}

run_setup() { # $1 = 場面, $2 = API キー, 残り = setup.mjs へ
  local scene="$1" key="$2"; shift 2
  rm -f "$STATE/status-$scene.txt"
  LARU_SETUP_TEST_BASE="http://127.0.0.1:$API_PORT" LARU_RENDER_API_KEY="$key" \
    node "$SETUP" --postgres dpg-dbtest0001-a --pgrst srv-pgrsttest01 --pgrst-url "http://127.0.0.1:$PGRST_PORT" \
      --hp srv-hptest0001 --sql-dir "$NEWDB" --psql "$B/psql" --status "$STATE/status-$scene.txt" "$@" >"$STATE/out-$scene.txt" 2>&1
  echo $?
}

check() { # $1 = 場面, $2 = 終わりの番号, 残り = check.mjs へ
  local scene="$1" rc="$2"; shift 2
  node "$HERE/check.mjs" "$scene" --state "$STATE" --api "http://127.0.0.1:$API_PORT" --pgrst "http://127.0.0.1:$PGRST_PORT" \
    --out "$STATE/out-$scene.txt" --status "$STATE/status-$scene.txt" --rc "$rc" --key "$KEY" --owner-password "$OWNER_PW" \
    --psql-super "$PSQL_SUPER" --pg-log "$STATE/postgres.log" "$@"
}

fails=0
say "=== 1. キーが違う"
start_api
rc="$(run_setup wrong-key "rnd_wrong_$(openssl rand -hex 8)")"
check wrong-key "$rc" || fails=$((fails + 1))

say "=== 2. 初めて流す"
start_api
rc="$(run_setup first "$KEY")"
check first "$rc" --save "$STATE/prev.json" || { fails=$((fails + 1)); sed 's/^/  | /' "$STATE/out-first.txt"; }

say "=== 3. 流し直す"
start_api
rc="$(run_setup rerun "$KEY")"
check rerun "$rc" --prev "$STATE/prev.json" || { fails=$((fails + 1)); sed 's/^/  | /' "$STATE/out-rerun.txt"; }

say "=== 3-2. 表を足すだけ（--migrate-only。前の本番の形＝90 の 13〜21 が無い DB に、足りない段だけを当てる）"
start_api
# 前の秘密の控え（流し直したあとの PostgREST の 2 つ）を、偽物の Render の状態から取っておく
node -e 'fetch(process.argv[1]).then((r) => r.json()).then((S) => { const e = S.env[S.ids.pgrst]; require("fs").writeFileSync(process.argv[2], JSON.stringify({ dbUri: e.PGRST_DB_URI, jwt: e.PGRST_JWT_SECRET }), { mode: 0o600 }); })' \
  "http://127.0.0.1:$API_PORT/debug/state" "$STATE/prev-migrate.json" || die "前の控えを取れません"
# 90 の 21 の前の形：予約の人数・席の数が無い（関数は、当てる前の DB から取り出したもの）
"${SUPER[@]}" -d laru_hp_db -v ON_ERROR_STOP=1 -f "$HERE/before-21.sql" >/dev/null || die "90 の 21 の前の形にできません"
"${SUPER[@]}" -d laru_hp_db -v ON_ERROR_STOP=1 >/dev/null <<'SQL' || die "前の本番の形にできません"
drop table if exists public.laruhp_usage_budget, public.laruhp_store_accounts, public.laruhp_store_subscriptions, public.laruhp_store_credits cascade;
drop function if exists public.laruhp_claim_usage_budget(text, text, integer, integer), public.laruhp_add_usage_budget(text, text, integer);
alter table public.laruhp_company_plans drop column if exists billing_source, drop column if exists store_ref;
-- 90 の 19・20 の前の形：LARU の紹介の控えが無く、予約に入り口の列が無い
drop function if exists public.laruhp_ref_close(date, integer, text), public.laruhp_ref_set_code(text, text), public.laruhp_ref_click(text, boolean), public.laruhp_ref_join(text, uuid, text, timestamptz, integer),
  public.laruhp_ref_paid(text, text, text, text, integer, timestamptz, integer, integer), public.laruhp_ref_refund(text, text, text, integer, timestamptz), public.laruhp_ref_summary(text);
drop table if exists public.laruhp_ref_rewards, public.laruhp_ref_payouts, public.laruhp_ref_customers, public.laruhp_ref_clicks, public.laruhp_ref_codes, public.laruhp_ref_members cascade;
alter table public.hp_appointments drop column if exists via;
-- 90 の 18 の前の形：端末ごとの会社の控えが無い
drop table if exists public.laruhp_push_companies cascade;
drop table if exists public.laruhp_push_prefs cascade;
drop function if exists public.laruhp_note_push_company(uuid, text, text);
-- 90 の 17 の前の形：運営のメモが無い
drop table if exists public.laruhp_company_admin_notes cascade;
-- 90 の 16 の前の形：会社の代理店の設定が無く、Web のセッションに lock_cid が無い
drop table if exists public.laruhp_company_brand cascade;
alter table public.laruhp_web_sessions drop column if exists lock_cid;
-- 90 の 15 の前の形：会社の口座の控えが無く、予約の関数は人ごとの口座（hp_payment_accounts）を読む
drop table if exists public.hp_company_payment_accounts cascade;
do $$
declare r record;
begin
  for r in select * from (values
    ('public.hp_schedule_book(uuid,jsonb,text,text)',
     'select null::uuid,c.account_id,c.livemode,c.charges_enabled,c.payouts_enabled,c.updated_at into merchant from hp_company_payment_accounts c join sites s on s.company_public_id=c.company_public_id where s.id=p_site;',
     'select m.* into merchant from hp_payment_accounts m join sites s on s.user_id=m.user_id where s.id=p_site;'),
    ('public.hp_schedule_configure(uuid,text,jsonb,bigint)',
     'select 1 from hp_company_payment_accounts where company_public_id=(select s.company_public_id from sites s where s.id=p_site) and',
     'select 1 from hp_payment_accounts where user_id=(select s.user_id from sites s where s.id=p_site) and')
  ) v(sig, a, b) loop
    execute replace(pg_get_functiondef(r.sig::regprocedure), r.a, r.b);
  end loop;
end $$;
SQL
rc="$(run_setup migrate "$KEY" --migrate-only)"
check migrate "$rc" --prev "$STATE/prev-migrate.json" || { fails=$((fails + 1)); sed 's/^/  | /' "$STATE/out-migrate.txt"; }
say "=== 3-3. いまの本番の形＝90 の 21 だけが無い DB に、その段だけを当てる"
start_api
"${SUPER[@]}" -d laru_hp_db -v ON_ERROR_STOP=1 -f "$HERE/before-21.sql" >/dev/null || die "90 の 21 の前の形にできません"
rc="$(run_setup migrate-21 "$KEY" --migrate-only)"
check migrate-21 "$rc" || { fails=$((fails + 1)); sed 's/^/  | /' "$STATE/out-migrate-21.txt"; }
say "=== 4. 途中で止まる（PostgREST の鍵を入れるところで Render が断る）"
start_api --fail-put PGRST_JWT_SECRET
rc="$(run_setup fail-midway "$KEY")"
check fail-midway "$rc" || { fails=$((fails + 1)); sed 's/^/  | /' "$STATE/out-fail-midway.txt"; }

say "--- 2. の出力（秘密の値は出ていないこと）"
sed 's/^/  | /' "$STATE/out-first.txt"
if [ "$fails" = 0 ]; then say "== render-setup：6 場面とも通りました"; else say "== render-setup：${fails} 場面で失敗"; exit 1; fi
