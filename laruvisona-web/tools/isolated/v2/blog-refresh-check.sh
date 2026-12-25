#!/usr/bin/env bash
# 会社のサイトのブログの「作り直し」を、本番と同じ組み立て（next build ＋ server.js）で確かめる。2026-12-25
#   LARUHP_ISOLATED_V2_STATE=<置き場> tools/isolated/v2/blog-refresh-check.sh [--no-build｜--build-down]
#   --build-down：組み立て（next build）のあいだ、記事の口を落としておく。配備が止まらないこと・戻ったら直ることを見る（別の通し）
# 先に、隔離環境 v2 の土台（PG・PostgREST・偽物の larubot）を立てておく：isolated-v2.sh start
# ・開発サーバー（next dev）は、作り置き（ISR）の動きが本番と違うので、この確かめには使えない
# ・組み立ては .next に書く（開発サーバーの .next/dev とは別）。--no-build：前に組み立てたものをそのまま使う
# ・Google のフォント（next/font）は、組み立てのときに外へ取りに行く。外へ出られない場所では、組み立ての間だけ、端末の書体に差し替える（終わったら戻す）
# 本番・本物の larubot にはつながない（no-external-fetch.cjs。記事の口は替え玉＝blog-refresh-check.mjs fake）
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"; WEB="$(cd "$HERE/../../.." && pwd)"
STATE="${LARUHP_ISOLATED_V2_STATE:?置き場（LARUHP_ISOLATED_V2_STATE）を指定}"
HP_PORT="${BLOG_CHECK_PORT:-3345}"; FAKE_PORT="${BLOG_CHECK_FAKE_PORT:-9871}"; LARUBOT_PORT="${FAKE_LARUBOT_PORT:-9810}"; PGRST_PORT="${LARUHP_V2_PGRST_PORT:-55443}"
LOG="$STATE/logs"; mkdir -p "$LOG"
CID="$(sed -n 's/^NEXT_PUBLIC_LARUBOT_PUBLIC_ID=//p' "$WEB/.env" | head -1)"; [ -n "$CID" ] || { echo "運営の会社の公開 ID（.env の NEXT_PUBLIC_LARUBOT_PUBLIC_ID）がありません"; exit 1; }
say() { echo "== $(date +%H:%M:%S) $*"; }
up() { curl -fs -o /dev/null --max-time 3 "$1" 2>/dev/null; }
up "http://127.0.0.1:$LARUBOT_PORT/.well-known/jwks.json" || { echo "偽物の larubot（:$LARUBOT_PORT）が動いていません。先に isolated-v2.sh start"; exit 1; }
curl -s -o /dev/null --max-time 3 "http://127.0.0.1:$PGRST_PORT/" || { echo "PostgREST（:$PGRST_PORT）が動いていません。先に isolated-v2.sh start"; exit 1; }
FAKE_PID=""; HP_PID=""; FONT_BACKUP=""
cleanup() {
  [ -n "$HP_PID" ] && kill "$HP_PID" 2>/dev/null; [ -n "$FAKE_PID" ] && kill "$FAKE_PID" 2>/dev/null
  if [ -n "$FONT_BACKUP" ] && [ -f "$FONT_BACKUP" ]; then cp "$FONT_BACKUP" "$WEB/components/BrandFonts.tsx" && rm -f "$FONT_BACKUP"; fi
}
trap cleanup EXIT

node "$HERE/blog-refresh-check.mjs" fake --port "$FAKE_PORT" > "$LOG/blog-fake.log" 2>&1 & FAKE_PID=$!
for _ in $(seq 1 30); do up "http://127.0.0.1:$FAKE_PORT/__hits" && break; sleep 0.2; done
curl -fs -X POST "http://127.0.0.1:$FAKE_PORT/__set" -d '{"articles":[{"slug":"a1","title":"記事 1","html":"<p>OLD-1</p>","updated":"2026-12-25T10:00:00Z"}],"down":false}' >/dev/null || { echo "記事の口の替え玉が動きません"; exit 1; }

