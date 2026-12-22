import test from 'node:test';
import assert from 'node:assert/strict';
import type { ApiResult, InternalApi } from '../lib/app-screens/internal-api.ts';
import type { Env, OpEnv } from '../lib/app-screens/registry.ts';
import { AppFail, type Block, type Screen } from '../lib/app-screens/wire.ts';
import { hpRegistry } from '../lib/app-screens/hp/index.ts';
import { siteMoreModule } from '../lib/app-screens/hp/site-more.ts';
import { lineChannelOf, lineProblem } from '../lib/contact-channels.ts';
import type { HpContext } from '../lib/hp-account/context.ts';

// アプリの「くわしい設定」（lib/app-screens/hp/site-more.ts）：閲覧パスワード・LINE・Webhook・フッター・計測。2026-12-22

const SITE = '11111111-1111-4111-8111-111111111111';
const LINE_ID = `U${'0a'.repeat(16)}`;
const TOKEN = 'line-channel-token-0123456789+/=';
type Call = { method: string; path: string; body?: unknown };
const ok = (data: unknown): ApiResult => ({ status: 200, ok: true, data });
const ctxOf = (perm: 'admin' | 'member' | 'readonly') => ({ mode: 'larubot', user: { id: 'u1', email: 'o@example.com' }, scope: { mode: 'larubot', userId: 'u1', cid: 'cmp_a', perm }, db: {}, service: () => ({}) }) as unknown as HpContext;
function envOf(perm: 'admin' | 'member' | 'readonly', settings: Record<string, unknown> = {}, extra: (c: Call) => ApiResult | undefined = () => undefined, params: Record<string, string> = {}) {
  const calls: Call[] = [];
  let site = { id: SITE, name: 'さくら珈琲店', slug: 'sakura', published: true, blocks_json: [], settings_json: settings, seo_json: {} };
  const api: InternalApi = async (method, path, body) => {
    const c = { method, path, body }; calls.push(c);
    const a = extra(c); if (a) return a;
    if (method === 'GET' && path === `/api/sites/${SITE}`) return ok({ site, content_version: 'v-1' });
    if (method === 'PUT' && path === `/api/sites/${SITE}`) { site = { ...site, settings_json: { ...site.settings_json, ...(body as { settings_json_patch: Record<string, unknown> }).settings_json_patch } }; return ok({ site, content_version: 'v-2' }); }
    if (path.endsWith('/webhook-logs')) return ok({ logs: [{ id: 'l1', name: '山田', webhook_status: 'success', webhook_at: '2026-12-22T01:00:00Z', webhook_code: '200' }, { id: 'l2', name: '佐藤', webhook_status: 'failed', webhook_at: '2026-12-22T00:00:00Z', webhook_code: '404' }] });
    return { status: 404, ok: false, data: { error: 'Not found' } };
  };
  const env: Env = { api, ctx: ctxOf(perm), params: { site: SITE, ...params }, now: new Date('2026-12-22T03:00:00Z'), ver: 2 };
  return { env, calls, settings: () => site.settings_json };
}
const op = (env: Env, values: Record<string, unknown> = {}): OpEnv => ({ ...env, values, ids: [], body: {} });
const run = (name: string, env: OpEnv) => hpRegistry.run(name, siteMoreModule.ops![name].method, env);
const failOf = async (p: Promise<unknown>): Promise<AppFail> => { try { await p; } catch (e) { assert.ok(e instanceof AppFail, String(e)); return e; } throw new Error('断られなかった'); };
const form = (sc: Screen, id: string) => sc.blocks.find((b) => b.type === 'form' && b.id === id) as Extract<Block, { type: 'form' }>;

test('閲覧パスワード：管理者だけ・短すぎるものは断る・外すと空にする', async () => {
  const a = envOf('admin');
  assert.match(String((await run('more.lock', op(a.env, { locked: true, sitePassword: ' himitsu ' }))).message), /パスワードを聞きます/);
  assert.equal(a.settings().sitePassword, 'himitsu');
  assert.equal((await failOf(run('more.lock', op(a.env, { locked: true, sitePassword: 'abc' })))).status, 400);
  await run('more.lock', op(a.env, { locked: false, sitePassword: 'himitsu' }));
  assert.equal(a.settings().sitePassword, '');
  assert.equal((await failOf(run('more.lock', op(envOf('member').env, { locked: true, sitePassword: 'himitsu' })))).status, 403);
  const sc = await hpRegistry.screen('hp.site.more', envOf('member', { sitePassword: 'himitsu' }).env);
  assert.equal(form(sc, 'lock').submit, undefined);
  assert.ok(form(sc, 'footer').submit, 'フッターは、メンバーも直せる');
});

