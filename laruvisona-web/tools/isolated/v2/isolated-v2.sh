#!/usr/bin/env bash
# LARU HP 隔離環境 v2（larubot のログインに替えたあとの形）。2026-12-14
#
#   tools/isolated/v2/isolated-v2.sh setup [--render-like]  … 鍵・DB・設定を用意する（v2 の置き場所を消して作り直す）
#   tools/isolated/v2/isolated-v2.sh start | status | stop
#   tools/isolated/v2/isolated-v2.sh check                 … 流れの確かめ（check-v2.mjs）
#   tools/isolated/v2/isolated-v2.sh selftest              … ふつう・Render 似の 2 通りで setup → start → check → stop
#   tools/isolated/v2/isolated-v2.sh api                   … HP サービス（Next）を LARU アカウントの形で立て、アプリが使う API を確かめる（api-check.mjs）
#   tools/isolated/v2/isolated-v2.sh api-start | api-stop  … HP サービスを立てたままにする・止める（アプリの通しのとき。stop でも止まる）
#   tools/isolated/v2/isolated-v2.sh api-build のあと LARUHP_V2_NEXT=start … api-start  … 本番と同じ作り方・動かし方で立てる（画面の確かめを、本番と同じ形で通す）
#   tools/isolated/v2/isolated-v2.sh seed-app              … アプリの通し（laru-site-check.mjs）の見本を置き、サイトの ID を出す
#   LARU_WEB_PAGES=dashboard,booking tools/isolated/v2/isolated-v2.sh web … Web の確かめだけ（管理画面を分けて開く。開発サーバーは毎回立て直す）
#   tools/isolated/v2/isolated-v2.sh clean                 … v2 の置き場所だけを消す
#
# 本物：PostgreSQL（新しい DB の SQL：supabase/newdb）・PostgREST（内部トークンだけを受け付ける）
# 代わり：larubot（公開鍵を出すだけの偽物）・S3（署名 v4 を確かめる手元の置き場）
# HP サービス（Next の API）：つなぎ替えの途中（2026-12-15〜）。api では、本物の Next を LARUHP_ACCOUNTS=larubot で立て、
#   外への fetch を止めて（no-external-fetch.cjs）、アプリが使う API を流す。check-v2.mjs は token-bridge.mjs で同じ決まりを試す。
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
STRIPE_PORT="${LARUHP_V2_STRIPE_PORT:-9830}"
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
  # Web のログイン（laru-hp-web）の戻し先と HP の公開鍵は、隔離環境の HP サービス（api-start の番号）
  up "$LARUBOT_PORT" || { FAKE_LARUBOT_WEB_ORIGIN="http://127.0.0.1:${LARUHP_V2_API_PORT:-3330}" nohup node "$HERE/fake-larubot.mjs" serve --state "$STATE" --port "$LARUBOT_PORT" </dev/null >"$LOG/larubot.log" 2>&1 & echo $! >"$STATE/larubot.pid"; }
  up "$S3_PORT" || { nohup node "$HERE/s3-stub.mjs" serve --state "$STATE" --port "$S3_PORT" </dev/null >"$LOG/s3.log" 2>&1 & echo $! >"$STATE/s3.pid"; }
  # 偽物の Stripe（会社ごとの Web の申し込み）。値段は画面に出している額（lib/laruhp-facts.ts）に合わせる
  up "$STRIPE_PORT" || {
    local prices; prices="$(cd "$WEB" && node --no-warnings --import ./tests/_resolve-ts.mjs -e "import('./lib/laruhp-facts.ts').then(m=>process.stdout.write(JSON.stringify({MONTHLY:m.MONTHLY, ANNUAL_TOTAL:m.ANNUAL_TOTAL})))")"
    nohup node "$HERE/fake-stripe.mjs" serve --port "$STRIPE_PORT" --prices "$prices" </dev/null >"$LOG/stripe.log" 2>&1 & echo $! >"$STATE/stripe.pid"; }
  local p; for p in $PGRST_PORT $LARUBOT_PORT $S3_PORT $STRIPE_PORT; do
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
  api_stop
  local f; for f in postgrest larubot s3 stripe; do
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

