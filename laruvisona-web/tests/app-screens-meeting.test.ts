import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api.ts';
import type { Env, OpEnv } from '../lib/app-screens/registry.ts';
import { AppFail, type Block, type Screen } from '../lib/app-screens/wire.ts';
import { hpRegistry } from '../lib/app-screens/hp/index.ts';
import { editorModule } from '../lib/app-screens/hp/editor.ts';
import type { HpContext } from '../lib/hp-account/context.ts';
import { meetingPatch, parseMeetings, type MeetingAnswer } from '../lib/meetings.ts';

// アプリ：「打ち合わせの予約」の節（lib/app-screens/hp/meeting.ts）。2026-12-28
const SITE = '11111111-1111-4111-8111-111111111111', LINKS = parseMeetings({ items: [
  { id: 'lnk_A1b2C3', name: '30 分の打ち合わせ', minutes: 30, place: 'meet', member: { id: 12, name: '山田 太郎' }, active: true, url: 'https://larubot.tokyo/meet/mihon/30min' },
  { id: 'lnk_D4e5F6', name: 'じっくり相談', minutes: 60, place: 'visit', member: { id: 13, name: '見本 花子' }, active: false, url: 'https://larubot.tokyo/meet/mihon/60min' }], max: 1, can_add: false });
const OK: MeetingAnswer = { state: 'ok', ...LINKS }, NONE: MeetingAnswer = { state: 'ok', items: [], max: 1, canAdd: true }, DOWN: MeetingAnswer = { state: 'down', items: [], max: null, canAdd: false };
const chosen = { heading: '打ち合わせ', subtext: '', ...meetingPatch(LINKS.items[0]) };
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
type Saved = { blocks_json: { pages: Array<{ blocks: Array<{ type: string; data: Record<string, unknown> }> }> } };
function envOf(answer: MeetingAnswer, data: Record<string, unknown> = {}, ver = 7) {
  const puts: Saved[] = []; const site = { id: SITE, name: '見本設計', slug: 'mihon', published: true, blocks_json: [{ id: 'm1', type: 'meeting', data }], settings_json: {}, seo_json: {} };
  const api: InternalApi = async (method, path, body) => {
    if (path === '/api/hp/meetings') return ok(answer);
    if (path === `/api/sites/${SITE}`) { if (method === 'PUT') puts.push(body as Saved); return ok({ site: method === 'PUT' ? { ...site, ...(body as object) } : site, content_version: 'v1' }); }
    if (path === '/api/ai/section-proposal') return ok({ available: true });
    return { status: 404, ok: false, data: {} };
  };
  const q = { select: () => q, eq: () => q, maybeSingle: async () => ({ data: { plan: 'hp', subscription_status: 'active' }, error: null }) }, db = { from: () => q };
  const ctx = { mode: 'larubot', user: { id: 'u1', email: 'o@example.com' }, scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm: 'admin' }, db, service: () => db } as unknown as HpContext;
  const env: Env = { api, ctx, params: { site: SITE, page: 'page-main', block: 'm1' }, now: new Date('2026-12-28T00:00:00Z'), ver };
  return { env, puts };
}
const form = (sc: Screen) => sc.blocks.find((b) => b.type === 'form' && b.id === 'block') as Extract<Block, { type: 'form' }>;
const save = (env: Env, values: Record<string, unknown>) => hpRegistry.run('edit.block.save', editorModule.ops!['edit.block.save'].method, { ...env, values, ids: [], body: {} } as OpEnv);
const notes = (sc: Screen) => sc.blocks.filter((b) => b.type === 'note').map((b) => (b as { text: string }).text).join('｜');
async function live<T>(fn: () => Promise<T>): Promise<T> { const k = 'NEXT_PUBLIC_LARUHP_MEETINGS_PREVIEW', was = process.env[k]; process.env[k] = '1'; try { return await fn(); } finally { if (was === undefined) delete process.env[k]; else process.env[k] = was; } }
const addTypes = async (ver: number) => { const sc = await hpRegistry.screen('hp.edit.page', envOf(OK, {}, ver).env), list = sc.blocks.find((b) => b.type === 'list' && b.id === 'blocks') as Extract<Block, { type: 'list' }>; const f = (list.add as { input: Array<{ options: Array<{ value: string }> }> }).input[0]; return f.options.map((o) => o.value); };

