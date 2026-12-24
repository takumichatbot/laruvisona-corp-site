import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
// 「この iPhone に保存する」（mobile/src/keep.ts・mobile/plugins/laru-keep）。画面の流れは tools/isolated/v2/app-login-check.mjs で通す
const read = (p: string) => fs.readFileSync(new URL(`../mobile/${p}`, import.meta.url), 'utf8');
const swift = read('plugins/laru-keep/ios/Sources/LaruKeepPlugin/LaruKeepPlugin.swift');
const keep = read('src/keep.ts'), main = read('src/main.ts');

test('保存したパスワード：Keychain だけに置き、取り出すときは iOS が本人を確かめる。この端末だけ・パスコードを外すと消える', () => {
  assert.match(swift, /kSecAttrAccessibleWhenPasscodeSetThisDeviceOnly/); assert.match(swift, /SecAccessControlCreateWithFlags\(nil, when, \.userPresence, nil\)/);
  assert.match(swift, /#if targetEnvironment\(simulator\)\s*let when = kSecAttrAccessibleWhenUnlockedThisDeviceOnly\s*#else/, 'ゆるい条件は、シミュレーターだけ');
  assert.doesNotMatch(swift, /kSecAttrSynchronizable|UserDefaults|print\(|NSLog|CAPLog|os_log/, '同期しない・平文の所に置かない・記録に出さない');
  // JS の側：パスワードは、プラグインに渡すだけ（平文の保存先・記録に出さない）。控えるのはメールアドレスだけ
  assert.doesNotMatch(keep, /appStore|localStorage|console\./); assert.match(keep, /secureStore\.setItem\(MARK, account\)/);
});

test('保存したパスワード：プラグインの名前と口が、JS と Swift で同じ（iOS）', () => {
  assert.match(swift, /jsName = "LaruKeep"/); assert.match(keep, /registerPlugin<LaruKeepPlugin>\('LaruKeep'\)/);
  for (const m of ['info', 'save', 'read', 'remove']) { assert.match(swift, new RegExp(`CAPPluginMethod\\(name: "${m}"`)); assert.match(swift, new RegExp(`@objc func ${m}\\(_ call: CAPPluginCall\\)`)); assert.match(keep, new RegExp(`^  ${m}\\(`, 'm')); }
  for (const code of ['CANCELED', 'NOT_FOUND']) { assert.ok(swift.includes(`"${code}"`)); assert.ok(keep.includes(`'${code}'`)); }
  assert.deepEqual(Object.keys(JSON.parse(read('plugins/laru-keep/package.json')).capacitor), ['ios', 'android']);
  assert.equal(JSON.parse(read('package.json')).dependencies['laru-keep'], 'file:plugins/laru-keep');
  assert.match(read('ios/App/CapApp-SPM/Package.swift'), /\.package\(name: "LaruKeep", path: "\.\.\/\.\.\/\.\.\/plugins\/laru-keep"\)/);
});

test('Android の「この端末に保存する」（2026-12-25）：Keystore の鍵は、使うたびに本人の確かめが要る。置くときは確かめを出さない。記録に出さない', () => {
  const java = read('plugins/laru-keep/android/src/main/java/jp/laruvisona/larukeep/LaruKeepPlugin.java');
  // 名前と口・エラーの印が、JS と同じ
  assert.match(java, /@CapacitorPlugin\(name = "LaruKeep"\)/);
  for (const m of ['info', 'save', 'read', 'remove']) assert.match(java, new RegExp(`@PluginMethod\\s+public void ${m}\\(PluginCall call\\)`));
  for (const code of ['CANCELED', 'NOT_FOUND', 'FAILED']) assert.ok(java.includes(`"${code}"`), code);
  // 開けるほうの鍵は Keystore から出ない・使うたびに本人の確かめが要る（アプリの側の確かめだけに頼らない）
  assert.match(java, /KeyPairGenerator\.getInstance\(KeyProperties\.KEY_ALGORITHM_RSA, STORE\)/); assert.match(java, /STORE = "AndroidKeyStore"/);
  assert.match(java, /new KeyGenParameterSpec\.Builder\(ALIAS, KeyProperties\.PURPOSE_DECRYPT\)/);
  assert.match(java, /\.setUserAuthenticationRequired\(true\)/);
  assert.match(java, /setUserAuthenticationParameters\(0, KeyProperties\.AUTH_BIOMETRIC_STRONG \| KeyProperties\.AUTH_DEVICE_CREDENTIAL\)/, '0 秒＝使うたびに確かめる');
  assert.doesNotMatch(java, /setUserAuthenticationValidityDurationSeconds|BIOMETRIC_WEAK/, '確かめを、しばらく省く形・弱い生体認証は使わない');
  assert.match(java, /biometric\.authenticate\(info\.build\(\), new BiometricPrompt\.CryptoObject\(rsa\)\)/, '確かめの結果ではなく、鍵そのものを確かめに結び付ける');
  // 画面ロックでも確かめられるのは Android 11 から。それより前は、強い生体認証だけ（「キャンセル」を付ける）
  assert.match(java, /SDK_INT >= Build\.VERSION_CODES\.R\s*\? \(Authenticators\.BIOMETRIC_STRONG \| Authenticators\.DEVICE_CREDENTIAL\)\s*: Authenticators\.BIOMETRIC_STRONG/);
  assert.match(java, /if \(Build\.VERSION\.SDK_INT < Build\.VERSION_CODES\.R\) info\.setNegativeButtonText\("キャンセル"\)/);
  // 置くとき（save）は、確かめの画面を出さない：公開鍵で包むだけ
  const save = java.slice(java.indexOf('public void save('), java.indexOf('public void read('));
  assert.doesNotMatch(save, /BiometricPrompt|prompt\(/); assert.match(save, /rsa\.init\(Cipher\.ENCRYPT_MODE, publicKey, OAEP\)/);
  // 鍵が無い・無効になった（画面ロックを外した・別の端末から戻したバックアップ）ときは、片付けて「もう無い」
  assert.match(java, /if \(privateKey == null\) \{[\s\S]{0,200}clear\(\);\s*call\.reject\("not found", "NOT_FOUND"\)/);
  assert.match(java, /catch \(KeyPermanentlyInvalidatedException e\) \{[\s\S]{0,200}clear\(\);\s*call\.reject\("not found", "NOT_FOUND"\)/);
  // 記録に出さない・エラーの文に中身を入れない
  assert.doesNotMatch(java, /android\.util\.Log|Log\.[dweiv]\(|System\.out|printStackTrace|e\.getMessage\(\)/);
  // 組み立て：Android の側も、プラグインとして入っている
  assert.match(read('android/capacitor.settings.gradle'), /include ':laru-keep'\s+project\(':laru-keep'\)\.projectDir = new File\('\.\.\/plugins\/laru-keep\/android'\)/);
  assert.match(read('android/app/capacitor.build.gradle'), /implementation project\(':laru-keep'\)/);
  assert.match(read('plugins/laru-keep/android/build.gradle'), /androidx\.biometric:biometric:/);
  // JS の側：Android でも使える。呼び名は「生体認証」「画面ロック」、端末は「この端末」
  assert.match(keep, /Capacitor\.getPlatform\(\) === 'ios' \|\| Capacitor\.getPlatform\(\) === 'android'/);
  assert.match(keep, /passcode: isAndroid\(\) \? '画面ロック' : 'パスコード'/);
  const device = read('src/device.ts');
  assert.match(device, /isAndroid\(\) \? 'この端末' : `この \$\{deviceWord\(\)\}`/);
  assert.doesNotMatch(main, /この \$\{deviceName\(\)\}|deviceName\(/, '端末の呼び名は、device.ts の言葉で');
});

test('Android の端末のこと（2026-12-25）：文字の大きさは、端末の「フォントサイズ」に合わせる（WebView の拡大は切る）。通知の設定を開ける', async () => {
  const plugin = read('android/app/src/main/java/jp/laruvisona/laru/LaruDevicePlugin.java'), activity = read('android/app/src/main/java/jp/laruvisona/laru/MainActivity.java');
  const device = read('src/device.ts');
  assert.match(plugin, /@CapacitorPlugin\(name = "LaruDevice"\)/); assert.match(device, /registerPlugin<LaruDevicePlugin>\('LaruDevice'\)/);
  for (const m of ['textScale', 'openNotificationSettings']) { assert.match(plugin, new RegExp(`public void ${m}\\(PluginCall call\\)`)); assert.match(device, new RegExp(`^  ${m}\\(`, 'm')); }
  assert.match(activity, /registerPlugin\(LaruDevicePlugin\.class\);\s*super\.onCreate\(savedInstanceState\);/, '画面を作る前に登録する');
  assert.match(activity, /getSettings\(\)\.setTextZoom\(100\)/, '二重に大きくしない');
  assert.match(plugin, /getConfiguration\(\)\.fontScale/);
  assert.match(plugin, /Settings\.ACTION_APP_NOTIFICATION_SETTINGS\)\.putExtra\(Settings\.EXTRA_APP_PACKAGE, app\)/);
  assert.match(main, /if \(!isAndroid\(\)\) return followTextSize\(\);\s*void androidTextScale\(\)\.then\(\(scale\) => \{ if \(scale !== null\) applyTextScale\(scaleToK\(scale\)\); \}\);/);
  assert.match(read('src/push.ts'), /canOpenSettings = \(\) => Capacitor\.getPlatform\(\) === 'ios' \|\| Capacitor\.getPlatform\(\) === 'android'/);
  assert.match(main, /settingsOpened = true; void openNotificationSettings\(\);/);
  // 端末のフォントサイズ（標準 1.0）→ 文字に掛ける率。iOS と同じ幅（0.9〜1.35）に収める
  const { scaleToK } = await import('../mobile/src/text-size.ts');
  assert.deepEqual([0.85, 1, 1.15, 1.3, 2].map(scaleToK), [0.9, 1, 1.15, 1.3, 1.35]);
});

test('Android：端末の中のデータ（ログインの控え・保存したログイン）は、バックアップにも、機種変更の引っ越しにも入れない', () => {
  const manifest = read('android/app/src/main/AndroidManifest.xml'), rules = read('android/app/src/main/res/xml/data_extraction_rules.xml');
  assert.match(manifest, /android:allowBackup="false"/, 'Android 11 まで');
  assert.match(manifest, /android:dataExtractionRules="@xml\/data_extraction_rules"/, 'Android 12 から');
  for (const part of ['cloud-backup', 'device-transfer']) {
    const body = rules.slice(rules.indexOf(`<${part}>`), rules.indexOf(`</${part}>`));
    assert.ok(body.length > 0, part);
    for (const domain of ['root', 'file', 'database', 'sharedpref', 'external']) assert.ok(body.includes(`<exclude domain="${domain}" path="." />`), `${part}：${domain}`);
    assert.doesNotMatch(body, /<include /, `${part}：入れるものは無い`);
  }
});

test('保存したパスワード：確かめ終わってから置き、合わなくなったら・アカウントを削除したら・入れ直したら消す。見本の置き場所は、試験のビルドだけ', () => {
  assert.match(main, /const step = await laruAuth\.signIn\(login\.email, login\.password\);\s*await settleKeep\(login, on\);/);
  assert.match(main, /e\.code === 'invalid_credentials'\) \{\s*await dropLogin\(true\);/);
  assert.match(main, /async function forgetAccountOnDevice[\s\S]{0,1200}await dropLogin\(\);/);
  assert.match(read('src/auth.ts'), /if \(!updated\) \{[\s\S]{0,600}await dropLogin\(\);/);
  assert.match(keep, /import\.meta\.env\.MODE === 'debug-local' && import\.meta\.env\.VITE_KEEP_SAMPLE === '1'/);
  assert.match(read('scripts/check-release.mjs'), /laru-keep-sample-2026-12-22/);
});

test('アカウントの削除の画面：App Store の定期購入は止まらないことを先に知らせ、解約の画面へのボタンを置く。Web のご契約が続く日も出す', () => {
  const at = main.indexOf('async function laruDeleteScreen'), body = main.slice(at, main.indexOf('\nfunction flashIn', at));
  assert.match(body, /runningOnDevice\(\)/); assert.match(body, /'delete-manage'/); assert.match(body, /billingNoteBeforeDeletion\(/);
  assert.ok(body.indexOf('...contracts') < body.indexOf("text: '本人の確認：パスワード'"), 'パスワードを入れる前に出す');
});