test('LINE：トークンは画面に返さない・ID の形・トークンを空のまま保存すると前のもの・試しに送る', async () => {
  assert.deepEqual(lineChannelOf(`${TOKEN}\n${LINE_ID}`), { token: TOKEN, to: LINE_ID });
  assert.equal(lineChannelOf(`${TOKEN}\n`), null);
  const a = envOf('admin', {}, undefined);
  await run('more.line', op(a.env, { lineToken: ` ${TOKEN}\n`, lineTarget: LINE_ID }));
  assert.equal(a.settings().lineNotifyToken, `${TOKEN}\n${LINE_ID}`);
  const other = `C${'1b'.repeat(16)}`;
  await run('more.line', op(a.env, { lineToken: '', lineTarget: other }));
  assert.equal(a.settings().lineNotifyToken, `${TOKEN}\n${other}`);
  assert.deepEqual(Object.keys((await failOf(run('more.line', op(a.env, { lineToken: '', lineTarget: '@sakura' })))).extra.fields ?? {}), ['lineTarget']);
  const sc = await hpRegistry.screen('hp.site.more', a.env);
  assert.doesNotMatch(JSON.stringify(sc), /line-channel-token/);
  assert.deepEqual(form(sc, 'line').fields.map((f) => [f.key, (f as { set?: boolean }).set ?? null]), [['lineToken', true], ['lineTarget', null]]);
  const t = envOf('admin', { lineNotifyToken: `${TOKEN}\n${LINE_ID}` }, (c) => (c.path.endsWith('/notify-test') ? { status: 502, ok: false, data: { error: lineProblem(400) } } : undefined), { channel: 'line' });
  assert.match((await failOf(run('more.test', op(t.env)))).message, /友だちに追加していません/);
  assert.deepEqual(t.calls.at(-1), { method: 'POST', path: `/api/sites/${SITE}/notify-test`, body: { channel: 'line' } });
  await run('more.line.off', op(a.env));
  assert.equal(a.settings().lineNotifyToken, '');
});

test('Webhook：https だけ・空で止まる・送った記録を出す', async () => {
  const a = envOf('admin');
  for (const bad of ['http://x.example/a', 'https://localhost/a', 'https://user:pw@x.example/', 'ftp://x.example', 'abc']) assert.equal((await failOf(run('more.webhook', op(a.env, { webhookUrl: bad })))).status, 400, bad);
  await run('more.webhook', op(a.env, { webhookUrl: 'https://hooks.example.com/abc' }));
  const list = (await hpRegistry.screen('hp.site.more', a.env)).blocks.find((b) => b.type === 'list') as Extract<Block, { type: 'list' }>;
  assert.deepEqual(list.items.map((r) => [r.title, r.badge?.text]), [['山田', '届いた'], ['佐藤', '断られた（404）']]);
  await run('more.webhook', op(a.env, { webhookUrl: '' }));
  assert.equal(a.settings().webhookUrl, '');
});

test('フッター・計測：初めの中身・リンクの行き先の形・ほかの設定は変えない', async () => {
  const a = envOf('member', { globalFooter: { sns: [{ platform: 'x', url: 'https://x.com/a' }] }, clarityId: 'old123' });
  const sc = await hpRegistry.screen('hp.site.more', a.env);
  const v = Object.fromEntries(form(sc, 'footer').fields.map((f) => [f.key, (f as { value?: unknown }).value]));
  assert.deepEqual([v.enabled, v.logo, v.copyright], [false, 'さくら珈琲店', '© 2026 さくら珈琲店']);
  await run('more.footer', op(a.env, { ...v, enabled: true, tagline: '東京都渋谷区 1-1', links: [{ id: 'n1', label: 'プライバシーポリシー', href: 'https://x.example/privacy' }, { id: 'n2', label: '', href: '' }] }));
  const f = a.settings().globalFooter as Record<string, unknown>;
  assert.deepEqual([f.enabled, f.tagline, f.links, f.sns], [true, '東京都渋谷区 1-1', [{ label: 'プライバシーポリシー', href: 'https://x.example/privacy' }], [{ platform: 'x', url: 'https://x.com/a' }]]);
  assert.equal((await failOf(run('more.footer', op(a.env, { ...v, enabled: true, links: [{ label: 'だめ', href: 'javascript:alert(1)' }] })))).status, 400);
  await run('more.extra', op(a.env, { clarityId: 'abc123xyz', customCss: '' }));
  assert.equal(a.settings().clarityId, 'abc123xyz');
  assert.equal((await failOf(run('more.extra', op(envOf('readonly').env, { clarityId: '' })))).status, 403);
});
