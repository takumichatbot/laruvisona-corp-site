// 隔離環境の鍵を、この端末の中だけで作る（共有ファイルには書かない）。
//   node keys.mjs <STATE>  → <STATE>/jwt-secret と <STATE>/keys.env（600）を、無ければ作る
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
const state = process.argv[2];
if (!state) throw new Error('usage: node keys.mjs <STATE>');
fs.mkdirSync(state, { recursive: true, mode: 0o700 });
const secretPath = path.join(state, 'jwt-secret'), envPath = path.join(state, 'keys.env');
if (!fs.existsSync(secretPath)) fs.writeFileSync(secretPath, crypto.randomBytes(48).toString('base64url'), { mode: 0o600 });
const secret = fs.readFileSync(secretPath, 'utf8').trim();
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const sign = (claims) => { const h = b64({ alg: 'HS256', typ: 'JWT' }), p = b64(claims); return `${h}.${p}.${crypto.createHmac('sha256', secret).update(`${h}.${p}`).digest('base64url')}`; };
const exp = Math.floor(Date.now() / 1000) + 3600 * 24 * 365;
fs.writeFileSync(envPath, `export SB_ANON_KEY=${sign({ role: 'anon', iss: 'local', exp })}\nexport SB_SERVICE_KEY=${sign({ role: 'service_role', iss: 'local', exp })}\n`, { mode: 0o600 });
console.log('keys: ok（値は表示しません）', envPath);
