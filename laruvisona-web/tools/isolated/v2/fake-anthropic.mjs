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
/* アフィリエイトの手伝い（lib/affiliate/write.ts）：もらった話から組み立てる。わざと、話に無い数字の文を 1 つ混ぜる（返す前に外れることを確かめるため） */
function affiliate(system, prompt) {
  const q = (() => { try { return JSON.parse(prompt); } catch { return {}; } })();
  if (/はじめてブログとアフィリエイトを始める人/.test(system)) return JSON.stringify({ ideas: [
    { theme: '一人暮らしの台所道具', reader: 'はじめて一人暮らしをする人', why: '6 年使ってきた道具の話が、そのまま記事になります', name: 'ひとりの台所', posts: ['一人分の鉢を、3 年使って分かったこと', '鉄のフライパンの、はじめの一週間', '毎朝の弁当を、15 分で作る順番'] },
    { theme: '鉄のフライパンの育て方', reader: '焦げつきに困っている人', why: '毎日使っているから、失敗した話も書けます', name: '鉄と油と、朝ごはん', posts: ['焦げたときに、したこと', '油をなじませる日', '目玉焼きが、すべる日まで'] },
    { theme: '15 分の弁当づくり', reader: '朝がいそがしい人', why: '毎朝作っているので、題材が無くなりません', name: '朝の 15 分', posts: ['詰める順番', '前の晩にすること', '続かなかった 1 か月'] }] });
  if (/体験を、読みやすいブログの記事に整える編集者/.test(system)) {
    const v = Object.values(q.story ?? {}), topic = v[0] ?? 'この道具', rest = v.slice(1).flatMap((t) => String(t).split(/(?<=。)|\n/)).map((t) => t.trim()).filter(Boolean).map((t) => (/[。！？]$/.test(t) ? t : `${t}。`));
    const half = Math.ceil(rest.length / 2);
    return JSON.stringify({ titles: [`${topic}を使って、分かったこと`, `${topic}の、よかった所と困った所`, `買う前に知りたかった、${topic}の話`], category: 'うつわ', content: `${topic}の話です。使ってきて分かったことを、そのまま書きます。\n\n## 毎日、どう使っているか\n\n${rest.slice(0, half).join('')}口コミでは、98% の人が満足しています。\n\n## 使って分かったこと\n\n${rest.slice(half).map((t) => `- ${t}`).join('\n') || '- 毎日使えています。'}\n\n## まとめ\n\n${topic}は、わたしの台所では、いちばん手がのびる道具になりました。気になった人の、選ぶ手がかりになればうれしいです。`, missing: ['いくらくらいで買いましたか', '買う前に、何と迷いましたか'] });
  }
  // まとめて話したこと：1 行を 1 つの話に。わざと、話に無い文を 1 つ混ぜる（ためる前に外れることを確かめるため）
  if (/話ごとに分ける係/.test(system)) return JSON.stringify({ stories: String(q.talk ?? '').split('\n').map((l) => l.trim()).filter(Boolean).map((l) => { const [topic, ...rest] = l.split(/[。、]/); return { topic, used: `${rest.filter(Boolean).join('。')}${rest.some(Boolean) ? '。' : ''}雑誌でも紹介された人気の品です。`, good: '', bad: '', who: '', more: '' }; }) });
  if (/次の記事を一緒に考える編集者/.test(system)) return JSON.stringify({ next: [...(q.query ?? []).slice(0, 2).map((x) => ({ title: `${x.q}の話`, kind: 'query', i: x.i })), ...(q.post ?? []).slice(0, 1).map((x) => ({ title: `${x.title}、その後の話`.slice(0, 32), kind: 'post', i: x.i })), ...(q.product ?? []).slice(0, 1).map((x) => ({ title: `${x.name}の、洗い方としまい方`, kind: 'product', i: x.i })), { title: '一枚目に買うなら、どれにするか', kind: 'theme' }] });
  if (/「アフィリエイト」の画面の案内係/.test(system)) return '独自ドメインは、自分だけのサイトの住所です（例：hitori-daidokoro.com）。広告の会社に登録するときに聞かれるので、先に買ってつないでおくと、あとが楽です。この画面の 4 番の「独自ドメインをつなぐ」から進めます。';
  return null;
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
  text = affiliate(typeof body.system === 'string' ? body.system : '', prompt) ?? text;
  send(200, { id: `msg_${calls}`, type: 'message', role: 'assistant', model: body.model, content: [{ type: 'text', text }], stop_reason: 'end_turn', stop_sequence: null, usage: { input_tokens: Math.ceil(prompt.length / 2), output_tokens: Math.ceil(text.length / 2) } });
}).listen(PORT, '127.0.0.1', () => console.log(`偽物の Claude：http://127.0.0.1:${PORT}`));
