import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { cleanUpGoneCompany, goneLine } from '../lib/hp-account/company-gone.ts';
import { companyImageFolder, probeStorage } from '../lib/storage.ts';
import { watchStorage } from '../lib/storage-watch.ts';
import { memDb } from './_mem-db.ts';

type Sub = { id: string; status: string; start_date?: number; current_period_end?: number; cancel_at?: number | null; cancel_at_period_end?: boolean; metadata?: Record<string, string> };
function fakeStripe(subs: Sub[], o: { down?: boolean } = {}) {
  const calls: string[] = [];
  const get = (id: string) => subs.find((s) => s.id === id)!;
  return {
    calls,
    api: { subscriptions: {
      list: async () => { if (o.down) throw new Error('stripe_down'); return { data: subs }; },
      retrieve: async (id: string) => get(id),
      update: async (id: string, p: Record<string, unknown>) => { calls.push(`${id} ${JSON.stringify(p)}`); return Object.assign(get(id), p); },
      cancel: async (id: string) => { calls.push(`${id} cancel`); return Object.assign(get(id), { status: 'canceled' }); },
    } },
  };
}
function fakeBucket(files: string[], o: { fail?: boolean } = {}) {
  let left = [...files];
  return {
    left: () => left,
    api: {
      list: async (prefix = '') => (o.fail ? { data: null, error: { message: 'down' } }
        : { data: left.filter((f) => f.startsWith(`${prefix}/`)).map((f) => ({ name: f.slice(prefix.length + 1), id: f })), error: null }),
      remove: async (paths: string[]) => { left = left.filter((f) => !paths.includes(f)); return { data: paths.map((name) => ({ name })), error: null }; },
    },
  };
}
const DAY = 86400, now = Math.floor(Date.now() / 1000);
const tables = () => ({
  laruhp_company_plans: [
    { cid: 'c1', plan: 'hp', subscription_status: 'active', billing_source: 'stripe', stripe_customer_id: 'cus_1', stripe_subscription_id: 'sub_1', contract_starts_at: new Date((now - 400 * DAY) * 1000).toISOString(), store_ref: null },
    { cid: 'c2', plan: 'lite', subscription_status: 'active', billing_source: 'stripe', stripe_customer_id: 'cus_2', stripe_subscription_id: 'sub_2', contract_starts_at: null, store_ref: null },
    { cid: 'c3', plan: 'hp', subscription_status: 'active', billing_source: 'app_store', stripe_customer_id: null, stripe_subscription_id: null, contract_starts_at: null, store_ref: 'apple:1' },
    { cid: 'c4', plan: 'agency', subscription_status: 'active', billing_source: 'manual', stripe_customer_id: null, stripe_subscription_id: null, contract_starts_at: null, store_ref: null },
  ],
  laruhp_company_brand: [{ cid: 'c1' }, { cid: 'c2' }], laruhp_company_admin_notes: [{ cid: 'c1' }], laruhp_usage_budget: [{ cid: 'c1' }, { cid: 'c2' }],
  hp_company_payment_accounts: [{ company_public_id: 'c1' }, { company_public_id: 'c2' }],
});

test('消えた会社：写真・会社ごとの控えを消し、Web の契約は満了の日に解約する予約をする。ほかの会社には触らない', async () => {
  const db = memDb(tables()), bucket = fakeBucket(['company/c1/1.webp', 'company/c1/2.webp', 'company/c2/1.webp', 'u-1/1.webp', 'library/beauty/hero/0.webp']);
  const stripe = fakeStripe([{ id: 'sub_1', status: 'active', start_date: now - 400 * DAY, current_period_end: now + 10 * DAY, cancel_at: null, cancel_at_period_end: false }]);
  const r = await cleanUpGoneCompany(db as never, 'c1', { stripe: stripe.api as never, bucket: () => bucket.api as never });
  assert.deepEqual([r.photos, r.contract, r.left], [2, 'scheduled', []]);
  assert.deepEqual(stripe.calls, ['sub_1 {"cancel_at_period_end":true}']);
  assert.deepEqual(bucket.left(), ['company/c2/1.webp', 'u-1/1.webp', 'library/beauty/hero/0.webp']);
  assert.ok(db.tables.laruhp_company_plans.some((x) => x.cid === 'c1'), '請求が残っている間は、契約の行を残す');
  for (const t of ['laruhp_company_brand', 'laruhp_usage_budget']) assert.deepEqual(db.tables[t].map((x) => x.cid), ['c2']);
  assert.deepEqual(db.tables.hp_company_payment_accounts.map((x) => x.company_public_id), ['c2']);
  // 2 回目：もう予約してあるので、変えない
  const again = await cleanUpGoneCompany(db as never, 'c1', { stripe: stripe.api as never, bucket: () => bucket.api as never });
  assert.deepEqual([again.photos, again.contract, again.left, stripe.calls.length], [0, 'scheduled', [], 1]);
  assert.doesNotMatch(goneLine(again), /c1|sub_1/, '記録に、会社や契約の ID を出さない');
});

