#!/usr/bin/env bash
# LARU アプリの Android 版を、この Mac で Google Play 向け（release）に作る。2026-12-25
#   mobile/scripts/android-release.sh <結果のフォルダ>
# できるもの（結果のフォルダに置く）：
#   LARU-android-<版>-<番号>.aab … Google Play へ上げるもの（アップロード用の鍵で署名）
#   LARU-android-<版>-<番号>.apk … 同じ中身を、エミュレーターに入れて確かめるためのもの
#   android-release.json         … 版・番号・ファイルの指紋・証明書の指紋
# 決まり：
# ・接続先は本番（LARU アカウント＝larubot.tokyo、API＝laruvisona.jp）。Supabase の公開の接続先は、本番の Web から読む（iOS の流れと同じ）
# ・署名の鍵は、Google Play に登録してあるアップロード鍵（2026-12-15 に作った ~/Documents/LARUVisona/機密/LARU_android_upload_key.p12）。
#   合言葉は Mac のキーチェーン（項目名「LARU Android upload key」）から読む。表示しない・ファイルに書かない。
#   Google Play は、登録した鍵の署名しか受け付けない。新しい鍵は作らない（指紋が違えば、ここで止める）
# ・版の番号（versionCode）は日時（日本時間の yy＋年内の日＋時分。例 263491851）。12/15 に上げた 263491851 と同じ決め方で、いつも前より大きくなる
# ・google-services.json（Firebase の設定）があれば、通知を使えるビルドになる（無ければ、通知の欄を出さないビルド）。
#   リポジトリには入れない（API キーが入っているため）。この Mac の ~/.laru-release/android/google-services.json にあれば、ビルドの前に android/app へ置く
#   （Firebase のプロジェクト laruvisona-laru・Android アプリ jp.laruvisona.laru。無くしても、Firebase のコンソールから落とし直せる）
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
M="$(cd "$HERE/.." && pwd)"
OUT="${1:?結果のフォルダを指定}"; mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"
LOG="$OUT/android-release.log"
say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$LOG"; }
KS="${LARU_ANDROID_KEYSTORE:-$HOME/Documents/LARUVisona/機密/LARU_android_upload_key.p12}"; ALIAS=laru-upload
KC_SVC="LARU Android upload key"
# Google Play に登録してあるアップロード鍵の証明書の指紋（Play Console の「アプリの署名」に上げた 12/15 の aab と同じ。公開してよい値）
PLAY_UPLOAD_SHA256="C4:C5:D7:AB:A5:CB:2E:9C:FB:26:D6:D6:23:7E:A1:CC:14:1C:84:BE:A1:78:CE:C9:94:CF:5D:60:C0:C7:A8:DC"
# いままでに Google Play へ上げた、いちばん大きい番号（これより大きくないと、上げられない）
PLAY_LAST_CODE=263592308
export LARUBOT_ORIGIN="${LARUBOT_ORIGIN:-https://larubot.tokyo}" API_ORIGIN="${API_ORIGIN:-https://laruvisona.jp}"

sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
[ -d "$sdk/platforms" ] || { say "Android SDK がありません（${sdk}）"; exit 1; }
export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
if [ -z "${JAVA_HOME:-}" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then
  export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
fi
[ -n "${JAVA_HOME:-}" ] || { say "Java が見つかりません（Android Studio の Java を使います）"; exit 1; }
# Java の道具は、Mac の言葉（日本語）で答える。答えを読むので、英語で答えさせる
EN="-J-Duser.language=en -J-Duser.country=US"
[ -f "$KS" ] || { say "Google Play に登録したアップロード鍵が見つかりません：$KS"; exit 1; }
PW="$(security find-generic-password -s "$KC_SVC" -a "$ALIAS" -w 2>/dev/null)" || { say "キーチェーンから、鍵の合言葉（${KC_SVC}）を読めません"; exit 1; }
# shellcheck disable=SC2086
FP="$(LARU_PW="$PW" "$JAVA_HOME/bin/keytool" $EN -list -v -keystore "$KS" -storetype PKCS12 -alias "$ALIAS" -storepass:env LARU_PW 2>/dev/null | sed -n 's/^[[:space:]]*SHA256:[[:space:]]*//p' | head -1)"
[ "$FP" = "$PLAY_UPLOAD_SHA256" ] || { unset PW; say "鍵の指紋が、Google Play に登録したものと違います（${FP:-読めません}）。このままでは上げられないので、止めます"; exit 1; }
say "アップロード鍵：$(basename "$KS")（Google Play に登録したものと同じ指紋）"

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

# Firebase の設定（通知）：決まった場所にあれば、画面を作る前に置く（画面のビルドが、このファイルの有無で通知の登録を入れるかを決める）
GS="${LARU_GOOGLE_SERVICES:-$HOME/.laru-release/android/google-services.json}"
if [ -f "$GS" ]; then
  python3 - "$GS" <<'PY' || { say "google-services.json が、このアプリ（jp.laruvisona.laru）のものではありません（${GS}）"; exit 1; }
import json, sys
d = json.load(open(sys.argv[1]))
ok = any(c.get('client_info', {}).get('android_client_info', {}).get('package_name') == 'jp.laruvisona.laru' for c in d.get('client', []))
sys.exit(0 if ok and d.get('project_info', {}).get('project_id') else 1)
PY
  cp "$GS" "$M/android/app/google-services.json"
fi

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
CODE="${LARU_ANDROID_VERSION_CODE:-$(TZ=Asia/Tokyo date +%y%j%H%M)}"
[ -n "$NAME" ] && [ "$CODE" -gt "$PLAY_LAST_CODE" ] 2>/dev/null && [ "$CODE" -lt 2100000000 ] || { unset PW; say "版（${NAME}）か番号（${CODE}）を決められません（番号は ${PLAY_LAST_CODE} より大きく）"; exit 1; }
say "版 ${NAME}・番号 ${CODE}"

say "ビルド中（初回は Gradle と依存の取得を含む）"
(cd "$M/android" && LARU_ANDROID_STORE_PASSWORD="$PW" ./gradlew --no-daemon clean bundleRelease assembleRelease -PlaruStoreFile="$KS" -PlaruKeyAlias="$ALIAS" -PlaruVersionCode="$CODE") > "$OUT/gradle.log" 2>&1 \
  || { unset PW; say "ビルドに失敗（gradle.log の最後）"; grep -iE "error|failed|licen[cs]e|what went wrong" -A3 "$OUT/gradle.log" | tail -30 >> "$LOG"; tail -5 "$OUT/gradle.log" >> "$LOG"; exit 1; }
AAB="$M/android/app/build/outputs/bundle/release/app-release.aab"
APK="$M/android/app/build/outputs/apk/release/app-release.apk"
[ -f "$AAB" ] || { say "aab が見つかりません"; exit 1; }
[ -f "$APK" ] || { say "apk が見つかりません（署名なしの名前で出ていないか、gradle.log を見る）"; exit 1; }

unset PW
# 署名を確かめる：できた aab と apk の証明書の指紋が、Google Play に登録したものと同じこと（証明書の指紋は公開してよい値）
# shellcheck disable=SC2086
"$JAVA_HOME/bin/jarsigner" $EN -verify "$AAB" > "$OUT/jarsigner.log" 2>&1 && grep -q 'jar verified' "$OUT/jarsigner.log" || { say "aab の署名を確かめられません（jarsigner.log）"; exit 1; }
APKSIGNER="$(ls -d "$ANDROID_HOME"/build-tools/*/apksigner 2>/dev/null | sort | tail -1)"
# aab は jar の署名なので keytool で読める。apk は、新しい Android 向けだと jar の署名が無い（APK 署名 v2 以降だけ）ので、apksigner で読む。
# apksigner の行の頭は、版によって「Signer #1」「Signer (minSdkVersion=…)」と変わるので、「certificate SHA-256 digest:」の行を読む
cert_of() {
  local f="$1" got
  # shellcheck disable=SC2086
  got="$("$JAVA_HOME/bin/keytool" $EN -printcert -jarfile "$f" 2>/dev/null | sed -n 's/^[[:space:]]*SHA256:[[:space:]]*//p' | head -1)"
  if [ -z "$got" ] && [ -x "$APKSIGNER" ]; then
    "$APKSIGNER" verify --print-certs "$f" > "$OUT/apksigner-$(basename "$f").log" 2>&1
    got="$(sed -n 's/^.*certificate SHA-256 digest:[[:space:]]*//p' "$OUT/apksigner-$(basename "$f").log" | head -1 | tr 'a-f' 'A-F' | sed 's/../&:/g; s/:$//')"
  fi
  printf '%s' "$got"
}
got="$(cert_of "$AAB")"
[ "$got" = "$PLAY_UPLOAD_SHA256" ] || { say "aab の署名が、Google Play に登録した鍵のものではありません（${got:-読めません}）"; exit 1; }
say "aab の署名：Google Play に登録した鍵"
# apk（エミュレーターで確かめる用。Google Play へは上げない）：読めたのに違うときだけ止める。読めないときは、そう書いて続ける（aab と同じ設定で署名している）
got="$(cert_of "$APK")"
if [ -z "$got" ]; then say "apk の署名の指紋は読めませんでした（apksigner-app-release.apk.log）。aab と同じ設定で署名しています"
elif [ "$got" != "$PLAY_UPLOAD_SHA256" ]; then say "apk の署名が、Google Play に登録した鍵のものではありません（${got}）"; exit 1
else say "apk の署名：Google Play に登録した鍵"; fi
FP="$PLAY_UPLOAD_SHA256"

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
