#!/usr/bin/env bash
# release の設定の通し確認（2026-12-02・Mac 用）。署名・配布はしない。
#   tools/isolated/native/release-check.sh <結果のフォルダ>
# 接続先は、実在しない仮の https（*.example.invalid）にする。本番の接続先は使わない（release の接続先は、ストアへ出す前に明示して決める）。
# 確かめること：
#   1. npm run sync:release が通る（release でビルド → 両 OS へ同期 → check-release --synced）
#   2. iOS：Release 構成のアプリ（シミュレーター向け）の Info.plist・同梱画面・設定に、検証用の物（ATS の例外・操作口・手元のアドレス）がない。
#      日本語の地域化がある。検証専用のシミュレーターで起動できる（画面を記録する）
#   3. Android：release の APK（署名なし）の AndroidManifest・同梱画面・設定に、検証用の物（平文の許可・debug 用の通信設定・混在の許可・操作口）がない
# 隔離の置き場所（~/.laruhp-isolated）の作業コピーの中だけで行う。
set -uo pipefail
STATE="${LARUHP_ISOLATED_STATE:-$HOME/.laruhp-isolated}"
HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
APP="$(cd "$HERE/../../.." && pwd)"          # laruvisona-web
M="$APP/mobile"
OUT="${1:?結果のフォルダを指定}"
R="$OUT/release"; mkdir -p "$R"
RES="$R/results.txt"; : > "$RES"
BUNDLE_ID=jp.laruvisona.laru
DRIVER_RE='startDevDriver|/next\?session=|session\.inSecureStore'
# 手元への接続先（http・ws の URL）。supabase-js（gotrue-js）の既定値 http://localhost:9999 は、設定で必ず上書きされるので除く（check-release と同じ）
LOCAL_URL_RE='(https?|wss?)://(127\.0\.0\.1|10\.0\.2\.2|localhost|\[::1\])(:[0-9]+)?'
LIBRARY_DEFAULT_URL='http://localhost:9999'
FAILS=0
say() { printf '%s %s\n' "$(date +%H:%M:%S)" "$*" | tee -a "$OUT/run-native.log"; }
ok() { printf 'OK   %s\n' "$*" | tee -a "$RES" "$OUT/run-native.log"; }
ng() { printf 'FAIL %s\n' "$*" | tee -a "$RES" "$OUT/run-native.log"; FAILS=$((FAILS + 1)); }
note() { printf '記録 %s\n' "$*" | tee -a "$RES" "$OUT/run-native.log"; }
chk() { local name="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$name"; else ng "$name"; fi; }
absent() { ! grep -Eq "$1" "$2"; }                     # ファイルに、その文字列が無い
absent_tree() { ! grep -rEq "$1" "$2"; }               # フォルダの中に、その文字列が無い
no_local_urls() {                                        # フォルダの中に、手元への接続先が無い（見つかった物は記録に残す）
  grep -rhoE "$LOCAL_URL_RE" "$1" | sort -u | grep -vxF "$LIBRARY_DEFAULT_URL" > "$R/local-urls-$(basename "$1").txt"
  [ ! -s "$R/local-urls-$(basename "$1").txt" ]
}

