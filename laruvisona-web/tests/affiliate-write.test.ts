import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsonIn, newNumbers, nextRequest, readStory, reviewAnswer, reviewIdeas, reviewNext, reviewWritten, writeRequest, type NextIn } from '../lib/affiliate/write';
import { siteQueries } from '../lib/search-console';

const S = { topic: '粉引きの鉢 15cm', used: '引っ越しのときに買って 3 年。週に 4 回くらい、うどんや丼に使っている', good: '重ねてしまえる。欠けたことがない', bad: '電子レンジに入れられない' };
const ABOUT = { site: 'ひとりの台所', theme: '一人分のうつわ' };

test('話を読む：いるものが無い・短すぎる・長すぎるときは、どの欄かを返す', () => {
  assert.equal((readStory({}) as { key: string }).key, 'topic');
  assert.equal((readStory({ topic: '鉢' }) as { key: string }).key, 'used');
  assert.equal((readStory({ topic: '鉢', used: '3 年' }) as { key: string }).key, 'used');
  assert.equal((readStory({ topic: 'あ'.repeat(81), used: S.used }) as { key: string }).key, 'topic');
  const ok = readStory({ ...S, extra: 'x', good: '' });
  assert.ok(ok.ok); assert.deepEqual(Object.keys((ok as { story: object }).story), ['topic', 'used', 'bad']);
  const req = writeRequest(S, { ...ABOUT, reader: '', categories: [] });
  assert.match(req, /粉引きの鉢 15cm/); assert.doesNotMatch(req, /どんな人に合う/, '書いていない欄は送らない');
});
test('記事：本人が書いていない数字・言い切りの入った文だけを外す。見出しは残す', () => {
  const raw = {
    titles: ['粉引きの鉢を、3 年使って分かったこと', '1 万人が選んだ鉢', '「鉢 15cm を使った話」'], category: 'うつわ', missing: ['いくらくらいで買いましたか', '<b>x</b>'],
    content: ['# 題', '引っ越しのときに買った鉢を、3 年使っています。週に 4 回くらい、うどんや丼に使います。', '## 重ねてしまえる', '重ねてしまえるので、棚が狭くても困りません。口コミでは 98% の人が満足しています。', '- 欠けたことがない\n- 絶対に割れない鉢です。必ず効果が出ます。', '## 評判', '売上は 5000 個です。', '## まとめ', '電子レンジに入れられないことだけは、先に知っておいてください。[買う](https://evil.example)'].join('\n\n'),
  };
  const w = reviewWritten(raw, S, ABOUT)!;
  assert.ok(w);
  assert.match(w.content, /3 年使っています/); assert.match(w.content, /週に 4 回くらい/);
  assert.doesNotMatch(w.content, /98|5000|必ず効果|evil|^# /m);
  assert.doesNotMatch(w.content, /## 評判/, '中身の無くなった見出しは残さない');
  assert.match(w.content, /^## 重ねてしまえる$/m); assert.match(w.content, /^- 欠けたことがない$/m); assert.match(w.content, /^## まとめ$/m);
  assert.deepEqual(w.titles, ['粉引きの鉢を、3 年使って分かったこと', '鉢 15cm を使った話']);
  assert.equal(w.category, 'うつわ'); assert.equal(w.missing[0], 'いくらくらいで買いましたか'); assert.ok(w.dropped >= 3);
  assert.equal(reviewWritten({ content: '短い' }, S, ABOUT), null); assert.equal(reviewWritten(null, S, ABOUT), null);
});
test('数字は、数と単位の組で照らす', () => {
  const src = '引っ越しのときに買って三年。週に 4 回、15 センチの鉢を 2,200 円で買った。十二か月つかった';
  for (const ok of ['3 年使いました', '三年使いました', '週 4 回', '15cm の鉢', '2200 円', '12 ヶ月']) assert.deepEqual(newNumbers(ok, src), [], ok);
  for (const ng of ['1 万人', '15 万円', '4 年', '5cm', '22 円', '3 か月', '98%']) assert.equal(newNumbers(ng, src).length, 1, ng);
});
test('テーマの案：体・お金の題は外す。形の違う答えでも落ちない', () => {
  const ideas = reviewIdeas(jsonIn('はい。{"ideas":[{"theme":"一人暮らしの 15 分ごはん","reader":"はじめての一人暮らし","why":"毎日作っているから","name":"「ひとりの台所」","posts":["a","b","c","d"]},{"theme":"飲むだけのダイエット","reader":"x","why":"y","name":"z","posts":[]},{"theme":"","posts":1},5]}'));
  assert.equal(ideas.length, 1); assert.equal(ideas[0].name, 'ひとりの台所'); assert.equal(ideas[0].posts.length, 3);
  assert.deepEqual(reviewIdeas(jsonIn('わかりません')), []); assert.deepEqual(reviewIdeas(null), []);
});
test('次の記事：理由は本当の数字からだけ。もうある題・番号の無いものを、でっちあげない', () => {
  const n: NextIn = { theme: '一人分のうつわ', reader: '', titles: ['一人分の鉢を、3 年使って分かったこと'], queries: [{ q: 'まな板 黒ずみ', impressions: 1240, clicks: 3 }], popular: [{ title: '一人分の鉢を、3 年使って分かったこと', views: 820 }], products: ['ひのきのまな板'] };
  assert.doesNotMatch(nextRequest(n), /1240|820/, 'AI には数字を渡さない');
  const r = reviewNext({ next: [{ title: 'まな板の黒ずみ、落とし方', kind: 'query', i: 0 }, { title: '一人分の鉢を 3 年使って分かったこと', kind: 'post', i: 0 }, { title: '15cm と 18cm を比べた', kind: 'post', i: 0 }, { title: 'まな板を立てる場所', kind: 'product', i: 0 }, { title: '箸置きは要るか', kind: 'query', i: 9 }, { title: '必ず稼げる台所', kind: 'theme' }] }, n);
  assert.deepEqual(r.map((x) => x.kind), ['query', 'post', 'product', 'theme']);
  assert.match(r[0].why, /「まな板 黒ずみ」.*1,240 回/); assert.match(r[1].why, /820 回/); assert.match(r[2].why, /ひのきのまな板/); assert.doesNotMatch(r[3].why, /\d/);
});
test('質問の答え：飾りの記号を取り、長すぎるものは切る', () => {
  assert.equal(reviewAnswer('## 答え\n**無料**です。'), '答え\n無料です。'); assert.ok(Array.from(reviewAnswer('あ'.repeat(2000))).length <= 700);
});
test('検索の言葉：つないだ所がこのドメインのときだけ読む', async () => {
  process.env.GOOGLE_CLIENT_ID = 'x'; process.env.GOOGLE_CLIENT_SECRET = 'y';
  const db = (prop: string) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { google_refresh_token: 'r', search_console_site_url: prop }, error: null }) }) }) }) });
  const calls: string[] = [];
  const f = (async (url: string) => { calls.push(String(url)); return new Response(JSON.stringify(String(url).includes('token') ? { access_token: 'a' } : { rows: [{ keys: ['まな板'], impressions: 9, clicks: 1 }, { keys: ['少ない'], impressions: 2, clicks: 0 }, { keys: ['鉢 一人'], impressions: 30.4, clicks: 2 }] }), { status: 200 }); }) as unknown as typeof fetch;
  assert.deepEqual(await siteQueries(db('sc-domain:other.example'), 'u', 'hitori.example', 20, f), []); assert.equal(calls.length, 0);
  assert.deepEqual(await siteQueries(db('https://www.hitori.example/'), 'u', '', 20, f), []);
  assert.deepEqual((await siteQueries(db('https://www.hitori.example/'), 'u', 'hitori.example', 20, f)).map((x) => x.q), ['鉢 一人', 'まな板']);
});