# HP サービス（Next の開発サーバー）を LARU アカウントの形で立てる（api-start）・止める（api-stop）。
# api は、立てて api-check.mjs を流し、止める。アプリの通し（tools/isolated/native/laru-site-check.mjs）は api-start のあとに流す
API_PORT="${LARUHP_V2_API_PORT:-3330}"
api_start() {
  [ -f "$STATE/mode" ] || die "setup を先に"
  up "$PGRST_PORT" || die "start を先に"
  up "$API_PORT" && die "127.0.0.1:$API_PORT を別の物が使っています"
  [ -d "$WEB/node_modules/next" ] || die "Next が入っていません（$WEB で npm ci）"
  mkdir -p "$LOG"
  # Web のログイン（laru-hp-web）の HP の秘密鍵（private_key_jwt）と、セッションの暗号の鍵。この置き場所の中だけで作る（表示しない）
  if [ ! -s "$STATE/hp-private-jwks.json" ]; then
    (umask 077; node -e '
      const c = require("crypto"); const { privateKey } = c.generateKeyPairSync("ec", { namedCurve: "P-256" });
      process.stdout.write(JSON.stringify({ keys: [{ ...privateKey.export({ format: "jwk" }), kid: "hp-v2-1", alg: "ES256", use: "sig" }] }));' >"$STATE/hp-private-jwks.json")
  fi
  [ -s "$STATE/session-key" ] || (umask 077; node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))' >"$STATE/session-key")
  # 公開の回数の上限（lib/public-rate-limit.ts。CRM の返信など）の鍵。これも、この置き場所の中だけで作る
  [ -s "$STATE/public-rate-secret" ] || (umask 077; node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))' >"$STATE/public-rate-secret")
  # 定期の処理の鍵（ADMIN_SECRET。/api/cron/*）。手元の本物の値は使わず、この置き場所の中だけで作る
  [ -s "$STATE/admin-secret" ] || (umask 077; node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))' >"$STATE/admin-secret")
  # 立て直すとき（roomy.mjs）に、同じ形で立てられるように控える
  env | grep '^LARUHP_V2_' >"$STATE/next.env" || :
  # 開発サーバーの控え（.next/dev）は、途中で止めると壊れて、どの URL も 404 になることがある（2026-12-15 に起きた）。毎回作り直す
  rm -rf "$WEB/.next/dev"
  (
    cd "$WEB"
    unset STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET RESEND_API_KEY ANTHROPIC_API_KEY OPENAI_API_KEY GEMINI_API_KEY GOOGLE_AI_API_KEY \
      VAPID_PRIVATE_KEY TWILIO_AUTH_TOKEN SENTRY_AUTH_TOKEN LARUBOT_API_URL LARU_HP_API_SECRET ADMIN_SECRET
    export LARUHP_ACCOUNTS=larubot LARUBOT_ISSUER="http://127.0.0.1:$LARUBOT_PORT"
    # Claude の偽物（tools/isolated/v2/fake-anthropic.mjs。先に立てておく）：LARUHP_V2_FAKE_ANTHROPIC=1 のときだけ。翻訳などを、本物の AI を呼ばずに通す
    if [ "${LARUHP_V2_FAKE_ANTHROPIC:-}" = 1 ]; then export ANTHROPIC_API_KEY=isolated-v2 ANTHROPIC_BASE_URL="http://127.0.0.1:${LARUHP_V2_ANTHROPIC_PORT:-9840}"; fi
    # メールの会社の偽物（tools/isolated/v2/fake-resend.mjs。先に立てておく）：LARUHP_V2_FAKE_RESEND=1 のときだけ。メールは 1 通も外へ出ない
    if [ "${LARUHP_V2_FAKE_RESEND:-}" = 1 ]; then export RESEND_API_KEY=re_isolated_v2 RESEND_BASE_URL="http://127.0.0.1:${LARUHP_V2_RESEND_PORT:-9850}"; unset RESEND_WEBHOOK_SECRET; fi
    # 写真素材・Gemini・お客さまの前のホームページの偽物（tools/isolated/v2/fake-web.mjs。先に立てておく）：LARUHP_V2_FAKE_WEB=1 のときだけ
    unset UNSPLASH_ACCESS_KEY
    if [ "${LARUHP_V2_FAKE_WEB:-}" = 1 ]; then export GEMINI_API_KEY=isolated-v2 UNSPLASH_ACCESS_KEY=isolated-v2 LARUHP_V2_FAKE_WEB LARUHP_V2_WEB_PORT="${LARUHP_V2_WEB_PORT:-9860}"; fi
    # 問い合わせの「LARUbot とつなぐ」（偽物の larubot は fake-larubot-site-forms.mjs）：ふだんは使える。止めた形を見るときだけ LARUHP_V2_LARU_FORMS=off
    if [ "${LARUHP_V2_LARU_FORMS:-}" = off ]; then export LARUHP_LARU_FORMS=off; else unset LARUHP_LARU_FORMS; fi
    # 定期のメール（ステップ配信・週次レポート）の鍵。この置き場所の中だけで作る
    [ -s "$STATE/retention-secret" ] || (umask 077; node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))' >"$STATE/retention-secret")
    RETENTION_SECRET="$(cat "$STATE/retention-secret")"; export RETENTION_SECRET
    # Stripe は偽物（tools/isolated/v2/fake-stripe.mjs）。鍵は試しの形の作り物（lib/stripe.ts は sk_live では偽物へ向かない）
    [ -s "$STATE/stripe-webhook-secret" ] || (umask 077; node -e 'process.stdout.write("whsec_"+require("crypto").randomBytes(24).toString("hex"))' >"$STATE/stripe-webhook-secret")
    export STRIPE_SECRET_KEY=sk_test_isolated_v2 STRIPE_API_BASE="http://127.0.0.1:$STRIPE_PORT"
    STRIPE_WEBHOOK_SECRET="$(cat "$STATE/stripe-webhook-secret")"; export STRIPE_WEBHOOK_SECRET
    export STRIPE_PRICE_ID=price_hp STRIPE_LITE_PRICE_ID=price_lite STRIPE_BUNDLE_BOT_PRICE_ID=price_hp_bot STRIPE_BUNDLE_FULL_PRICE_ID=price_hp_bot_seo STRIPE_AGENCY_PRICE_ID=price_agency \
      STRIPE_HP_ANNUAL_PRICE_ID=price_hp_annual STRIPE_LITE_ANNUAL_PRICE_ID=price_lite_annual STRIPE_BOT_ANNUAL_PRICE_ID=price_hp_bot_annual \
      STRIPE_FULL_ANNUAL_PRICE_ID=price_hp_bot_seo_annual STRIPE_AGENCY_ANNUAL_PRICE_ID=price_agency_annual STRIPE_FIRST_MONTH_COUPON_ID=coupon_first
    # 管理画面（ブラウザ）も LARU アカウントの形にする（lib/hp-account/web-client.ts。画面から表を直接読まない）
    export NEXT_PUBLIC_LARUHP_ACCOUNTS=larubot
    # アプリ内課金：手元の Xcode の StoreKit の試験の取引（署名なし）を受ける。開発サーバーだけ（本番では lib/store/apple.ts が受けない）
    export LARU_STORE_ALLOW_XCODE=1
    # ショップの決済（連結アカウント）：LARUHP_V2_SHOP_PAYMENTS=1 のときだけ有効にする。Connect の Webhook の鍵は、この置き場所の中だけで作る
    # 予約の事前決済（会社の口座）：LARUHP_V2_BOOKING_PREPAY=1 のときだけ有効にする（同じ Webhook の鍵）
    if [ "${LARUHP_V2_SHOP_PAYMENTS:-}" = 1 ] || [ "${LARUHP_V2_BOOKING_PREPAY:-}" = 1 ]; then
      [ -s "$STATE/stripe-connect-webhook-secret" ] || (umask 077; node -e 'process.stdout.write("whsec_"+require("crypto").randomBytes(24).toString("hex"))' >"$STATE/stripe-connect-webhook-secret")
      STRIPE_CONNECT_WEBHOOK_SECRET="$(cat "$STATE/stripe-connect-webhook-secret")"; export STRIPE_CONNECT_WEBHOOK_SECRET
      if [ "${LARUHP_V2_SHOP_PAYMENTS:-}" = 1 ]; then export HP_SHOP_PAYMENTS_ENABLED=1; else unset HP_SHOP_PAYMENTS_ENABLED; fi
      if [ "${LARUHP_V2_BOOKING_PREPAY:-}" = 1 ]; then export HP_BOOKING_PREPAY_ENABLED=1; else unset HP_BOOKING_PREPAY_ENABLED; fi
    else
      unset STRIPE_CONNECT_WEBHOOK_SECRET HP_SHOP_PAYMENTS_ENABLED HP_BOOKING_PREPAY_ENABLED
    fi
    export LARUHP_PGRST_URL="http://127.0.0.1:$PGRST_PORT"
    LARUHP_PGRST_JWT_SECRET="$(cat "$STATE/internal-jwt-secret")"; export LARUHP_PGRST_JWT_SECRET
    LARU_HP_PRIVATE_JWKS="$(cat "$STATE/hp-private-jwks.json")"; export LARU_HP_PRIVATE_JWKS
    LARU_HP_SESSION_KEY="$(cat "$STATE/session-key")"; export LARU_HP_SESSION_KEY
    PUBLIC_RATE_LIMIT_SECRET="$(cat "$STATE/public-rate-secret")"; export PUBLIC_RATE_LIMIT_SECRET
    ADMIN_SECRET="$(cat "$STATE/admin-secret")"; export ADMIN_SECRET
    # 前の写真の置き場所（Supabase）は無い（消えた会社の片付けが「残り」にならないように）
    export LARUHP_OLD_STORAGE=off
    export LARUHP_STORAGE=s3 LARUHP_S3_BUCKET=laru-hp-local LARUHP_S3_REGION=ap-northeast-1 \
      LARUHP_S3_ENDPOINT="http://127.0.0.1:$S3_PORT" LARUHP_S3_FORCE_PATH_STYLE=1
    # S3 の代わりの HP の鍵（画面にもログにも出さない）
    eval "$(node -e '
      const c = JSON.parse(require("fs").readFileSync(process.argv[1] + "/s3-config.json", "utf8"));
      const [id, k] = Object.entries(c.keys).find(([, v]) => v.label === "hp");
      const q = (s) => "\x27" + s.replace(/\x27/g, "") + "\x27";
      process.stdout.write(`export LARUHP_S3_ACCESS_KEY_ID=${q(id)} LARUHP_S3_SECRET_ACCESS_KEY=${q(k.secret)}`);' "$STATE")"
    # Supabase は使わない（誰も待ち受けていない番号）
    export NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:9" NEXT_PUBLIC_SUPABASE_ANON_KEY=v2-unused SUPABASE_SERVICE_ROLE_KEY=v2-unused
    export NEXT_PUBLIC_APP_URL="http://127.0.0.1:$API_PORT" NEXT_TELEMETRY_DISABLED=1
    # LARU SEO の記事の公開先（tools/isolated/v2/article-target-check.mjs）：LARUHP_V2_ARTICLES=1 のときだけ。
    # 偽物の larubot（fake-larubot-seo.mjs）へ登録し、記事を読む。公開の住所は、本番と同じ形（https）にする：記事の正規の住所は https しか受け取らないため。
    # サイトが開けるかの確かめだけ、手元のサーバーへ向ける（HP_ARTICLES_READY_ORIGIN）。鍵は、この置き場所の中だけで作る
    if [ "${LARUHP_V2_ARTICLES:-}" = 1 ]; then
      [ -s "$STATE/laru-hp-api-secret" ] || (umask 077; node -e 'process.stdout.write(require("crypto").randomBytes(32).toString("base64url"))' >"$STATE/laru-hp-api-secret")
      LARU_HP_API_SECRET="$(cat "$STATE/laru-hp-api-secret")"; export LARU_HP_API_SECRET
      export LARUBOT_API_URL="http://127.0.0.1:$LARUBOT_PORT" HP_ARTICLES_READY_ORIGIN="http://127.0.0.1:$API_PORT" NEXT_PUBLIC_APP_URL="https://hp.test"
    fi
    # 運営（/api/laru/server-check などの運営だけの API）。見本の人 u509 だけ（ほかの確かめでは使わない）
    export ADMIN_EMAIL=u509@example.com NEXT_PUBLIC_ADMIN_EMAIL=u509@example.com
    # LARU の紹介：公開の前でも、ここでは開く（lib/referral/open.ts。本番では置かない）
    # 本番と同じ出し方（どちらも、まだ出していない）で確かめるときは LARUHP_V2_LIVE=1
    if [ "${LARUHP_V2_LIVE:-}" = 1 ]; then unset LARUHP_REF_PREVIEW; else export LARUHP_REF_PREVIEW=1; fi
    # 打ち合わせの予約の節（LARUbot の日程調整）：本番で使い始める前でも、ここでは足せる（lib/meetings.ts。本番では置かない）
    if [ "${LARUHP_V2_LIVE:-}" = 1 ]; then unset NEXT_PUBLIC_LARUHP_MEETINGS_PREVIEW; else export NEXT_PUBLIC_LARUHP_MEETINGS_PREVIEW=1; fi
    # アプリ（iOS シミュレーターは 127.0.0.1、Android エミュレーターは 10.0.2.2 で Mac に届く）とブラウザでの確かめ（:4180）から受ける
    export LARUHP_APP_API_HOSTS="127.0.0.1:$API_PORT,10.0.2.2:$API_PORT,localhost:$API_PORT"
    export LARUHP_APP_ORIGINS="${LARUHP_APP_ORIGINS:-http://127.0.0.1:4180}"
    export NODE_OPTIONS="--require $HERE/no-external-fetch.cjs"
    # LARUHP_V2_NEXT：dev（ふだん）／build（本番と同じ形に作る。api-build から）／start（作ったものを、本番と同じ動かし方で立てる）
    # 開発のときだけの二重の呼び出し・まとめ方の違いで、本番と違って見えることがあるため（2026-12-28）
    case "${LARUHP_V2_NEXT:-dev}" in
      build) export NODE_OPTIONS="$NODE_OPTIONS --max-old-space-size=5000"; exec node "$WEB/node_modules/next/dist/bin/next" build ;;
      start) export NODE_ENV=production; exec node "$WEB/node_modules/next/dist/bin/next" start -p "$API_PORT" -H 127.0.0.1 ;;
      *) exec node "$WEB/node_modules/next/dist/bin/next" dev -p "$API_PORT" -H 127.0.0.1 ;;
    esac
  ) >"$LOG/next.log" 2>&1 &
  local pid=$!
  if [ "${LARUHP_V2_NEXT:-}" = build ]; then wait "$pid" && say "作りました（LARUHP_V2_NEXT=start で api-start）" || { tail -20 "$LOG/next.log" >&2; return 1; }; return 0; fi
  echo "$pid" >"$STATE/next.pid"
  for _ in $(seq 1 240); do
    curl -fs -o /dev/null "http://127.0.0.1:$API_PORT/api/health" 2>/dev/null && { say "HP サービス（Next・LARU アカウントの形）：http://127.0.0.1:$API_PORT"; return 0; }
    kill -0 "$pid" 2>/dev/null || break
    sleep 0.5
  done
  say "Next が起動しません（$LOG/next.log の最後）"; tail -20 "$LOG/next.log" >&2
  api_stop
  return 1
}

