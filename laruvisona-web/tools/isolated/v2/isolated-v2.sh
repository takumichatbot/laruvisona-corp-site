#!/usr/bin/env bash
# LARU HP 隔離環境 v2（larubot のログインに替えたあとの形）。2026-12-14
#
#   tools/isolated/v2/isolated-v2.sh setup [--render-like]  … 鍵・DB・設定を用意する（v2 の置き場所を消して作り直す）
#   tools/isolated/v2/isolated-v2.sh start | status | stop
#   tools/isolated/v2/isolated-v2.sh check                 … 流れの確かめ（check-v2.mjs）
#   tools/isolated/v2/isolated-v2.sh selftest              … ふつう・Render 似の 2 通りで setup → start → check → stop
#   tools/isolated/v2/isolated-v2.sh clean                 … v2 の置き場所だけを消す
#
# 本物：PostgreSQL（新しい DB の SQL：supabase/newdb）・PostgREST（内部トークンだけを受け付ける）
# 代わり：larubot（公開鍵を出すだけの偽物）・S3（署名 v4 を確かめる手元の置き場）
# まだ無いもの：HP サービス（Next の API）のつなぎ替え。今は token-bridge.mjs が HP サービスの代わりに
#   「larubot のトークンを確かめて、内部トークンを作る」所を受け持ち、check-v2.mjs がそれを通して試す。
#
# --render-like：superuser でない管理者（render_admin）で DB を作り、BYPASSRLS の無い service_role で動かす
#   （Render Postgres で BYPASSRLS を付けられない場合の形。supabase/newdb/98_render_owner.sql を当てる）。
#
# 外へは出さない：待ち受けは 127.0.0.1 だけ。v1（tools/isolated/isolated.sh）とは置き場所もポートも別。
set -euo pipefail

STATE="${LARUHP_ISOLATED_V2_STATE:-$HOME/.laruhp-isolated-v2}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
WEB="$(cd "$HERE/../../.." && pwd)"
NEWDB="$WEB/supabase/newdb"
LOG="$STATE/logs"
POSTGREST_TAG=v12.2.3
PG_PORT=55442 PGRST_PORT=55443 LARUBOT_PORT=9810 S3_PORT=9820
OS="$(uname -s)"

say() { printf '%s\n' "$*"; }
die() { printf '止めました：%s\n' "$*" >&2; exit 1; }
up() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
is_root() { [ "$(id -u)" = 0 ]; }
# root で動かす検証用コンテナだけ：PostgreSQL のサーバー操作は postgres の利用者で行う
pgsrv() { if is_root; then su postgres -c "$(printf '%q ' "$@")"; else "$@"; fi; }

pg_bin() {
  if [ -n "${PG_BIN:-}" ]; then echo "$PG_BIN"; return; fi
  for c in /opt/homebrew/opt/postgresql@17/bin /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@17/bin /usr/lib/postgresql/17/bin /usr/lib/postgresql/16/bin; do
    [ -x "$c/initdb" ] && { echo "$c"; return; }
  done
  command -v initdb >/dev/null && { dirname "$(command -v initdb)"; return; }
  die "PostgreSQL（initdb）が見つかりません"
}

psql_as() { # $1 = 利用者, $2 = DB, 残り = psql の引数
  local u="$1" db="$2"; shift 2
  PGOPTIONS='-c client_min_messages=warning' "$(pg_bin)/psql" -X -q -h 127.0.0.1 -p "$PG_PORT" -U "$u" -d "$db" -v ON_ERROR_STOP=1 "$@"
}

