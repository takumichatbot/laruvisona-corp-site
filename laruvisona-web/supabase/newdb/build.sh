#!/usr/bin/env bash
#
# 新しい DB（larubot のログインに替えたあとの LARU HP の DB）の SQL を、
# リポジトリの supabase/*.sql から作り直し、空の PostgreSQL で確かめる。
#
#   supabase/newdb/build.sh           # newdb_schema.sql を作り直し、試験を流す
#   supabase/newdb/build.sh --check   # 作り直さず、今の newdb_schema.sql の試験だけ流す
#   supabase/newdb/build.sh --keep    # 終わっても一時クラスタを残す（中を調べるとき）
#
# 外にはつながない。自分で作った一時クラスタ（Unix ソケットだけ）を使い、
# 終わったら自分が作ったものだけを片付ける。既存の PostgreSQL には触れない。
#
# 流れ
#   1. 今の形（Supabase の写し）: test-bootstrap.sql ＋ 移行の SQL を順に当てる
#      → 今の回帰シナリオが通ることを確かめる（作り直しが正しい印）
#   2. 90_newdb_changes.sql（Supabase に依存する所を直す）を当てて、pg_dump で 1 枚にする
#      → newdb_schema.sql
#   3. 別の空のクラスタに 00_bootstrap.sql → newdb_schema.sql → 99_default_privileges.sql だけを当てる
#      → 回帰シナリオ（regressions-newdb.sed で、auth.users への登録を profiles への登録に、
#        1 人 1 店を「その人だけの会社の admin」に読み替え）と
#        95_checks.sql（依存が残っていないか・権限・会社ごとの見え方）を流す
#
set -euo pipefail

NEWDB="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SB="$(dirname "$NEWDB")"
MODE="build"
KEEP=0
for a in "$@"; do
  case "$a" in
    --check) MODE="check" ;;
    --keep) KEEP=1 ;;
    *) echo "知らない引数: $a" >&2; exit 2 ;;
  esac
done

PG_BIN="${PG_BIN:-}"
if [ -z "$PG_BIN" ]; then
  if command -v initdb >/dev/null 2>&1; then
    PG_BIN="$(dirname "$(command -v initdb)")"
  else
    for c in /usr/lib/postgresql/*/bin /opt/homebrew/opt/postgresql*/bin /usr/local/opt/postgresql*/bin; do
      [ -x "$c/initdb" ] && PG_BIN="$c" && break
    done
  fi
fi
[ -n "$PG_BIN" ] && [ -x "$PG_BIN/initdb" ] || { echo "initdb が見つかりません。PG_BIN を指定してください。" >&2; exit 2; }

# root では PostgreSQL を動かせないので、postgres の利用者で動かす
AS=()
OWNER="$(id -un)"
if [ "$(id -u)" = 0 ]; then AS=(runuser -u postgres --); OWNER=postgres; fi

WORK="$(mktemp -d "${TMPDIR:-/tmp}/laruhp-newdb.XXXXXX")"
[ "$(id -u)" = 0 ] && chown postgres "$WORK"
CLUSTERS=()
cleanup() {
  if [ "$KEEP" = 1 ]; then echo "残した一時クラスタ: $WORK（psql -h $WORK -d base / fresh）"; return; fi
  for c in "${CLUSTERS[@]}"; do "${AS[@]}" "$PG_BIN/pg_ctl" -D "$c" -m immediate stop >/dev/null 2>&1 || true; done
  rm -rf "$WORK"
}
trap cleanup EXIT

