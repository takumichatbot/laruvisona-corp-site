#!/usr/bin/env node
/*
  偽物の Resend（メールを送る会社の API の、ごく小さな見本）。手元の検証専用（2026-12-22）。メールは 1 通も外へ出ない。
    node tools/isolated/v2/fake-resend.mjs [--port 9850] [--hook http://127.0.0.1:3330/api/resend/webhook]
  HP サービスを LARUHP_V2_FAKE_RESEND=1 で起動すると（isolated-v2.sh api-start）、Resend の代わりに、ここへ送る。
  ・送る：POST /emails（同じ Idempotency-Key の 2 回目は、同じ番号を返す）
  ・受け口（Webhook）とドメインの設定：GET・POST /webhooks、GET・PATCH /webhooks/:id、GET /domains（/:id）
  ・試しの口：GET /__test（届いたメール・受け口）、DELETE /__test（空にする）、POST /__test {"fail":1}（その回数だけ断る）、
    POST /__test/event {"id":"…","type":"email.bounced"}（本物と同じ署名で、受け口へ知らせる）
*/
import http from 'node:http';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
const argv = process.argv.slice(2);
const opt = (n, d) => { const i = argv.indexOf('--' + n); return i < 0 ? d : argv[i + 1]; };
const PORT = Number(opt('port', '9850'));
const HOOK = opt('hook', 'http://127.0.0.1:3330/api/resend/webhook');
if (new URL(HOOK).hostname !== '127.0.0.1') throw new Error('手元（127.0.0.1）だけ');
const secret = `whsec_${randomBytes(24).toString('base64')}`;
let mails = []; let plan = {}; const seen = new Map();
const hooks = [{ id: 'wh_1', endpoint: HOOK, status: 'enabled', events: ['email.sent', 'email.delivered', 'email.bounced', 'email.complained', 'email.delivery_delayed', 'email.opened', 'email.clicked'] }];
const domain = { id: 'dm_1', name: 'laruvisona.jp', status: 'verified' };
const read = (req) => new Promise((r) => { let s = ''; req.on('data', (d) => { s += d; }); req.on('end', () => r(s)); });

http.createServer(async (req, res) => {
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const raw = await read(req); const body = raw ? JSON.parse(raw) : {};
  const path = req.url.split('?')[0]; const id = path.split('/')[2];
  if (path === '/__test' && req.method === 'GET') return send(200, { mails, hooks });
  if (path === '/__test' && req.method === 'DELETE') { mails = []; seen.clear(); plan = {}; return send(200, {}); }
  if (path === '/__test' && req.method === 'POST') { plan = body; return send(200, {}); }
  if (path === '/__test/event') {
    const m = mails.find((x) => x.id === body.id);
    const payload = JSON.stringify({ type: body.type, created_at: new Date().toISOString(), data: { email_id: body.id, from: m?.from ?? '', to: m?.to ?? [], subject: m?.subject ?? '', created_at: m?.at ?? '' } });
    const mid = `msg_${randomUUID()}`; const ts = String(Math.floor(Date.now() / 1000));
    const sig = createHmac('sha256', Buffer.from(body.badSecret ? 'eA==' : secret.slice(6), 'base64')).update(`${mid}.${ts}.${payload}`).digest('base64');
    const r = await fetch(HOOK, { method: 'POST', headers: { 'Content-Type': 'application/json', 'svix-id': mid, 'svix-timestamp': ts, 'svix-signature': `v1,${sig}` }, body: payload });
    return send(200, { status: r.status, body: await r.text() });
  }
  if (!/^Bearer re_/.test(req.headers.authorization || '')) return send(401, { statusCode: 401, name: 'missing_api_key', message: 'Missing API key' });
  if (path === '/emails' && req.method === 'POST') {
    const key = req.headers['idempotency-key'];
    if (key && seen.has(key)) return send(200, { id: seen.get(key) });
    if (plan.fail > 0) { plan.fail--; return send(422, { statusCode: 422, name: 'validation_error', message: 'fake failure' }); }
    const m = { id: randomUUID(), at: new Date().toISOString(), key: key || null, ...body, to: [body.to].flat() };
    mails.push(m); if (key) seen.set(key, m.id);
    return send(200, { id: m.id });
  }
  if (path === '/webhooks' && req.method === 'GET') return send(200, { object: 'list', data: hooks });
  if (path === '/webhooks' && req.method === 'POST') { const h = { id: `wh_${hooks.length + 1}`, status: 'enabled', ...body }; hooks.push(h); return send(200, { object: 'webhook', id: h.id, signing_secret: secret }); }
  const hook = path.startsWith('/webhooks/') && hooks.find((h) => h.id === id);
  if (hook && req.method === 'GET') return send(200, { object: 'webhook', ...hook, signing_secret: secret });
  if (hook && req.method === 'PATCH') { Object.assign(hook, body); return send(200, { object: 'webhook', id }); }
  if (path === '/domains') return send(200, { data: [domain] });
  if (path === `/domains/${domain.id}`) return send(200, { ...domain, open_tracking: false, click_tracking: false });
  send(404, { statusCode: 404, name: 'not_found', message: 'not found' });
}).listen(PORT, '127.0.0.1', () => console.log(`偽物の Resend：http://127.0.0.1:${PORT}`));
