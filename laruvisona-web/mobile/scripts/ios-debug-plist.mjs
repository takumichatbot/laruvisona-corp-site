// iOS の Debug ビルドだけが使う Info-Debug.plist を、Info.plist から作る（2026-11-08）。
// 違いは NSAppTransportSecurity / NSAllowsLocalNetworking（手元の隔離環境への http）だけ。Release は Info.plist のまま。
//   node scripts/ios-debug-plist.mjs          … 作り直す
//   node scripts/ios-debug-plist.mjs --check  … 作り直した結果と同じか（ずれていれば 1 で終わる）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const dir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../ios/App/App');
const base = fs.readFileSync(path.join(dir, 'Info.plist'), 'utf8');
const ATS = '\t<key>NSAppTransportSecurity</key>\n\t<dict>\n\t\t<key>NSAllowsLocalNetworking</key>\n\t\t<true/>\n\t</dict>\n';
const end = base.lastIndexOf('</dict>');
if (end < 0 || base.includes('NSAppTransportSecurity')) throw new Error('Info.plist の形が想定と違います（ATS の例外は Info.plist に入れないこと）');
const debug = base.slice(0, end) + ATS + base.slice(end);
const out = path.join(dir, 'Info-Debug.plist');
if (process.argv.includes('--check')) {
  const ok = fs.existsSync(out) && fs.readFileSync(out, 'utf8') === debug;
  console.log(ok ? 'Info-Debug.plist: OK' : 'Info-Debug.plist: Info.plist とずれています（node scripts/ios-debug-plist.mjs で作り直す）');
  process.exit(ok ? 0 : 1);
}
fs.writeFileSync(out, debug);
console.log('wrote', out);