start_cluster() { # $1 = 名前
  local d="$WORK/$1"
  "${AS[@]}" "$PG_BIN/initdb" -D "$d" -U "$OWNER" --auth=trust -E UTF8 --locale=C >"$WORK/$1-initdb.log" 2>&1 \
    || { cat "$WORK/$1-initdb.log" >&2; exit 1; }
  # TCP では待ち受けない。ソケットはクラスタごとの場所に置く
  mkdir -p "$WORK/$1-sock"; [ "$(id -u)" = 0 ] && chown postgres "$WORK/$1-sock"
  "${AS[@]}" "$PG_BIN/pg_ctl" -D "$d" -o "-k $WORK/$1-sock -h ''" -l "$WORK/$1.log" -w start >/dev/null \
    || { cat "$WORK/$1.log" >&2; exit 1; }
  CLUSTERS+=("$d")
}
q() { # $1 = クラスタ名, $2 = DB, 残り = psql の引数（標準入力から SQL）
  local c="$1" db="$2"; shift 2
  "${AS[@]}" env PGOPTIONS='-c client_min_messages=warning' \
    "$PG_BIN/psql" -X -q -h "$WORK/$c-sock" -U "$OWNER" -d "$db" -v ON_ERROR_STOP=1 "$@"
}
apply() { # $1 = クラスタ名, $2 = DB, $3 = ファイル
  q "$1" "$2" -f - <"$3" || { echo "失敗: $3" >&2; exit 1; }
}

# 移行の SQL の順番。前半は run-sql-regression.sh と同じ（出荷の状態の確かめがこの組で通る）。
# 後半はそれ以外のものを、入った順に並べた。試験・状態の確かめのファイルは入れない。
RUNNER_FILES=(
  schema.sql hp_sites.sql hp_push_subscriptions.sql contacts_crm.sql hp_orders.sql hp_loyalty.sql
  hp_newsletter.sql hp_sequences.sql hp_members.sql site_members.sql site_domains.sql
  hp_reservations.sql hp_reservations_reminded.sql hp_scheduling.sql hp_scheduling_notifications.sql
  hp_scheduling_reminders.sql hp_scheduling_payments.sql hp_scheduled_emails.sql hp_analytics.sql
  hp_ai_usage.sql hp_public_rate_limits.sql
)
EXTRA_FILES=(
  ai_command_schema.sql ai_command_schema_v2.sql ai_command_schema_v3.sql news_posts.sql
  sites_data_column.sql agency_brand.sql agency_admin_domain.sql ai_command_lockdown.sql
  news_posts_scheduled.sql security-and-missing-columns-2026-09-17.sql larubot_conversations.sql
  hp_orders_restock.sql profiles_pending_larubot.sql hp_scheduling_stuck_hold.sql hp_push_claim.sql
  account_deletion.sql
)
REGRESSIONS=(
  hp_sites_regression.sql contacts_crm_regression.sql hp_orders_regression.sql hp_loyalty_regression.sql
  hp_newsletter_regression.sql hp_sequences_regression.sql hp_members_regression.sql
  site_members_regression.sql hp_scheduling_regression.sql hp_public_rate_limits_regression.sql
  hp_analytics_regression.sql site_domains_regression.sql
)

# Supabase の写しの上に、移行の SQL を全部当てる
build_current() { # $1 = クラスタ名, $2 = DB
  q "$1" postgres -c "create database \"$2\";"
  apply "$1" "$2" "$SB/test-bootstrap.sql"
  for f in "${RUNNER_FILES[@]}"; do apply "$1" "$2" "$SB/$f"; done
  for f in "${EXTRA_FILES[@]}"; do
    if [ "$f" = ai_command_lockdown.sql ]; then
      # Realtime の配信（supabase_realtime）は新しい DB に無い。写しでもその行だけ外す
      grep -v '^ALTER PUBLICATION supabase_realtime' "$SB/$f" >"$WORK/$f"
      [ "$(id -u)" = 0 ] && chown postgres "$WORK/$f"
      apply "$1" "$2" "$WORK/$f"
    else
      apply "$1" "$2" "$SB/$f"
    fi
  done
}

