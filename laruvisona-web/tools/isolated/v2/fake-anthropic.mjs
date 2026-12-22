#!/usr/bin/env node
/*
  偽物の Claude（Messages API の、ごく小さな見本）。手元の検証専用（2026-12-22）。本物の AI は呼ばない・費用は出ない。
    node tools/isolated/v2/fake-anthropic.mjs [--port 9840]
  HP サービスを LARUHP_V2_FAKE_ANTHROPIC=1 で起動すると（isolated-v2.sh api-start）、Claude の代わりに、ここを呼ぶ。
  ・翻訳（lib/translate-site.ts の頼み方）：番号ごとに「[en] 元の文」を返す
  ・試しの口：POST /__test {"drop":"2","cut":1,"slow":1500,"fail":1}（番号を 1 つ抜く・途中で切る・遅くする・断る。それぞれ、その回数だけ）・GET /__test（呼ばれた回数）
  ・ほかの頼みには、決まった短い文を返す
*/
import http from 'node:http';
const i = process.argv.indexOf('--port');
const PORT = Number(i > 0 ? process.argv[i + 1] : 9840);
let calls = 0; let plan = {};
const read = (req) => new Promise((r) => { let s = ''; req.on('data', (d) => { s += d; }); req.on('end', () => r(s)); });
http.createServer(async (req, res) => {
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  const raw = await read(req);
  if (req.url === '/__test') { if (req.method === 'POST') { plan = JSON.parse(raw || '{}'); calls = 0; } return send(200, { calls, plan }); }
  if (req.method === 'GET' && req.url.startsWith('/v1/models/')) return send(200, { type: 'model', id: req.url.slice('/v1/models/'.length), display_name: '見本' });
  if (req.method !== 'POST' || !req.url.startsWith('/v1/messages')) return send(404, { type: 'error', error: { type: 'not_found_error', message: 'not found' } });
  calls++;
  if (plan.slow) await new Promise((r) => setTimeout(r, plan.slow));
  if (plan.fail) return send(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } });
  const body = JSON.parse(raw);
  const prompt = body.messages.map((m) => (typeof m.content === 'string' ? m.content : m.content.map((c) => c.text ?? '').join(''))).join('\n');
  const mark = 'Source texts (JSON object):';
  let text = 'これは手元の確かめ用の、決まった答えです。';
  if (prompt.includes(mark)) {
    const lang = /translator specializing/.test(prompt) ? (/→(\S+) translator/.exec(prompt)?.[1] ?? 'x') : 'x';
    const src = JSON.parse(prompt.slice(prompt.lastIndexOf(mark) + mark.length));
    const out = Object.fromEntries(Object.entries(src).map(([k, v]) => [k, `[${lang}] ${v}`]));
    if (plan.drop) { delete out[plan.drop]; delete plan.drop; }
    text = JSON.stringify(out);
    if (plan.cut) { text = text.slice(0, Math.floor(text.length / 2)); plan.cut--; }
  }
  send(200, { id: `msg_${calls}`, type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: Math.ceil(prompt.length / 2), output_tokens: Math.ceil(text.length / 2) } });
}).listen(PORT, '127.0.0.1', () => console.log(`偽物の Claude：http://127.0.0.1:${PORT}`));
