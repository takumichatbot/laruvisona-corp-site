import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api.ts';
import type { Env, OpEnv } from '../lib/app-screens/registry.ts';
import { AppFail, type Block, type Field, type Screen } from '../lib/app-screens/wire.ts';
import { hpRegistry } from '../lib/app-screens/hp/index.ts';
import { editorInternals, editorModule } from '../lib/app-screens/hp/editor.ts';
import { DESIGN_PRESETS } from '../lib/site-design.ts';
import { STUDIO_PALETTES } from '../lib/studio-palettes.ts';
import type { HpContext } from '../lib/hp-account/context.ts';

// アプリの「ページとデザイン」（lib/app-screens/hp/editor.ts）。2026-12-17
// Web の制作スタジオと同じ項目（BLOCK_DEFS）で、ページ・節・デザイン・AI の文案をアプリから直す

const SITE = '11111111-1111-4111-8111-111111111111';
const NOW = new Date('2026-12-17T03:00:00Z');
type Call = { method: string; path: string; body?: unknown };
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const no = (status: number, data: unknown = {}): ApiResult => ({ status, ok: false, data });
function fakeDb() {
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { plan: 'hp-bot-seo', subscription_status: 'active' }, error: null }) };
  return { from: () => q };
}
const ctxOf = (perm: 'admin' | 'member' | 'readonly'): HpContext => ({
  mode: 'larubot', user: { id: 'u1', email: 'owner@example.com' },
  scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm },
  db: fakeDb() as never, service: () => fakeDb() as never,
});

const faq = { id: 'b-faq', type: 'faq', data: { heading: 'よくある質問', items: [{ q: '駐車場は？', a: 'あります', extra: 'keep' }, { q: '予約は？', a: '電話で' }] } };
const gallery = { id: 'b-gal', type: 'gallery', data: { heading: '写真', images: ['https://img.example/a.webp', '/uploads/b.jpg'], columns: '2' } };
const hero = { id: 'b-hero', type: 'hero', data: { heading: 'ようこそ', subheading: '', ctaText: 'お問い合わせ', ctaLink: '#contact', bgColor: '#ffffff', textColor: '#111111', secret: 'x' } };
const v1Site = { id: SITE, name: 'さくら珈琲店', slug: 'sakura', published: true, blocks_json: [hero, faq, gallery], settings_json: {}, seo_json: {} };

function envOf(perm: 'admin' | 'member' | 'readonly', site: Record<string, unknown>, params: Record<string, string>, answer: (c: Call) => ApiResult | undefined = () => undefined) {
  const calls: Call[] = [];
  let current = structuredClone(site);
  let version = 1;
  const api: InternalApi = async (method, path, body) => {
    const c = { method, path, body };
    calls.push(c);
    const a = answer(c);
    if (a) return a;
    if (method === 'GET' && path === `/api/sites/${SITE}`) return ok({ site: current, content_version: `v-${version}` });
    if (method === 'PUT' && path === `/api/sites/${SITE}`) {
      // 保存したら、次に読むときは保存した中身（本物の API と同じ）
      const b = body as { blocks_json?: unknown; settings_json_patch?: Record<string, unknown> };
      current = { ...current, ...(b.blocks_json !== undefined ? { blocks_json: b.blocks_json } : {}), ...(b.settings_json_patch ? { settings_json: { ...(current.settings_json as object), ...b.settings_json_patch } } : {}) };
      version++;
      return ok({ site: current, content_version: `v-${version}` });
    }
    if (method === 'GET' && path === '/api/ai/section-proposal') return ok({ available: true });
    return no(404, { error: 'Not found' });
  };
  const env: Env = { api, ctx: ctxOf(perm), params: { site: SITE, ...params }, now: NOW, ver: 2 };
  return { env, calls };
}
const op = (env: Env, values: Record<string, unknown> = {}, body: Record<string, unknown> = {}): OpEnv => ({ ...env, values, ids: [], body });
const run = (name: string, env: OpEnv) => hpRegistry.run(name, editorModule.ops![name].method, env);
const screen = (name: string, env: Env) => hpRegistry.screen(name, env);
const putBody = (calls: Call[]) => calls.find((c) => c.method === 'PUT')?.body as { blocks_json?: { v: number; pages: Array<{ id: string; name: string; path: string; blocks: Array<{ id: string; type: string; data: Record<string, unknown> }> }> }; expected_version?: string; settings_json_patch?: Record<string, unknown> };
const fieldOf = (sc: Screen, key: string) => (sc.blocks.find((b) => b.type === 'form') as Extract<Block, { type: 'form' }> | undefined)?.fields.find((f) => f.key === key);
const failOf = async (p: Promise<unknown>): Promise<AppFail> => { try { await p; } catch (e) { assert.ok(e instanceof AppFail, String(e)); return e; } throw new Error('断られなかった'); };

test('ページの一覧：1 ページの古い形は「トップページ」1 枚。ページを足すと v2 の形で、読んだ版を付けて保存する', async () => {
  const { env } = envOf('admin', v1Site, {});
  const sc = await screen('hp.edit', env);
  const pages = sc.blocks.find((b) => b.type === 'list' && b.id === 'pages') as Extract<Block, { type: 'list' }>;
  assert.deepEqual(pages.items.map((r) => [r.id, r.title, r.sub]), [['page-main', 'トップページ', '/・節 3']]);
  assert.equal(pages.add?.label, 'ページを足す');
  const { env: e2, calls } = envOf('admin', v1Site, {});
  const r = await run('edit.page.add', op(e2, { name: 'メニュー', path: 'Menu' }));
  assert.match(String(r.message), /「メニュー」を足しました。公開中のサイトへ反映するには/);
  const b = putBody(calls);
  assert.equal(b.expected_version, 'v-1');
  assert.equal(b.blocks_json?.v, 2);
  assert.deepEqual(b.blocks_json?.pages.map((p) => [p.name, p.path, p.blocks.length]), [['トップページ', '/', 3], ['メニュー', '/menu', 1]]);
  assert.equal(b.blocks_json?.pages[1].blocks[0].type, 'heading');
  // 同じ URL・形の違う URL は、項目ごとに断る
  const v2 = { ...v1Site, blocks_json: b.blocks_json };
  assert.equal((await failOf(run('edit.page.add', op(envOf('admin', v2, {}).env, { name: '2', path: 'menu' })))).extra.fields?.path, 'この URL のページは、もうあります。');
  assert.equal((await failOf(run('edit.page.add', op(envOf('admin', v2, {}).env, { name: '2', path: 'メニュー' })))).extra.fields?.path, '英数字とハイフンで入れてください（例：menu）。');
});

