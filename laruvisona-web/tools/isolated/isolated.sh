#!/usr/bin/env bash
# LARU HP 隔離環境（ストアアプリの検証用）。2026-11-08
#
#   tools/isolated/isolated.sh setup  --sha <コミット>   … 作業用の worktree・鍵・DB・認証・API を用意する（初回だけ時間がかかる）
#   tools/isolated/isolated.sh start                    … 起動（DB・認証・PostgREST・入口・メールの受け口・API :3320）
#   tools/isolated/isolated.sh app ios|android          … アプリの同梱画面を debug-local で作り、その OS へ同期する
#   tools/isolated/isolated.sh status | stop | clean
#
# 本物：PostgreSQL・GoTrue（認証）・PostgREST・このリポジトリの API（Next）。
# 代替（本物ではない）：/storage/v1（ゲートウェイのファイル置き場）・SMTP の受け口（届いたメールをファイルにするだけ）・通知の送り手（試験の偽物）。
# 外へは出さない：待ち受けは 127.0.0.1 だけ。Stripe・Resend・AI・Web Push の鍵は空にし、.env.local を持たない専用の worktree でビルドする。
set -euo pipefail

STATE="${LARUHP_ISOLATED_STATE:-$HOME/.laruhp-isolated}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
# 本体のリポジトリ（この道具が worktree の中にあっても、本体を指す）
REPO="$(cd "$(git -C "$HERE" rev-parse --git-common-dir)/.." && pwd)"
WT="$STATE/worktree"
APP="$WT/laruvisona-web"
LOG="$STATE/logs"
GOTRUE_TAG=v2.180.0
POSTGREST_TAG=v12.2.3
PG_PORT=55432 PGRST_PORT=55433 GOTRUE_PORT=9999 GW_PORT=54321 SMTP_PORT=2500 API_PORT=3320
OS="$(uname -s)"

say() { printf '%s\n' "$*"; }
# root で動かす検証用コンテナだけ：PostgreSQL のサーバー操作は postgres ユーザーで行う（Mac では普通に自分で動かす）
pgsrv() { if [ "$(id -u)" = 0 ]; then chown -R postgres "$STATE/pgdata" "$LOG" 2>/dev/null || true; chmod 755 "$STATE"; su postgres -c "$(printf '%q ' "$@")"; else "$@"; fi; }
die() { printf '止めました：%s\n' "$*" >&2; exit 1; }
up() { (exec 3<>"/dev/tcp/127.0.0.1/$1") 2>/dev/null; }
# node_modules を lock に合わせる：無いとき・前に入れた時と lock が違うときだけ npm ci（入れた lock の控えを node_modules/.laruhp-lock に残す）
#   作業コピーを別のコミットにしても node_modules は残るので、無いときだけ入れると、足された部品が入らないまま古い物でビルドしてしまう
npm_deps() {
  local d="$1" sum; sum="$(cksum < "$d/package-lock.json")"
  [ -d "$d/node_modules" ] && [ "$(cat "$d/node_modules/.laruhp-lock" 2>/dev/null)" = "$sum" ] && return 0
  (cd "$d" && npm ci --no-audit --no-fund) || return 1
  printf '%s\n' "$sum" > "$d/node_modules/.laruhp-lock"
}

pg_bin() {
  if [ -n "${PG_BIN:-}" ]; then echo "$PG_BIN"; return; fi
  for c in /opt/homebrew/opt/postgresql@17/bin /opt/homebrew/opt/postgresql@16/bin /usr/local/opt/postgresql@17/bin /usr/lib/postgresql/17/bin /usr/lib/postgresql/16/bin; do
    [ -x "$c/initdb" ] && { echo "$c"; return; }
  done
  command -v initdb >/dev/null && { dirname "$(command -v initdb)"; return; }
  die "PostgreSQL（initdb）が見つかりません。Mac は Homebrew の postgresql@17 を使います"
}

