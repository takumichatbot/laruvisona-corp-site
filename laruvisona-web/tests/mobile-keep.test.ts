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

test('保存したパスワード：プラグインの名前と口が、JS と Swift で同じ。iOS だけ', () => {
  assert.match(swift, /jsName = "LaruKeep"/); assert.match(keep, /registerPlugin<LaruKeepPlugin>\('LaruKeep'\)/);
  for (const m of ['info', 'save', 'read', 'remove']) { assert.match(swift, new RegExp(`CAPPluginMethod\\(name: "${m}"`)); assert.match(swift, new RegExp(`@objc func ${m}\\(_ call: CAPPluginCall\\)`)); assert.match(keep, new RegExp(`^  ${m}\\(`, 'm')); }
  for (const code of ['CANCELED', 'NOT_FOUND']) { assert.ok(swift.includes(`"${code}"`)); assert.ok(keep.includes(`'${code}'`)); }
  assert.deepEqual(Object.keys(JSON.parse(read('plugins/laru-keep/package.json')).capacitor), ['ios']);
  assert.equal(JSON.parse(read('package.json')).dependencies['laru-keep'], 'file:plugins/laru-keep');
  assert.match(read('ios/App/CapApp-SPM/Package.swift'), /\.package\(name: "LaruKeep", path: "\.\.\/\.\.\/\.\.\/plugins\/laru-keep"\)/);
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