test('足せる節に出るのは、使えるようになってから・このアプリのプレビューが描ける版から', async () => {
  assert.equal((await addTypes(7)).includes('meeting'), false, 'larubot の一段目の前');
  await assert.rejects(hpRegistry.run('edit.block.add', 'POST', { ...envOf(OK).env, values: { type: 'meeting' }, ids: [], body: {} } as OpEnv), (e: unknown) => e instanceof AppFail);
  await live(async () => { assert.equal((await addTypes(7)).includes('meeting'), true); assert.equal((await addTypes(6)).includes('meeting'), false, '前の版のアプリ'); });
});
test('リンクから選ぶ：だれの・何分の・どこで会うかが分かる。選んで保存すると、番号・URL・名前が節に入る', async () => {
  const { env, puts } = envOf(OK, { heading: '打ち合わせ', link: '' }), sc = await hpRegistry.screen('hp.edit.block', env), f = form(sc).fields.find((x) => x.key === 'link') as { type: string; value: unknown; options: Array<{ label: string }> };
  assert.equal(f.type, 'select'); assert.equal(f.value, null); assert.deepEqual(f.options.map((o) => o.label), ['30 分の打ち合わせ（山田 太郎・Google Meet）', 'じっくり相談（60 分・見本 花子・来てもらう）：いまは受付を止めています']); assert.equal(notes(sc), '');
  await save(env, { heading: '無料相談のご予約', subtext: 'お気軽に', link: 'lnk_A1b2C3' });
  assert.deepEqual(puts[0].blocks_json.pages[0].blocks[0].data, { heading: '無料相談のご予約', subtext: 'お気軽に', link: 'lnk_A1b2C3', linkUrl: 'https://larubot.tokyo/meet/mihon/30min', linkName: '30 分の打ち合わせ', minutes: 30, place: 'meet' });
});
test('1 本も無い：作り方を書く。読めない・見つからない・止めてある：そのとおりに書く', async () => {
  const none = await hpRegistry.screen('hp.edit.block', envOf(NONE, { link: '' }).env); assert.match(notes(none), /「チャット」のメニューから「日程調整」/); assert.equal((form(none).fields.find((x) => x.key === 'link') as { options: unknown[] }).options.length, 0);
  assert.match(notes(await hpRegistry.screen('hp.edit.block', envOf(DOWN, chosen).env)), /読めませんでした/); assert.match(notes(await hpRegistry.screen('hp.edit.block', envOf(NONE, chosen).env)), /見つかりません/);
  assert.match(notes(await hpRegistry.screen('hp.edit.block', envOf(OK, meetingPatch(LINKS.items[1])).env)), /受付を止めています/);
});
test('larubot を読めないときに見出しだけ直しても、選んである分は外れない。一覧に無い番号は受けない', async () => {
  const d = envOf(DOWN, chosen); assert.equal((form(await hpRegistry.screen('hp.edit.block', d.env)).fields.find((x) => x.key === 'link') as { value: unknown }).value, 'lnk_A1b2C3');
  await save(d.env, { heading: '相談の予約', subtext: '', link: 'lnk_A1b2C3' }); const data = d.puts[0].blocks_json.pages[0].blocks[0].data; assert.deepEqual([data.heading, data.link, data.linkUrl], ['相談の予約', 'lnk_A1b2C3', 'https://larubot.tokyo/meet/mihon/30min']);
  const x = envOf(OK, chosen); await assert.rejects(save(x.env, { link: 'lnk_YosoNoKaisha' }), (e: unknown) => e instanceof AppFail && !!e.extra.fields?.link); assert.equal(x.puts.length, 0);
});