api_stop() {
  [ -f "$STATE/next.pid" ] || return 0
  stop_next "$(cat "$STATE/next.pid")"
  rm -f "$STATE/next.pid"
  grep -h "隔離\] 外への通信を止めました" "$LOG/next.log" 2>/dev/null | sort | uniq -c | sed 's/^/  （止めた外への通信）/' || true
}

# Web の確かめだけ（画面を分けて流すとき：LARU_WEB_PAGES=booking,crm など。開発サーバーは毎回立て直す）
web_check() {
  api_start || return 1
  local rc=1
  node "$HERE/web-check.mjs" --state "$STATE" --api "http://127.0.0.1:$API_PORT" \
    --pgrst "http://127.0.0.1:$PGRST_PORT" --larubot "http://127.0.0.1:$LARUBOT_PORT" && rc=0
  api_stop
  return "$rc"
}

api_check() {
  api_start || return 1
  local rc=1
  node "$HERE/api-check.mjs" --state "$STATE" --api "http://127.0.0.1:$API_PORT" \
    --pgrst "http://127.0.0.1:$PGRST_PORT" --larubot "http://127.0.0.1:$LARUBOT_PORT" --stripe "http://127.0.0.1:$STRIPE_PORT" && rc=0
  # Web のログイン（ブラウザの管理画面。Playwright があるときだけ）
  if node -e 'require("playwright")' 2>/dev/null; then
    # 開発サーバーは API の確かめで多くの道を作り終えて重いので、立て直してから画面を開く（記憶が足りなくなって落ちた：2026-12-16）
    api_stop; api_start || return 1
    # 管理画面は、開発サーバーの記憶が足りなくならないよう軽いものだけ（重い画面は web で分けて流す：README）
    LARU_WEB_PAGES="${LARU_WEB_PAGES:-settings,agency,auth/signup,auth/update-password}" \
    node "$HERE/web-check.mjs" --state "$STATE" --api "http://127.0.0.1:$API_PORT" \
      --pgrst "http://127.0.0.1:$PGRST_PORT" --larubot "http://127.0.0.1:$LARUBOT_PORT" || rc=1
  else
    say "（Playwright が無いので、Web のログインの確かめは飛ばしました）"
  fi
  api_stop
  return "$rc"
}

# Next の開発サーバーと、その子を止める（この置き場所のコードで動いている物だけ）
stop_next() {
  local pid="$1" p
  kill "$pid" 2>/dev/null || true
  for _ in $(seq 1 20); do up "$API_PORT" || break; sleep 0.5; done
  if up "$API_PORT"; then
    for p in $(lsof -nP -iTCP:"$API_PORT" -sTCP:LISTEN -t 2>/dev/null || fuser -n tcp "$API_PORT" 2>/dev/null || true); do
      case "$(ps -o command= -p "$p" 2>/dev/null)" in *"$WEB"*|*next*) kill "$p" 2>/dev/null || true ;; esac
    done
  fi
}

case "${1:-}" in
  setup) shift; setup "$@" ;;
  api) api_check ;;
  web) web_check ;;
  api-start) api_start ;;
  api-build) LARUHP_V2_NEXT=build api_start ;;
  api-stop) api_stop; say "止めました（HP サービス）" ;;
  seed-app) node "$HERE/seed-app.mjs" --state "$STATE" --pgrst "http://127.0.0.1:$PGRST_PORT" ;;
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
