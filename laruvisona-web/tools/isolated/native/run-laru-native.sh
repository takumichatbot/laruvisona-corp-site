#!/usr/bin/env bash
# LARU アカウントのログイン（アプリの中で完結する形・2026-12-15）を、iOS シミュレーター・Android エミュレーターの本物のアプリで確かめる（Mac 用）。
#   tools/isolated/native/run-laru-native.sh <結果のフォルダ> <偽物の larubot のある tools/isolated/v2 のフォルダ> [ios|android|both]
# アプリは debug-local・VITE_AUTH_MODE=laru でビルドし、偽物の larubot（127.0.0.1:9815。Android からは 10.0.2.2:9815）に向ける。
# HP の API は、つなぎ替えまで LARU アカウントを受けないので、誰も待ち受けていない番号（9816）に向ける（隔離環境 v1 が動いていても使わない）。
# 本番には一切つながない。費用なし・規約への同意なし：既にある Xcode・シミュレーター・Android SDK・AVD だけを使う。
# この通しで起動したシミュレーター・エミュレーターは、終わったら止める（前から動いていた物はそのまま）。
set -uo pipefail
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="$(cd "$HERE/../../.." && pwd)"          # laruvisona-web
M="$APP/mobile"
OUT="${1:?結果のフォルダを指定}"; V2="${2:?tools/isolated/v2 のフォルダを指定}"; PLAT="${3:-both}"
STATE="${LARU_NATIVE_STATE:-$HOME/.laru-release/laru-native}"
SPM="${LARU_NATIVE_SPM:-$HOME/.laruhp-isolated/ios-spm}"   # Swift Package の取得先（普段の Xcode とは分ける。前の通しと同じ置き場所）
PORT=9815; NO_API_PORT=9816
BUNDLE_ID=jp.laruvisona.laru
mkdir -p "$OUT" "$STATE" "$SPM"
say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$OUT/run.log"; }
with_timeout() {
  local secs="$1"; shift
  "$@" & local pid=$!
  ( sleep "$secs"; kill -TERM "$pid" 2>/dev/null; sleep 5; kill -KILL "$pid" 2>/dev/null ) & local w=$!
  wait "$pid"; local rc=$?
  kill "$w" 2>/dev/null; pkill -P "$w" 2>/dev/null
  return "$rc"
}
listening() { lsof -nP -iTCP:"$1" -sTCP:LISTEN -t >/dev/null 2>&1; }

# 前提：操作口（5559）と偽物の larubot（9815）の番号が空いていること
for p in 5559 "$PORT"; do listening "$p" && { say "127.0.0.1:${p} を別の物が使っています（止めてから）"; exit 1; }; done
listening "$NO_API_PORT" && { say "127.0.0.1:${NO_API_PORT} に何かが待ち受けています（HP の API の代わりに、誰もいない番号として使うので止めます）"; exit 1; }

# 部品（mobile の npm ci。package-lock が変わったときだけ）
sum="$(cksum < "$M/package-lock.json")"
if [ ! -d "$M/node_modules" ] || [ "$(cat "$M/node_modules/.laruhp-lock" 2>/dev/null)" != "$sum" ]; then
  say "部品を入れる（npm ci）"
  (cd "$M" && npm ci --no-audit --no-fund) > "$OUT/npm-ci.log" 2>&1 || { say "npm ci に失敗（npm-ci.log）"; exit 1; }
  printf '%s\n' "$sum" > "$M/node_modules/.laruhp-lock"
fi

# 偽物の larubot（この通しのあいだだけ。状態は毎回作り直す）
[ -f "$V2/fake-larubot.mjs" ] || { say "偽物の larubot が見つかりません（${V2}）"; exit 1; }
rm -rf "$STATE/fake"; mkdir -p "$STATE/fake"
node "$V2/fake-larubot.mjs" keygen --state "$STATE/fake" >/dev/null || { say "偽物の larubot の鍵を作れません"; exit 1; }
node "$V2/fake-larubot.mjs" serve --state "$STATE/fake" --port "$PORT" > "$OUT/fake-larubot.log" 2>&1 &
FAKE=$!
trap 'kill "$FAKE" 2>/dev/null' EXIT
for _ in $(seq 1 30); do curl -fsS "http://127.0.0.1:${PORT}/.well-known/jwks.json" >/dev/null 2>&1 && break; sleep 0.3; done
curl -fsS "http://127.0.0.1:${PORT}/.well-known/jwks.json" >/dev/null 2>&1 || { say "偽物の larubot が起動しません（fake-larubot.log）"; exit 1; }
say "偽物の larubot：http://127.0.0.1:${PORT}"