fetch_postgrest() {
  local bin="$STATE/bin/postgrest"
  mkdir -p "$STATE/bin"
  [ ! -x "$bin" ] && [ -n "${POSTGREST_BIN:-}" ] && cp "$POSTGREST_BIN" "$bin"
  # v1 の置き場所に同じ版があれば使う（取り直さない）
  local v1="${LARUHP_ISOLATED_STATE:-$HOME/.laruhp-isolated}/bin/postgrest"
  [ ! -x "$bin" ] && [ -x "$v1" ] && cp "$v1" "$bin"
  [ -x "$bin" ] && return
  if [ "$OS" = Darwin ]; then
    command -v postgrest >/dev/null || brew install postgrest
    ln -sf "$(command -v postgrest)" "$bin"
  else
    local asset; [ "$(uname -m)" = aarch64 ] && asset=ubuntu-aarch64 || asset=linux-static-x64
    curl -fsSL "https://github.com/PostgREST/postgrest/releases/download/$POSTGREST_TAG/postgrest-$POSTGREST_TAG-$asset.tar.xz" | tar xJ -C "$STATE/bin"
  fi
}

pg_start() {
  up "$PG_PORT" && return
  pgsrv "$(pg_bin)/pg_ctl" -D "$STATE/pgdata" -o "-p $PG_PORT -h 127.0.0.1 -k $STATE/pgsock" -l "$LOG/postgres.log" -w start >/dev/null
}
pg_stop() { [ -d "$STATE/pgdata" ] && pgsrv "$(pg_bin)/pg_ctl" -D "$STATE/pgdata" -m fast stop >/dev/null 2>&1 || true; }

init_db() {
  local mode="$1" B; B="$(pg_bin)"
  mkdir -p "$STATE/pgdata" "$STATE/pgsock"
  if is_root; then chown postgres "$STATE/pgdata" "$STATE/pgsock" "$LOG"; chmod 755 "$STATE"; fi
  pgsrv "$B/initdb" -D "$STATE/pgdata" -U postgres --auth=trust -E UTF8 --locale=C >"$LOG/initdb.log" 2>&1 \
    || { cat "$LOG/initdb.log" >&2; die "initdb に失敗"; }
  pg_start
  local admin=postgres
  if [ "$mode" = render-like ]; then
    # Render と同じく、superuser でも BYPASSRLS でもない管理者が DB を持ち、SQL を当てる
    psql_as postgres postgres -c "create role render_admin login createrole createdb;"
    psql_as render_admin postgres -c "create database laru;"
    admin=render_admin
  else
    psql_as postgres postgres -c "create database laru;"
  fi
  psql_as "$admin" laru -f "$NEWDB/00_bootstrap.sql" 2>"$LOG/bootstrap.log" || { cat "$LOG/bootstrap.log" >&2; die "00_bootstrap.sql"; }
  psql_as "$admin" laru -f "$NEWDB/newdb_schema.sql" >/dev/null
  psql_as "$admin" laru -f "$NEWDB/99_default_privileges.sql"
  if [ "$mode" = render-like ]; then
    psql_as "$admin" laru -f "$NEWDB/98_render_owner.sql"
    psql_as postgres laru -At -c "select 'service_role の BYPASSRLS：' || rolbypassrls from pg_roles where rolname = 'service_role'" | sed 's/^/  /'
  fi
}

write_pgrst_conf() {
  local secret; secret="$(cat "$STATE/internal-jwt-secret")"
  # db-anon-role は書かない：トークンの無い要求は 401（HP サービスの内部トークンだけを受け付ける）
  cat >"$STATE/pgrst.conf" <<EOF
db-uri = "postgres://authenticator@127.0.0.1:$PG_PORT/laru"
db-schemas = "public"
db-pool = 5
jwt-secret = "$secret"
jwt-aud = "laru-hp-internal"
server-host = "127.0.0.1"
server-port = $PGRST_PORT
EOF
  chmod 600 "$STATE/pgrst.conf"
}

