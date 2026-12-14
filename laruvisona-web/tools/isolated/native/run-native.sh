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
BUNDLE_ID=jp.laruvisona.laru
OUT="${1:?結果のフォルダを指定}"; PLAT="${2:-both}"; ASSIST="${3:-}"
mkdir -p "$OUT"
say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$OUT/run-native.log"; }
IOS_APP="$STATE/ios-build/Build/Products/Debug-iphonesimulator/App.app"
# 時間を区切って動かす（Mac には timeout が無い）。時間切れなら止めて 124 を返す
with_timeout() {
  local secs="$1"; shift
  "$@" & local pid=$!
  ( sleep "$secs"; kill -TERM "$pid" 2>/dev/null; sleep 5; kill -KILL "$pid" 2>/dev/null ) & local w=$!
  wait "$pid"; local rc=$?
  kill "$w" 2>/dev/null; pkill -P "$w" 2>/dev/null
  return "$rc"
}
IOS_UDID=""

ios_build() {
  command -v xcodebuild >/dev/null || { say "iOS：Xcode がありません"; return 1; }
  "$T" app ios --driver >> "$OUT/ios-app.log" 2>&1 || { say "iOS：同梱画面の用意に失敗（ios-app.log）"; tail -15 "$OUT/ios-app.log" >> "$OUT/run-native.log"; return 1; }
  xcodebuild -checkFirstLaunchStatus >/dev/null 2>&1 || say "iOS：Xcode の初回の準備（追加の部品）が済んでいない可能性があります（自動では入れません）"
  # Swift Package：Mac の git を使い（Xcode に登録されたアカウント・キーチェーンを使わない）、取得先とキャッシュは隔離の置き場所に分ける。
  # 普段の Xcode と同じキャッシュを使わない（ロックの取り合い・普段の作業への影響を避ける）。止まったままにならないよう時間を区切る
  local spm="$STATE/ios-spm"; mkdir -p "$spm"
  # -packageAuthorizationProvider netrc：公開パッケージの取得（GitHub のリリースの xcframework）で、キーチェーンの github.com の認証情報を読みに行かない
  #   （読みに行くと「キーチェーンへのアクセスの許可」の確認が出て止まる。~/.netrc が無ければ認証なしで取得する）
  local XB=(-project "$M/ios/App/App.xcodeproj" -scheme App -scmProvider system -clonedSourcePackagesDirPath "$spm/checkouts" -packageCachePath "$spm/cache" -skipPackagePluginValidation -skipMacroValidation)
  if xcodebuild -help 2>&1 | grep -q -- '-packageAuthorizationProvider'; then XB+=(-packageAuthorizationProvider netrc); else say "iOS：この Xcode では、取得のときキーチェーンを使わない指定ができません（確認が出たら拒否してよい）"; fi
  say "iOS：Swift Package の取得（最長 15 分）"
  GIT_TERMINAL_PROMPT=0 with_timeout 900 xcodebuild -resolvePackageDependencies "${XB[@]}" > "$OUT/ios-resolve.log" 2>&1 \
    || { say "iOS：Swift Package を取得できない（ios-resolve.log の最後）"; tail -20 "$OUT/ios-resolve.log" >> "$OUT/run-native.log"; return 1; }
  say "iOS：ビルド中（最長 30 分）"
  GIT_TERMINAL_PROMPT=0 with_timeout 1800 xcodebuild "${XB[@]}" -disableAutomaticPackageResolution -configuration Debug -sdk iphonesimulator \
    -destination 'generic/platform=iOS Simulator' -derivedDataPath "$STATE/ios-build" build > "$OUT/ios-build.log" 2>&1 \
    || { say "iOS：ビルドに失敗（ios-build.log の最後）"; grep -E "error:|BUILD FAILED|license|agree" "$OUT/ios-build.log" | tail -15 >> "$OUT/run-native.log"; tail -15 "$OUT/ios-build.log" >> "$OUT/run-native.log"; return 1; }
  [ -d "$IOS_APP" ] || { say "iOS：App.app が見つかりません"; return 1; }
  # 署名の確認（Keychain を使うため。シミュレーター向けの手元の署名）
  codesign -dv "$IOS_APP" >> "$OUT/ios-build.log" 2>&1 || true
}

