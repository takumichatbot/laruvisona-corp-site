import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyTranslationToHtml, htmlTexts, normText, translateOne } from '../lib/translate-apply';
import { chunkTexts, collectTexts, planTranslation, readTranslations, translatePrompt, translateTexts, TRANSLATE_LIMITS } from '../lib/translate-site';
import { exportToHTML } from '../lib/html-export';

// 多言語翻訳（2026-12-22 に作り直した分）：集め方・分け方・番号での受け取り・公開ページへの当て方
const site = {
  name: '山田歯科', seo_json: { title: '山田歯科｜駅前の歯医者', description: '痛みの少ない治療を心がけています。' },
  blocks_json: { v: 2, pages: [{ id: 'p', name: 'トップ', path: '/', blocks: [
    { id: 'h', type: 'hero', data: { heading: '朝、鏡の前で\nうまくいく髪を。', subheading: 'ご予約はお早めに', bgColor: '#ffffff', ctaLink: 'https://example.com/' } },
    { id: 't', type: 'text', data: { text: '〒000-0000\n東京都千代田区 1-2-3' } },
  ] }] },
};
/** 番号を読んで、[en] を付けて返す見本の AI */
const fakeAi = (edit: (o: Record<string, string>, call: number) => unknown = (o) => o) => {
  const calls: Array<Record<string, string>> = [];
  const ask = async (prompt: string) => {
    const asked = JSON.parse(prompt.slice(prompt.lastIndexOf('Source texts (JSON object):') + 'Source texts (JSON object):'.length)) as Record<string, string>;
    calls.push(asked);
    const out = edit(Object.fromEntries(Object.entries(asked).map(([k, v]) => [k, `[en] ${v}`])), calls.length);
    return typeof out === 'string' ? out : `Here you are:\n${JSON.stringify(out)}\n`;
  };
  return { ask, calls };
};
const later = () => ({ until: Date.now() + 60_000 });