test('消えた会社：最低利用期間の途中なら、その終わりに解約する。契約が終わっていれば、契約の行も消す', async () => {
  const db = memDb(tables()), none = () => fakeBucket([]).api as never;
  const s = fakeStripe([{ id: 'sub_2', status: 'active', start_date: now - 30 * DAY, current_period_end: now + DAY, cancel_at: null }]);
  const r = await cleanUpGoneCompany(db as never, 'c2', { stripe: s.api as never, bucket: none });
  assert.equal(r.contract, 'scheduled'); assert.match(s.calls[0], /^sub_2 \{"cancel_at":\d+\}$/);
  const done = await cleanUpGoneCompany(db as never, 'c2', { stripe: fakeStripe([{ id: 'sub_2', status: 'canceled' }]).api as never, bucket: none });
  assert.deepEqual([done.contract, db.tables.laruhp_company_plans.some((x) => x.cid === 'c2')], ['none', false]);
});

test('消えた会社：アプリの購入は Stripe に触らず行を消す（止めるのは本人のストア）・個別のご契約は残す・行の無い会社も片付く', async () => {
  const db = memDb(tables()), s = fakeStripe([], { down: true }), none = () => fakeBucket([]).api as never;
  const app = await cleanUpGoneCompany(db as never, 'c3', { stripe: s.api as never, bucket: none });
  assert.deepEqual([app.contract, app.left, db.tables.laruhp_company_plans.some((x) => x.cid === 'c3')], ['none', [], false]);
  const manual = await cleanUpGoneCompany(db as never, 'c4', { stripe: s.api as never, bucket: none });
  assert.deepEqual([manual.contract, manual.left, db.tables.laruhp_company_plans.some((x) => x.cid === 'c4')], ['manual', [], true]);
  assert.deepEqual((await cleanUpGoneCompany(db as never, 'c9', { stripe: s.api as never, bucket: none })).left, []);
});

test('消えた会社：Stripe や写真の置き場所が止まっていれば、残りとして返す（毎日の処理がやり直す）。ほかの片付けは進める', async () => {
  const db = memDb(tables());
  const r = await cleanUpGoneCompany(db as never, 'c1', { stripe: fakeStripe([], { down: true }).api as never, bucket: () => fakeBucket([], { fail: true }).api as never });
  assert.deepEqual([r.left, r.contract], [['photos', 'contract'], 'unknown']);
  assert.deepEqual(db.tables.laruhp_company_brand.map((x) => x.cid), ['c2']);
  assert.ok(db.tables.laruhp_company_plans.some((x) => x.cid === 'c1'));
});