test('節の画面：スタジオの表の項目を、アプリの項目にする（文章・色・写真・選ぶもの・繰り返し・文字の並び）', async () => {
  const { env } = envOf('admin', v1Site, { page: 'page-main', block: 'b-hero' });
  const sc = await screen('hp.edit.block', env);
  assert.equal(sc.title, '最初の画面');
  const t = fieldOf(sc, 'heading') as Extract<Field, { type: 'textarea' }>;
  assert.deepEqual([t.type, t.value], ['textarea', 'ようこそ']);
  assert.equal((fieldOf(sc, 'bgColor') as Extract<Field, { type: 'color' }>).value, '#ffffff');
  const actions = (sc.blocks.find((b) => b.type === 'buttons') as Extract<Block, { type: 'buttons' }>).items.map((a) => a.label);
  assert.deepEqual(actions, ['AI に文章の案を出してもらう', 'B 案を作る（A/Bテスト）', '下へ', '複製する', 'この節を消す']);
  const f = await screen('hp.edit.block', envOf('admin', v1Site, { page: 'page-main', block: 'b-faq' }).env);
  const items = fieldOf(f, 'items') as Extract<Field, { type: 'repeat' }>;
  assert.equal(items.type, 'repeat');
  assert.deepEqual(items.value, [{ id: 'i0', q: '駐車場は？', a: 'あります' }, { id: 'i1', q: '予約は？', a: '電話で' }]);
  const g = await screen('hp.edit.block', envOf('admin', v1Site, { page: 'page-main', block: 'b-gal' }).env);
  const images = fieldOf(g, 'images') as Extract<Field, { type: 'repeat' }>;
  assert.deepEqual([images.fields[0].type, images.value], ['image', [{ id: 'i0', value: 'https://img.example/a.webp' }, { id: 'i1', value: '/uploads/b.jpg' }]]);
  // 閲覧のみ：項目は読むだけ・押せるものは出さない
  const ro = await screen('hp.edit.block', envOf('readonly', v1Site, { page: 'page-main', block: 'b-hero' }).env);
  assert.equal(fieldOf(ro, 'heading')?.readonly, true);
  assert.ok(!ro.blocks.some((b) => b.type === 'buttons'));
  assert.ok(!(ro.blocks.find((b) => b.type === 'form') as Extract<Block, { type: 'form' }>).submit);
});

test('節の保存：表にある項目だけを直す（ほかの中身・繰り返しの 1 件の中の知らない項目は残す）。並べ替え・足した行・写真の形', async () => {
  const { env, calls } = envOf('member', v1Site, { page: 'page-main', block: 'b-faq' });
  await run('edit.block.save', op(env, { heading: 'ご質問', items: [{ id: 'i1', q: '予約は？', a: 'アプリから' }, { id: 'i0', q: '駐車場は？', a: '2台' }, { q: '新しい', a: '答え' }] }));
  const saved = putBody(calls).blocks_json!.pages[0].blocks.find((b) => b.id === 'b-faq')!;
  assert.deepEqual(saved.data, { heading: 'ご質問', items: [{ q: '予約は？', a: 'アプリから' }, { q: '駐車場は？', a: '2台', extra: 'keep' }, { q: '新しい', a: '答え' }] });
  const { env: e2, calls: c2 } = envOf('admin', v1Site, { page: 'page-main', block: 'b-gal' });
  await run('edit.block.save', op(e2, { images: [{ id: 'i1', value: '/uploads/b.jpg' }, { value: 'https://img.example/new.webp' }, { value: '' }] }));
  assert.deepEqual(putBody(c2).blocks_json!.pages[0].blocks.find((b) => b.id === 'b-gal')!.data.images, ['/uploads/b.jpg', 'https://img.example/new.webp']);
  const bad = await failOf(run('edit.block.save', op(envOf('admin', v1Site, { page: 'page-main', block: 'b-gal' }).env, { images: [{ value: 'javascript:alert(1)' }] })));
  assert.equal(bad.extra.fields?.images, '写真を選び直してください。');
  const color = await failOf(run('edit.block.save', op(envOf('admin', v1Site, { page: 'page-main', block: 'b-hero' }).env, { bgColor: 'red' })));
  assert.equal(color.extra.fields?.bgColor, '色を選び直してください。');
  // 表に無い項目（secret）は、送っても変えない
  const { env: e3, calls: c3 } = envOf('admin', v1Site, { page: 'page-main', block: 'b-hero' });
  await run('edit.block.save', op(e3, { heading: '新しい見出し', secret: 'changed' }));
  assert.deepEqual(putBody(c3).blocks_json!.pages[0].blocks[0].data, { ...hero.data, heading: '新しい見出し' });
  // 閲覧のみは断る
  assert.equal((await failOf(run('edit.block.save', op(envOf('readonly', v1Site, { page: 'page-main', block: 'b-hero' }).env, { heading: 'x' })))).status, 403);
});

test('節：足す（スタジオと同じ初めの中身。足した節の画面へ）・並べ替え・複製・削除。ほかで変わっていれば 409', async () => {
  const page = await screen('hp.edit.page', envOf('admin', v1Site, { page: 'page-main' }).env);
  const add = (page.blocks.find((b) => b.type === 'list' && b.id === 'blocks') as Extract<Block, { type: 'list' }>).add!;
  const pick = add.input![0] as { options: Array<{ value: string; label: string }> };
  assert.equal(pick.options.find((o) => o.value === 'cta')?.label, 'ひと押し');
  const { env, calls } = envOf('admin', v1Site, { page: 'page-main' });
  const r = await run('edit.block.add', op(env, { type: 'cta' }));
  const blocks = putBody(calls).blocks_json!.pages[0].blocks;
  assert.equal(blocks.length, 4);
  assert.deepEqual([blocks[3].type, blocks[3].data.buttonLink], ['cta', '#contact']);
  assert.deepEqual(r.open, { screen: 'hp.edit.block', params: { site: SITE, page: 'page-main', block: blocks[3].id } });
  assert.equal((await failOf(run('edit.block.add', op(envOf('admin', v1Site, { page: 'page-main' }).env, { type: 'evil' })))).extra.fields?.type, '足す節を選んでください。');
  const { env: e2, calls: c2 } = envOf('admin', v1Site, { page: 'page-main', block: 'b-faq', dir: 'up' });
  await run('edit.block.move', op(e2));
  assert.deepEqual(putBody(c2).blocks_json!.pages[0].blocks.map((b) => b.id), ['b-faq', 'b-hero', 'b-gal']);
  assert.equal((await failOf(run('edit.block.move', op(envOf('admin', v1Site, { page: 'page-main', block: 'b-hero', dir: 'up' }).env)))).status, 400);
  const { env: e3, calls: c3 } = envOf('admin', v1Site, { page: 'page-main', block: 'b-hero' });
  const copied = await run('edit.block.copy', op(e3));
  const after = putBody(c3).blocks_json!.pages[0].blocks;
  assert.deepEqual([after.length, after[1].type, after[1].id !== 'b-hero', copied.back], [4, 'hero', true, true]);
  const { env: e4, calls: c4 } = envOf('admin', v1Site, { page: 'page-main', block: 'b-gal' });
  await run('edit.block.delete', op(e4));
  assert.deepEqual(putBody(c4).blocks_json!.pages[0].blocks.map((b) => b.id), ['b-hero', 'b-faq']);
  const conflict = await failOf(run('edit.block.delete', op(envOf('admin', v1Site, { page: 'page-main', block: 'b-gal' }, (c) => (c.method === 'PUT' ? no(409, { error: 'x', code: 'version_conflict' }) : undefined)).env)));
  assert.deepEqual([conflict.status, conflict.extra.code], [409, 'version_conflict']);
  assert.equal((await failOf(run('edit.block.delete', op(envOf('admin', v1Site, { page: 'page-main', block: 'nope' }).env)))).status, 404);
});

