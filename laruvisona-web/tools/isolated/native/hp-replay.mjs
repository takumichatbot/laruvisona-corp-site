#!/usr/bin/env node
/*
  HP の API の答えを控えて、あとで同じように返す道具（2026-12-22）。Mac のシミュレーターには HP のサーバー（PostgreSQL など）が無いので、
  隔離環境で画面を全部回ったときの答えを控えておき、Mac ではそれを返して、本物の iOS の部品で画面を見る（laru-screens-walk.mjs）。
  本番には一切つながない（つなぐ先は 127.0.0.1 だけ）。

    node hp-replay.mjs record --port 3341 --to http://127.0.0.1:3330 --s3 http://127.0.0.1:9820 --file replay.json   … 通しながら控える（Ctrl-C か /__replay/save で書き出す）
    node hp-replay.mjs replay --port 3341 --file replay.json                                                        … 控えた答えを返す
    … --push <ファイル>                                                                                             を足すと、通知の登録の口（/api/app-push）に替え玉が答え、端末の登録をそのファイルに置く（Android の通知の確かめ）

    … --store --store-file store.json                                                                                を足すと、アプリ内課金の口だけは替え玉が答える（hp-store-standin.mjs）
    … --as http://10.0.2.2:3341                                                                                      を足すと、答えの中の自分のアドレス（写真の URL）を、その書き方で返す
                                                                                                                     （Android エミュレーターから見た Mac は 10.0.2.2。待ち受けは 127.0.0.1 のまま）

  同じ要求（方法・パス・問い合わせ・中身）に答えが 2 つ以上あるときは、控えた順に返し、最後の 1 つをくり返す。
  控えの鍵の終わりを「#*」にすると、中身がどれでもその答えを返す（端末トークンの登録など、毎回違う中身の要求。手で足す）。
  写真（S3 の代わり）は /__s3/ の下に置き換える。ログインのトークンは控えない（要求の見出しは一切残さない）
*/
import http from 'node:http';
import fs from 'node:fs';
import crypto from 'node:crypto';
import { createStoreStandIn } from './hp-store-standin.mjs';

const mode = process.argv[2];
const arg = (k, d) => { const i = process.argv.indexOf(`--${k}`); return i > 0 ? process.argv[i + 1] : d; };
const PORT = Number(arg('port', '3341')); const FILE = arg('file', 'replay.json');
const TO = arg('to', 'http://127.0.0.1:3330'); const S3 = arg('s3', 'http://127.0.0.1:9820');
if (!['record', 'replay'].includes(mode)) { console.error('record か replay を指定'); process.exit(1); }
for (const u of [TO, S3]) if (new URL(u).hostname !== '127.0.0.1') { console.error('つなぐ先は 127.0.0.1 だけ'); process.exit(1); }
const SELF = `http://127.0.0.1:${PORT}`;
// アプリから見た、この道具のアドレス（Android エミュレーターは 10.0.2.2）。手元の機械を指すものだけ
const AS = arg('as', SELF);
if (!['127.0.0.1', '10.0.2.2', 'localhost'].includes(new URL(AS).hostname)) { console.error('--as は、手元の機械を指すアドレスだけ（127.0.0.1・10.0.2.2・localhost）'); process.exit(1); }
/** 要求の名前：問い合わせは並べ替え、中身は印だけ（中身そのものは残さない） */
const keyOf = (method, url, body) => {
  const u = new URL(url, SELF); u.searchParams.sort();
  const h = body.length ? `#${crypto.createHash('sha1').update(body).digest('hex').slice(0, 12)}` : '';
  return `${method} ${u.pathname}${u.search}${h}`;
};
const store = mode === 'replay' ? JSON.parse(fs.readFileSync(FILE, 'utf8')) : {};
const at = new Map(); const missing = new Map();
const storeIn = mode === 'replay' && process.argv.includes('--store') ? createStoreStandIn({ file: arg('store-file', ''), base: JSON.parse(store['GET /api/account/status']?.[0]?.text ?? '{}') }) : null;
// 通知の登録の口の替え玉（--push <控えのファイル>）：Android の通知（FCM）をエミュレーターで確かめるとき、端末の登録（トークン）を受け取って、ファイルに置く。
// 本物の /api/app-push と同じ形で答える（GET：送れる OS・POST：登録・DELETE：登録を外す）。控えは、試験の中でだけ使う（エミュレーターの登録）
const PUSH_FILE = mode === 'replay' ? arg('push', '') : '';
const pushIn = PUSH_FILE ? (method, pathname, raw) => {
  if (pathname !== '/api/app-push') return null;
  const json = (o, status = 200) => ({ status, type: 'application/json', text: JSON.stringify(o) });
  if (method === 'GET') return json({ ios: true, android: true });
  let b = {}; try { b = JSON.parse(raw || '{}'); } catch { return json({ error: 'Invalid token' }, 400); }
  if (typeof b.token !== 'string' || b.token.length < 20 || b.token.length > 4096) return json({ error: 'Invalid token' }, 400);
  if (method === 'POST') { if (b.platform !== 'ios' && b.platform !== 'android') return json({ error: 'Invalid token' }, 400); fs.writeFileSync(PUSH_FILE, JSON.stringify({ token: b.token, platform: b.platform, at: new Date().toISOString() })); console.log(`通知の登録を受け取りました（${b.platform}）`); return json({ ok: true }); }
  if (method === 'DELETE') { fs.writeFileSync(PUSH_FILE, JSON.stringify({ token: null, removed: b.token, at: new Date().toISOString() })); console.log('通知の登録を外しました'); return json({ ok: true }); }
  return null;
} : null;
const save = () => { fs.writeFileSync(FILE, JSON.stringify(store)); console.log(`控えました：${Object.keys(store).length} 種・${fs.statSync(FILE).size} バイト`); };
const cors = (req) => ({ 'access-control-allow-origin': req.headers.origin ?? '*', 'access-control-allow-credentials': 'true', 'access-control-allow-headers': req.headers['access-control-request-headers'] ?? '*', 'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS', vary: 'Origin' });
const text = (type) => /json|text|javascript|xml|svg/.test(type);