test('写真の場所：会社ごと。空の会社では作らない。上げる口は、置き場所の種類（S3・Supabase）を決めつけない', () => {
  assert.equal(companyImageFolder('0f8c-ab_1'), 'company/0f8c-ab_1'); assert.equal(companyImageFolder('a/../b'), 'company/a____b');
  assert.throws(() => companyImageFolder(''), /storage_company_invalid/); assert.throws(() => companyImageFolder('../'), /storage_company_invalid/);
  const route = fs.readFileSync(new URL('../app/api/images/upload/route.ts', import.meta.url), 'utf8');
  assert.doesNotMatch(route, /storageProvider/); assert.match(route, /companyImageFolder\(/);
});

test('写真：S3 に移したあとは、前の置き場所に残してある元の写真も消す。消せなければ、次の日にやり直す', async () => {
  const now = fakeBucket(['company/c9/1.webp']), before = fakeBucket(['company/c9/1.webp', 'company/c2/1.webp']);
  const s = fakeStripe([]);
  const r = await cleanUpGoneCompany(memDb(tables()) as never, 'c9', { stripe: s.api as never, bucket: () => now.api as never, old: () => before.api as never });
  assert.deepEqual([r.photos, r.left, now.left(), before.left()], [1, [], [], ['company/c2/1.webp']]);
  const down = await cleanUpGoneCompany(memDb(tables()) as never, 'c9', { stripe: s.api as never, bucket: () => fakeBucket([]).api as never, old: () => fakeBucket([], { fail: true }).api as never });
  assert.deepEqual(down.left, ['photos_old']);
});

test('写真の置き場所の確かめ：本当に置いて読む。1 回の失敗はやり直す。読めるが置けないときは、分けて言う', async () => {
  const mk = (o: { upFails?: number; list?: boolean }) => { let n = 0, body: Buffer | null = null; return {
    upload: async (_p: string, b: Buffer) => { if (n++ < (o.upFails ?? 0)) return { data: null, error: { message: 'Internal Server Error', status: 500 } }; body = b; return { data: { path: _p }, error: null }; },
    download: async () => ({ data: body ? new Blob([new Uint8Array(body)]) : null, error: body ? null : { message: 'not found' } }),
    list: async () => (o.list === false ? { data: null, error: { message: 'down' } } : { data: [], error: null }) }; };
  assert.deepEqual(await probeStorage(mk({}) as never, 1), { state: 'ok', why: '' });
  assert.equal((await probeStorage(mk({ upFails: 1 }) as never, 1)).state, 'ok');
  assert.deepEqual(await probeStorage(mk({ upFails: 9 }) as never, 1), { state: 'read_only', why: 'upload: 500 Internal Server Error' });
  assert.equal((await probeStorage(mk({ upFails: 9, list: false }) as never, 1)).state, 'error');
});

test('写真の置き場所の見張り：使えれば静か。使えなければ記録する（メールの設定が無ければ送らない）。Supabase を置き場所にしている間だけ、データベースも 1 回読む', async () => {
  const good = { upload: async (_p: string, b: Buffer) => { size = b.length; return { data: { path: _p }, error: null }; }, download: async () => ({ data: new Blob([new Uint8Array(size)]), error: null }), list: async () => ({ data: [], error: null }) };
  let size = 0; const asked: string[] = [];
  const connect = (url: string) => ({ from: (t: string) => ({ select: async () => { asked.push(`${url} ${t}`); return { error: null }; } }) });
  const laru = { LARUHP_ACCOUNTS: 'larubot', LARUBOT_ISSUER: 'https://larubot.example', LARUHP_PGRST_URL: 'http://127.0.0.1:1', LARUHP_PGRST_JWT_SECRET: 'x'.repeat(32), NEXT_PUBLIC_SUPABASE_URL: 'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_SERVICE_ROLE_KEY: 'k' };
  const env = (o: Record<string, string>) => ({ ...laru, ...o }) as unknown as NodeJS.ProcessEnv;
  const db = memDb({}) as never;
  assert.deepEqual(await watchStorage(db, env({ LARUHP_STORAGE: 'supabase' }), { bucket: () => good as never, connect: connect as never, waitMs: 1 }), { storage: 'ok', oldDb: 'ok' });
  assert.deepEqual(asked, ['https://abcdefghijklmnopqrst.supabase.co sites']);
  // S3 に替えたあとも、前の写真の URL が残っているもののために、起こしておく。やめると決めたら off
  assert.deepEqual(await watchStorage(db, env({ LARUHP_STORAGE: 's3' }), { bucket: () => good as never, connect: connect as never, waitMs: 1 }), { storage: 'ok', oldDb: 'ok' });
  assert.deepEqual(await watchStorage(db, env({ LARUHP_STORAGE: 's3', LARUHP_OLD_STORAGE: 'off' }), { bucket: () => good as never, connect: connect as never, waitMs: 1 }), { storage: 'ok', oldDb: 'not_used' });
  const said: string[] = [], real = console.error; console.error = (...a: unknown[]) => { said.push(a.join(' ')); };
  try {
    const down = { upload: async () => ({ data: null, error: { message: 'project paused', status: 540 } }), download: async () => ({ data: null, error: null }), list: async () => ({ data: null, error: { message: 'x' } }) };
    assert.deepEqual(await watchStorage(db, env({ LARUHP_STORAGE: 's3', LARUHP_OLD_STORAGE: 'off' }), { bucket: () => down as never, waitMs: 1 }), { storage: 'error', oldDb: 'not_used' });
  } finally { console.error = real; }
  assert.equal(said.length, 1); assert.match(said[0], /写真の置き場所 error upload: 540 project paused 知らせ=unavailable/);
});