test('ページ：設定（名前・URL・このページの検索の題と説明）・最初のページの URL は / のまま・消す（最初のページは消せない）', async () => {
  const v2 = { ...v1Site, blocks_json: { v: 2, keep: 1, pages: [{ id: 'p1', name: 'トップ', path: '/', blocks: [hero] }, { id: 'p2', name: '料金', path: '/price', blocks: [], seo: { title: '', description: '', keywords: 'k', ogTitle: '', ogDescription: '', ogImage: '' } }] } };
  const { env, calls } = envOf('admin', v2, { page: 'p2' });
  await run('edit.page.save', op(env, { name: '料金表', path: '/menu', seoTitle: '料金｜さくら', seoDescription: '料金の一覧です' }));
  const b = putBody(calls).blocks_json as unknown as { keep: number; pages: Array<{ name: string; path: string; seo: Record<string, string> }> };
  assert.equal(b.keep, 1, 'v2 のほかの項目は残す');
  assert.deepEqual([b.pages[1].name, b.pages[1].path, b.pages[1].seo.title, b.pages[1].seo.keywords], ['料金表', '/menu', '料金｜さくら', 'k']);
  const { env: e2, calls: c2 } = envOf('admin', v2, { page: 'p1' });
  await run('edit.page.save', op(e2, { name: 'ホーム', path: '/x' }));
  assert.equal((putBody(c2).blocks_json as unknown as { pages: Array<{ path: string }> }).pages[0].path, '/');
  assert.equal((await failOf(run('edit.page.delete', op(envOf('admin', v2, { page: 'p1' }).env)))).status, 400);
  const { env: e3, calls: c3 } = envOf('admin', v2, { page: 'p2' });
  assert.equal((await run('edit.page.delete', op(e3))).back, true);
  assert.equal((putBody(c3).blocks_json as unknown as { pages: unknown[] }).pages.length, 1);
});

test('デザイン：見本を選ぶと見本の見た目に・色の組み合わせ・項目ごと（形の違う値は断る）・変更なし', async () => {
  const preset = DESIGN_PRESETS[0];
  const { env, calls } = envOf('admin', v1Site, {});
  const sc = await screen('hp.edit.design', env);
  assert.ok(!fieldOf(sc, 'palette'), 'サイト全体の設定を使っていない作品には、色の組み合わせ・色の項目を出さない');
  await run('edit.design.save', op(env, { preset: preset.id }));
  const patch = putBody(calls).settings_json_patch!;
  assert.deepEqual([patch.designPreset, patch.fontFamily, (patch.design as { accent: string }).accent], [preset.id, preset.fontFamily, preset.design.accent]);
  const withDesign = { ...v1Site, settings_json: { design: { ...preset.design }, fontFamily: 'noto', heroLayout: 'center', animLevel: 'subtle' } };
  const d2 = await screen('hp.edit.design', envOf('admin', withDesign, {}).env);
  assert.equal((fieldOf(d2, 'accent') as Extract<Field, { type: 'color' }>).value, preset.design.accent);
  const pal = STUDIO_PALETTES[1];
  const { env: e3, calls: c3 } = envOf('admin', withDesign, {});
  const r3 = await run('edit.design.save', op(e3, { palette: pal.name, accent: '#000000' }));
  assert.match(String(r3.message), new RegExp(`色を「${pal.name}」にしました`));
  assert.deepEqual([(putBody(c3).settings_json_patch!.design as { accent: string }).accent, putBody(c3).settings_json_patch!.accentColor], [pal.accent, pal.accent]);
  const { env: e4, calls: c4 } = envOf('admin', withDesign, {});
  await run('edit.design.save', op(e4, { accent: '#123456', radius: 20, buttonShape: 'pill', heroLayout: 'split' }));
  const p4 = putBody(c4).settings_json_patch!;
  assert.deepEqual([(p4.design as { accent: string; radius: number; buttonShape: string }).accent, (p4.design as { radius: number }).radius, (p4.design as { buttonShape: string }).buttonShape, p4.heroLayout], ['#123456', 20, 'pill', 'split']);
  assert.equal((await failOf(run('edit.design.save', op(envOf('admin', withDesign, {}).env, { radius: 99 })))).extra.fields?.radius, '0〜32 の数で入れてください。');
  assert.equal((await failOf(run('edit.design.save', op(envOf('admin', withDesign, {}).env, { accent: 'blue' })))).extra.fields?.accent, '色を選び直してください。');
  assert.equal((await run('edit.design.save', op(envOf('admin', withDesign, {}).env, { heroLayout: 'center' }))).message, '変更はありません。');
  // 地だけを濃くした：保存する色は選んだまま。読める色にして出すことを伝える
  const near = envOf('admin', withDesign, {});
  const r5 = await run('edit.design.save', op(near.env, { bg: '#1e293b' }));
  assert.match(String(r5.message), /^保存しました。文字の色が地の色と近いので、ページでは読める色にして出します。/);
});

test('AI の文章の案：見せるだけで保存しない。使うときは、案を出したときの文章と同じときだけ（変わっていれば 409）', async () => {
  const proposal = { id: 'b-hero', type: 'hero', before: { heading: 'ようこそ' }, changes: { heading: 'ようこそ、さくら珈琲店へ' } };
  const { env, calls } = envOf('admin', v1Site, { page: 'page-main', block: 'b-hero' }, (c) => (c.method === 'POST' && c.path === '/api/ai/section-proposal' ? ok({ proposal, missing: ['駅からの道'] }) : undefined));
  const r = await run('edit.ai', op(env, { prompt: '親しみやすく' }));
  assert.ok(!calls.some((c) => c.method === 'PUT'), '案を出しただけでは保存しない');
  const kv = r.screen!.blocks.find((b) => b.type === 'kv') as Extract<Block, { type: 'kv' }>;
  assert.deepEqual([kv.title, kv.rows[0].value, kv.rows[1].value], ['いちばん大きく出すことば', 'ようこそ、さくら珈琲店へ', 'ようこそ']);
  const adopt = (r.screen!.blocks.find((b) => b.type === 'buttons') as Extract<Block, { type: 'buttons' }>).items[0];
  const { env: e2, calls: c2 } = envOf('admin', v1Site, { page: 'page-main', block: 'b-hero' });
  await run('edit.ai.adopt', op(e2, {}, adopt.body as Record<string, unknown>));
  assert.equal(putBody(c2).blocks_json!.pages[0].blocks[0].data.heading, 'ようこそ、さくら珈琲店へ');
  const changed = { ...v1Site, blocks_json: [{ ...hero, data: { ...hero.data, heading: '手で直した' } }, faq, gallery] };
  assert.equal((await failOf(run('edit.ai.adopt', op(envOf('admin', changed, { page: 'page-main', block: 'b-hero' }).env, {}, adopt.body as Record<string, unknown>)))).status, 409);
  assert.equal((await failOf(run('edit.ai', op(envOf('admin', v1Site, { page: 'page-main', block: 'b-hero' }).env, {})))).extra.fields?.prompt, 'どう直したいか、か、使う情報を書いてください。');
});