setup() {
  local mode=normal
  [ "${1:-}" = --render-like ] && mode=render-like
  stop_all
  rm -rf "$STATE"
  mkdir -p "$STATE" "$LOG"
  chmod 700 "$STATE"
  echo "$mode" >"$STATE/mode"
  node "$HERE/fake-larubot.mjs" keygen --state "$STATE" >/dev/null
  node -e "process.stdout.write(require('crypto').randomBytes(32).toString('hex'))" >"$STATE/internal-jwt-secret"
  chmod 600 "$STATE/internal-jwt-secret"
  node "$HERE/s3-stub.mjs" init --state "$STATE" >/dev/null
  fetch_postgrest
  init_db "$mode"
  write_pgrst_conf
  pg_stop
  say "用意できました（$mode）：$STATE"
}

start() {
  [ -f "$STATE/mode" ] || die "setup を先に"
  pg_start
  up "$PGRST_PORT" || { nohup "$STATE/bin/postgrest" "$STATE/pgrst.conf" </dev/null >"$LOG/postgrest.log" 2>&1 & echo $! >"$STATE/postgrest.pid"; }
  up "$LARUBOT_PORT" || { nohup node "$HERE/fake-larubot.mjs" serve --state "$STATE" --port "$LARUBOT_PORT" </dev/null >"$LOG/larubot.log" 2>&1 & echo $! >"$STATE/larubot.pid"; }
  up "$S3_PORT" || { nohup node "$HERE/s3-stub.mjs" serve --state "$STATE" --port "$S3_PORT" </dev/null >"$LOG/s3.log" 2>&1 & echo $! >"$STATE/s3.pid"; }
  local p; for p in $PGRST_PORT $LARUBOT_PORT $S3_PORT; do
    for _ in $(seq 1 60); do up "$p" && break; sleep 0.25; done
    up "$p" || die "ポート $p が起動しません（$LOG を見てください）"
  done
  # PostgREST が DB の形を読み終えるまで待つ
  for _ in $(seq 1 40); do
    curl -fs -o /dev/null -w '%{http_code}' "http://127.0.0.1:$PGRST_PORT/" 2>/dev/null | grep -qE '401|200' && break
    sleep 0.25
  done
  say "起動しました（$(cat "$STATE/mode")）：PostgREST :$PGRST_PORT／偽物の larubot :$LARUBOT_PORT／S3 の代わり :$S3_PORT"
}

stop_all() {
  local f; for f in postgrest larubot s3; do
    [ -f "$STATE/$f.pid" ] && { kill "$(cat "$STATE/$f.pid")" 2>/dev/null || true; rm -f "$STATE/$f.pid"; }
  done
  pg_stop
}

status() {
  say "置き場所：$STATE（$(cat "$STATE/mode" 2>/dev/null || echo 未用意)）"
  local p; for p in "PostgreSQL $PG_PORT" "PostgREST $PGRST_PORT" "偽物の-larubot $LARUBOT_PORT" "S3-の代わり $S3_PORT"; do
    set -- $p; if up "$2"; then say "  $1 :$2 動いています"; else say "  $1 :$2 止まっています"; fi
  done
}

check() {
  node "$HERE/check-v2.mjs" --state "$STATE" --pgrst "http://127.0.0.1:$PGRST_PORT" \
    --larubot "http://127.0.0.1:$LARUBOT_PORT" --s3 "http://127.0.0.1:$S3_PORT" "$@"
}

case "${1:-}" in
  setup) shift; setup "$@" ;;
  start) start ;;
  stop) stop_all; say "止めました" ;;
  status) status ;;
  check) shift; check "$@" ;;
  selftest)
    shift
    for m in normal render-like; do
      say "=== $m ==="
      if [ "$m" = render-like ]; then setup --render-like; else setup; fi
      start
      check "$@" || { stop_all; die "$m の確かめが通りませんでした"; }
      stop_all
    done
    say "selftest：2 通りとも通りました" ;;
  clean) stop_all; rm -rf "$STATE"; say "消しました：$STATE" ;;
  *) sed -n '2,8p' "$0"; exit 2 ;;
esac