ios_device() {
  # 検証専用のシミュレーター（LARUHP-Native-Check-<機種>）を使う。利用者が普段使うシミュレーター（写真・通知の許可など）には入れない。
  # 機種：入っている iOS のうち新しいもので、番号のいちばん大きい iPhone の Pro（Dynamic Island の機種）。無ければ番号のいちばん大きい iPhone。
  # 無ければ 1 台作る（費用なし・同意なし。消すときは xcrun simctl delete <名前>）。機種は LARUHP_IOS_DEVICE_TYPE で指定もできる
  local pick; pick="$(xcrun simctl list runtimes -j | LARUHP_IOS_DEVICE_TYPE="${LARUHP_IOS_DEVICE_TYPE:-}" node -e '
    const r = JSON.parse(require("fs").readFileSync(0, "utf8")).runtimes.filter((x) => x.isAvailable && (x.platform === "iOS" || /^iOS/.test(x.name)));
    r.sort((a, b) => a.version.localeCompare(b.version, "en", { numeric: true }));
    const rt = r.pop(); if (!rt) process.exit(1);
    const num = (t) => Number((t.name.match(/^iPhone (\d+)/) || [0, 0])[1]);
    const phones = (rt.supportedDeviceTypes || []).filter((t) => /^iPhone \d+/.test(t.name)).sort((a, b) => num(a) - num(b));
    const want = process.env.LARUHP_IOS_DEVICE_TYPE;
    const t = (want && phones.find((x) => x.name === want || x.identifier === want)) || phones.filter((x) => / Pro$/.test(x.name)).pop() || phones.pop();
    if (!t) process.exit(1);
    console.log([t.identifier, rt.identifier, t.name.replace(/\s+/g, "-")].join(" "));')"
  [ -n "$pick" ] || { say "iOS：使える iOS のランタイム・iPhone の種類がありません（新しく取りに行きません）"; return 1; }
  set -- $pick
  local name="LARUHP-Native-Check-$3"
  IOS_UDID="$(xcrun simctl list devices available -j | node -e '
    const d = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
    for (const list of Object.values(d)) for (const x of list) if (x.name === process.argv[1]) { console.log(x.udid); process.exit(0); }' "$name")"
  if [ -z "$IOS_UDID" ]; then
    IOS_UDID="$(xcrun simctl create "$name" "$1" "$2")" || { say "iOS：検証専用のシミュレーターを作れません"; return 1; }
    say "iOS：検証専用のシミュレーターを作りました（${name}・$2）"
  fi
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
    say "Android：エミュレーター $avd を起動（read-only：この AVD に変更を残さない。最初から起動するので数分かかる）"
    nohup "$emu" -avd "$avd" -read-only -no-snapshot -no-audio -no-boot-anim < /dev/null > "$OUT/emulator.log" 2>&1 &
    echo started > "$OUT/android-emulator-started"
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
  # 片付け：この通しで入れたアプリと試験用の写真（自分で入れた物だけ）
  "$adb" -s "$serial" uninstall "$BUNDLE_ID" >/dev/null 2>&1 || true
  "$adb" -s "$serial" shell rm -f /sdcard/Pictures/laruhp-test.jpg >/dev/null 2>&1 || true
  "$adb" -s "$serial" shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Pictures/laruhp-test.jpg >/dev/null 2>&1 || true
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
# 隔離環境の記録の終わりの方を、結果のフォルダにも写す（~/.laruhp-isolated は隠れた場所なので、結果だけで理由を追えるように）
mkdir -p "$OUT/isolated-logs"
for f in gateway gotrue postgrest next smtp; do [ -f "$STATE/logs/$f.log" ] && tail -n 300 "$STATE/logs/$f.log" > "$OUT/isolated-logs/$f.log"; done
for f in gateway gotrue postgrest next; do [ -f "$STATE/$f.pid" ] && { kill -0 "$(cat "$STATE/$f.pid")" 2>/dev/null && echo "$f：動いている" || echo "$f：止まっている（pid $(cat "$STATE/$f.pid")）"; }; done > "$OUT/isolated-logs/processes.txt"
say "== run-native 終了：iOS=$ios_rc Android=$android_rc iOS-OS画面=${assist_rc}（0 は FAIL なし）"
exit "$rc"
