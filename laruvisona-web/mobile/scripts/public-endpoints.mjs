// 本番の Web（laruvisona.jp）から、公開の接続先（Supabase の URL と anon キー）を読む。2026-12-25
//   node scripts/public-endpoints.mjs   → 標準出力に「URL<TAB>キー」（1 組に決められなければ、何も出さずに終わりの番号 2・3）
// ・どちらも、Web の画面の JS に入っている公開の値（秘密ではない）。アプリの release のビルドに、Web と同じ値を入れるために使う
// ・iOS の流れ（.github/workflows/laru-ios-testflight.yml の「本番の公開の接続先を読む」）と同じ読み方。Android のビルド（android-release.sh）が使う
const BASE = process.env.LARU_PUBLIC_BASE || 'https://laruvisona.jp';
const get = async (u) => { const r = await fetch(u, { redirect: 'follow' }); if (!r.ok) throw new Error(`${r.status}`); return r.text(); };
const chunks = new Set();
for (const p of ['/laruHP/auth/login', '/laruHP/auth/signup', '/']) {
  let html = '';
  try { html = await get(BASE + p); } catch (e) { console.error(`読めない：${p}（${e.message}）`); continue; }
  for (const m of html.matchAll(/(?:\/_next\/)?(static\/chunks\/[A-Za-z0-9_\-\/\.%~]+?\.js)/g)) chunks.add('/_next/' + m[1]);
}
const hosts = new Set(), jwt = new Map(), pub = new Set();
let n = 0;
for (const c of chunks) {
  if (++n > 250) break;
  let js = '';
  try { js = await get(BASE + c); } catch { continue; }
  for (const m of js.matchAll(/https:\/\/([a-z0-9]{20})\.supabase\.co/g)) hosts.add(m[1]);
  for (const m of js.matchAll(/eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g)) {
    try { const pl = JSON.parse(Buffer.from(m[0].split('.')[1], 'base64url').toString('utf8')); if (pl.role === 'anon' && pl.ref) jwt.set(m[0], pl.ref); } catch { /* JWT ではない */ }
  }
  for (const m of js.matchAll(/sb_publishable_[A-Za-z0-9_-]{16,}/g)) pub.add(m[0]);
}
console.error(`読んだ JS：${Math.min(n, chunks.size)} 個・Supabase の URL：${hosts.size} 種類・anon キー（JWT）：${jwt.size} 種類・公開キー：${pub.size} 種類`);
if (hosts.size !== 1) process.exit(2);
const ref = [...hosts][0];
const keys = [...jwt].filter(([, r]) => r === ref).map(([k]) => k);
const key = keys.length === 1 ? keys[0] : (keys.length === 0 && pub.size === 1 ? [...pub][0] : '');
if (!key) { console.error('anon キーを 1 つに決められません'); process.exit(3); }
process.stdout.write(`https://${ref}.supabase.co\t${key}`);