# 同梱の画面（debug-local・LARU アカウント）。$1=ios|android  $2=アプリから見た Mac（127.0.0.1 か 10.0.2.2）
build_web() {
  (cd "$M" &&
    VITE_AUTH_MODE=laru VITE_LARUBOT_BASE="http://$2:${PORT}" VITE_API_BASE="http://$2:${NO_API_PORT}" VITE_SUPABASE_URL="http://$2:54321" \
    VITE_SUPABASE_ANON_KEY=laru-native-check VITE_DEVDRIVER="http://$2:5559" VITE_ENV_LABEL="手元（LARU アカウントの確認・${1}）" \
      npx vite build --mode debug-local &&
    LARUHP_APP_TARGET=debug-local npx cap sync "$1" &&
    node scripts/ios-debug-plist.mjs) > "$OUT/$1-web.log" 2>&1
}

IOS_APP="$STATE/ios-build/Build/Products/Debug-iphonesimulator/App.app"
IOS_UDID=""; IOS_BOOTED_HERE=""
ios_device() {
  # 検証専用のシミュレーター（LARUHP-Native-Check-<機種>。run-native.sh と同じ選び方）。利用者が普段使うシミュレーターには入れない
  local pick; pick="$(xcrun simctl list runtimes -j | node -e '
    const r = JSON.parse(require("fs").readFileSync(0, "utf8")).runtimes.filter((x) => x.isAvailable && (x.platform === "iOS" || /^iOS/.test(x.name)));
    r.sort((a, b) => a.version.localeCompare(b.version, "en", { numeric: true }));
    const rt = r.pop(); if (!rt) process.exit(1);
    const num = (t) => Number((t.name.match(/^iPhone (\d+)/) || [0, 0])[1]);
    const phones = (rt.supportedDeviceTypes || []).filter((t) => /^iPhone \d+/.test(t.name)).sort((a, b) => num(a) - num(b));
    const t = phones.filter((x) => / Pro$/.test(x.name)).pop() || phones.pop();
    if (!t) process.exit(1);
    console.log([t.identifier, rt.identifier, t.name.replace(/\s+/g, "-")].join(" "));')"
  [ -n "$pick" ] || { say "iOS：使える iOS のランタイム・iPhone の種類がありません"; return 1; }
  set -- $pick
  local name="LARUHP-Native-Check-$3"
  IOS_UDID="$(xcrun simctl list devices available -j | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
    for (const list of Object.values(d)) for (const x of list) if (x.name === process.argv[1]) { console.log(x.udid + " " + x.state); process.exit(0); }' "$name")"
  local st="${IOS_UDID#* }"; IOS_UDID="${IOS_UDID%% *}"
  if [ -z "$IOS_UDID" ]; then
    IOS_UDID="$(xcrun simctl create "$name" "$1" "$2")" || { say "iOS：検証専用のシミュレーターを作れません"; return 1; }
    st=Shutdown; say "iOS：検証専用のシミュレーターを作りました（${name}）"
  fi
  [ "$st" = Booted ] || IOS_BOOTED_HERE=1
  xcrun simctl boot "$IOS_UDID" 2>/dev/null || true
  open -a Simulator --args -CurrentDeviceUDID "$IOS_UDID"
  xcrun simctl bootstatus "$IOS_UDID" -b > /dev/null 2>&1 || true
  say "iOS：${name}（${IOS_UDID}）"
}

run_ios() {
  say "== iOS"
  command -v xcodebuild >/dev/null || { say "iOS：Xcode がありません"; return 1; }
  build_web ios 127.0.0.1 || { say "iOS：同梱画面の用意に失敗（ios-web.log）"; tail -15 "$OUT/ios-web.log" >> "$OUT/run.log"; return 1; }
  local XB=(-project "$M/ios/App/App.xcodeproj" -scheme App -scmProvider system -clonedSourcePackagesDirPath "$SPM/checkouts" -packageCachePath "$SPM/cache" -skipPackagePluginValidation -skipMacroValidation)
  if xcodebuild -help 2>&1 | grep -q -- '-packageAuthorizationProvider'; then XB+=(-packageAuthorizationProvider netrc); fi
  say "iOS：Swift Package の取得とビルド"
  GIT_TERMINAL_PROMPT=0 with_timeout 900 xcodebuild -resolvePackageDependencies "${XB[@]}" > "$OUT/ios-resolve.log" 2>&1 || { say "iOS：Swift Package を取得できない（ios-resolve.log）"; tail -20 "$OUT/ios-resolve.log" >> "$OUT/run.log"; return 1; }
  GIT_TERMINAL_PROMPT=0 with_timeout 1800 xcodebuild "${XB[@]}" -disableAutomaticPackageResolution -configuration Debug -sdk iphonesimulator \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$STATE/ios-build" build > "$OUT/ios-build.log" 2>&1 \
    || { say "iOS：ビルドに失敗（ios-build.log）"; grep -E "error:|BUILD FAILED" "$OUT/ios-build.log" | tail -15 >> "$OUT/run.log"; return 1; }
  [ -d "$IOS_APP" ] || { say "iOS：App.app が見つかりません"; return 1; }
  ios_device || return 1
  node "$HERE/laru-login-check.mjs" --platform ios --udid "$IOS_UDID" --app "$IOS_APP" --out "$OUT/ios" --larubot "http://127.0.0.1:${PORT}" 2>&1 | tee -a "$OUT/run.log"
  local rc="${PIPESTATUS[0]}"
  xcrun simctl uninstall "$IOS_UDID" "$BUNDLE_ID" >/dev/null 2>&1 || true
  [ -n "$IOS_BOOTED_HERE" ] && xcrun simctl shutdown "$IOS_UDID" >/dev/null 2>&1
  return "$rc"
}

