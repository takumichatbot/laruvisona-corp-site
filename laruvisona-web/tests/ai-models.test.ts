import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { CLAUDE_BEFORE, CLAUDE_FAST, CLAUDE_WRITER, claudeParams, claudeText, createWithFallback } from '../lib/ai-claude.ts';
import { askGemini, GEMINI_IMAGE, GEMINI_IMAGE_BEFORE, GEMINI_TEXT, GEMINI_TEXT_BEFORE, makePicture } from '../lib/gemini.ts';
import { anthropicCostSen } from '../lib/hp-account/usage-budget.ts';
import { aiModels } from '../lib/ai-watch.ts';

const quiet = async <T>(fn: () => Promise<T>): Promise<{ value: T; said: string[] }> => {
  const said: string[] = [], real = console.error; console.error = (...a: unknown[]) => { said.push(a.map(String).join(' ')); };
  try { return { value: await fn(), said }; } finally { console.error = real; }
};
const msg = (text: string) => ({ content: [{ type: 'text', text }], stop_reason: 'end_turn' }) as never;
const P = { model: CLAUDE_FAST, max_tokens: 300, messages: [{ role: 'user' as const, content: 'x' }] };

test('Claude：速いモデルは考える時間を切る・初めの文を作るモデルは軽くする。書いてある指定は変えない', () => {
  assert.deepEqual(claudeParams(P).thinking, { type: 'disabled' });
  assert.deepEqual([claudeParams({ ...P, model: CLAUDE_WRITER }).output_config, claudeParams({ ...P, model: CLAUDE_WRITER }).thinking], [{ effort: 'low' }, undefined]);
  assert.deepEqual(claudeParams({ ...P, thinking: { type: 'adaptive' } } as never).thinking, { type: 'adaptive' });
  assert.deepEqual(claudeParams({ ...P, model: 'claude-haiku-4-5-20251001' }), { ...P, model: 'claude-haiku-4-5-20251001' });
});

test('Claude：新しいモデルを断られた（404・400）ときだけ、前のモデルで 1 回やり直す。混み合い・鍵の問題は、そのまま返す', async () => {
  const asked: Array<{ model: string; thinking?: unknown }> = [];
  const fail = (status: number) => async (p: { model: string }) => { asked.push(p); if (!p.model.startsWith('claude-haiku-4-5')) throw Object.assign(new Error('x'), { status }); return msg('ok'); };
  const r = await quiet(() => createWithFallback(fail(404) as never, P));
  assert.equal(claudeText(r.value), 'ok'); assert.deepEqual(asked.map((x) => x.model), [CLAUDE_FAST, CLAUDE_BEFORE[CLAUDE_FAST]]);
  assert.deepEqual(asked.map((x) => 'thinking' in x), [true, false], '前のモデルには、新しい決まりの項目を付けない'); assert.equal(r.said.length, 1);
  for (const status of [401, 429, 529]) await assert.rejects(createWithFallback(fail(status) as never, P));
});

test('Claude：文だけを読む（考えた分は飛ばす）。断られて空のときは空文字', () => {
  assert.equal(claudeText({ content: [{ type: 'thinking' }, { type: 'text', text: ' あ' }, { type: 'text', text: 'い ' }] }), 'あい');
  assert.equal(claudeText({ content: [] }), ''); assert.equal(claudeText(null), '');
});

test('AI の原価：Haiku 5.5 は 1/10。頼む文が 10 万トークンを超えたら高い方の値段', () => {
  assert.equal(anthropicCostSen(CLAUDE_FAST, { input_tokens: 10_000, output_tokens: 1_000 }), Math.ceil((10_000 * 0.1 + 1_000 * 0.5) / 1e6 * 165 * 100));
  assert.equal(anthropicCostSen(CLAUDE_FAST, { input_tokens: 90_000, cache_read_input_tokens: 20_000, output_tokens: 1_000 }), Math.ceil(((90_000 + 2_000) * 0.5 + 1_000 * 2.5) / 1e6 * 165 * 100));
  assert.equal(anthropicCostSen(CLAUDE_WRITER, { input_tokens: 1_000_000, output_tokens: 0 }), 2 * 165 * 100);
});

const JPG = Buffer.from('fake-jpeg').toString('base64');
const steps = { status: 'completed', steps: [{ type: 'user_input', content: [{ type: 'text', text: 'x' }] }, { type: 'thought' }, { type: 'model_output', content: [{ type: 'text', text: 'はい' }, { type: 'image', data: JPG, mime_type: 'image/jpeg' }] }] };
type Ask = { url: string; body: Record<string, unknown>; key: string | null };
const gem = (answer: (a: Ask, n: number) => { status: number; body: unknown }) => { const asked: Ask[] = []; const get = (async (url: string, init: { body: string; headers: Record<string, string> }) => {
  const a = { url: String(url), body: JSON.parse(init.body) as Record<string, unknown>, key: init.headers['x-goog-api-key'] ?? null }; asked.push(a); const r = answer(a, asked.length); return new Response(JSON.stringify(r.body), { status: r.status }); }) as unknown as typeof fetch; return { asked, get }; };