case "$APP/" in "$STATE"/*) ;; *) say "release：隔離の置き場所（${STATE}）の外の作業コピーでは行いません（${APP}）"; exit 2 ;; esac

say "== release（仮の https の接続先・署名なし・配布しない）"
export VITE_API_BASE=https://api.example.invalid VITE_SUPABASE_URL=https://sb.example.invalid VITE_SUPABASE_ANON_KEY=release-check-placeholder
unset VITE_DEVDRIVER VITE_ENV_LABEL
# node_modules を lock に合わせる（isolated.sh の npm_deps と同じ控え。無いとき・lock が変わったときだけ npm ci）
lock_sum="$(cksum < "$M/package-lock.json")"
if [ ! -d "$M/node_modules" ] || [ "$(cat "$M/node_modules/.laruhp-lock" 2>/dev/null)" != "$lock_sum" ]; then
  (cd "$M" && npm ci --no-audit --no-fund && printf '%s\n' "$lock_sum" > node_modules/.laruhp-lock) > "$R/npm-ci.log" 2>&1 || ng "release：npm ci が通る（release/npm-ci.log）"
fi
(cd "$M" && npm run sync:release) > "$R/sync.log" 2>&1
sync_rc=$?
chk "release でビルド・同期し、check-release --synced が通る" test "$sync_rc" = 0 -a -n "$(grep 'release の確認：OK' "$R/sync.log")"
[ "$sync_rc" = 0 ] || tail -20 "$R/sync.log" >> "$OUT/run-native.log"
# 同期に失敗したら、ここで止める（OS 側には前の回の同梱画面が残っているので、この先を確かめても今のコミットの結果にならない）
if [ "$sync_rc" != 0 ]; then
  note "iOS・Android：同期に失敗したので、この先は確かめていない（前の回の同梱画面が残っていて、今のコミットの結果にならないため）"
  say "== release：FAIL ${FAILS}（結果：release/results.txt）"
  exit 1
fi

# ── iOS（Release 構成・シミュレーター向け。署名は手元の仮の署名だけ）
if command -v xcodebuild >/dev/null; then
  spm="$STATE/ios-spm"; mkdir -p "$spm"
  XB=(-project "$M/ios/App/App.xcodeproj" -scheme App -scmProvider system -clonedSourcePackagesDirPath "$spm/checkouts" -packageCachePath "$spm/cache" -skipPackagePluginValidation -skipMacroValidation)
  if xcodebuild -help 2>&1 | grep -q -- '-packageAuthorizationProvider'; then XB+=(-packageAuthorizationProvider netrc); fi
  say "iOS：Release 構成でビルド中"
  GIT_TERMINAL_PROMPT=0 xcodebuild "${XB[@]}" -configuration Release -sdk iphonesimulator -destination 'generic/platform=iOS Simulator' \
    -derivedDataPath "$STATE/ios-build-release" build > "$R/ios-build.log" 2>&1
  app="$STATE/ios-build-release/Build/Products/Release-iphonesimulator/App.app"
  chk "iOS：Release 構成でビルドできる" test -d "$app"
  if [ -d "$app" ]; then
    plutil -convert json -o "$R/ios-Info.json" "$app/Info.plist"
    chk "iOS：Info.plist に ATS の例外（手元への平文の通信の許可）がない" absent 'NSAppTransportSecurity|NSAllowsLocalNetworking|NSAllowsArbitraryLoads' "$R/ios-Info.json"
    chk "iOS：日本語の地域化がある（CFBundleLocalizations に ja）" node -e 'const p = JSON.parse(require("fs").readFileSync(process.argv[1], "utf8")); process.exit((p.CFBundleLocalizations || []).includes("ja") ? 0 : 1)' "$R/ios-Info.json"
    chk "iOS：同梱画面が release でビルドされている（build-info）" grep -q '"target": "release"' "$app/public/build-info.json"
    chk "iOS：同梱画面に検証用の操作口がない" absent_tree "$DRIVER_RE" "$app/public"
    chk "iOS：同梱画面に手元への接続先がない（ライブラリの既定値 http://localhost:9999 を除く）" no_local_urls "$app/public"
    chk "iOS：同梱の設定（capacitor.config.json）に server.url・allowNavigation がない" absent '"url"|allowNavigation' "$app/capacitor.config.json"
    # 検証専用のシミュレーター（LARUHP-Native-Check-…）で起動して画面を記録する。debug の通しのアプリは入れ替わる（次の通しで入れ直す）
    udid="$(cat "$OUT/ios-udid" 2>/dev/null || true)"
    [ -n "$udid" ] || udid="$(xcrun simctl list devices available -j | node -e '
      const d = JSON.parse(require("fs").readFileSync(0, "utf8")).devices;
      for (const list of Object.values(d)) for (const x of list) if (/^LARUHP-Native-Check-/.test(x.name)) { console.log(x.udid); process.exit(0); }')"
    if [ -n "$udid" ]; then
      xcrun simctl boot "$udid" 2>/dev/null || true
      xcrun simctl bootstatus "$udid" -b >/dev/null 2>&1 || true
      xcrun simctl uninstall "$udid" "$BUNDLE_ID" >/dev/null 2>&1 || true
      if xcrun simctl install "$udid" "$app" >/dev/null 2>&1 && xcrun simctl launch "$udid" "$BUNDLE_ID" >/dev/null 2>&1; then
        sleep 8; xcrun simctl io "$udid" screenshot "$R/ios-release-launch.png" >/dev/null 2>&1
        ok "iOS：Release 構成のアプリをシミュレーターで起動できる（画面：release/ios-release-launch.png）"
      else ng "iOS：Release 構成のアプリをシミュレーターで起動できる"; fi
      xcrun simctl terminate "$udid" "$BUNDLE_ID" >/dev/null 2>&1 || true
      xcrun simctl uninstall "$udid" "$BUNDLE_ID" >/dev/null 2>&1 || true
    else note "iOS：検証専用のシミュレーターがないので、起動は確かめていない"; fi
  fi
else note "iOS：Xcode がないので確かめていない"; fi

# ── Android（release の APK。署名しない。端末には入れない）
sdk="${ANDROID_HOME:-$HOME/Library/Android/sdk}"
if [ -d "$sdk" ]; then
  export ANDROID_HOME="$sdk" ANDROID_SDK_ROOT="$sdk"
  if [ -z "${JAVA_HOME:-}" ] && [ -d "/Applications/Android Studio.app/Contents/jbr/Contents/Home" ]; then export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"; fi
  say "Android：release の APK（署名なし）をビルド中"
  (cd "$M/android" && ./gradlew --no-daemon assembleRelease) > "$R/android-build.log" 2>&1
  apk="$(ls "$M"/android/app/build/outputs/apk/release/*.apk 2>/dev/null | head -1)"
  chk "Android：release の APK を作れる（署名なし）" test -f "$apk"
  if [ -f "$apk" ]; then
    aapt2="$(ls -d "$sdk"/build-tools/*/ 2>/dev/null | sort -V | tail -1)aapt2"
    if [ -x "$aapt2" ]; then
      "$aapt2" dump xmltree --file AndroidManifest.xml "$apk" > "$R/android-manifest.txt" 2>&1
      chk "Android：AndroidManifest で平文の通信を許していない（usesCleartextTraffic）" absent 'usesCleartextTraffic\([^)]*\)=(true|\(type 0x12\)0xffffffff)' "$R/android-manifest.txt"
      chk "Android：AndroidManifest に debug 用の通信設定（networkSecurityConfig）がない" absent 'networkSecurityConfig' "$R/android-manifest.txt"
      chk "Android：debuggable ではない" absent 'debuggable\([^)]*\)=(true|\(type 0x12\)0xffffffff)' "$R/android-manifest.txt"
    else note "Android：aapt2 が見つからないので AndroidManifest は確かめていない"; fi
    unzip -l "$apk" > "$R/android-files.txt" 2>&1
    chk "Android：debug 用の通信設定のファイルが入っていない" absent 'network_security_config_debug' "$R/android-files.txt"
    unzip -p "$apk" assets/capacitor.config.json > "$R/android-capacitor.config.json" 2>/dev/null
    chk "Android：同梱の設定で混在コンテンツを許していない（allowMixedContent）" absent '"allowMixedContent": *true' "$R/android-capacitor.config.json"
    chk "Android：同梱の設定に server.url がない" absent '"url"' "$R/android-capacitor.config.json"
    rm -rf "$R/android-public"; mkdir -p "$R/android-public"
    unzip -q -o "$apk" 'assets/public/*' -d "$R/android-public" >/dev/null 2>&1
    chk "Android：同梱画面が release でビルドされている（build-info）" grep -q '"target": "release"' "$R/android-public/assets/public/build-info.json"
    chk "Android：同梱画面に検証用の操作口がない" absent_tree "$DRIVER_RE" "$R/android-public"
    chk "Android：同梱画面に手元への接続先がない（ライブラリの既定値 http://localhost:9999 を除く）" no_local_urls "$R/android-public"
    rm -rf "$R/android-public"
  fi
else note "Android：SDK がないので確かめていない"; fi

say "== release：FAIL ${FAILS}（結果：release/results.txt）"
[ "$FAILS" = 0 ]
