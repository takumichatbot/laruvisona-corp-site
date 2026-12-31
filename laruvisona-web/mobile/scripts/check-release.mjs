// release に、手元の検証用の設定が混ざっていないか（2026-11-08）。ストア向けのビルドの前に必ず通す。
//   node scripts/check-release.mjs            … ソースの設定（Android の main・iOS の Release・capacitor.config）
//   node scripts/check-release.mjs --synced   … さらに、release で同期・ビルドしたあとの dist と各 OS へ写した設定
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { tooNew } from './old-phones.mjs';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(root, p));
const problems = [];
const must = (ok, msg) => { if (!ok) problems.push(msg); };
const LOCAL = /(127\.0\.0\.1|localhost:\d|10\.0\.2\.2|http:\/\/)/;

// Android：main（release も使う）に平文の許可や検証用の設定がない。debug 用は src/debug にだけある
const mainManifest = read('android/app/src/main/AndroidManifest.xml');
// Android：パスワードの自動入力（larubot.tokyo の assetlinks.json。larubot 側の 8 回目の 1-8）
must(/android:name="asset_statements"/.test(mainManifest) && /larubot\.tokyo\/\.well-known\/assetlinks\.json/.test(read('android/app/src/main/res/values/strings.xml')), 'Android に larubot.tokyo の asset_statements がない（パスワードの自動入力）');
must(!/usesCleartextTraffic="true"/.test(mainManifest), 'Android main の AndroidManifest.xml に usesCleartextTraffic="true" がある');
must(!/networkSecurityConfig/.test(mainManifest), 'Android main の AndroidManifest.xml に networkSecurityConfig がある（debug 用は src/debug に置く）');
must(!exists('android/app/src/main/res/xml/network_security_config_debug.xml'), 'debug 用の network_security_config が main にある');
must(!exists('android/app/src/release'), 'android/app/src/release がある（想定外）');