# ── 本番へ向いていないか（起動のたびに確かめる） ──
preflight() {
  local expect_sha="${1:-$(cat "$STATE/expected-sha" 2>/dev/null || true)}"
  [ -n "$expect_sha" ] || die "確かめるコミットがありません（setup --sha <コミット>）"
  [ -d "$WT/.git" ] || [ -f "$WT/.git" ] || die "作業用の worktree がありません（${WT}）"
  local head; head="$(git -C "$WT" rev-parse HEAD)"
  case "$head" in "$expect_sha"*) ;; *) die "worktree のコミットが違います（今：${head:0:12}／期待：${expect_sha:0:12}）" ;; esac
  case "$WT" in "$STATE"/*) ;; *) die "worktree が隔離の置き場所（${STATE}）の外にあります" ;; esac
  for f in .env.local .env.production .env.production.local .env.development.local; do
    [ -e "$APP/$f" ] && die "$APP/$f があります（本番の値が混ざるおそれ。隔離の worktree には置かない）"
  done
  [ -f "$STATE/keys.env" ] || die "鍵がありません（setup を先に）"
  # 組み立てた接続先がすべて手元か
  local v
  for v in NEXT_PUBLIC_SUPABASE_URL NEXT_PUBLIC_APP_URL LARUBOT_API_URL; do
    case "${!v:-}" in http://127.0.0.1:*|http://localhost:*|"") ;; *) die "$v が手元ではありません（${!v}）" ;; esac
  done
  for v in STRIPE_SECRET_KEY RESEND_API_KEY ANTHROPIC_API_KEY OPENAI_API_KEY GEMINI_API_KEY GOOGLE_AI_API_KEY VAPID_PRIVATE_KEY TWILIO_AUTH_TOKEN; do
    [ -z "${!v:-}" ] || die "$v が設定されています（外部へ送るおそれ。空にしてから）"
  done
  say "確認：OK（worktree ${head:0:12}・接続先はすべて 127.0.0.1・外部の鍵なし）"
}

api_env() {
  # shellcheck disable=SC1091
  . "$STATE/keys.env"
  unset STRIPE_SECRET_KEY RESEND_API_KEY ANTHROPIC_API_KEY OPENAI_API_KEY GEMINI_API_KEY GOOGLE_AI_API_KEY VAPID_PRIVATE_KEY TWILIO_AUTH_TOKEN SENTRY_AUTH_TOKEN
  export NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:$GW_PORT" NEXT_PUBLIC_SUPABASE_ANON_KEY="$SB_ANON_KEY" SUPABASE_SERVICE_ROLE_KEY="$SB_SERVICE_KEY"
  export NEXT_PUBLIC_APP_URL="http://127.0.0.1:$API_PORT" LARUBOT_API_URL="http://127.0.0.1:54997" LARU_HP_API_SECRET=local-test-secret
  # アプリ（iOS シミュレーターは 127.0.0.1、Android エミュレーターは 10.0.2.2 で Mac に届く）からの API を受けるホスト
  export LARUHP_APP_API_HOSTS="127.0.0.1:$API_PORT,10.0.2.2:$API_PORT,localhost:$API_PORT"
  # ブラウザで同梱画面を確かめるとき（vite preview :5173）の出どころ。アプリ（capacitor://localhost・https://localhost）は既定で許可済み
  export LARUHP_APP_ORIGINS="${LARUHP_APP_ORIGINS:-http://127.0.0.1:5173}"
}

fetch_gotrue() {
  local bin="$STATE/bin/auth"
  mkdir -p "$STATE/bin" "$STATE/src"
  # 手元に同じ版の物があるとき（ネットにつながらない検証用コンテナ等）：GOTRUE_BIN と GOTRUE_MIGRATIONS で渡す
  if [ ! -x "$bin" ] && [ -n "${GOTRUE_BIN:-}" ]; then cp "$GOTRUE_BIN" "$bin"; cp -R "$GOTRUE_MIGRATIONS" "$STATE/gotrue-migrations"; fi
  [ -x "$bin" ] && return
  if [ "$OS" = Darwin ]; then
    # GoTrue の配布物は Linux 用だけ。Mac ではタグを固定してソースから作る（Go は mise で用意。費用なし）
    command -v go >/dev/null || command -v mise >/dev/null || die "Go も mise もありません（brew install mise）"
    [ -d "$STATE/src/auth" ] || git clone --depth 1 --branch "$GOTRUE_TAG" https://github.com/supabase/auth.git "$STATE/src/auth"
    local gov; gov="$(awk '/^go /{print $2; exit}' "$STATE/src/auth/go.mod")"
    if command -v go >/dev/null; then (cd "$STATE/src/auth" && go build -o "$bin" .)
    else (cd "$STATE/src/auth" && mise exec "go@$gov" -- go build -o "$bin" .); fi
  else
    local arch; arch="$(uname -m)"; [ "$arch" = aarch64 ] && arch=arm64 || arch=x86
    curl -fsSL "https://github.com/supabase/auth/releases/download/$GOTRUE_TAG/auth-$GOTRUE_TAG-$arch.tar.gz" | tar xz -C "$STATE/src"
    cp "$STATE/src/auth" "$bin" 2>/dev/null || cp "$(find "$STATE/src" -maxdepth 2 -type f -name auth | head -1)" "$bin"
  fi
  [ -d "$STATE/gotrue-migrations" ] || cp -R "$(find "$STATE/src" -maxdepth 3 -type d -name migrations | head -1)" "$STATE/gotrue-migrations"
}

fetch_postgrest() {
  local bin="$STATE/bin/postgrest"
  mkdir -p "$STATE/bin"
  [ ! -x "$bin" ] && [ -n "${POSTGREST_BIN:-}" ] && cp "$POSTGREST_BIN" "$bin"
  [ -x "$bin" ] && return
  if [ "$OS" = Darwin ]; then
    # Mac（Apple シリコン）向けの配布物は無い。Homebrew の postgrest を使う（版は status に出す。Linux の固定版 $POSTGREST_TAG と違うことがある）
    command -v postgrest >/dev/null || brew install postgrest
    ln -sf "$(command -v postgrest)" "$bin"
  else
    local asset; [ "$(uname -m)" = aarch64 ] && asset=ubuntu-aarch64 || asset=linux-static-x64
    curl -fsSL "https://github.com/PostgREST/postgrest/releases/download/$POSTGREST_TAG/postgrest-$POSTGREST_TAG-$asset.tar.xz" | tar xJ -C "$STATE/bin"
  fi
}

write_configs() {
  # shellcheck disable=SC1091
  . "$STATE/keys.env"
  local secret; secret="$(cat "$STATE/jwt-secret")"
  cat > "$STATE/pgrst.conf" <<EOF
db-uri = "postgres://authenticator:local-only@127.0.0.1:$PG_PORT/laru"
db-schemas = "public"
db-anon-role = "anon"
jwt-secret = "$secret"
server-port = $PGRST_PORT
server-host = "127.0.0.1"
EOF
  chmod 600 "$STATE/pgrst.conf"
}

start_gotrue() {
  local secret; secret="$(cat "$STATE/jwt-secret")"
  ( cd "$STATE/src" 2>/dev/null || cd "$STATE"
    GOTRUE_DB_DRIVER=postgres DATABASE_URL="postgres://supabase_auth_admin:local-only@127.0.0.1:$PG_PORT/laru?sslmode=disable" \
    GOTRUE_DB_NAMESPACE=auth GOTRUE_DB_MIGRATIONS_PATH="$STATE/gotrue-migrations" GOTRUE_JWT_SECRET="$secret" GOTRUE_JWT_EXP=3600 GOTRUE_JWT_AUD=authenticated \
    GOTRUE_JWT_ADMIN_ROLES=service_role GOTRUE_JWT_DEFAULT_GROUP_NAME=authenticated GOTRUE_API_HOST=127.0.0.1 PORT=$GOTRUE_PORT API_EXTERNAL_URL="http://127.0.0.1:$GW_PORT/auth/v1" \
    GOTRUE_SITE_URL="http://127.0.0.1:$API_PORT" GOTRUE_URI_ALLOW_LIST="http://127.0.0.1:$API_PORT/**" GOTRUE_DISABLE_SIGNUP=false \
    GOTRUE_EXTERNAL_EMAIL_ENABLED=true GOTRUE_MAILER_AUTOCONFIRM=true GOTRUE_SMTP_HOST=127.0.0.1 GOTRUE_SMTP_PORT=$SMTP_PORT \
    GOTRUE_SMTP_USER=local GOTRUE_SMTP_PASS=local GOTRUE_SMTP_ADMIN_EMAIL=noreply@local.test GOTRUE_MAILER_URLPATHS_RECOVERY=/auth/v1/verify \
    GOTRUE_RATE_LIMIT_EMAIL_SENT=1000 GOTRUE_SECURITY_REFRESH_TOKEN_ROTATION_ENABLED=true GOTRUE_LOG_LEVEL=info \
    nohup "$STATE/bin/auth" < /dev/null > "$LOG/gotrue.log" 2>&1 & echo $! > "$STATE/gotrue.pid" )
}

start_services() {
  local pg; pg="$(pg_bin)"
  mkdir -p "$LOG"
  up $PG_PORT || pgsrv "$pg/pg_ctl" -D "$STATE/pgdata" -o "-p $PG_PORT -k /tmp -c listen_addresses=127.0.0.1" -l "$LOG/postgres.log" start >/dev/null
  for _ in $(seq 1 40); do up $PG_PORT && break; sleep 0.25; done
  up $SMTP_PORT || { (cd "$STATE" && nohup python3 "$HERE/smtp.py" "$STATE/mail" < /dev/null > "$LOG/smtp.log" 2>&1 & echo $! > "$STATE/smtp.pid"); }
  up $GOTRUE_PORT || start_gotrue
  up $PGRST_PORT || { (cd "$STATE" && nohup "$STATE/bin/postgrest" "$STATE/pgrst.conf" < /dev/null > "$LOG/postgrest.log" 2>&1 & echo $! > "$STATE/postgrest.pid"); }
  # 中継（gateway.cjs）は作業コピーの物で動かす：前に起動したまま残った物のコードが違えば、止めて起動し直す
  #   記録は前の回の分も残す（>>。前の回に中継が止まっていたら、その理由が残る）
  local gw_sum; gw_sum="$(cksum < "$HERE/gateway.cjs")"
  if up $GW_PORT && [ "$(cat "$STATE/gateway.sum" 2>/dev/null)" != "$gw_sum" ]; then
    say "中継：前のコードのまま動いていたので、起動し直します"
    kill_port $GW_PORT; for _ in $(seq 1 40); do up $GW_PORT || break; sleep 0.25; done
  fi
  up $GW_PORT || { (cd "$STATE" && printf '%s 中継を起動（%s）\n' "$(date '+%F %T')" "$(git -C "$WT" rev-parse --short=12 HEAD 2>/dev/null)" >> "$LOG/gateway.log"
    ISOLATED_STATE="$STATE" nohup node "$HERE/gateway.cjs" < /dev/null >> "$LOG/gateway.log" 2>&1 & echo $! > "$STATE/gateway.pid"); printf '%s\n' "$gw_sum" > "$STATE/gateway.sum"; }
  for p in $GOTRUE_PORT $PGRST_PORT $GW_PORT $SMTP_PORT; do for _ in $(seq 1 60); do up "$p" && break; sleep 0.25; done; up "$p" || die "ポート $p が起動しません（$LOG を見てください）"; done
}

restore_font_shim() { if [ -f "$APP/components/BrandFonts.tsx.bak" ]; then mv "$APP/components/BrandFonts.tsx.bak" "$APP/components/BrandFonts.tsx"; fi; }

cmd_setup() {
  local sha=""
  while [ $# -gt 0 ]; do case "$1" in --sha) sha="$2"; shift 2 ;; *) die "不明な引数：$1" ;; esac; done
  [ -n "$sha" ] || die "setup --sha <コミット> で、検証するコミットを指定してください"
  git -C "$REPO" cat-file -e "$sha^{commit}" 2>/dev/null || die "コミット $sha がこのリポジトリにありません（bundle を取り込んでから）"
  mkdir -p "$STATE" "$LOG"; chmod 700 "$STATE"
  # root で動かす検証用コンテナだけ：動いている PostgreSQL（postgres ユーザー）が、置き場所の中のデータへ入れるままにする（pgsrv と同じ）。
  # 700 に戻すと、起動したままの PostgreSQL が自分のデータの場所を確かめられず、止まる（2026-12-02 に起きた）
  if [ "$(id -u)" = 0 ]; then chmod 755 "$STATE"; fi
  echo "$sha" > "$STATE/expected-sha"
  if [ -e "$WT" ]; then
    # 作業用の worktree を、検証するコミットへ進める（この隔離環境専用の作業コピー。cap sync 等が書き換えた生成物は捨ててよい）
    [ "$(git -C "$WT" rev-parse HEAD)" = "$(git -C "$REPO" rev-parse "$sha^{commit}")" ] || git -C "$WT" checkout -q --detach --force "$sha"
  else
    git -C "$REPO" worktree add --detach "$WT" "$sha" >/dev/null
  fi
  node "$HERE/keys.mjs" "$STATE"
  local pg; pg="$(pg_bin)"
  if [ ! -d "$STATE/pgdata" ]; then
    mkdir -p "$STATE/pgdata"; pgsrv "$pg/initdb" -D "$STATE/pgdata" -U postgres -A trust --locale=C -E UTF8 >/dev/null
  fi
  fetch_gotrue; fetch_postgrest; write_configs
  up $PG_PORT || pgsrv "$pg/pg_ctl" -D "$STATE/pgdata" -o "-p $PG_PORT -k /tmp -c listen_addresses=127.0.0.1" -l "$LOG/postgres.log" start >/dev/null
  for _ in $(seq 1 40); do up $PG_PORT && break; sleep 0.25; done
  local PSQL="$pg/psql"
  "$PSQL" -h 127.0.0.1 -p $PG_PORT -U postgres -d postgres -Atqc "select 1 from pg_database where datname='laru'" | grep -q 1 || "$PSQL" -h 127.0.0.1 -p $PG_PORT -U postgres -d postgres -qc "create database laru"
  # SQL の順番：役割 → （GoTrue が auth を作る）→ public の表 → 通知の 1 回処理 → 失敗の注入（試験用）
  "$PSQL" -h 127.0.0.1 -p $PG_PORT -U postgres -d laru -v ON_ERROR_STOP=1 -qf "$HERE/sql/00_roles.sql"
  start_services
  if ! "$PSQL" -h 127.0.0.1 -p $PG_PORT -U postgres -d laru -Atqc "select to_regclass('public.sites')" | grep -q sites; then
    "$PSQL" -h 127.0.0.1 -p $PG_PORT -U postgres -d laru -v ON_ERROR_STOP=1 -qf "$HERE/sql/20_public_schema.sql"
  fi
  "$PSQL" -h 127.0.0.1 -p $PG_PORT -U postgres -d laru -v ON_ERROR_STOP=1 -qf "$APP/supabase/hp_push_claim.sql"
  # アカウント削除の進み具合（保留ブランチ hold/laruhp-account-deletion にだけある）
  [ -f "$APP/supabase/account_deletion.sql" ] && "$PSQL" -h 127.0.0.1 -p $PG_PORT -U postgres -d laru -v ON_ERROR_STOP=1 -qf "$APP/supabase/account_deletion.sql"
  "$PSQL" -h 127.0.0.1 -p $PG_PORT -U postgres -d laru -v ON_ERROR_STOP=1 -qf "$APP/tests/http/isolated/faults.sql" 2>/dev/null
  "$PSQL" -h 127.0.0.1 -p $PG_PORT -U postgres -d laru -qc "NOTIFY pgrst, 'reload schema'"
  # shellcheck disable=SC1091
  . "$STATE/keys.env"
  PATH="$pg:$PATH" SB_SERVICE_KEY="$SB_SERVICE_KEY" GATEWAY="http://127.0.0.1:$GW_PORT" PG_URL="postgres://postgres@127.0.0.1:$PG_PORT/laru" node "$HERE/seed.mjs"
  # API（Next）のビルド：.env.local を持たない worktree で、手元の接続先だけを渡す
  api_env; preflight "$sha"
  # NODE_MODULES_FROM：同じ lock の node_modules を手元から複製する（検証用コンテナ。Mac では npm ci。lock が変わったら入れ直す）
  if [ -n "${NODE_MODULES_FROM:-}" ]; then
    [ -d "$APP/node_modules" ] || cp -al "$NODE_MODULES_FROM" "$APP/node_modules" 2>/dev/null || cp -R "$NODE_MODULES_FROM" "$APP/node_modules"
  else npm_deps "$APP" || die "npm ci に失敗しました（$APP）"; fi
  # 外へ出られない環境でのビルド（next/font/google が取りに行けない）だけ：LOCAL_FONT_SHIM=1 で、この worktree の書体の読み込みを差し替える（コミットしない・worktree の中だけ）
  if [ "${LOCAL_FONT_SHIM:-}" = 1 ]; then
    sed -i.bak "s#import { Space_Grotesk } from 'next/font/google';#const Space_Grotesk = (_: unknown) => ({ className: '', variable: '', style: { fontFamily: 'sans-serif' } });#" "$APP/components/BrandFonts.tsx"
  fi
  # API（Next）に関わる変更が無ければ、ビルドし直さない（アプリ・道具・試験だけの変更）
  #   api-build-sha … 実際に API をビルドしたコミット（/api/health が返す commit と同じ）
  #   api-ok-for    … そのビルドのまま動かしてよいと確かめた worktree のコミット
  local head prev; head="$(git -C "$WT" rev-parse HEAD)"; prev="$(cat "$STATE/api-build-sha" 2>/dev/null || true)"
  if [ -n "$prev" ] && [ -d "$APP/.next" ] && git -C "$WT" cat-file -e "$prev^{commit}" 2>/dev/null \
     && git -C "$APP" diff --quiet "$prev" HEAD -- . ':!mobile' ':!tools' ':!tests' 2>/dev/null; then
    say "API：ビルド（${prev:0:12}）から API に関わる変更なし。ビルドし直さない"
  else
    # 動いている API（この隔離環境の物）は止めてからビルドする（古い版が新しいビルドの一部を読み、混ざった状態で動くのを防ぐ）
    up $API_PORT && { kill_port $API_PORT; for _ in $(seq 1 40); do up $API_PORT || break; sleep 0.25; done; }
    rm -f "$STATE/api-build-sha" "$STATE/api-ok-for"   # ビルドが途中で失敗したとき、壊れた .next を「使える」と扱わない
    (cd "$APP" && npx next build > "$LOG/next-build.log" 2>&1) || { restore_font_shim; die "API のビルドに失敗しました（$LOG/next-build.log）"; }
    echo "$head" > "$STATE/api-build-sha"
  fi
  restore_font_shim
  echo "$head" > "$STATE/api-ok-for"
  rm -f "$STATE/built-sha"   # 前の版の記録（ビルドしていないコミットを書くことがあった）
  say "setup：OK（worktree ${head:0:12}・API のビルド $(cut -c1-12 "$STATE/api-build-sha")）"
}

api_commit() { { curl -fs "http://127.0.0.1:$API_PORT/api/health" || true; } | sed -n 's/.*"commit":"\([0-9a-f]*\)".*/\1/p'; }
cmd_start() {
  api_env; preflight
  [ "$(cat "$STATE/api-ok-for" 2>/dev/null)" = "$(git -C "$WT" rev-parse HEAD)" ] || die "API のビルドが worktree のコミットに対応していません（setup をやり直す）"
  local build; build="$(cat "$STATE/api-build-sha")"
  start_services
  # 前に起動したまま残った別のビルドの API：この隔離環境の物なら止めて起動し直す（別の物なら止めない）
  if up $API_PORT && [ "$(api_commit)" != "$build" ]; then
    local p; for p in $(listen_pids $API_PORT); do ours "$p" || die "127.0.0.1:$API_PORT で、この隔離環境ではない物が動いています（pid ${p}）。止めません"; done
    say "API：前のビルド（$(api_commit | cut -c1-12)）が動いていたので、起動し直します"
    kill_port $API_PORT; for _ in $(seq 1 40); do up $API_PORT || break; sleep 0.25; done
  fi
  if ! up $API_PORT; then (cd "$APP" && nohup npx next start -H 127.0.0.1 -p $API_PORT < /dev/null > "$LOG/next.log" 2>&1 & echo $! > "$STATE/next.pid"); fi
  for _ in $(seq 1 80); do curl -fs -o /dev/null "http://127.0.0.1:$API_PORT/api/health" && break; sleep 0.5; done
  # 動いている API が、このビルドのものか
  local running; running="$(api_commit)"
  [ "$running" = "$build" ] || die "127.0.0.1:$API_PORT で動いている API のコミット（${running:-不明}）が、このビルド（${build:0:12}）と違います"
  cmd_status
}