run_android() {
  say "== Android"
  local sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
  local adb="$sdk/platform-tools/adb" emu="$sdk/emulator/emulator"
  [ -x "$adb" ] && [ -x "$emu" ] || { say "Android：SDK がありません（${sdk}）"; return 1; }
  export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
  if [ -z "${JAVA_HOME:-}" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"; fi
  build_web android 10.0.2.2 || { say "Android：同梱画面の用意に失敗（android-web.log）"; tail -15 "$OUT/android-web.log" >> "$OUT/run.log"; return 1; }
  say "Android：ビルド中"
  (cd "$M/android" && ./gradlew --no-daemon assembleDebug > "$OUT/android-build.log" 2>&1) || { say "Android：ビルドに失敗（android-build.log）"; grep -iE "error|failed" "$OUT/android-build.log" | tail -15 >> "$OUT/run.log"; return 1; }
  local apk="$M/android/app/build/outputs/apk/debug/app-debug.apk"
  [ -f "$apk" ] || { say "Android：apk が見つかりません"; return 1; }
  local serial started=""; serial="$("$adb" devices | awk '/^emulator-[0-9]+\tdevice/{print $1; exit}')"
  if [ -z "$serial" ]; then
    local avd; avd="$("$emu" -list-avds 2>/dev/null | head -1)"
    [ -n "$avd" ] || { say "Android：AVD がありません（新しく作るには規約への同意が要るため作りません）"; return 1; }
    say "Android：エミュレーター $avd を起動（read-only。数分かかる）"
    nohup "$emu" -avd "$avd" -read-only -no-snapshot -no-audio -no-boot-anim < /dev/null > "$OUT/emulator.log" 2>&1 &
    started=1
    for _ in $(seq 1 180); do
      serial="$("$adb" devices | awk '/^emulator-[0-9]+\tdevice/{print $1; exit}')"
      [ -n "$serial" ] && [ "$("$adb" -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
      sleep 2
    done
  fi
  [ -n "$serial" ] && [ "$("$adb" -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] || { say "Android：エミュレーターが起動しません（emulator.log）"; return 1; }
  say "Android：${serial}（$("$adb" -s "$serial" shell getprop ro.build.version.release | tr -d '\r')／API $("$adb" -s "$serial" shell getprop ro.build.version.sdk | tr -d '\r')）"
  node "$HERE/laru-login-check.mjs" --platform android --serial "$serial" --adb "$adb" --apk "$apk" --out "$OUT/android" --larubot "http://127.0.0.1:${PORT}" 2>&1 | tee -a "$OUT/run.log"
  local rc="${PIPESTATUS[0]}"
  "$adb" -s "$serial" uninstall "$BUNDLE_ID" >/dev/null 2>&1 || true
  [ -n "$started" ] && "$adb" -s "$serial" emu kill >/dev/null 2>&1
  return "$rc"
}

ios_rc=skip; android_rc=skip
case "$PLAT" in
  ios) run_ios; ios_rc=$? ;;
  android) run_android; android_rc=$? ;;
  both) run_ios; ios_rc=$?; run_android; android_rc=$? ;;
  *) say "ios|android|both"; exit 2 ;;
esac
say "== 終了：iOS=$ios_rc Android=${android_rc}（0 は FAIL なし）"
[ "$ios_rc" = skip ] || [ "$ios_rc" = 0 ] || exit 1
[ "$android_rc" = skip ] || [ "$android_rc" = 0 ] || exit 1
exit 0
