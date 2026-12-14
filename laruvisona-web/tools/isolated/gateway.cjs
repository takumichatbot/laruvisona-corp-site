/* eslint-disable @typescript-eslint/no-require-imports -- Node だけで動かす CommonJS の小さな道具（ビルドに入らない） */
// ローカル専用のゲートウェイ（Supabase の入口の代わり）。外へは出ない。127.0.0.1 だけで待ち受ける。
// 本物：/auth/v1 → GoTrue、/rest/v1 → PostgREST（そのまま中継）。代替（本物ではない）：/storage/v1（ファイル置き場）。
//   /auth/v1/*    → GoTrue（127.0.0.1:9999）
//   /rest/v1/*    → PostgREST（127.0.0.1:55433）
//   /storage/v1/* → ローカルのファイル置き場（誰の JWT で書いたかを記録する）
const http = require('http'), fs = require('fs'), path = require('path'), crypto = require('crypto');
// 置き場所は ISOLATED_STATE（tools/isolated/isolated.sh が渡す。リポジトリの外）
const SB = process.env.ISOLATED_STATE || __dirname, STORE = path.join(SB, 'storage'), SECRET = fs.readFileSync(path.join(SB, 'jwt-secret'), 'utf8').trim();
fs.mkdirSync(STORE, { recursive: true });
const LOG = path.join(SB, 'storage-log.jsonl');
function jwtSub(auth) {
  const t = (auth || '').replace(/^Bearer\s+/i, ''); const [h, p, s] = t.split('.');
  if (!s) return null;
  const ok = crypto.createHmac('sha256', SECRET).update(h + '.' + p).digest('base64url') === s;
  if (!ok) return { invalid: true };
  const c = JSON.parse(Buffer.from(p, 'base64url').toString());
  if (c.exp && c.exp * 1000 < Date.now()) return { expired: true };
  return { sub: c.sub || null, role: c.role };
}
// 中継。途中で切れても中継そのものは落ちない（前は、返事を書き始めた後の失敗で 2 回目の writeHead が投げて、中継の処理ごと止まり得た）
//   ・呼び出し側が途中で切った（アプリを止めた・入れ直した等）→ 先への要求も止める
//   ・先との通信の失敗 → 返事をまだ書いていなければ 502、書き始めていれば接続を切る（記録はこの中継の記録に残す。URL の ? 以降は残さない）
function proxy(req, res, port, p) {
  const where = `${req.method} ${port} ${p.split('?')[0]}`;
  let gone = false;   // 呼び出し側が先に切った（記録は下の http.createServer の req.on('error') で残す）
  const r = http.request({ host: '127.0.0.1', port, path: p, method: req.method, headers: { ...req.headers, host: `127.0.0.1:${port}` } }, (up) => {
    res.writeHead(up.statusCode, up.headers); up.pipe(res);
    up.on('error', (e) => { if (!gone) console.error(`${new Date().toISOString()} 中継：先からの返事の途中で切れた ${where} ${e.code || e.message}`); res.destroy(); });
  });
  r.on('error', (e) => {
    if (gone) return;
    console.error(`${new Date().toISOString()} 中継：先との通信に失敗 ${where} ${e.code || e.message}`);
    if (!res.headersSent) { res.writeHead(502); res.end('upstream'); } else res.destroy();
  });
  req.on('error', () => { gone = true; r.destroy(); });
  res.on('close', () => { if (!res.writableFinished) { gone = true; r.destroy(); } });
  req.pipe(r);
}
// 本物の Supabase の入口と同じく、どのオリジンからも呼べる（cookie は使わない）
const CORS = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info, x-supabase-api-version, prefer, range, accept-profile, content-profile', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', 'access-control-expose-headers': 'content-range, x-total-count' };
// 試験用の失敗の注入（この隔離環境だけ）：<状態の置き場所>/faults.json があれば、そのとおりに失敗・遅延させる
//   { "storage_list_fail": true, "storage_remove_fail": true, "storage_upload_delay_ms": 3000 }
function faults() { try { return JSON.parse(fs.readFileSync(path.join(SB, 'faults.json'), 'utf8')); } catch { return {}; } }
http.createServer((req, res) => {
  if (req.method === 'OPTIONS') { res.writeHead(204, CORS); return res.end(); }
  const orig = res.writeHead.bind(res);
  res.writeHead = (code, headers) => orig(code, { ...(headers || {}), ...CORS });
  const u = new URL(req.url, 'http://x');
  // 呼び出し側が途中で切った（送信の途中でアプリを止めた等）：記録だけ残す（受け手が無いと、中継の処理ごと止まり得る）
  req.on('error', (e) => console.error(`${new Date().toISOString()} 呼び出し側が途中で切った ${req.method} ${u.pathname} ${e.code || e.message}`));
  if (u.pathname.startsWith('/auth/v1/')) return proxy(req, res, 9999, req.url.replace('/auth/v1', ''));
  if (u.pathname.startsWith('/rest/v1/')) return proxy(req, res, 55433, req.url.replace('/rest/v1', ''));
  const pub = u.pathname.match(/^\/storage\/v1\/object\/public\/([^/]+)\/(.+)$/);
  if (pub && req.method === 'GET') {
    const f = path.join(STORE, pub[1], decodeURIComponent(pub[2]));
    if (!f.startsWith(STORE) || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
    res.writeHead(200); return fs.createReadStream(f).pipe(res);
  }
  // 一覧（supabase-js の storage.list）と削除（storage.remove）。サービスロールだけ
  const lst = u.pathname.match(/^\/storage\/v1\/object\/list\/([^/]+)$/);
  const rmv = u.pathname.match(/^\/storage\/v1\/object\/([^/]+)$/);
  if ((lst && req.method === 'POST') || (rmv && req.method === 'DELETE')) {
    const who = jwtSub(req.headers.authorization);
    if (!who || who.role !== 'service_role') { res.writeHead(403, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'forbidden' })); }
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => {
      const f = faults();
      if ((lst && f.storage_list_fail) || (rmv && f.storage_remove_fail)) { res.writeHead(500, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'injected_failure' })); }
      const body = JSON.parse(Buffer.concat(chunks).toString() || '{}');
      const bucket = (lst || rmv)[1];
      if (lst) {
        const dir = path.join(STORE, bucket, body.prefix || '');
        if (!dir.startsWith(path.join(STORE, bucket))) { res.writeHead(400); return res.end(); }
        const names = fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : [];
        const off = body.offset || 0, lim = body.limit || 100;
        const out = names.sort((a, b) => a.name.localeCompare(b.name)).slice(off, off + lim).map((d) => d.isDirectory() ? { name: d.name, id: null, metadata: null } : { name: d.name, id: crypto.randomUUID(), metadata: { size: fs.statSync(path.join(dir, d.name)).size } });
        res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(out));
      }
      const removed = [];
      for (const key of body.prefixes || []) {
        const f = path.join(STORE, bucket, key);
        if (f.startsWith(path.join(STORE, bucket) + path.sep) && fs.existsSync(f) && fs.statSync(f).isFile()) { fs.unlinkSync(f); removed.push({ name: key, bucket_id: bucket }); }
      }
      fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), bucket, removed: removed.length, sub: who.sub, role: who.role }) + '\n');
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(removed));
    });
    return;
  }
  const up = u.pathname.match(/^\/storage\/v1\/object\/([^/]+)\/(.+)$/);
  if (up && (req.method === 'POST' || req.method === 'PUT')) {
    const who = jwtSub(req.headers.authorization);
    if (!who || who.invalid || who.expired) { res.writeHead(401, { 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'unauthorized' })); }
    const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', () => setTimeout(() => {
      const f = path.join(STORE, up[1], decodeURIComponent(up[2]));
      if (!f.startsWith(STORE)) { res.writeHead(400); return res.end(); }
      fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, Buffer.concat(chunks));
      fs.appendFileSync(LOG, JSON.stringify({ at: new Date().toISOString(), bucket: up[1], key: decodeURIComponent(up[2]), sub: who.sub, role: who.role, bytes: Buffer.concat(chunks).length, type: req.headers['content-type'] }) + '\n');
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ Key: `${up[1]}/${decodeURIComponent(up[2])}`, Id: crypto.randomUUID() }));
    }, Number(faults().storage_upload_delay_ms) || 0));
    return;
  }
  res.writeHead(404, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'not_found' }));
}).listen(54321, '127.0.0.1');