# 組み立てと起動で同じにする設定（isolated-v2.sh の api_start と同じ考え方。秘密は、この置き場所の中の作り物だけ）
env_common() {
  unset STRIPE_SECRET_KEY STRIPE_WEBHOOK_SECRET RESEND_API_KEY ANTHROPIC_API_KEY OPENAI_API_KEY GEMINI_API_KEY GOOGLE_AI_API_KEY \
    VAPID_PRIVATE_KEY TWILIO_AUTH_TOKEN SENTRY_AUTH_TOKEN LARU_HP_API_SECRET ADMIN_SECRET SENTRY_DSN NEXT_PUBLIC_SENTRY_DSN
  export LARUHP_ACCOUNTS=larubot NEXT_PUBLIC_LARUHP_ACCOUNTS=larubot LARUBOT_ISSUER="http://127.0.0.1:$LARUBOT_PORT"
  export LARUBOT_API_URL="http://127.0.0.1:$FAKE_PORT"
  export LARUHP_PGRST_URL="http://127.0.0.1:$PGRST_PORT"
  LARUHP_PGRST_JWT_SECRET="$(cat "$STATE/internal-jwt-secret")"; export LARUHP_PGRST_JWT_SECRET
  LARU_HP_PRIVATE_JWKS="$(cat "$STATE/hp-private-jwks.json")"; export LARU_HP_PRIVATE_JWKS
  LARU_HP_SESSION_KEY="$(cat "$STATE/session-key")"; export LARU_HP_SESSION_KEY
  export NEXT_PUBLIC_SUPABASE_URL="http://127.0.0.1:9" NEXT_PUBLIC_SUPABASE_ANON_KEY=v2-unused SUPABASE_SERVICE_ROLE_KEY=v2-unused
  export NEXT_PUBLIC_APP_URL="http://127.0.0.1:$HP_PORT" NEXT_TELEMETRY_DISABLED=1
  export NODE_OPTIONS="--require $HERE/no-external-fetch.cjs"
}

SCENARIO=full
if [ "${1:-}" = "--build-down" ]; then
  SCENARIO=builddown
  curl -fs -X POST "http://127.0.0.1:$FAKE_PORT/__set" -d '{"articles":[],"down":true}' >/dev/null || { echo "記事の口の替え玉を落とせません"; exit 1; }
fi
if [ "${1:-}" != "--no-build" ]; then
  say "組み立てています（next build。数分）"
  # 読み取りの作り置き（.next/cache/fetch-cache）は、組み立てをまたいで残る。前の確かめの記事が焼き付くと、はじめの形が合わなくなるので、消してから組み立てる
  rm -rf "$WEB/.next/cache/fetch-cache"
  # フォント：外へ取りに行けない場所では、組み立ての間だけ差し替える
  FONT_BACKUP="$STATE/BrandFonts.tsx.orig"; cp "$WEB/components/BrandFonts.tsx" "$FONT_BACKUP"
  cat > "$WEB/components/BrandFonts.tsx" <<'TSX'
// blog-refresh-check.sh が、組み立ての間だけ置く差し替え（外のフォントを取りに行かない）。終わったら元に戻る
export default function BrandFonts() { return null; }
TSX
  ( cd "$WEB" && env_common && node node_modules/next/dist/bin/next build ) > "$LOG/blog-build.log" 2>&1; rc=$?
  cp "$FONT_BACKUP" "$WEB/components/BrandFonts.tsx" && rm -f "$FONT_BACKUP"; FONT_BACKUP=""
  [ "$rc" = 0 ] || { tail -25 "$LOG/blog-build.log"; echo "組み立てに失敗しました（$LOG/blog-build.log）"; exit 1; }
  grep -E "/blog|/sitemap" "$LOG/blog-build.log" | head -8
fi

say "起動しています（server.js・本番の組み立て）"
( cd "$WEB" && env_common && NODE_ENV=production PORT="$HP_PORT" exec node server.js ) > "$LOG/blog-server.log" 2>&1 & HP_PID=$!
for _ in $(seq 1 120); do up "http://127.0.0.1:$HP_PORT/api/health" && break; sleep 0.5; done
up "http://127.0.0.1:$HP_PORT/api/health" || { tail -20 "$LOG/blog-server.log"; echo "HP が起動しません（$LOG/blog-server.log）"; exit 1; }

say "確かめています"
node "$HERE/blog-refresh-check.mjs" run --hp "http://127.0.0.1:$HP_PORT" --fake "http://127.0.0.1:$FAKE_PORT" --state "$STATE" --cid "$CID" --scenario "$SCENARIO"; rc=$?
echo "-- HP の記録（知らせ・作り直し）"; grep -E "laru/events|blog" "$LOG/blog-server.log" | tail -14 | cut -c1-220
exit "$rc"