cmd_app() {
  local os="${1:-}"; [ "$os" = ios ] || [ "$os" = android ] || die "app ios か app android"
  local driver=""; [ "${2:-}" = --driver ] && driver=1   # 手元の検証の操作口（tools/isolated/native/native-check.mjs）を入れる
  api_env; preflight
  local host=127.0.0.1; [ "$os" = android ] && host=10.0.2.2
  npm_deps "$APP/mobile" || die "npm ci に失敗しました（mobile）"
  (cd "$APP/mobile"
    VITE_API_BASE="http://$host:$API_PORT" VITE_SUPABASE_URL="http://$host:$GW_PORT" VITE_SUPABASE_ANON_KEY="$SB_ANON_KEY" VITE_ENV_LABEL="隔離環境（${os}）" \
      VITE_DEVDRIVER="${driver:+http://$host:5559}" npx vite build --mode debug-local
    LARUHP_APP_TARGET=debug-local npx cap sync "$os"
    node scripts/ios-debug-plist.mjs >/dev/null)
  say "app ${os}：OK（debug-local・接続先 http://$host:${API_PORT}）。release には使わないこと"
}

cmd_status() {
  local p; for p in "PostgreSQL $PG_PORT" "GoTrue $GOTRUE_PORT" "PostgREST $PGRST_PORT" "入口 $GW_PORT" "メール受け口 $SMTP_PORT" "API $API_PORT"; do
    set -- $p; up "$2" && say "  起動中  $1 (127.0.0.1:$2)" || say "  停止    $1 (127.0.0.1:$2)"
  done
  say "  worktree $(git -C "$WT" rev-parse --short=12 HEAD 2>/dev/null || echo なし)／API のビルド $(cut -c1-12 "$STATE/api-build-sha" 2>/dev/null || echo なし)／PostgREST $("$STATE/bin/postgrest" --version 2>/dev/null | head -1 || echo ?)"
}

