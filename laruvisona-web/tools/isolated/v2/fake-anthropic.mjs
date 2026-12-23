#!/usr/bin/env node
/*
  偽物の Claude（Messages API の、ごく小さな見本）。手元の検証専用（2026-12-22）。本物の AI は呼ばない・費用は出ない。
    node tools/isolated/v2/fake-anthropic.mjs [--port 9840]
  HP サービスを LARUHP_V2_FAKE_ANTHROPIC=1 で起動すると（isolated-v2.sh api-start）、Claude の代わりに、ここを呼ぶ。
  ・翻訳（lib/translate-site.ts の頼み方）：番号ごとに「[en] 元の文」を返す
  ・例文の所をまとめて文章にする頼み（lib/draft-fill.ts）：書いてある内容から組み立てた答えを返す
  ・試しの口：POST /__test {"drop":"2","cut":1,"slow":1500,"fail":1}（番号を 1 つ抜く・途中で切る・遅くする・断る。それぞれ、その回数だけ）・GET /__test（呼ばれた回数）
  ・ほかの頼みには、決まった短い文を返す
*/
import http from 'node:http';
const i = process.argv.indexOf('--port');
const PORT = Number(i > 0 ? process.argv[i + 1] : 9840);
let calls = 0; let plan = {};
const read = (req) => new Promise((r) => { let s = ''; req.on('data', (d) => { s += d; }); req.on('end', () => r(s)); });
function draftFill(q) {
  const said = Object.entries(q.answers ?? {});
  const of = (re) => said.find(([k]) => re.test(k))?.[1] ?? '';
  const services = of(/お受けしていること/).split(/[。、\n]/).map((x) => x.trim()).filter(Boolean).map((x) => {
    const price = /[\d,，]+\s*円(?:から|〜)?/.exec(x)?.[0] ?? ''; const time = /[\d]+\s*分/.exec(x)?.[0] ?? '';
    const name = x.replace(price, '').replace(time, '').replace(/もしています$|をしています$|です$/, '').trim();
    return { name, description: time ? `${time}ほどかけて、ゆっくり進めます。` : '', price };
  }).filter((x) => x.name);
  const strong = of(/大切にしていること/) || 'お話を聞いてから始めます'; const flow = of(/流れ/) || '';
  const short = ['はじめての方も', '同じ人が担当', '話してから始める', 'ゆっくり、ていねいに', '毎日の動きから', '続けやすい時間']; let n = 0;
  const texts = Object.fromEntries((q.places ?? []).flatMap((p) => {
    if (/流れ/.test(p.section)) return flow ? [[p.id, `${flow.split('。')[n++ % Math.max(1, flow.split('。').filter(Boolean).length)]}。`]] : [];
    return [[p.id, p.max <= 20 ? short[n++ % short.length] : `${strong.split('。')[0]}。`]];
  }));
  const hours = of(/営業時間/); const place = of(/場所/);
  return {
    catch: q.want?.catch ? ['肩の重さを、動きから見直す', '毎日の姿勢から、整える', '話すことから、はじめる'] : [],
    texts, lists: Object.fromEntries((q.lists ?? []).map((l) => [l.id, l.kind === 'faq' ? (of(/よく聞かれる/) ? [{ q: 'お支払いの方法は？', a: `${of(/よく聞かれる/).split('。')[0]}。` }] : []) : services])),
    hours: hours ? { rows: [{ day: '月〜金', hours: '10:00〜19:00' }, { day: '土', hours: '10:00〜17:00' }, { day: '日・祝', hours: '休み' }], note: '' } : { rows: [], note: '' },
    address: /[^\s、。]*[都道府県市区町村].*\d/.exec(place)?.[0]?.split(/[。\n]/)[0] ?? '', phone: /0\d{1,4}-\d{1,4}-\d{3,4}/.exec(said.map(([, v]) => v).join(' '))?.[0] ?? '',
    missing: flow ? [] : ['申し込みから当日までの流れ'],
  };
}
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
  // お店のことを書くと、例文の所をまとめて文章にする（lib/draft-fill.ts）：書いてある内容から、決まった形で組み立てる
  if (/ホームページの文章を書く、日本語の編集者です/.test(typeof body.system === 'string' ? body.system : '')) text = JSON.stringify(draftFill(JSON.parse(prompt)));
  send(200, { id: `msg_${calls}`, type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: Math.ceil(prompt.length / 2), output_tokens: Math.ceil(text.length / 2) } });
}).listen(PORT, '127.0.0.1', () => console.log(`偽物の Claude：http://127.0.0.1:${PORT}`));
