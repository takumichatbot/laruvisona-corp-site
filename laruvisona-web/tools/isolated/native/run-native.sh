#!/usr/bin/env bash
# iOS シミュレーター・Android エミュレーターで、本物のアプリ（debug-local）を作って入れ、通しの確認（native-check.mjs）を行う（2026-12-01・Mac 用）。
#   tools/isolated/native/run-native.sh <結果のフォルダ> [ios|android|both] [--assist]
#     --assist … 自動の通しを両 OS で済ませたあと、iOS の OS の画面（キーボード・写真の選択・通知の許可と通知）を、
#                人か画面操作で押して確かめる段を行う（押されるまで待つ。何を押すかは <結果>/ios-assist/assist-status.txt）
# 先に tools/isolated/isolated.sh setup／start を済ませておくこと（API・認証・DB は 127.0.0.1 だけ）。
# 費用なし・規約への同意なし：既にある Xcode・シミュレーター・Android SDK・AVD だけを使う（無ければ作らずに止める）。
set -uo pipefail
STATE="${LARUHP_ISOLATED_STATE:-$HOME/.laruhp-isolated}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="$(cd "$HERE/../../.." && pwd)"          # laruvisona-web
M="$APP/mobile"
T="$APP/tools/isolated/isolated.sh"
BUNDLE_ID=jp.laruvisona.laruhp.poc
OUT="${1:?結果のフォルダを指定}"; PLAT="${2:-both}"; ASSIST="${3:-}"
mkdir -p "$OUT"
say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$OUT/run-native.log"; }
IOS_APP="$STATE/ios-build/Build/Products/Debug-iphonesimulator/App.app"
IOS_UDID=""

ios_build() {
  command -v xcodebuild >/dev/null || { say "iOS：Xcode がありません"; return 1; }
  "$T" app ios --driver >> "$OUT/ios-app.log" 2>&1 || { say "iOS：同梱画面の用意に失敗（ios-app.log）"; tail -15 "$OUT/ios-app.log" >> "$OUT/run-native.log"; return 1; }
  say "iOS：ビルド中（初回は Swift Package の取得を含む）"
  xcodebuild -project "$M/ios/App/App.xcodeproj" -scheme App -configuration Debug -sdk iphonesimulator \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$STATE/ios-build" build > "$OUT/ios-build.log" 2>&1 \
    || { say "iOS：ビルドに失敗（ios-build.log の最後）"; grep -E "error:|BUILD FAILED|license|agree" "$OUT/ios-build.log" | tail -15 >> "$OUT/run-native.log"; tail -15 "$OUT/ios-build.log" >> "$OUT/run-native.log"; return 1; }
  [ -d "$IOS_APP" ] || { say "iOS：App.app が見つかりません"; return 1; }
  # 署名の確認（Keychain を使うため。シミュレーター向けの手元の署名）
  codesign -dv "$IOS_APP" >> "$OUT/ios-build.log" 2>&1 || true
}

ios_device() {
  # 使うシミュレーター：起動中の iPhone、無ければ使える iPhone のうち新しい iOS のもの（新しく作らない）
  IOS_UDID="$(xcrun simctl list devices available -j | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")).devices; let best = null;
    for (const [rt, list] of Object.entries(d)) { if (!/iOS/.test(rt)) continue;
      const v = (rt.match(/iOS-(\d+)-(\d+)/) || [0, 0, 0]).slice(1).map(Number);
      for (const x of list) { if (!/^iPhone/.test(x.name)) continue; const s = (x.state === "Booted" ? 1e6 : 0) + v[0] * 100 + v[1];
        if (!best || s > best.s) best = { s, udid: x.udid }; } }
    if (best) console.log(best.udid); ')"
  [ -n "$IOS_UDID" ] || { say "iOS：使える iPhone のシミュレーターがありません（新しく作りません）"; return 1; }
  xcrun simctl list devices | grep "$IOS_UDID" | head -1 | sed 's/^ */iOS：シミュレーター /' | tee -a "$OUT/run-native.log"
  xcrun simctl boot "$IOS_UDID" 2>/dev/null || true
  open -a Simulator --args -CurrentDeviceUDID "$IOS_UDID"
  xcrun simctl bootstatus "$IOS_UDID" -b > /dev/null 2>&1 || true
  echo "$IOS_UDID" > "$OUT/ios-udid"
}

run_ios() {
  say "== iOS"
  ios_build && ios_device || return 1
  node "$HERE/native-check.mjs" --platform ios --udid "$IOS_UDID" --app "$IOS_APP" --out "$OUT/ios" 2>&1 | tee -a "$OUT/run-native.log"
  local rc="${PIPESTATUS[0]}"
  # 次の OS の通しの操作口を見に行かないよう、アプリを止めておく（シミュレーターは起動したまま）
  xcrun simctl terminate "$IOS_UDID" "$BUNDLE_ID" >/dev/null 2>&1 || true
  return "$rc"
}