# その番号で待ち受けている物（npx の子として動く next-server 等も、待ち受けている本人）
listen_pids() {
  local pids; pids="$(lsof -nP -iTCP:"$1" -sTCP:LISTEN -t 2>/dev/null || true)"
  # fuser -n tcp は Linux だけ（Mac の fuser は使い方の説明を出すだけ）。数字だけを pid として扱う
  [ -z "$pids" ] && [ "$OS" = Linux ] && command -v fuser >/dev/null && pids="$(fuser -n tcp "$1" 2>/dev/null || true)"
  printf '%s\n' $pids | grep -E '^[0-9]+$' || true
}
# この隔離環境が動かした物か（コマンドに隔離の置き場所・作業コピーを含む、または作業場所がその中）
ours() {
  local cmdline cwd
  cmdline="$(ps -o command= -p "$1" 2>/dev/null || true)"
  if [ -e "/proc/$1/cwd" ]; then cwd="$(readlink "/proc/$1/cwd" 2>/dev/null || true)"; else cwd="$(lsof -a -p "$1" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p' | head -1)"; fi
  case "$cmdline" in *"$STATE"*|*"$APP"*) return 0 ;; esac
  case "$cwd/" in "$STATE"/*|"$APP"/*) return 0 ;; esac
  return 1
}
# 止めるのは、この隔離環境が動かした物だけ（同じ番号で動く別の物は止めない）
kill_port() {
  local p; for p in $(listen_pids "$1"); do
    if ours "$p"; then kill "$p" 2>/dev/null || true; else say "  127.0.0.1:$1 の pid $p は、この隔離環境の物ではないので止めません"; fi
  done
}
cmd_stop() {
  local f; for f in next gateway postgrest gotrue smtp; do
    [ -f "$STATE/$f.pid" ] && kill "$(cat "$STATE/$f.pid")" 2>/dev/null || true; rm -f "$STATE/$f.pid"
  done
  local p; for p in $API_PORT $GW_PORT $PGRST_PORT $GOTRUE_PORT $SMTP_PORT; do kill_port "$p"; done
  [ -d "$STATE/pgdata" ] && pgsrv "$(pg_bin)/pg_ctl" -D "$STATE/pgdata" stop -m fast >/dev/null 2>&1 || true
  say "stop：OK"
}

cmd_clean() {
  cmd_stop
  [ -e "$WT" ] && git -C "$REPO" worktree remove --force "$WT" || true
  case "$STATE" in "$HOME"/.laruhp-isolated*|/tmp/*) rm -rf "$STATE"; say "clean：$STATE を消しました（隔離環境のデータ・鍵・ビルドだけ）" ;;
    *) die "想定外の置き場所なので消しません：$STATE" ;; esac
}

case "${1:-}" in
  setup) shift; cmd_setup "$@" ;;
  start) cmd_start ;;
  app) shift; cmd_app "$@" ;;
  status) cmd_status ;;
  stop) cmd_stop ;;
  clean) cmd_clean ;;
  preflight) api_env; preflight ;;
  *) sed -n '2,12p' "$0"; exit 2 ;;
esac