http.createServer((req, res) => {
  const chunks = []; req.on('data', (c) => chunks.push(c)); req.on('end', async () => {
    const body = Buffer.concat(chunks);
    if (req.method === 'OPTIONS') { res.writeHead(204, cors(req)); return res.end(); }
    if (req.url === '/__replay/save') { save(); res.writeHead(200, cors(req)); return res.end('ok'); }
    if (req.url === '/__replay/missing') { res.writeHead(200, { ...cors(req), 'content-type': 'application/json' }); return res.end(JSON.stringify([...missing])); }
    const key = keyOf(req.method, req.url, body);
    if (mode === 'replay') {
      const own = pushIn?.(req.method, new URL(req.url, SELF).pathname, body.toString('utf8')) ?? storeIn?.handle(req.method, new URL(req.url, SELF).pathname, body.toString('utf8'));
      if (own) { res.writeHead(own.status, { ...cors(req), 'content-type': own.type }); return res.end(own.text); }
      const list = store[key] ?? store[key.replace(/#.*$/, '#*')];   // 「#*」：中身がどれでも同じ答え（端末トークンの登録など）
      if (!list) { missing.set(key, (missing.get(key) ?? 0) + 1); res.writeHead(503, { ...cors(req), 'content-type': 'application/json' }); return res.end(JSON.stringify({ error: 'not_recorded' })); }
      const i = Math.min(at.get(key) ?? 0, list.length - 1); at.set(key, i + 1);
      const r = list[i]; res.writeHead(r.status, { ...cors(req), 'content-type': r.type }); return res.end(r.b64 ? Buffer.from(r.b64, 'base64') : AS === SELF ? r.text : r.text.replaceAll(`${SELF}/`, `${AS}/`));
    }
    try {
      const s3 = req.url.startsWith('/__s3/');
      const target = s3 ? S3 + req.url.slice('/__s3'.length) : TO + req.url;
      const headers = Object.fromEntries(Object.entries(req.headers).filter(([k]) => !['host', 'connection', 'content-length', 'accept-encoding'].includes(k)));
      const r = await fetch(target, { method: req.method, headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : body, redirect: 'manual' });
      const type = r.headers.get('content-type') ?? 'application/octet-stream';
      const buf = Buffer.from(await r.arrayBuffer());
      const rec = { status: r.status, type };
      if (text(type)) rec.text = buf.toString('utf8').replaceAll(`${S3}/`, `${SELF}/__s3/`); else rec.b64 = buf.toString('base64');
      const list = (store[key] ??= []); const same = (a) => a && a.status === rec.status && a.text === rec.text && a.b64 === rec.b64;
      if (!same(list.at(-1))) list.push(rec);
      res.writeHead(rec.status, { ...cors(req), 'content-type': type }); res.end(rec.b64 ? buf : rec.text);
    } catch (e) { res.writeHead(502, cors(req)); res.end(String(e.message)); }
  });
}).listen(PORT, '127.0.0.1', () => console.log(`${mode}：${SELF}${mode === 'replay' ? `（${Object.keys(store).length} 種）` : ` → ${TO}`}`));
for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { if (mode === 'record') save(); process.exit(0); });