run_regressions() { # $1 = クラスタ名, $2 = DB, $3 = "newdb" なら新しい DB 向けに読み替える（regressions-newdb.sed）
  local out="$WORK/$1-$2-regression.log"; : >"$out"
  if [ "${3:-}" = newdb ]; then
    # 今のシナリオは、サイトを直接 insert するときに会社を書いていない。試験の間だけ「作った人だけの会社」を入れる
    # （試験用。別のスキーマに置き、終わったら消す。newdb_schema.sql には入らない）
    q "$1" "$2" -f - <<'SQL'
create schema regress_fixture;
create function regress_fixture.default_company() returns trigger language plpgsql as $$
begin
  if new.company_public_id is null then new.company_public_id := 'user:' || new.user_id::text; end if;
  return new;
end $$;
create trigger regress_fixture_default_company before insert on public.sites
  for each row execute function regress_fixture.default_company();
SQL
  fi
  for f in "${REGRESSIONS[@]}"; do
    local src="$SB/$f"
    if [ "${3:-}" = newdb ]; then
      sed -E -f "$NEWDB/regressions-newdb.sed" "$SB/$f" >"$WORK/rw-$f"
      [ "$(id -u)" = 0 ] && chown postgres "$WORK/rw-$f"
      src="$WORK/rw-$f"
    fi
    if q "$1" "$2" -f - <"$src" >>"$out" 2>&1; then echo "  通った: $f"; else echo "  落ちた: $f（$out）"; tail -5 "$out" >&2; exit 1; fi
  done
  if [ "${3:-}" = newdb ]; then q "$1" "$2" -c "drop schema regress_fixture cascade;"; fi
}

if [ "$MODE" = build ]; then
  echo "1. 今の形（Supabase の写し）を作る"
  start_cluster current
  build_current current base
  # 回帰シナリオ用に、同じものを写す（役割はクラスタに 1 つなので、作り直さずに写す）
  q current postgres -c "create database base_reg template base;"
  echo "   回帰シナリオ（今の形）"
  run_regressions current base_reg

  echo "2. Supabase に依存する所を直して、1 枚の SQL にする"
  q current base -At -f - <"$NEWDB/80_inventory.sql" >"$NEWDB/inventory-before.txt"
  apply current base "$NEWDB/90_newdb_changes.sql"
  q current base -At -f - <"$NEWDB/80_inventory.sql" >"$NEWDB/inventory-after.txt"
  {
    echo "-- ============================================================================"
    echo "-- LARU HP の新しい DB（Render Postgres 向け）の SQL の下書き。手で直さないこと。"
    echo "-- 作り方: supabase/newdb/build.sh（supabase/*.sql ＋ 90_newdb_changes.sql から作る）"
    echo "-- 当てる順: 00_bootstrap.sql（役割・拡張）→ このファイル → 99_default_privileges.sql"
    echo "-- ============================================================================"
    "${AS[@]}" "$PG_BIN/pg_dump" -h "$WORK/current-sock" -U "$OWNER" -d base --schema-only --no-owner \
      --schema=public --schema=auth --no-comments \
      | grep -vE '^-- (Dumped|Started|Completed)|^SET default_table_access_method' \
      | sed -E 's/^CREATE SCHEMA (auth|public);/CREATE SCHEMA IF NOT EXISTS \1;/'
  } >"$NEWDB/newdb_schema.sql"
  # 版の行（pg_dump の版）で差分が出ないよう、最初の数行の版表記を消す
  sed -i -E '/^-- Dumped (from|by) /d' "$NEWDB/newdb_schema.sql"
fi

echo "3. 空のクラスタに、新しい DB の SQL だけを当てて確かめる"
start_cluster fresh
q fresh postgres -c "create database fresh;"
apply fresh fresh "$NEWDB/00_bootstrap.sql"
apply fresh fresh "$NEWDB/newdb_schema.sql"
apply fresh fresh "$NEWDB/99_default_privileges.sql"
echo "   回帰シナリオ（新しい DB。regressions-newdb.sed で読み替え：profiles への登録・その人だけの会社の admin）"
run_regressions fresh fresh newdb
echo "   依存と権限の確かめ（95_checks.sql）"
q fresh fresh -At -f - <"$NEWDB/95_checks.sql" | tee "$WORK/checks.txt"
if grep -q '^NG|' "$WORK/checks.txt"; then echo "確かめで NG があります" >&2; exit 1; fi
echo "すべて通りました。"