test('中身の形：v2 のほかの項目は残す・数の項目の空は前の値・選ぶ項目の知らない値は断る', () => {
  const { docOf, parseValue } = editorInternals;
  const doc = docOf({ id: SITE, name: 'x', slug: null, industry: null, published: false, created_at: null, updated_at: null, view_count: null, custom_domain: null, settings_json: null, blocks_json: { v: 2, theme: 't', pages: [] } });
  assert.deepEqual(doc.rest, { v: 2, theme: 't' });
  assert.equal(parseValue({ key: 'h', label: '高さ', type: 'number', min: 120, max: 900 }, null, 'h', 320), 320);
  assert.throws(() => parseValue({ key: 's', label: '寄せ', type: 'select', options: [{ value: 'left', label: '左' }] }, 'top', 's', 'left'), (e: unknown) => e instanceof AppFail && e.extra.fields?.s === '選び直してください。');
});

test('B 案を作る（A/B テスト）：写しを B 案としてすぐ下に足し、その画面を開く。同じ種類の B 案があれば出さない・作れない', async () => {
  const sc = await screen('hp.edit.block', envOf('admin', v1Site, { page: 'page-main', block: 'b-hero' }).env);
  const variant = (sc.blocks.find((b) => b.type === 'buttons') as Extract<Block, { type: 'buttons' }>).items.find((a) => a.label === 'B 案を作る（A/Bテスト）');
  assert.ok(variant?.confirm, 'B 案を作るボタン（確かめつき）');
  const { env, calls } = envOf('admin', v1Site, { page: 'page-main', block: 'b-hero' });
  const r = await run('edit.block.variant', op(env));
  const blocks = putBody(calls).blocks_json!.pages[0].blocks;
  assert.deepEqual([blocks[1].type, blocks[1].data.abVariant, blocks[1].data.heading], ['hero', 'b', 'ようこそ']);
  assert.equal(blocks[0].data.abVariant, undefined, 'A 案はそのまま');
  assert.equal(r.open && 'screen' in r.open ? r.open.params?.block : null, blocks[1].id);
  const withB = { ...v1Site, blocks_json: [hero, { ...hero, id: 'b-hero-b', data: { ...hero.data, abVariant: 'b' } }] };
  const bScreen = await screen('hp.edit.block', envOf('admin', withB, { page: 'page-main', block: 'b-hero-b' }).env);
  assert.equal(bScreen.title, '最初の画面（B 案）');
  assert.match((bScreen.blocks[0] as Extract<Block, { type: 'note' }>).text, /この節は B 案です/);
  const aScreen = await screen('hp.edit.block', envOf('admin', withB, { page: 'page-main', block: 'b-hero' }).env);
  assert.ok(!(aScreen.blocks.find((b) => b.type === 'buttons') as Extract<Block, { type: 'buttons' }>).items.some((a) => a.label.startsWith('B 案を作る')));
  assert.equal((await failOf(run('edit.block.variant', op(envOf('admin', withB, { page: 'page-main', block: 'b-hero' }).env)))).status, 409);
});

test('A/Bテストの画面：B 案が無ければ作り方。あれば結果と判断・メモ・決める（負けた案を消して、印と数字を片付ける）', async () => {
  const { abVerdict } = await import('../lib/ab-test.ts');
  const none = await screen('hp.abtest', envOf('admin', v1Site, {}, (c) => (c.path === `/api/sites/${SITE}/ab-results` ? ok({ views: { a: 0, b: 0 }, conversions: { a: 0, b: 0 }, startedAt: null, autoEndDays: 14, winner: null, notes: { a: '', b: '' }, pairs: [], verdict: abVerdict({ a: 0, b: 0 }, { a: 0, b: 0 }) }) : undefined)).env);
  assert.match((none.blocks[0] as Extract<Block, { type: 'note' }>).text, /まだ B 案がありません/);
  const withB = { ...v1Site, blocks_json: [hero, { ...hero, id: 'b-hero-b', data: { ...hero.data, abVariant: 'b' } }] };
  const res = { views: { a: 1000, b: 1000 }, conversions: { a: 40, b: 80 }, startedAt: '2026-12-01T00:00:00Z', autoEndDays: 14, winner: null, notes: { a: '元の見出し', b: '新しい見出し' }, pairs: [{ pageId: 'page-main', pageName: 'トップページ', type: 'hero' }], verdict: abVerdict({ a: 1000, b: 1000 }, { a: 40, b: 80 }) };
  const answer = (c: Call) => (c.path === `/api/sites/${SITE}/ab-results` ? ok(res) : c.method === 'PATCH' ? ok({ ok: true }) : undefined);
  const sc = await screen('hp.abtest', envOf('admin', withB, {}, answer).env);
  assert.equal((sc.blocks.find((b) => b.type === 'text') as Extract<Block, { type: 'text' }>).text, '比べている節：トップページの「最初の画面」');
  assert.deepEqual((sc.blocks.find((b) => b.type === 'stats') as Extract<Block, { type: 'stats' }>).items.map((i) => i.value), ['1,000', '1,000', '40（4%）', '80（8%）']);
  assert.equal((sc.blocks.find((b) => b.type === 'note') as Extract<Block, { type: 'note' }>).text, 'B 案のほうが、問い合わせになりやすいです（99% の確かさ）。');
  const buttons = (sc.blocks.find((b) => b.type === 'buttons') as Extract<Block, { type: 'buttons' }>).items;
  assert.deepEqual(buttons.map((a) => [a.label, a.style ?? null]), [['A 案に決める', 'secondary'], ['B 案に決める', 'primary'], ['数え直す（今日から）', null]]);
  const { env, calls } = envOf('admin', withB, { winner: 'b' }, answer);
  await hpRegistry.run('abtest.winner', 'POST', op(env));
  const put = putBody(calls);
  assert.deepEqual(put.blocks_json!.pages[0].blocks.map((b) => [b.id, b.data.abVariant ?? null]), [['b-hero-b', null]]);
  assert.deepEqual(put.settings_json_patch, { abWinner: 'b', abStats: null, abTestStartedAt: null });
  assert.equal(put.expected_version, 'v-1');
  const ro = await screen('hp.abtest', envOf('readonly', withB, {}, answer).env);
  assert.ok(!ro.blocks.some((b) => b.type === 'buttons'), '閲覧のみには、決めるボタンを出さない');
});

