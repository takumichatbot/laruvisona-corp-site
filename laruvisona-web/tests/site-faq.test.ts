// 「よくある質問」を LARUbot の Q&A から出す：1 か所を直せば、チャット・電話・サイトの答えがそろう（larubot の「Web の返事 22」の 6 章）。2026-12-28
import { test, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { Block, Page } from '../types/laruHP';
import { exportToHTML } from '../lib/html-export';
import { hpRegistry } from '../lib/app-screens/hp/index';
import type { Env } from '../lib/app-screens/registry';
import { fillPlan } from '../lib/draft-fill';
import { checkPublishReadiness } from '../lib/publish-readiness';
import { faqNote, faqPickWeb, fillFaq, hasFaqBox, previewFaq, readFaq } from '../lib/site-faq';
import { forgetFaq, siteFaq } from '../lib/site-faq-read';
import { BLOCK_DEFS, fieldShown, fieldValue } from '../lib/studio-schema';

const faq = (data: Record<string, unknown> = {}): Block => ({ id: 'f1', type: 'faq', data: { heading: 'よくある質問', items: [{ q: '前に書いた質問', a: '前の答え' }], ...data } }) as Block;
const page = (blocks: Block[]): Page[] => [{ id: 'p', name: 'トップ', path: '/', seo: { title: '', description: '', keywords: '', ogImage: '' }, blocks } as unknown as Page];
const out = (b: Block) => exportToHTML(page([b, { id: 't', type: 'paragraph', data: { text: '次の節' } } as Block]), { title: 'x', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' } as never, {} as never, '店', { name: '店', industry: '', siteId: 's', slug: 's' } as never);
const QA = [{ q: '駐車場は <3 台> ありますか？', a: 'はい。\n店の前に 3 台あります。' }];
beforeEach(() => forgetFaq());

test('公開した HTML：LARUbot から出す節には、置き場だけが入る（下に残してある質問は出さない）。前からの節は、そのまま', () => {
  const laru = out(faq({ source: 'laru' })); assert.ok(hasFaqBox(laru)); assert.ok(!laru.includes('前に書いた質問')); assert.match(laru, /よくある質問/);
  for (const b of [faq(), faq({ source: 'own' })]) { const h = out(b); assert.ok(!hasFaqBox(h)); assert.match(h, /<summary class="lhp-faq-q">Q\. 前に書いた質問<\/summary>\s*<div class="lhp-faq-a">A\. 前の答え<\/div>/); }
});
test('配信のとき：いまの質問と答えを、文字のまま書き込む（同じ見た目）。出すものが無ければ、節ごと出さない。ほかの節は変えない', () => {
  const laru = out(faq({ source: 'laru' })), full = fillFaq(laru, QA); assert.match(full, /<section[^>]*data-lhp-block="f1"[^>]*data-lhp-faqs>/, '節の印は残る'); assert.match(full, /Q\. 駐車場は &lt;3 台&gt; ありますか？/); assert.match(full, /A\. はい。\n店の前に 3 台あります。/); assert.ok(!full.includes('ここに、LARUbot の'));
  const none = fillFaq(laru, []); assert.ok(!none.includes('data-lhp-faqs') && !none.includes('よくある質問</h')); assert.match(none, /次の節/); assert.equal(fillFaq(out(faq()), QA), out(faq())); assert.equal(previewFaq(laru, []), laru, 'プレビューでは、説明の文のまま'); assert.notEqual(previewFaq(laru, QA), laru);
});
test('larubot の答えを読む：片方が空のもの・形のちがうものは出さない。50 まで', () => {
  assert.deepEqual(readFaq({ title: 'よくある質問', items: [{ q: ' 質問\n1 ', a: '答え\r\n\r\n\r\n\r\n2 行目' }, { q: 'x', a: '' }, null, { q: 5, a: 'y' }] }), [{ q: '質問 1', a: '答え\n\n2 行目' }]); assert.equal(readFaq({ code: 'off' }), null); assert.equal(readFaq({ items: Array.from({ length: 80 }, (_x, i) => ({ q: `q${i}`, a: 'a' })) })!.length, 50);
});
test('読みに行く：10 分おぼえる。過ぎたら、前の分を出しながら裏で読み直す。落ちているあいだも、前の分を出す。404 は「出すものが無い」', async () => {
  let answer: () => Response = () => Response.json({ items: QA }), n = 0; const urls: string[] = [], fetchImpl = (async (u: string) => { n++; urls.push(u); return answer(); }) as unknown as typeof fetch, t = 1_000_000, at = (ms: number, fresh = false) => siteFaq('cmp:1', { fetchImpl, now: () => t + ms, fresh });
  assert.deepEqual(await at(0), { state: 'ok', items: QA }); assert.deepEqual(urls, ['https://larubot.tokyo/embed/faq/cmp%3A1.json']); await at(599_000); assert.equal(n, 1);
  answer = () => Response.json({ items: [{ q: '新しい', a: '答え' }] }); assert.deepEqual((await at(601_000)).items, QA, '待たせない'); await new Promise((r) => setTimeout(r, 5)); assert.equal(n, 2); assert.equal((await at(602_000)).items[0].q, '新しい');
  answer = () => new Response('x', { status: 503 }); await at(1_300_000); await new Promise((r) => setTimeout(r, 5)); assert.deepEqual(await at(1_301_000), { state: 'down', items: [{ q: '新しい', a: '答え' }] });
  answer = () => Response.json({ code: 'off' }, { status: 404 }); assert.deepEqual(await at(1_302_000, true), { state: 'off', items: [] }, '編集の画面は、いまの様子を読む'); assert.deepEqual(await siteFaq(null, { fetchImpl }), { state: 'off', items: [] }); assert.deepEqual(await siteFaq('../x', { fetchImpl }), { state: 'off', items: [] });
});
test('編集の画面：出どころを選ぶ。LARUbot を選ぶと、下の質問の欄は出ない。案内の文と、選ぶ画面', () => {
  const [source, items] = ['source', 'items'].map((k) => BLOCK_DEFS.faq.fields.find((f) => f.key === k)!); assert.deepEqual(source.options?.map((o) => o.value), ['own', 'laru']); assert.equal(fieldValue(faq(), source), 'own');
  assert.equal(fieldShown(items, {}), true); assert.equal(fieldShown(items, { source: 'own' }), true); assert.equal(fieldShown(items, { source: 'laru' }), false);
  assert.match(faqNote({ state: 'ok', items: QA }).text, /いま、1 件の質問を出しています/); assert.equal(faqNote({ state: 'off', items: [] }).tone, 'warn'); assert.match(faqNote(null).text, /読めませんでした/); assert.equal(faqPickWeb('cmp-9'), 'https://larubot.tokyo/qa/site?laru_co=cmp-9');
});
test('公開の準備・AI の下書き：サイトに出ていない質問の例文は、数えない', () => {
  const sample = { items: [{ q: '質問', a: '答え' }] }, ready = (b: Block) => checkPublishReadiness({ name: '店', pages: page([b]), notifyEmail: 'a@example.com', ownerEmail: null, booking: null }).find((x) => x.id === 'placeholder')!.ok;
  assert.equal(ready(faq({ ...sample, source: 'laru' })), true); const own = ready(faq(sample)); if (!own) assert.ok(fillPlan(page([faq(sample)])).lists.length > 0); assert.equal(fillPlan(page([faq({ ...sample, source: 'laru' })])).lists.length, 0);
});
test('アプリの編集の画面：いまの様子と「出す質問を選ぶ」。公開のページ・持ち出しにも、つながっている', async () => {
  const SITE = '11111111-1111-4111-8111-111111111111', b = faq({ source: 'laru' }), asked: string[] = [];
  const e = { api: async (_m: string, p: string) => { asked.push(p); if (p.endsWith('/faq')) return { status: 200, ok: true, data: { state: 'ok', items: QA } }; if (p.startsWith(`/api/sites/${SITE}`)) return { status: 200, ok: true, data: { site: { id: SITE, name: '店', slug: 's', published: true, settings_json: {}, blocks_json: { v: 2, pages: page([b]) } }, content_version: 'v' } }; return { status: 404, ok: false, data: {} }; }, ctx: { mode: 'larubot', user: { id: 'u' }, scope: { mode: 'larubot', userId: 'u', cid: 'c', perm: 'admin' } }, params: { site: SITE, page: 'p', block: 'f1' }, now: new Date('2026-12-28T00:00:00Z'), ver: 7 } as unknown as Env;
  const sc = await hpRegistry.screen('hp.edit.block', e), note = sc.blocks.find((x) => x.type === 'note' && /質問を出しています/.test(x.text)) as { action?: { open?: unknown } }; assert.deepEqual(note?.action?.open, { laru: { service: 'chat', screen: 'bot.qa.site' } }, 'アプリの画面で開く'); const old = (await hpRegistry.screen('hp.edit.block', { ...e, ver: 3 } as Env)).blocks.find((x) => x.type === 'note' && /質問を出しています/.test(x.text)) as { action?: { open?: unknown } }; assert.deepEqual(old?.action?.open, { url: 'https://larubot.tokyo/qa/site' }, '前の版のアプリは、Web の画面'); assert.ok(asked.includes(`/api/sites/${SITE}/faq`));
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'); assert.match(src('app/hp/[slug]/page.tsx'), /fillFaq\(formed, translation \? \[\] : /); assert.match(src('app/api/sites/[id]/export-html/route.ts'), /fillFaq\(html, /); assert.ok(!/健康保険証/.test(src('lib/templates.ts')));
});
