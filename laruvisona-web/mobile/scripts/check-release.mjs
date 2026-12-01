// release に、手元の検証用の設定が混ざっていないか（2026-11-08）。ストア向けのビルドの前に必ず通す。
//   node scripts/check-release.mjs            … ソースの設定（Android の main・iOS の Release・capacitor.config）
//   node scripts/check-release.mjs --synced   … さらに、release で同期・ビルドしたあとの dist と各 OS へ写した設定
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(root, p), 'utf8');
const exists = (p) => fs.existsSync(path.join(root, p));
const problems = [];
const must = (ok, msg) => { if (!ok) problems.push(msg); };
const LOCAL = /(127\.0\.0\.1|localhost:\d|10\.0\.2\.2|http:\/\/)/;

// Android：main（release も使う）に平文の許可や検証用の設定がない。debug 用は src/debug にだけある
const mainManifest = read('android/app/src/main/AndroidManifest.xml');
must(!/usesCleartextTraffic="true"/.test(mainManifest), 'Android main の AndroidManifest.xml に usesCleartextTraffic="true" がある');
must(!/networkSecurityConfig/.test(mainManifest), 'Android main の AndroidManifest.xml に networkSecurityConfig がある（debug 用は src/debug に置く）');
must(!exists('android/app/src/main/res/xml/network_security_config_debug.xml'), 'debug 用の network_security_config が main にある');
must(!exists('android/app/src/release'), 'android/app/src/release がある（想定外）');

// iOS：Release は Info.plist（ATS の例外なし）。Debug だけ Info-Debug.plist
const plist = read('ios/App/App/Info.plist');
must(!/NSAppTransportSecurity|NSAllowsArbitraryLoads|NSAllowsLocalNetworking/.test(plist), 'iOS の Info.plist（Release）に ATS の例外がある');
const pbx = read('ios/App/App.xcodeproj/project.pbxproj');
const rel = pbx.slice(pbx.indexOf('/* Release */ = {', pbx.indexOf('504EC3181FED79650016851F')), pbx.indexOf('name = Release;', pbx.indexOf('504EC3181FED79650016851F /* Release */ = {')));
must(/INFOPLIST_FILE = App\/Info\.plist;/.test(rel), 'iOS の Release 構成が App/Info.plist を使っていない');

// capacitor.config：server.url・allowNavigation・cleartext を使わない
const cap = read('capacitor.config.ts');
must(!/\burl\s*:/.test(cap.replace(/\/\*[\s\S]*?\*\//g, '')), 'capacitor.config.ts に server.url がある');
must(!/allowNavigation\s*:/.test(cap), 'capacitor.config.ts に allowNavigation がある');
must(!/cleartext\s*:\s*true/.test(cap), 'capacitor.config.ts に cleartext: true がある');

if (process.argv.includes('--synced')) {
  const info = JSON.parse(read('dist/build-info.json'));
  must(info.target === 'release', `dist が release でビルドされていない（${info.target}）`);
  const html = read('dist/index.html');
  must(!LOCAL.test(html), 'dist/index.html（CSP 等）に手元のアドレスや http がある');
  for (const p of fs.readdirSync(path.join(root, 'dist/assets'))) {
    const body = read(`dist/assets/${p}`);
    must(!/(127\.0\.0\.1|10\.0\.2\.2|localhost:\d)/.test(body), `dist/assets/${p} に手元のアドレスがある`);
    must(!/startDevDriver|\/next\?session=|session\.inSecureStore/.test(body), `dist/assets/${p} に検証専用の操作口（devdriver）が入っている`);
  }
  must(!info.devDriver, 'dist の build-info に devDriver がある（release に検証専用の操作口を入れない）');
  for (const p of ['android/app/src/main/assets/capacitor.config.json', 'ios/App/App/capacitor.config.json']) {
    if (!exists(p)) { problems.push(`${p} がない（release で npx cap sync していない）`); continue; }
    const c = JSON.parse(read(p));
    must(!c.server?.url && !c.server?.allowNavigation && !c.server?.cleartext, `${p} に server.url / allowNavigation / cleartext がある`);
    must(!c.android?.allowMixedContent, `${p} に android.allowMixedContent がある（debug-local のまま同期した）`);
  }
}

if (problems.length) { console.error('release の確認：NG\n- ' + problems.join('\n- ')); process.exit(1); }
console.log(`release の確認：OK${process.argv.includes('--synced') ? '（同期後の設定・dist も確認）' : ''}`);