// iOS：Release は Info.plist（ATS の例外なし）。Debug だけ Info-Debug.plist
const plist = read('ios/App/App/Info.plist');
must(!/NSAppTransportSecurity|NSAllowsArbitraryLoads|NSAllowsLocalNetworking/.test(plist), 'iOS の Info.plist（Release）に ATS の例外がある');
// iOS：OS が出す画面（写真の選択のメニュー等）を日本語で出す（アプリの画面は日本語だけ）
must(/<key>CFBundleLocalizations<\/key>\s*<array>[\s\S]*?<string>ja<\/string>/.test(plist), 'iOS の Info.plist に CFBundleLocalizations（ja）がない（写真の選択のメニュー等が英語になる）');
// iOS：暗号の輸出の申告（https の通信だけ＝免除）。無いと、ビルドを上げるたびに App Store Connect で毎回聞かれる
must(/<key>ITSAppUsesNonExemptEncryption<\/key>\s*<false\/>/.test(plist), 'iOS の Info.plist に ITSAppUsesNonExemptEncryption（false）がない');
// 決済の口座の登録から、アプリへ戻る口（jp.laruvisona.laru://payments/return）。2026-12-17
must(/<key>CFBundleURLSchemes<\/key>\s*<array>\s*<string>jp\.laruvisona\.laru<\/string>/.test(plist), 'iOS の Info.plist に URL スキーム jp.laruvisona.laru がない（決済の登録から戻れない）');
must(/<data android:scheme="jp\.laruvisona\.laru" android:host="payments" android:path="\/return" \/>/.test(mainManifest), 'Android の AndroidManifest.xml に jp.laruvisona.laru://payments/return の口がない');
must(/<data android:scheme="jp\.laruvisona\.laru" android:host="browser" android:path="\/return" \/>/.test(mainManifest), 'Android の AndroidManifest.xml に jp.laruvisona.laru://browser/return の口がない（Google の連携から戻れない）');
// 通知（FCM）：利用者が通知をオンにするまで、端末の登録を作らない（データ セーフティの申告＝通知をオンにしたときだけ、と合わせる）。アイコン・色・チャンネルも決めてある
must(/android:name="firebase_messaging_auto_init_enabled" android:value="false"/.test(mainManifest), 'Android の AndroidManifest.xml で、FCM の自動の登録（firebase_messaging_auto_init_enabled）が false になっていない');
must(/android:name="firebase_analytics_collection_enabled" android:value="false"/.test(mainManifest), 'Android の AndroidManifest.xml で、計測（firebase_analytics_collection_enabled）が false になっていない');
must(/default_notification_icon" android:resource="@drawable\/ic_stat_laru"/.test(mainManifest) && fs.existsSync(path.join(root, 'android/app/src/main/res/drawable/ic_stat_laru.xml')), 'Android の通知の小さなアイコン（ic_stat_laru）が決まっていない');
must(/default_notification_channel_id" android:value="laru_default"/.test(mainManifest) && /id: 'laru_default'/.test(read('src/push.ts')), 'Android の通知のチャンネル（laru_default）が、マニフェストとアプリで合っていない');
const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
const rel = pbx.slice(pbx.indexOf('/* Release */ = {', pbx.indexOf('504EC3181FED79650016851F')), pbx.indexOf('name = Release;', pbx.indexOf('504EC3181FED79650016851F /* Release */ = {')));
must(/INFOPLIST_FILE = App\/Info\.plist;/.test(rel), 'iOS の Release 構成が App/Info.plist を使っていない');

// アプリ ID（2026-12-02）：capacitor.config・Android（applicationId・namespace）・iOS（bundle ID）が同じ正式の値。ストアに出すと変えられない
const APP_ID = 'jp.laruvisona.laru';
const gradle = read('android/app/build.gradle');
must(gradle.includes(`applicationId "${APP_ID}"`) && gradle.includes(`namespace = "${APP_ID}"`), `Android の applicationId・namespace が ${APP_ID} でない`);
const bundleIds = [...pbx.matchAll(/PRODUCT_BUNDLE_IDENTIFIER = ([^;]+);/g)].map((m) => m[1]);
must(bundleIds.length > 0 && bundleIds.every((b) => b === APP_ID), `iOS の bundle ID が ${APP_ID} でない（${[...new Set(bundleIds)].join('、')}）`);
// iOS：通知（APNs）の entitlements を、Release でも使う
must(/CODE_SIGN_ENTITLEMENTS = App\/App\.entitlements;/.test(rel) && exists('ios/App/App/App.entitlements') && /aps-environment/.test(read('ios/App/App/App.entitlements')), 'iOS の Release に通知の entitlements（aps-environment）がない');
// iOS：通知の端末トークンを Capacitor へ渡す（AppDelegate。無いと通知をオンにできない。2026-12-18）
must(/capacitorDidRegisterForRemoteNotifications/.test(read('ios/App/App/AppDelegate.swift')) && /capacitorDidFailToRegisterForRemoteNotifications/.test(read('ios/App/App/AppDelegate.swift')), 'iOS の AppDelegate が、通知の端末トークンを Capacitor へ渡していない');
// iOS：プライバシーの説明（PrivacyInfo.xcprivacy）。Preferences のプラグインが UserDefaults を使うので、理由 CA92.1 を書く（無いと App Store Connect が受け付けない・2026-12-18）
must(exists('ios/App/App/PrivacyInfo.xcprivacy') && /NSPrivacyAccessedAPICategoryUserDefaults<\/string>\s*<key>NSPrivacyAccessedAPITypeReasons<\/key>\s*<array>\s*<string>CA92\.1<\/string>/.test(read('ios/App/App/PrivacyInfo.xcprivacy'))
  && /\/\* PrivacyInfo\.xcprivacy in Resources \*\/,/.test(read('ios/App/App.xcodeproj/project.pbxproj')), 'iOS の PrivacyInfo.xcprivacy が無いか、UserDefaults（CA92.1）を書いていないか、アプリの Resources に入っていない');
// iOS：パスワードの自動入力（larubot.tokyo の webcredentials。larubot 側の 8 回目の 1-8）
must(/<string>webcredentials:larubot\.tokyo<\/string>/.test(read('ios/App/App/App.entitlements')), 'iOS の entitlements に webcredentials:larubot.tokyo がない（パスワードの自動入力）');
// iOS：Face ID を使うわけ（「この iPhone に保存する」。無いと、使った瞬間にアプリが落ちる。2026-12-22）
must(/<key>NSFaceIDUsageDescription<\/key>\s*<string>[^<]{10,}<\/string>/.test(plist), 'iOS の Info.plist に NSFaceIDUsageDescription（Face ID を使うわけ）がない');
// iOS：App Store のアイコンは 1024×1024・透明なし（PNG の色の型 2＝RGB）
const icon = fs.readFileSync(path.join(root, 'ios/App/App/Assets.xcassets/AppIcon.appiconset/AppIcon-512@2x.png'));
must(icon.readUInt32BE(16) === 1024 && icon.readUInt32BE(20) === 1024 && icon[25] === 2, 'iOS のアイコンが 1024×1024 の透明なし（RGB）でない');

// capacitor.config：server.url・allowNavigation・cleartext を使わない
const cap = read('capacitor.config.ts');
must(cap.includes(`appId: '${APP_ID}'`), `capacitor.config.ts の appId が ${APP_ID} でない`);
must(!/\burl\s*:/.test(cap.replace(/\/\*[\s\S]*?\*\//g, '')), 'capacitor.config.ts に server.url がある');
must(!/allowNavigation\s*:/.test(cap), 'capacitor.config.ts に allowNavigation がある');
must(!/cleartext\s*:\s*true/.test(cap), 'capacitor.config.ts に cleartext: true がある');

if (process.argv.includes('--synced')) {
  const info = JSON.parse(read('dist/build-info.json'));
  must(info.target === 'release', `dist が release でビルドされていない（${info.target}）`);
  const html = read('dist/index.html');
  must(!LOCAL.test(html), 'dist/index.html（CSP 等）に手元のアドレスや http がある');
  // 画面のコード：手元への接続先（http・ws の URL）が無いこと。ライブラリが持つ既定値は、設定で上書きされ、CSP でも接続できないので除く
  //   http://localhost:9999 … supabase-js（gotrue-js）の既定の認証の URL。VITE_SUPABASE_URL で必ず上書きする（未設定ならビルドが止まる）
  const LIBRARY_DEFAULTS = new Set(['http://localhost:9999']);
  for (const p of fs.readdirSync(path.join(root, 'dist/assets'))) {
    const body = read(`dist/assets/${p}`);
    const local = [...body.matchAll(/(?:https?|wss?):\/\/(?:127\.0\.0\.1|10\.0\.2\.2|localhost|\[::1\])(?::\d+)?/g)].map((m) => m[0]).filter((u) => !LIBRARY_DEFAULTS.has(u));
    must(local.length === 0, `dist/assets/${p} に手元への接続先がある（${[...new Set(local)].join('、')}）`);
    must(!/startDevDriver|\/next\?session=|session\.inSecureStore/.test(body), `dist/assets/${p} に検証専用の操作口（devdriver）が入っている`);
    must(!body.includes('laru-store-sample-2026-12-16'), `dist/assets/${p} に手元の見本のストア（store-sample）が入っている`);
    // 古い iPhone（iOS 15〜）が読めない・持っていないものが無い。1 つの正規表現だけで、アプリ全体が開かなくなる（2026-12-31）
    if (p.endsWith('.js')) { const found = tooNew(body); must(found.length === 0, `dist/assets/${p} に、古い iPhone で動かないものがある（${found.join('、')}）`); }
  }
  for (const p of fs.readdirSync(path.join(root, 'dist/assets'))) must(!read(`dist/assets/${p}`).includes('laru-keep-sample-2026-12-22'), `dist/assets/${p} に手元の見本の保存先（keep の見本）が入っている`);
  must(!info.devDriver, 'dist の build-info に devDriver がある（release に検証専用の操作口を入れない）');
  // アプリ内課金（plugins/laru-store）が両 OS に入っている（2026-12-16）
  if (exists('ios/App/App/capacitor.config.json')) must((JSON.parse(read('ios/App/App/capacitor.config.json')).packageClassList || []).includes('LaruStorePlugin'), 'iOS に LaruStorePlugin（アプリ内課金）が入っていない');
  // 「この iPhone に保存する」（plugins/laru-keep。いまは iOS だけ。2026-12-22）
  if (exists('ios/App/App/capacitor.config.json')) must((JSON.parse(read('ios/App/App/capacitor.config.json')).packageClassList || []).includes('LaruKeepPlugin'), 'iOS に LaruKeepPlugin（この iPhone に保存する）が入っていない');
  if (exists('android/app/src/main/assets/capacitor.plugins.json')) must(/jp\.laruvisona\.larustore\.LaruStorePlugin/.test(read('android/app/src/main/assets/capacitor.plugins.json')), 'Android に LaruStorePlugin（アプリ内課金）が入っていない');
  // 「この端末に保存する」（plugins/laru-keep/android。2026-12-25）
  if (exists('android/app/src/main/assets/capacitor.plugins.json')) must(/jp\.laruvisona\.larukeep\.LaruKeepPlugin/.test(read('android/app/src/main/assets/capacitor.plugins.json')), 'Android に LaruKeepPlugin（この端末に保存する）が入っていない');
  for (const p of ['android/app/src/main/assets/capacitor.config.json', 'ios/App/App/capacitor.config.json']) {
    if (!exists(p)) { problems.push(`${p} がない（release で npx cap sync していない）`); continue; }
    const c = JSON.parse(read(p));
    must(c.appId === APP_ID, `${p} の appId が ${APP_ID} でない（${c.appId}）`);
    must(!c.server?.url && !c.server?.allowNavigation && !c.server?.cleartext, `${p} に server.url / allowNavigation / cleartext がある`);
    must(!c.android?.allowMixedContent, `${p} に android.allowMixedContent がある（debug-local のまま同期した）`);
    // Capacitor の記録には、プラグインへ渡した中身（ログインのパスワードも）が書かれる。release では出さない（capacitor.config.ts）
    must(c.loggingBehavior === 'none', `${p} の loggingBehavior が none でない（${c.loggingBehavior ?? '無い'}）`);
  }
}

if (problems.length) { console.error('release の確認：NG\n- ' + problems.join('\n- ')); process.exit(1); }
const built = process.argv.includes('--synced') ? JSON.parse(read('dist/build-info.json')) : null;
console.log(`release の確認：OK${built ? `（同期後の設定・dist も確認。接続先 ${built.apiOrigin}・${built.supabaseOrigin}）` : ''}`);
