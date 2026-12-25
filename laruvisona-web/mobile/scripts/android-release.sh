#!/usr/bin/env bash
# LARU アプリの Android 版を、この Mac で Google Play 向け（release）に作る。2026-12-25
#   mobile/scripts/android-release.sh <結果のフォルダ>
# できるもの（結果のフォルダに置く）：
#   LARU-android-<版>-<番号>.aab … Google Play へ上げるもの（アップロード用の鍵で署名）
#   LARU-android-<版>-<番号>.apk … 同じ中身を、エミュレーターに入れて確かめるためのもの
#   android-release.json         … 版・番号・ファイルの指紋・証明書の指紋
# 決まり：
# ・接続先は本番（LARU アカウント＝larubot.tokyo、API＝laruvisona.jp）。Supabase の公開の接続先は、本番の Web から読む（iOS の流れと同じ）
# ・署名の鍵は ~/.laru-release/android/upload.properties（android-keystore.sh が作る）。中身は出さない
# ・版の番号（versionCode）は、2026-01-01 00:00（日本時間）からの分。いつも前より大きくなる（Google Play の決まり：同じ番号は上げられない）
# ・google-services.json（Firebase）が android/app にあれば、通知を使えるビルドになる（無ければ、通知の欄を出さないビルド）
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
M="$(cd "$HERE/.." && pwd)"
OUT="${1:?結果のフォルダを指定}"; mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
LOG="$OUT/android-release.log"
say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$LOG"; }
SIGN="${LARU_ANDROID_SIGNING:-$HOME/.laru-release/android/upload.properties}"
export LARUBOT_ORIGIN="${LARUBOT_ORIGIN:-https://larubot.tokyo}" API_ORIGIN="${API_ORIGIN:-https://laruvisona.jp}"

sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
[ -d "$sdk/platforms" ] || { say "Android SDK がありません（${sdk}）"; exit 1; }
export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
if [ -z "${JAVA_HOME:-}" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then
  export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
fi
[ -n "${JAVA_HOME:-}" ] || { say "Java が見つかりません（Android Studio の Java を使います）"; exit 1; }
[ -f "$SIGN" ] || { say "署名の鍵の控えがありません（先に android-keystore.sh）：$SIGN"; exit 1; }

# 部品（package-lock が変わったときだけ）
sum="$(cksum < "$M/package-lock.json")"
if [ ! -d "$M/node_modules" ] || [ "$(cat "$M/node_modules/.laruhp-lock" 2>/dev/null)" != "$sum" ]; then
  say "部品を入れる（npm ci）"
  (cd "$M" && npm ci --no-audit --no-fund) > "$OUT/npm-ci.log" 2>&1 || { say "npm ci に失敗（npm-ci.log）"; exit 1; }
  printf '%s\n' "$sum" > "$M/node_modules/.laruhp-lock"
fi

# 本番の公開の接続先
IFS=$'\t' read -r SB_URL SB_KEY < <(cd "$M" && node scripts/public-endpoints.mjs 2>> "$LOG") || true
[ -n "${SB_URL:-}" ] && [ -n "${SB_KEY:-}" ] || { say "本番の Web から、Supabase の公開の接続先を 1 組に決められません"; exit 1; }
say "接続先：LARU アカウント ${LARUBOT_ORIGIN}・API ${API_ORIGIN}・Supabase ${SB_URL}"

# 同梱の画面（release・LARU アカウント）を作って同期
(cd "$M" && VITE_AUTH_MODE=laru VITE_LARUBOT_BASE="$LARUBOT_ORIGIN" VITE_API_BASE="$API_ORIGIN" VITE_SUPABASE_URL="$SB_URL" VITE_SUPABASE_ANON_KEY="$SB_KEY" \
  npm run sync:release) > "$OUT/sync.log" 2>&1 || { say "同梱の画面の用意に失敗（sync.log）"; tail -20 "$OUT/sync.log" >> "$LOG"; exit 1; }
unset SB_KEY
grep -q 'release の確認：OK' "$OUT/sync.log" || { say "check-release が OK になりません（sync.log）"; exit 1; }
(cd "$M" && node -e "const i=require('./dist/build-info.json'); if(i.target!=='release'||i.authMode!=='laru'||i.larubotOrigin!==process.env.LARUBOT_ORIGIN||i.apiOrigin!==process.env.API_ORIGIN){console.error(JSON.stringify(i));process.exit(1)}") \
  >> "$LOG" 2>&1 || { say "同梱の画面の接続先が、決めたものと違います"; exit 1; }
FCM=no; [ -f "$M/android/app/google-services.json" ] && FCM=yes
say "通知（Firebase の設定）：$FCM"

# 版と番号
NAME="$(sed -n 's/^[[:space:]]*versionName "\(.*\)"$/\1/p' "$M/android/app/build.gradle" | head -1)"
CODE="${LARU_ANDROID_VERSION_CODE:-$(( ( $(date +%s) - 1767193200 ) / 60 ))}"
[ -n "$NAME" ] && [ "$CODE" -gt 1 ] 2>/dev/null || { say "版（${NAME}）か番号（${CODE}）を決められません"; exit 1; }
say "版 ${NAME}・番号 ${CODE}"

say "ビルド中（初回は Gradle と依存の取得を含む）"
(cd "$M/android" && ./gradlew --no-daemon clean bundleRelease assembleRelease -PlaruSigningFile="$SIGN" -PlaruVersionCode="$CODE") > "$OUT/gradle.log" 2>&1 \
  || { say "ビルドに失敗（gradle.log の最後）"; grep -iE "error|failed|licen[cs]e|what went wrong" -A3 "$OUT/gradle.log" | tail -30 >> "$LOG"; tail -5 "$OUT/gradle.log" >> "$LOG"; exit 1; }
AAB="$M/android/app/build/outputs/bundle/release/app-release.aab"
APK="$M/android/app/build/outputs/apk/release/app-release.apk"
[ -f "$AAB" ] || { say "aab が見つかりません"; exit 1; }
[ -f "$APK" ] || { say "apk が見つかりません（署名なしの名前で出ていないか、gradle.log を見る）"; exit 1; }

# 署名を確かめる（証明書の指紋は公開してよい値）
# Java の道具は、Mac の言葉（日本語）で答える（「jarが検証されました。」）。答えを読むので、英語で答えさせる（2026-12-25：日本語の Mac で、ここで止まった）
EN="-J-Duser.language=en -J-Duser.country=US"
# shellcheck disable=SC2086
"$JAVA_HOME/bin/jarsigner" $EN -verify "$AAB" > "$OUT/jarsigner.log" 2>&1 && grep -q 'jar verified' "$OUT/jarsigner.log" || { say "aab の署名を確かめられません（jarsigner.log）"; exit 1; }
FP="$(KSPASS="$(sed -n 's/^storePassword=//p' "$SIGN")" "$JAVA_HOME/bin/keytool" $EN -list -v -keystore "$(sed -n 's/^storeFile=//p' "$SIGN")" -alias "$(sed -n 's/^keyAlias=//p' "$SIGN")" -storepass:env KSPASS 2>/dev/null | sed -n 's/^[[:space:]]*SHA256:[[:space:]]*//p' | head -1)"

BASE="LARU-android-${NAME}-${CODE}"
cp "$AAB" "$OUT/$BASE.aab" && cp "$APK" "$OUT/$BASE.apk" || { say "できたものを写せません"; exit 1; }
COMMIT="$(git -C "$M" rev-parse HEAD 2>/dev/null || echo unknown)"
SHA_AAB="$(shasum -a 256 "$OUT/$BASE.aab" | awk '{print $1}')"
cat > "$OUT/android-release.json" <<JSON
{ "versionName": "$NAME", "versionCode": $CODE, "aab": "$BASE.aab", "apk": "$BASE.apk", "aabSha256": "$SHA_AAB",
  "uploadCertSha256": "$FP", "commit": "$COMMIT", "fcm": "$FCM", "larubot": "$LARUBOT_ORIGIN", "api": "$API_ORIGIN" }
JSON
say "できました：$OUT/$BASE.aab（$(du -h "$OUT/$BASE.aab" | awk '{print $1}')）"
say "OK"