run_ios_assist() {
  say "== iOS（OS の画面の確認：キーボード・写真の選択・通知）"
  [ -n "$IOS_UDID" ] || IOS_UDID="$(cat "$OUT/ios-udid" 2>/dev/null)"
  [ -n "$IOS_UDID" ] && [ -d "$IOS_APP" ] || { say "iOS：先に iOS の通しが要ります"; return 1; }
  node "$HERE/native-check.mjs" --platform ios --udid "$IOS_UDID" --app "$IOS_APP" --out "$OUT/ios-assist" --assist-only 2>&1 | tee -a "$OUT/run-native.log"
  local rc="${PIPESTATUS[0]}"
  xcrun simctl terminate "$IOS_UDID" "$BUNDLE_ID" >/dev/null 2>&1 || true
  return "$rc"
}

run_android() {
  say "== Android"
  local sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
  local adb="$sdk/platform-tools/adb" emu="$sdk/emulator/emulator"
  [ -x "$adb" ] && [ -x "$emu" ] || { say "Android：SDK（platform-tools・emulator）がありません（${sdk}）"; return 1; }
  export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
  if [ -z "${JAVA_HOME:-}" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"; fi
  "$T" app android --driver >> "$OUT/android-app.log" 2>&1 || { say "Android：同梱画面の用意に失敗（android-app.log）"; tail -15 "$OUT/android-app.log" >> "$OUT/run-native.log"; return 1; }
  say "Android：ビルド中（初回は Gradle と依存の取得を含む）"
  (cd "$M/android" && ./gradlew --no-daemon assembleDebug > "$OUT/android-build.log" 2>&1) \
    || { say "Android：ビルドに失敗（android-build.log の最後）"; grep -iE "error|failed|licen[cs]e" "$OUT/android-build.log" | tail -15 >> "$OUT/run-native.log"; tail -20 "$OUT/android-build.log" >> "$OUT/run-native.log"; return 1; }
  local apk="$M/android/app/build/outputs/apk/debug/app-debug.apk"
  [ -f "$apk" ] || { say "Android：apk が見つかりません"; return 1; }
  local serial; serial="$("$adb" devices | awk '/^emulator-[0-9]+\tdevice/{print $1; exit}')"
  if [ -z "$serial" ]; then
    local avd; avd="$("$emu" -list-avds 2>/dev/null | head -1)"
    [ -n "$avd" ] || { say "Android：AVD がありません（新しく作るには規約への同意が要るため作りません）"; return 1; }
    say "Android：エミュレーター $avd を起動"
    nohup "$emu" -avd "$avd" -no-snapshot-save -no-audio -no-boot-anim < /dev/null > "$OUT/emulator.log" 2>&1 &
    for _ in $(seq 1 180); do
      serial="$("$adb" devices | awk '/^emulator-[0-9]+\tdevice/{print $1; exit}')"
      [ -n "$serial" ] && [ "$("$adb" -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] && break
      sleep 2
    done
  fi
  [ -n "$serial" ] && [ "$("$adb" -s "$serial" shell getprop sys.boot_completed 2>/dev/null | tr -d '\r')" = 1 ] || { say "Android：エミュレーターが起動しません（emulator.log）"; return 1; }
  say "Android：${serial}（$("$adb" -s "$serial" shell getprop ro.build.version.release | tr -d '\r')／API $("$adb" -s "$serial" shell getprop ro.build.version.sdk | tr -d '\r')）"
  node "$HERE/native-check.mjs" --platform android --serial "$serial" --adb "$adb" --apk "$apk" --out "$OUT/android" 2>&1 | tee -a "$OUT/run-native.log"
  local rc="${PIPESTATUS[0]}"
  "$adb" -s "$serial" shell am force-stop "$BUNDLE_ID" >/dev/null 2>&1 || true
  return "$rc"
}

rc=0; ios_rc=skip; android_rc=skip; assist_rc=skip
case "$PLAT" in
  ios) run_ios; ios_rc=$? ;;
  android) run_android; android_rc=$? ;;
  both) run_ios; ios_rc=$?; run_android; android_rc=$? ;;
  assist) ASSIST=--assist ;;
  *) say "ios|android|both|assist"; exit 2 ;;
esac
if [ "$ASSIST" = --assist ] && [ "$PLAT" != android ]; then run_ios_assist; assist_rc=$?; fi
for x in "$ios_rc" "$android_rc" "$assist_rc"; do [ "$x" = skip ] || [ "$x" = 0 ] || rc=1; done
say "== run-native 終了：iOS=$ios_rc Android=$android_rc iOS-OS画面=${assist_rc}（0 は FAIL なし）"
exit "$rc"