test('機能の節を足す（ブログ・ショップ・メール・会員管理・Instagram の画面から）：問い合わせの手前に足して、その節を開く。もうあれば、その節を開く', async () => {
  const site = { ...v1Site, blocks_json: { v: 2, pages: [{ id: 'page-main', name: 'トップページ', path: '/', blocks: [hero, faq, { id: 'b-h', type: 'heading', data: { text: 'ご予約はこちら' } }, { id: 'b-c', type: 'contact', data: {} }, { id: 'b-m', type: 'map', data: {} }] }] } };
  const { env, calls } = envOf('member', site, { type: 'newsletter' });
  const r = await run('edit.block.place', op(env));
  assert.match(String(r.message), /「トップページ」に「メールの登録」の節を足しました。公開中のサイトへ反映するには/);
  const blocks = putBody(calls).blocks_json!.pages[0].blocks;
  assert.deepEqual(blocks.map((b) => b.type), ['hero', 'faq', 'newsletter', 'heading', 'contact', 'map'], '見出しと問い合わせのあいだには入れない');
  assert.deepEqual(r.open, { screen: 'hp.edit.block', params: { site: SITE, page: 'page-main', block: blocks[2].id } });
  const again = await run('edit.block.place', op(env));
  assert.deepEqual(again.open, r.open);
  assert.equal(calls.filter((c) => c.method === 'PUT').length, 1);
  assert.equal((await failOf(run('edit.block.place', op(envOf('readonly', site, { type: 'newsletter' }).env)))).status, 403);
  assert.equal((await failOf(run('edit.block.place', op(envOf('admin', site, { type: 'hero' }).env)))).status, 400, '機能の節だけ');
  // 案内：節があれば出さない・直せない人には出さない
  const { placeNote } = await import('../lib/app-screens/hp/place.ts');
  assert.match(JSON.stringify(placeNote(env, site as never, 'news')), /edit\.block\.place\?site=[^"]*type=news/);
  assert.deepEqual(placeNote(envOf('readonly', site, {}).env, site as never, 'news'), []);
  assert.deepEqual(placeNote(env, { ...site, blocks_json: [{ id: 'n', type: 'news', data: {} }] } as never, 'news'), []);
});

test('節の色：サイト全体の配色に合わせている色は、いま見えている色を出す。そのまま保存しても外れない・選び直した色だけ外れる', async () => {
  const design = DESIGN_PRESETS[0].design;
  const contact = { id: 'b-c', type: 'contact', data: { heading: 'お問い合わせ', bgColor: '#ffffff', buttonColor: '#2563eb', colorRoles: { buttonColor: 'accent', bgColor: 'bg' } } };
  const site = { ...v1Site, blocks_json: [hero, contact], settings_json: { design } };
  const q = { page: 'page-main', block: 'b-c' };
  const f = fieldOf(await screen('hp.edit.block', envOf('admin', site, q).env), 'buttonColor') as Extract<Field, { type: 'color' }>;
  assert.equal(f.value, design.accent);
  assert.match(f.help ?? '', /サイト全体の「差し色」に合わせています/);
  const a = envOf('admin', site, q);
  await run('edit.block.save', op(a.env, { heading: 'ご相談', bgColor: design.bg, buttonColor: design.accent }));
  assert.deepEqual(putBody(a.calls).blocks_json!.pages[0].blocks[1].data, { ...contact.data, heading: 'ご相談' }, '色は、配色に合わせたまま');
  const b = envOf('admin', site, q);
  await run('edit.block.save', op(b.env, { bgColor: design.bg, buttonColor: '#aa0000' }));
  assert.deepEqual(putBody(b.calls).blocks_json!.pages[0].blocks[1].data, { ...contact.data, buttonColor: '#aa0000', colorRoles: { bgColor: 'bg' } });
  // 配色の設定が無いサイト：節に入っている色をそのまま出す
  const plain = fieldOf(await screen('hp.edit.block', envOf('admin', { ...site, settings_json: {} }, q).env), 'buttonColor') as Extract<Field, { type: 'color' }>;
  assert.deepEqual([plain.value, plain.help], ['#2563eb', undefined]);
});

test('最初の画面の写真を替えたら、前の写真の控え（端末ごとの大きさ）を外す', async () => {
  const h = { ...hero, data: { ...hero.data, bgImage: 'https://img.example/old.jpg', bgImageAlt: 'サンプル写真。店内', bgImageSources: [{ type: 'image/avif', srcset: 'https://img.example/old.avif' }], bgImageWidth: 1600 } };
  const site = { ...v1Site, blocks_json: [h] };
  const { env, calls } = envOf('admin', site, { page: 'page-main', block: 'b-hero' });
  await run('edit.block.save', op(env, { bgImage: 'https://img.example/new.jpg' }));
  const data = putBody(calls).blocks_json!.pages[0].blocks[0].data;
  assert.deepEqual([data.bgImage, data.bgImageSources, data.bgImageWidth, data.bgImageAlt], ['https://img.example/new.jpg', undefined, undefined, '']);
});

test('中身をほかの画面で用意する節は、その画面へ進める。空いている時間から選ぶ予約では、使わない項目を出さない', async () => {
  const site = { ...v1Site, blocks_json: [{ id: 'b-n', type: 'news', data: {} }, { id: 'b-b', type: 'booking', data: { mode: 'schedule' } }] };
  const note = async (block: string) => (await screen('hp.edit.block', envOf('admin', site, { page: 'page-main', block }).env)).blocks.find((b) => b.type === 'note' && b.action) as Extract<Block, { type: 'note' }> | undefined;
  assert.deepEqual((await note('b-n'))?.action, { label: 'ブログを開く', open: { screen: 'hp.blog', params: { site: SITE } } });
  assert.deepEqual((await note('b-b'))?.action, { label: '予約管理を開く', open: { screen: 'hp.booking', params: { site: SITE } } });
  const sc = await screen('hp.edit.block', envOf('admin', site, { page: 'page-main', block: 'b-b' }).env);
  assert.deepEqual(fieldOf(sc, 'timeSlots')?.show_if, { key: 'mode', in: ['simple', 'calendar'] });
  assert.equal(fieldOf(sc, 'heading')?.show_if, undefined);
});

test('ボタンの行き先（2026-12-22）：何をするかを選ぶ（お問い合わせ・予約・ほかのページ・電話・URL）。# や tel: を手で書かなくてよい', async () => {
  const contact = { id: 'b-con', type: 'contact', data: { heading: 'お問い合わせ' } };
  const site = (link: string, more: Record<string, unknown> = {}) => ({ ...v1Site, settings_json: { businessInfo: { phone: '03-1234-5678' } }, blocks_json: { v: 2, pages: [
    { id: 'page-main', name: 'トップページ', path: '/', blocks: [{ ...hero, data: { ...hero.data, ctaLink: link } }] }, { id: 'page-about', name: '会社案内', path: '/about', blocks: [contact] }] }, ...more });
  const at = { page: 'page-main', block: 'b-hero' };
  const show = async (link: string, perm: 'admin' | 'readonly' = 'admin') => { const sc = await screen('hp.edit.block', envOf(perm, site(link), at).env); return ['ctaLink__to', 'ctaLink__tel', 'ctaLink'].map((k) => fieldOf(sc, k)) as Array<Field & { value?: string | null; options?: Array<{ value: string; label: string }> }>; };
  const [to, tel, url] = await show('#contact');
  assert.equal(to.value, '#contact');
  assert.deepEqual(to.options!.map((o) => o.value), ['#contact', '#page-about', 'tel', 'url'], '予約の節は無いので出さない・いまのページは出さない');
  assert.equal(tel.value, '03-1234-5678'); assert.deepEqual(tel.show_if, { key: 'ctaLink__to', in: ['tel'] }); assert.equal(url.value, '');
  assert.equal(to.fine, undefined, '「くわしい設定」にたたまない');
  assert.deepEqual((await show('tel:0120-000-000')).map((f) => f.value), ['tel', '0120-000-000', '']);
  assert.deepEqual((await show('https://line.me/x')).map((f) => f.value), ['url', '03-1234-5678', 'https://line.me/x']);
  const old = await show('#services'); assert.equal(old[0].value, 'keep'); assert.match(old[0].options![0].label, /いまのまま（#services）/);
  assert.equal((await show('#contact', 'readonly'))[0].readonly, true);
  // 保存：選んだものを、公開のページの形に
  const save = async (link: string, values: Record<string, unknown>) => { const a = envOf('admin', site(link), at); await run('edit.block.save', op(a.env, values)); return putBody(a.calls)?.blocks_json?.pages[0].blocks[0].data.ctaLink; };
  assert.equal(await save('#contact', { ctaLink__to: 'tel', ctaLink__tel: '０３-1234-5678' }), 'tel:0312345678');
  assert.equal(await save('#contact', { ctaLink__to: '#page-about' }), '#page-about');
  assert.equal(await save('#contact', { ctaLink__to: 'url', ctaLink: 'https://example.com/a' }), 'https://example.com/a');
  assert.equal(await save('#services', { ctaLink__to: 'keep', heading: '新しい見出し' }), '#services');
  assert.equal(await save('#contact', { ctaLink: '#booking' }), '#booking', '以前の画面（行き先の文字をそのまま送る）でも保存できる');
  assert.ok((await failOf(save('#contact', { ctaLink__to: 'tel', ctaLink__tel: 'なし' }))).extra.fields?.ctaLink__tel);
  assert.ok((await failOf(save('#contact', { ctaLink__to: 'url', ctaLink: 'javascript:alert(1)' }))).extra.fields?.ctaLink);
});

// 新しい節を描けるアプリ（screens=5 から）
const newer = <T extends { env: Env }>(x: T): T => { x.env.ver = 5; return x; };

test('新しい節を描けない版のアプリ（screens=4 まで）：「節を足す」に出さない。Web で足してあった節は直せて、プレビューのことをひとこと添える', async () => {
  const page = await screen('hp.edit.page', envOf('admin', v1Site, { page: 'page-main' }).env);
  const options = ((page.blocks.find((b) => b.type === 'list' && b.id === 'blocks') as Extract<Block, { type: 'list' }>).add!.input![0] as { options: Array<{ value: string }> }).options.map((o) => o.value);
  assert.deepEqual(['slides', 'cards', 'steps', 'info-table'].filter((t) => options.includes(t)), []);
  assert.equal(options.length, 25, '今までの節は、そのまま');
  assert.equal((await failOf(run('edit.block.add', op(envOf('admin', v1Site, { page: 'page-main' }).env, { type: 'slides' })))).extra.fields?.type, 'この節を足すには、アプリを最新の版に更新してください。');
  const steps = { id: 'b-steps', type: 'steps', data: { heading: 'ご利用の流れ', subtext: '', items: [{ title: 'お問い合わせ', text: '' }] } };
  const site = { ...v1Site, blocks_json: [hero, steps] };
  const old = await screen('hp.edit.block', envOf('admin', site, { page: 'page-main', block: 'b-steps' }).env);
  assert.equal(old.blocks[0].type === 'note' && old.blocks[0].text, 'この節は、公開したページには出ます。このアプリのプレビューに出すには、アプリを最新の版に更新してください。');
  assert.ok(fieldOf(old, 'items'), '中身は直せる');
  const a = envOf('admin', site, { page: 'page-main', block: 'b-steps' });
  await run('edit.block.save', op(a.env, { heading: '流れ' }));
  assert.equal(putBody(a.calls).blocks_json!.pages[0].blocks[1].data.heading, '流れ');
  const now = await screen('hp.edit.block', newer(envOf('admin', site, { page: 'page-main', block: 'b-steps' })).env);
  assert.ok(!now.blocks.some((x) => x.type === 'note' && /アプリを最新の版に更新/.test(x.text)), '描ける版には、添えない');
});

test('2026-12-23 に足した節（スライド・写真つきカード・ご利用の流れ・会社概要）も、アプリの「節を足す」から足して、中身を直せる', async () => {
  const page = await screen('hp.edit.page', newer(envOf('admin', v1Site, { page: 'page-main' })).env);
  const options = ((page.blocks.find((b) => b.type === 'list' && b.id === 'blocks') as Extract<Block, { type: 'list' }>).add!.input![0] as { options: Array<{ value: string; label: string; help?: string }> }).options;
  for (const [value, label] of [['slides', 'スライド'], ['cards', '写真つきカード'], ['steps', 'ご利用の流れ'], ['info-table', '表（会社概要・メニュー）']]) assert.equal(options.find((o) => o.value === value)?.label, label);
  assert.equal(options.find((o) => o.value === 'slides')?.help, '写真を 1 枚ずつ大きく見せて、横に切り替える');
  // 足す：会社概要は、項目の名前を先に置いてある
  const a = newer(envOf('admin', v1Site, { page: 'page-main' }));
  const r = await run('edit.block.add', op(a.env, { type: 'info-table' }));
  const added = putBody(a.calls).blocks_json!.pages[0].blocks[3];
  assert.deepEqual([added.type, added.data.heading, (added.data.items as Array<{ label: string }>).map((x) => x.label).join('・')], ['info-table', '会社概要', '会社名・所在地・電話番号・代表者・設立・事業内容']);
  assert.match(String(r.message), /「表（会社概要・メニュー）」を足しました/);
  // 節の画面：カードの 1 件は、写真・名前・説明・リンク。写真は、本物の写真だけ（写真素材と AI を出さない）
  const cards = { id: 'b-cards', type: 'cards', data: { heading: 'メニュー', subtext: '', columns: '3', items: [{ photo: 'https://img.example/a.webp', title: '外壁塗装', text: '80 万円から', linkText: '', link: '#contact' }] } };
  const slides = { id: 'b-slides', type: 'slides', data: { heading: '', ratio: '16/9', autoplay: '5', items: [] } };
  const site = { ...v1Site, blocks_json: [hero, cards, slides] };
  const sc = await screen('hp.edit.block', envOf('admin', site, { page: 'page-main', block: 'b-cards' }).env);
  assert.equal(sc.title, '写真つきカード');
  const items = fieldOf(sc, 'items') as Extract<Field, { type: 'repeat' }>;
  assert.deepEqual(items.fields.map((f) => [f.key, f.type]), [['photo', 'image'], ['title', 'text'], ['text', 'textarea'], ['linkText', 'text'], ['link', 'text']]);
  assert.deepEqual((items.fields[0] as { sources?: string[] }).sources, ['site']);
  const sl = fieldOf(await screen('hp.edit.block', envOf('admin', site, { page: 'page-main', block: 'b-slides' }).env), 'items') as Extract<Field, { type: 'repeat' }>;
  assert.deepEqual([(sl.fields[0] as { sources?: string[]; aspect?: string }).sources, (sl.fields[0] as { aspect?: string }).aspect], [['stock', 'ai', 'site'], '16:9']);
  // 直す：列の数を替えて、行を足す。動く行き先は断る
  const b = envOf('admin', site, { page: 'page-main', block: 'b-cards' });
  await run('edit.block.save', op(b.env, { columns: '4', items: [{ id: 'i0', photo: 'https://img.example/a.webp', title: '外壁塗装', text: '80 万円から', linkText: '料金を見る', link: '#contact' }, { photo: '', title: '屋根工事', text: '', linkText: '', link: '' }] }));
  const saved = putBody(b.calls).blocks_json!.pages[0].blocks[1].data as { columns: string; items: Array<{ title: string; linkText: string }> };
  assert.deepEqual([saved.columns, saved.items.map((x) => `${x.title}/${x.linkText}`)], ['4', ['外壁塗装/料金を見る', '屋根工事/']]);
  const bad = await failOf(run('edit.block.save', op(envOf('admin', site, { page: 'page-main', block: 'b-slides' }).env, { items: [{ photo: 'javascript:alert(1)', alt: '', title: '', text: '', link: '' }] })));
  assert.equal(bad.status, 400);
});

test('問い合わせの届け方：「メールで受け取る」に戻すのと同じ保存で直した項目を、捨てない。つなぎ直すと、直した分が LARUbot に渡る', async () => {
  const { contactItems, itemRow, linkContact } = await import('../lib/contact-items.ts');
  type Row = Record<string, unknown>;
  const plain = { heading: 'お問い合わせ' }, linked = linkContact(plain, 'first');
  const four = contactItems(plain).map(itemRow) as unknown as Row[];
  const theirs = [...four, { ...four[3], label: 'ご希望の工事', type: 'text', key: 'work', placeholder: '' }] as Row[];
  const asSent = (rows: Row[]) => rows.map((r, i) => ({ id: `i${i}`, label: r.label, type: r.type, required: r.required, choices: r.choices ?? '', placeholder: r.placeholder ?? '', url: r.url ?? '' }));
  const at = (data: Row) => ({ ...v1Site, blocks_json: [hero, { id: 'b-c', type: 'contact', data }] });
  /** LARUbot の様子（items：LARUbot で直した項目。null＝直していない） */
  const laru = (items: Row[] | null, dropped: string[] = []) => (c: Call) => (c.path.startsWith(`/api/sites/${SITE}/form`)
    ? ok({ available: true, paid: true, notify: 'owner@example.com', linked: true, form: { active: true, receipts: { total: 0, lastAt: null }, items, dropped } }) : undefined);
  const save = async (data: Row, values: Row, items: Row[] | null, dropped?: string[]) => {
    const { env, calls } = envOf('admin', at(data), { page: 'page-main', block: 'b-c' }, laru(items, dropped));
    const r = await run('edit.block.save', op(env, values));
    return { data: putBody(calls).blocks_json!.pages[0].blocks[1].data as Row, message: String(r.message) };
  };
  const labels = (d: Row) => contactItems(d).map((x) => x.label);

  // 画面：つないでいて、LARUbot で直してあれば、その項目を並べておく（「メールで受け取る」を選ぶと出てくる）
  const shownOf = async (items: Row[] | null) => (fieldOf(await screen('hp.edit.block', envOf('admin', at(linked), { page: 'page-main', block: 'b-c' }, laru(items)).env), 'items') as unknown as { value: Row[] }).value;
  assert.deepEqual((await shownOf(null)).map((r) => r.label), four.map((r) => r.label));
  assert.deepEqual((await shownOf(theirs)).map((r) => r.label), theirs.map((r) => r.label));

  // 何も直さずに戻す：LARUbot で直した項目を写す（直していなければ、HP の項目のまま）
  assert.deepEqual(labels((await save(linked, { via: 'mail', items: asSent(theirs) }, theirs)).data), theirs.map((r) => r.label));
  assert.equal((await save(linked, { via: 'mail', items: asSent(four) }, null)).data.items, undefined);
  // 画面を開いたあとで LARUbot の項目が替わっていた（画面には HP の項目が出ていた）：替わったあとの項目を写す
  assert.deepEqual(labels((await save(linked, { via: 'mail', items: asSent(four) }, theirs)).data), theirs.map((r) => r.label));

  // 戻すのと同じ保存で、1 つ足した・1 つ消した：そのとおりに入る
  const mine = [...asSent(four), { label: 'ご予算', type: 'radio', required: false, choices: '小\n大', placeholder: '', url: '' }];
  const a = await save(linked, { via: 'mail', items: mine }, null);
  assert.deepEqual(labels(a.data), [...four.map((r) => r.label), 'ご予算']);
  assert.match(a.message, /^メールで受け取る形に戻しました。公開し直すと/);
  const b = await save(linked, { via: 'mail', items: asSent(theirs).slice(1) }, theirs, ['図面']);
  assert.deepEqual(labels(b.data), theirs.slice(1).map((r) => r.label));
  assert.match(b.message, /「図面」は、ふつうのフォームには入れられないので、外しました。/);
  // もう一度つなぐと、印が替わる（＝HP の項目を渡し直す）。直していなければ、前の印のまま
  assert.notEqual(linkContact(a.data, 'second').viaAt, 'first');
  assert.equal(linkContact((await save(linked, { via: 'mail', items: asSent(four) }, null)).data, 'second').viaAt, 'first');

  // つなぐのと同じ保存で項目を直した：その項目で、つなぐ（アプリは隠れている項目を送らないので、つなぐ前の画面では、項目を出しておく）
  const showIf = async (data: Row) => fieldOf(await screen('hp.edit.block', envOf('admin', at(data), { page: 'page-main', block: 'b-c' }, laru(null)).env), 'items')!.show_if;
  assert.equal(await showIf(plain), undefined);
  assert.deepEqual(await showIf(linked), { key: 'via', in: ['mail'] });
  const c = await save(plain, { via: 'larubot', items: mine }, null);
  assert.deepEqual([c.data.via, labels(c.data).at(-1)], ['larubot', 'ご予算']);

  // 足りない項目は断る
  assert.ok((await failOf(save(linked, { via: 'mail', items: [...asSent(four), { label: 'ご予算', type: 'radio', choices: '' }] }, null))).extra.fields?.['items.4.choices']);
  // つないだままの保存では、項目は送られてきても触らない
  assert.equal((await save(linked, { via: 'larubot', items: mine, heading: 'ご相談' }, null)).data.items, undefined);
});

test('スマホの下に出すボタン（2026-12-28）：はじめは、番号と予約の節から選んである。足りないものは、その項目の下に出す。店の情報は、ほかの項目を残して足す', async () => {
  const site = { ...v1Site, blocks_json: [hero, { id: 'b-b', type: 'booking', data: { mode: 'simple' } }], settings_json: { businessInfo: { phone: '03-1234-5678', city: '国立市' } } };
  const at = (s: Record<string, unknown> = site, perm: 'admin' | 'readonly' = 'admin') => envOf(perm, s as never, {}, (c) => (c.method === 'PATCH' ? ok({ ok: true }) : undefined)), put = (e: OpEnv) => hpRegistry.run('edit.bar.save', 'PUT', e);
  const list = (await screen('hp.edit', at().env)).blocks.find((x) => x.type === 'list' && x.id === 'design') as Extract<Block, { type: 'list' }>; assert.deepEqual([list.items[1].title, list.items[1].open], ['スマホの下に出すボタン', { screen: 'hp.edit.bar', params: { site: SITE } }]);
  const sc = await screen('hp.edit.bar', at().env), value = (k: string) => (fieldOf(sc, k) as { value?: unknown }).value; assert.deepEqual([value('on'), value('items'), value('phone'), value('line'), value('address')], [false, ['tel', 'booking'], '03-1234-5678', '', '']);
  assert.equal(fieldOf(await screen('hp.edit.bar', at(site, 'readonly').env), 'on')?.readonly, true);
  const save = async (values: Record<string, unknown>) => { const a = at(); const done = await put(op(a.env, values)); return { patch: (a.calls.find((c) => c.method === 'PATCH')?.body as { settings_patch: Record<string, unknown> }).settings_patch, message: done.message ?? '' }; };
  const base = { on: true, items: ['booking', 'line'], phone: '03-1234-5678', line: '@abc1234', address: '' };
  const ok1 = await save(base); assert.deepEqual(ok1.patch, { quickBar: { on: true, items: ['line', 'booking'], line: '@abc1234' } }, '店の情報は、変わっていなければ送らない'); assert.match(ok1.message, /保存しました/);
  assert.deepEqual((await save({ ...base, items: ['map'], address: '東京都国立市東1-1' })).patch.businessInfo, { phone: '03-1234-5678', city: '国立市', address: '東京都国立市東1-1' }); assert.match((await save({ ...base, items: ['contact'] })).message, /「お問い合わせ」は、サイトにその節を足すと出ます/);
  const bad = async (values: Record<string, unknown>) => { const f = await failOf(put(op(at().env, values))); return Object.keys(f.extra.fields ?? {}); };
  assert.deepEqual([await bad({ ...base, items: [] }), await bad({ ...base, items: ['tel', 'line', 'map', 'booking'], address: 'x' }), await bad({ ...base, items: ['tel'], phone: '' }), await bad({ ...base, phone: '12' }), await bad({ ...base, line: 'https://evil.example/' }), await bad({ ...base, line: '' }), await bad({ ...base, items: ['map'] })], [['items'], ['items'], ['phone'], ['phone'], ['line'], ['line'], ['address']]);
  assert.deepEqual((await save({ on: false, items: [], phone: '', line: '', address: '' })).patch, { quickBar: { on: false, items: [], line: '' } }, '止めるだけなら、何も足りなくてよい');
  const live = await screen('hp.edit.bar', at({ ...site, settings_json: { quickBar: { on: true, items: ['contact', 'booking'], line: '' } } }).env); assert.match((live.blocks.find((x) => x.type === 'note') as { text: string }).text, /お問い合わせ：サイトに「お問い合わせ」の節を足すと出ます/);
});

test('問い合わせの欄：LARUbot とつないだあとは、「送ってもらったあと」に続けて選んでもらう打ち合わせを選べる。一覧に無い番号は受けない', async () => {
  type Row = Record<string, unknown>;
  const linked = { heading: 'お問い合わせ', via: 'larubot', viaAt: 'a1' }, at = (data: Row) => ({ ...v1Site, blocks_json: [hero, { id: 'b-c', type: 'contact', data }] });
  const L = [{ id: 'lnk_A1b2C3', name: '30 分の打ち合わせ', minutes: 30, place: 'meet', member: '山田 太郎', active: true, url: '' }];
  const laru = (items: Row[] | null) => (c: Call) => (c.path.startsWith(`/api/sites/${SITE}/form`) ? ok({ available: true, paid: true, notify: null, linked: true, form: { active: true, receipts: null, items: null, dropped: [] } })
    : c.path === '/api/hp/meetings' ? ok(items ? { state: 'ok', items, max: null, canAdd: true } : { state: 'down', items: [], max: null, canAdd: false }) : undefined);
  const open = async (data: Row, items: Row[] | null) => screen('hp.edit.block', envOf('admin', at(data), { page: 'page-main', block: 'b-c' }, laru(items)).env);
  type Pick = { label: string; value: unknown; options: Array<{ label: string }> };
  const f = fieldOf(await open(linked, L), 'afterMeet') as unknown as Pick;
  assert.deepEqual([f.label, f.value, f.options.map((o) => o.label)], ['送ってもらったあと', '', ['お礼の文だけを出す', '続けて、日時を選んでもらう：30 分の打ち合わせ（山田 太郎・Google Meet）']]);
  const notes = (sc: Screen) => sc.blocks.filter((b) => b.type === 'note').map((b) => (b as { text: string }).text).join('｜');
  // まだ 1 本も無い：選ぶ欄は出さずに、作るとできることを書く。読めないとき：選んでいなければ、何も言わない
  const none = await open(linked, []); assert.equal(fieldOf(none, 'afterMeet'), undefined); assert.match(notes(none), /そのまま打ち合わせの日時まで選んでもらえます/); assert.doesNotMatch(notes(await open(linked, null)), /日程調整/);
  const save = async (data: Row, values: Row, items: Row[] | null) => { const { env, calls } = envOf('admin', at(data), { page: 'page-main', block: 'b-c' }, laru(items)); await run('edit.block.save', op(env, values)); return putBody(calls).blocks_json!.pages[0].blocks[1].data as Row; };
  const on = await save(linked, { heading: 'お問い合わせ', afterMeet: 'lnk_A1b2C3' }, L); assert.deepEqual([on.afterMeet, on.afterMeetName, on.via], ['lnk_A1b2C3', '30 分の打ち合わせ', 'larubot']);
  // 選んであれば、読めないときも残る（見出しだけ直しても外れない）。外すと、どちらも消える
  const kept = fieldOf(await open(on, null), 'afterMeet') as unknown as Pick; assert.deepEqual([kept.value, kept.options.at(-1)!.label], ['lnk_A1b2C3', '続けて、日時を選んでもらう：30 分の打ち合わせ（いま選んでいます）']); assert.match(notes(await open(on, null)), /読めませんでした/);
  assert.equal((await save(on, { heading: '相談する', afterMeet: 'lnk_A1b2C3' }, null)).afterMeet, 'lnk_A1b2C3'); const off = await save(on, { afterMeet: '' }, L); assert.equal('afterMeet' in off || 'afterMeetName' in off, false);
  const { env } = envOf('admin', at(linked), { page: 'page-main', block: 'b-c' }, laru(L)); assert.equal((await failOf(run('edit.block.save', op(env, { afterMeet: 'lnk_Yoso' })))).extra.fields?.afterMeet, '選び直してください。');
  // まだつないでいない（メールで受け取る）ときは、出さない
  assert.equal(fieldOf(await open({ heading: 'お問い合わせ' }, L), 'afterMeet'), undefined);
});
