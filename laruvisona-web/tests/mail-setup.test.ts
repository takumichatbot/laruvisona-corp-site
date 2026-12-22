import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { forgetWebhookSecret, MAIL_EVENTS, mailSetup, resendWebhookSecret, webhookEndpoint, type MailClient } from '../lib/mail-setup';

delete process.env.RESEND_WEBHOOK_SECRET;
const URL1 = 'https://laruvisona.jp/api/resend/webhook';
type Hook = { id: string; endpoint: string; status: string; events: string[] | null };
function fake(hooks: Hook[], o: { listError?: { name: string; statusCode: number } } = {}) {
  const calls: string[] = [];
  const client: MailClient = {
    webhooks: {
      list: async () => { calls.push('list'); return o.listError ? { data: null, error: o.listError } : { data: { data: hooks }, error: null }; },
      get: async (id) => { calls.push(`get ${id}`); return { data: { signing_secret: `whsec_${id}` }, error: null }; },
      create: async (p) => { calls.push(`create ${p.endpoint} ${p.events.length}`); hooks.push({ id: 'new', endpoint: p.endpoint, status: 'enabled', events: p.events }); return { data: { id: 'new' }, error: null }; },
      update: async (id, p) => { calls.push(`update ${id} ${p.status} ${p.events?.length}`); return { data: { id }, error: null }; },
    },
    domains: {
      list: async () => ({ data: { data: [{ id: 'd1', name: 'laruvisona.jp', status: 'verified' }] }, error: null }),
      get: async () => ({ data: { open_tracking: true, click_tracking: false, tracking_subdomain: 'links' }, error: null }),
    },
  };
  return { client, calls };
}

test('メールの設定：読むだけのときは、何も足さない・直さない', async () => {
  const a = fake([]);
  assert.deepEqual(await mailSetup({ apply: false, client: a.client, endpoint: URL1 }), {
    key: 'ok', webhook: 'missing', domains: [{ name: 'laruvisona.jp', status: 'verified', open: true, click: false, tracking: 'links' }],
  });
  assert.deepEqual(a.calls, ['list']);
  const off = fake([{ id: 'a', endpoint: `${URL1}/`, status: 'disabled', events: [...MAIL_EVENTS] }]);
  assert.equal((await mailSetup({ apply: false, client: off.client, endpoint: URL1 })).webhook, 'disabled');
  const few = fake([{ id: 'a', endpoint: URL1, status: 'enabled', events: ['email.delivered'] }]);
  assert.equal((await mailSetup({ apply: false, client: few.client, endpoint: URL1 })).webhook, 'events');
});

test('メールの設定：足す・直すのは apply のときだけ。よその受け口には触らない', async () => {
  const other = { id: 'x', endpoint: 'https://larubot.tokyo/hook', status: 'enabled', events: ['email.sent'] };
  const a = fake([{ ...other }]);
  assert.equal((await mailSetup({ apply: true, client: a.client, endpoint: URL1 })).webhook, 'created');
  assert.deepEqual(a.calls, ['list', `create ${URL1} ${MAIL_EVENTS.length}`]);
  assert.equal((await mailSetup({ apply: true, client: a.client, endpoint: URL1 })).webhook, 'ok', '2 回目は何もしない');
  assert.equal(a.calls.length, 3);
  const b = fake([{ ...other }, { id: 'a', endpoint: URL1, status: 'disabled', events: ['email.sent', 'email.delivered'] }]);
  assert.equal((await mailSetup({ apply: true, client: b.client, endpoint: URL1 })).webhook, 'updated');
  assert.deepEqual(b.calls, ['list', `update a enabled ${MAIL_EVENTS.length + 1}`], '前からある出来事は残して、足りない分を足す');
});

test('メールの設定：鍵が無い・送るだけの鍵・Resend が答えないとき', async () => {
  assert.deepEqual(await mailSetup({ apply: true, client: null }), { key: 'missing', webhook: 'unknown', domains: [] });
  const r = fake([], { listError: { name: 'restricted_api_key', statusCode: 401 } });
  assert.equal((await mailSetup({ apply: true, client: r.client })).key, 'restricted');
  assert.deepEqual(r.calls, ['list']);
  assert.equal((await mailSetup({ apply: true, client: fake([], { listError: { name: 'internal_server_error', statusCode: 500 } }).client })).key, 'error');
});

test('受け口の署名の鍵：環境変数が先・無ければ Resend から 1 回だけ読む・見つからないときも 10 分は探し直さない', async () => {
  let t = 1_000; const now = () => t;
  const a = fake([{ id: 'other', endpoint: 'https://example.com/x', status: 'enabled', events: [] }, { id: 'a', endpoint: URL1, status: 'enabled', events: [] }]);
  forgetWebhookSecret();
  assert.equal(await resendWebhookSecret({ client: a.client, endpoint: URL1, now }), 'whsec_a');
  assert.equal(await resendWebhookSecret({ client: a.client, endpoint: URL1, now }), 'whsec_a');
  assert.deepEqual(a.calls, ['list', 'get a']);
  forgetWebhookSecret();
  const b = fake([]);
  assert.equal(await resendWebhookSecret({ client: b.client, endpoint: URL1, now }), null);
  assert.equal(await resendWebhookSecret({ client: b.client, endpoint: URL1, now }), null);
  assert.equal(b.calls.length, 1);
  t += 11 * 60_000; await resendWebhookSecret({ client: b.client, endpoint: URL1, now });
  assert.equal(b.calls.length, 2);
  forgetWebhookSecret();
  process.env.RESEND_WEBHOOK_SECRET = 'whsec_env';
  assert.equal(await resendWebhookSecret({ client: b.client, endpoint: URL1, now }), 'whsec_env');
  assert.equal(b.calls.length, 2);
  delete process.env.RESEND_WEBHOOK_SECRET;
  assert.equal(webhookEndpoint({ NEXT_PUBLIC_APP_URL: 'https://laruvisona.jp/' }), URL1);
});

test('鍵の中身は、答えにもログにも出さない・受け口は署名を確かめる', () => {
  const read = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.doesNotMatch(read('app/api/cron/mail-setup/route.ts'), /signing_secret|WEBHOOK_SECRET/);
  assert.match(read('app/api/resend/webhook/route.ts'), /await resendWebhookSecret\(\)[\s\S]*webhooks\.verify\(/);
  assert.match(read('server.js'), /LARUHP_RESEND_WEBHOOK_AUTO === '1' \? '\?apply=1' : ''/);
});