test('集める：公開中のページに出ている文（部品の文も）と、編集中のブロックの文。同じ文は 1 つ・色や URL は入れない', () => {
  const html = '<h1>朝、鏡の前で<br>うまくいく髪を。</h1><label>お名前</label><label>保険証の番号</label><p>TEL 03-0000-0000</p><button>送信する</button><button>診察をたのむ</button><script>var a="スクリプト"</script>';
  const texts = collectTexts({ ...site, published_html: html });
  assert.deepEqual(texts.slice(0, 3), ['山田歯科', '山田歯科｜駅前の歯医者', '痛みの少ない治療を心がけています。']);
  assert.ok(texts.includes('保険証の番号') && texts.includes('診察をたのむ'), '自分で決めた欄の文が無いと、外国語のページで問い合わせができない');
  assert.ok(!texts.includes('お名前') && !texts.includes('送信する'), '部品の決まった言葉は、訳が決まっているので送らない（lib/site-words.ts。ページには、その訳で出る）');
  assert.equal(texts.filter((t) => normText(t) === '朝、鏡の前で うまくいく髪を。').length, 1, '改行の形が違うだけの同じ文は、1 つにまとめる');
  assert.ok(texts.includes('〒000-0000\n東京都千代田区 1-2-3'), '改行は残して送る');
  assert.ok(!texts.some((t) => /#ffffff|https:|スクリプト|TEL/.test(t)), texts.join(' / '));
  assert.ok(collectTexts({ name: 'x', blocks_json: Array.from({ length: 900 }, (_, i) => ({ data: { text: `文章その${i}` } })) }).length <= TRANSLATE_LIMITS.count);
});

test('分ける：40 個・1600 字まで。長い 1 つは、それだけで 1 回', () => {
  const parts = chunkTexts([...Array.from({ length: 90 }, (_, i) => `文${i}`), 'あ'.repeat(1900), 'い']);
  assert.deepEqual(parts.map((x) => x.length), [40, 40, 10, 1, 1]);
  assert.match(translatePrompt(['「引用」と"記号"'], 'English'), /\{"1":"「引用」と\\"記号\\""\}/);
});

test('受け取る：番号で当てるので、AI が 1 つ抜かしても、ほかの文がずれない', () => {
  assert.deepEqual(readTranslations('```json\n{"1":"A","3":"C"}\n```', 3), ['A', null, 'C']);
  assert.deepEqual(readTranslations('{"1":"A","2":"B', 2), [null, null], '途中で切れた答えは使わない');
  assert.deepEqual(readTranslations('["A","B"]', 2), [null, null]);
});

test('訳す：抜けた番号だけを、もう一度頼む。別の文の訳は入らない', async () => {
  const ai = fakeAi((o, call) => { if (call === 1) delete o['2']; return o; });
  const r = await translateTexts(['一', '二', '三'], 'English', ai.ask, later());
  assert.deepEqual(r, { map: { 一: '[en] 一', 二: '[en] 二', 三: '[en] 三' }, rest: 0 });
  assert.deepEqual(ai.calls.map((c) => Object.values(c)), [['一', '二', '三'], ['二']]);
});

test('訳す：答えが途中で切れたら、半分ずつに分けて頼む', async () => {
  const ai = fakeAi((o, call) => (call === 1 ? '{"1":"[en] 一","2":"[en' : o));
  const r = await translateTexts(['一', '二', '三', '四'], 'English', ai.ask, later());
  assert.equal(r.rest, 0);
  assert.deepEqual(ai.calls.slice(1).map((c) => Object.values(c)), [['一', '二'], ['三', '四']]);
});

test('訳す：時間に間に合わなかった分は「残り」。1 つも訳せず、AI に断られたときは、誤りとして返す', async () => {
  let now = 0;
  const ai = fakeAi((o) => { now += 100; return o; });
  const texts = Array.from({ length: 200 }, (_, i) => `文章${i}`);
  const r = await translateTexts(texts, 'English', ai.ask, { until: 150, parallel: 1, now: () => now });
  assert.equal(Object.keys(r.map).length, 80); assert.equal(r.rest, 120);
  await assert.rejects(translateTexts(['一'], 'English', async () => { throw new Error('overloaded'); }, later()), /overloaded/);
});

test('もう一度押したとき：前の訳（v2）に無い文だけを訳す。全部そろっていれば、全部を訳し直す。前の作りの対応表は使わない', () => {
  const texts = ['一', '二\n三'];
  assert.deepEqual(planTranslation(texts, { v: 2, map: { 一: 'One', 消えた文: 'Gone' } }), { todo: ['二\n三'], kept: { 一: 'One' } });
  assert.deepEqual(planTranslation(texts, { v: 2, map: { 一: 'One', '二 三': 'Two three' } }), { todo: texts, kept: {} });
  assert.deepEqual(planTranslation(texts, { map: { 一: 'ずれた訳' } }), { todo: texts, kept: {} });
  assert.deepEqual(planTranslation(texts, null), { todo: texts, kept: {} });
});

test('公開ページに当てる：改行のある見出し（<br>）・複数行の文・部品の文も、訳に替わる', () => {
  const map = { '朝、鏡の前で うまくいく髪を。': 'Hair that works,\nevery morning.', '〒000-0000 東京都千代田区 1-2-3': '1-2-3 Chiyoda,\nTokyo 000-0000', 送信する: 'Send' };
  assert.equal(applyTranslationToHtml('<h1 class="x">朝、鏡の前で<br>うまくいく髪を。</h1>', map), '<h1 class="x">Hair that works,<br>every morning.</h1>');
  assert.equal(applyTranslationToHtml('<p>〒000-0000\n東京都千代田区 1-2-3</p>', map), '<p>1-2-3 Chiyoda,\nTokyo 000-0000</p>');
  assert.equal(applyTranslationToHtml('<button> 送信する </button>', map), '<button> Send </button>');
  // <br> で分かれた文の、行ごとの訳しか無い（前の作りの対応表）ときは、行ごとに当てる
  assert.equal(applyTranslationToHtml('<p>一行目<br/>二行目</p>', { 一行目: 'First' }), '<p>First<br/>二行目</p>');
  assert.equal(translateOne(map, '送信する'), 'Send'); assert.equal(translateOne(map, 'ない文'), null); assert.equal(translateOne(null, 'x'), null);
});

test('通し：書き出した本物の HTML から集めた文は、ひとつ残らず、そのページに当たる', async () => {
  const html = exportToHTML(site.blocks_json.pages as never, { title: '山田歯科', description: '' } as never, {} as never, '山田歯科');
  const texts = collectTexts({ published_html: html });
  assert.ok(texts.some((t) => t === '朝、鏡の前で\nうまくいく髪を。'), texts.join(' / '));
  const { map, rest } = await translateTexts(texts, 'English', fakeAi().ask, later());
  assert.equal(rest, 0);
  const left = htmlTexts(applyTranslationToHtml(html, map)).filter((t) => /[ぁ-んァ-ヶ一-龠]/.test(t) && !t.startsWith('[en]'));
  assert.deepEqual(left, []);
});