test('写真を作る：今のすすめの口で頼み、答えの写真を取り出す。Google に残さない・鍵は URL に入れない', async () => {
  const g = gem(() => ({ status: 200, body: steps }));
  const r = await makePicture('カフェ', '4:3', 'KEY', { get: g.get });
  assert.ok(r.ok && r.bytes.toString() === 'fake-jpeg' && r.mime === 'image/jpeg' && r.model === GEMINI_IMAGE);
  assert.equal(g.asked.length, 1); assert.equal(g.asked[0].url, 'https://generativelanguage.googleapis.com/v1beta/interactions'); assert.equal(g.asked[0].key, 'KEY');
  assert.deepEqual(g.asked[0].body, { model: GEMINI_IMAGE, input: [{ type: 'text', text: 'カフェ' }], response_format: { type: 'image', mime_type: 'image/jpeg', aspect_ratio: '4:3', image_size: '1K' }, store: false });
});

test('写真を作る：呼び方・モデルが使えなければ次で試す。断られた・混み合っているは、そのまま伝える', async () => {
  const viaContent = { candidates: [{ content: { parts: [{ text: 'x' }, { inlineData: { data: JPG, mimeType: 'image/png' } }] } }] };
  const second = gem((a) => (a.url.endsWith(':generateContent') ? { status: 200, body: viaContent } : { status: 400, body: { error: { code: 'invalid_request', message: 'unsupported' } } }));
  const r2 = await quiet(() => makePicture('x', '16:9', 'K', { get: second.get })); assert.ok(r2.value.ok && r2.value.mime === 'image/png'); assert.equal(second.asked.length, 2);
  const third = gem((a) => (JSON.stringify(a.body).includes(GEMINI_IMAGE_BEFORE) ? { status: 200, body: steps } : { status: 404, body: { error: { message: 'not found' } } }));
  const r3 = await quiet(() => makePicture('x', '16:9', 'K', { get: third.get })); assert.ok(r3.value.ok && r3.value.model === GEMINI_IMAGE_BEFORE);
  const no = gem(() => ({ status: 400, body: { error: { code: 'image_safety', message: 'blocked' } } })); assert.deepEqual(await makePicture('x', '16:9', 'K', { get: no.get }), { ok: false, reason: 'refused', status: 400 }); assert.equal(no.asked.length, 1);
  const busy = gem(() => ({ status: 429, body: {} })); assert.deepEqual(await makePicture('x', '16:9', 'K', { get: busy.get }), { ok: false, reason: 'busy', status: 429 });
  const key = gem(() => ({ status: 403, body: { error: { message: 'key' } } })); assert.equal(((await quiet(() => makePicture('x', '16:9', 'K', { get: key.get }))).value as { reason: string }).reason, 'failed'); assert.equal(key.asked.length, 1, '鍵の問題では、ほかを試さない');
});

test('読み取り：考えた分は入れない。指定を受けない・モデルが無いときは、順に試す', async () => {
  const text = (t: string) => ({ candidates: [{ content: { parts: [{ text: '考え', thought: true }, { text: t }] } }] });
  const a = gem(() => ({ status: 200, body: text('{"a":1}') })); assert.equal(await askGemini('x', 'K', { get: a.get }), '{"a":1}'); assert.ok(a.asked[0].url.includes(GEMINI_TEXT));
  const b = gem((x) => (x.url.includes(GEMINI_TEXT_BEFORE) ? { status: 200, body: text('前の') } : { status: 404, body: {} })); assert.equal((await quiet(() => askGemini('x', 'K', { get: b.get }))).value, '前の'); assert.equal(b.asked.length, 3);
  await assert.rejects(askGemini('x', 'K', { get: gem(() => ({ status: 503, body: {} })).get }), /gemini_text_503/);
});

test('終わったモデルの名前を、お客さまの機能で使っていない（名前は lib/ai-claude.ts・lib/gemini.ts だけに書く）', () => {
  const root = new URL('../', import.meta.url); const bad: string[] = [];
  const walk = (d: string) => { for (const e of fs.readdirSync(new URL(d, root), { withFileTypes: true })) { const p = `${d}/${e.name}`; if (e.isDirectory()) { if (!/bridge|node_modules/.test(p)) walk(p); } else if (/\.tsx?$/.test(e.name) && !/^lib\/(ai-claude|gemini|hp-account\/usage-budget|veo)\.ts$/.test(p)) {
    const src = fs.readFileSync(new URL(p, root), 'utf8'); if (/['"`/](?:claude-(?:haiku|sonnet|opus)-|gemini-\d|imagen-\d|veo-\d)/.test(src)) bad.push(p); } } };
  walk('app/api'); walk('lib'); assert.deepEqual(bad, []);
});

test('AI のモデルの見張り：名前を引くだけで、ある・無い・分からないを分ける。鍵は URL に入れない', async () => {
  const seen: string[] = [];
  const get = (async (url: string) => { seen.push(url); return new Response('{}', { status: url.includes(GEMINI_IMAGE) ? 404 : url.includes(CLAUDE_WRITER) ? 401 : 200 }); }) as unknown as typeof fetch;
  assert.deepEqual(await aiModels({ ANTHROPIC_API_KEY: 'SECRET-A', GEMINI_API_KEY: 'SECRET-G' } as unknown as NodeJS.ProcessEnv, get), { [CLAUDE_FAST]: 'ok', [CLAUDE_WRITER]: 'unknown', [GEMINI_TEXT]: 'ok', [GEMINI_IMAGE]: 'gone' });
  assert.ok(seen.length === 4 && seen.every((u) => !u.includes('SECRET')));
  assert.deepEqual(Object.values(await aiModels({} as NodeJS.ProcessEnv, get)), ['off', 'off', 'off', 'off']);
});
