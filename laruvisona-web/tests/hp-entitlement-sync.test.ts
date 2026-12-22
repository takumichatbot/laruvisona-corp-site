import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  postEntitlement, entitlementChange, entitlementPlan, nextRecord, syncSiteEntitlement, syncUserEntitlement,
  retryPendingEntitlements, entitlementBeforeSiteDelete, RETRY_DELAYS_MS, ENT_KEY, type EntRecord,
} from '../lib/hp-entitlement-sync';
import { afterBillingChange, beforeCancel, reactivateWhenReady, PT_EXCLUDED_PUBLIC_IDS, PT_EXCLUDED_SITE_IDS } from '../lib/publication-target-sync';

process.env.LARU_HP_API_SECRET = 'unit-test-secret';
process.env.LARUBOT_API_URL = 'https://laru.test';
delete process.env.HP_ARTICLES_READY_ORIGIN;
delete process.env.RESEND_API_KEY;

const USER = '7c9e6679-7425-40de-944b-e07fc1f90ae7';
const SITE_ID = '11111111-1111-4111-8111-111111111111';
const T1 = '2026-10-05T01:00:00.000Z', T2 = '2026-10-05T02:00:00.000Z';
type Reply = { status: number; body?: unknown } | 'throw';
type Call = { url: string; body: Record<string, unknown> | null; headers: Headers };

/** LARUbot の代わり（/api/hp/entitlement・publication-target・記事一覧） */
function harness(ent: Reply[], pt: Reply[] = [{ status: 200, body: { ok: true, changed: true, registration: { state: 'active' } } }], articles = 200) {
  const calls: Call[] = [], logs: string[] = [], sleeps: number[] = [];
  let ei = 0, pi = 0;
  const reply = (r: Reply) => { if (r === 'throw') throw new Error('network'); return new Response(JSON.stringify(r.body ?? {}), { status: r.status, headers: { 'content-type': 'application/json' } }); };
  const fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, body: init?.body ? JSON.parse(String(init.body)) : null, headers: new Headers(init?.headers) });
    if (url.endsWith('/articles')) return new Response('', { status: articles });
    if (url.endsWith('/api/hp/entitlement')) return reply(ent[Math.min(ei++, ent.length - 1)]);
    return reply(pt[Math.min(pi++, pt.length - 1)]);
  }) as typeof fetch;
  return { calls, logs, sleeps, deps: { fetch: fetchImpl, sleep: async (ms: number) => { sleeps.push(ms); }, log: (_l: string, line: Record<string, unknown>) => { logs.push(JSON.stringify(line)); } } };
}
const APPLIED = { status: 200, body: { ok: true, applied: true, reason: 'applied', entitlement: { plan: 'starter', bot: true, seo: true } } };

/** 偽の DB（sites・profiles）。settings_json->key->>status の絞り込みも本物と同じ意味で */
function fakeDb(sites: Array<Record<string, unknown>>, profile = { plan: 'hp-bot-seo', subscription_status: 'active' }) {
  let clock = 0;
  const hooks: { beforeUpdate?: (rows: Array<Record<string, unknown>>) => void } = {};
  const pick = (row: Record<string, unknown>, k: string) => {
    if (!k.includes('->')) return row[k];
    const [col, ...path] = k.split(/->>?/);
    return path.reduce<unknown>((v, p) => (v && typeof v === 'object' ? (v as Record<string, unknown>)[p] : undefined), row[col]);
  };
  return {
    sites,
    hooks,
    from(t: string) {
      const rows = t === 'sites' ? sites : [{ id: USER, ...profile }];
      return {
        select() {
          const filters: Array<[string, string]> = [];
          const run = () => Promise.resolve({ data: rows.filter((r) => filters.every(([k, v]) => String(pick(r, k)) === v)).map((r) => JSON.parse(JSON.stringify(r))), error: null });
          const q = {
            eq(k: string, v: string) { filters.push([k, v]); return q; },
            order() { return q; },   // 件数が少ないので並べ替えは見ない（取り出しの順は publication-recovery.test.ts で確かめる）
            limit() { return run(); },
            maybeSingle() { return run().then((r) => ({ data: r.data[0] ?? null, error: null })); },
            then(res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) { return run().then(res, rej); },
          };
          return q;
        },
        update(v: Record<string, unknown>) {
          // 本物と同じく、条件に合う行だけ書き換え、updated_at を進める（読んだときのままかの確かめに使う）
          const conds: Array<[string, string]> = [];
          const q = {
            eq(k: string, val: string) { conds.push([k, val]); return q; },
            select() {
              if (hooks.beforeUpdate) hooks.beforeUpdate(rows);
              const hit = rows.filter((r) => conds.every(([k, val]) => String(r[k]) === String(val)));
              hit.forEach((r) => { Object.assign(r, JSON.parse(JSON.stringify(v))); r.updated_at = `t${++clock}`; });
              return Promise.resolve({ data: hit.map((r) => ({ id: r.id })), error: null });
            },
          };
          return q;
        },
      };
    },
  };
}
const site = (extra: Record<string, unknown> = {}) => ({ id: SITE_ID, user_id: USER, slug: 'midori', custom_domain: null, published: true, settings_json: { larubotPublicId: 'pid-1', laruseoPublicId: 'pid-1', laruseo: true, ...extra } });
const record = (s: Record<string, unknown>) => (s.settings_json as Record<string, unknown>)[ENT_KEY] as EntRecord;

test('送る中身：仕様の口・register と同じ鍵ヘッダー・public_id/site_id/user_id/plan/state/event_at。ログに鍵を出さない', async () => {
  const h = harness([APPLIED]);
  const r = await postEntitlement({ publicId: 'pid-1', siteId: SITE_ID, userId: USER, plan: 'hp-bot-seo', state: 'active', eventAt: T1, event: 'x' }, h.deps);
  assert.equal(r.kind, 'done');
  assert.equal(h.calls[0].url, 'https://laru.test/api/hp/entitlement');
  assert.equal(h.calls[0].headers.get('x-laru-secret'), 'unit-test-secret');
  assert.deepEqual(h.calls[0].body, { public_id: 'pid-1', site_id: SITE_ID, user_id: USER, plan: 'hp-bot-seo', state: 'active', event_at: T1 });
  assert.ok(!h.logs.join('').includes('unit-test-secret'));
});

test('duplicate / stale は正常応答（再送しない・失敗にしない）', async () => {
  for (const reason of ['duplicate', 'stale']) {
    const h = harness([{ status: 200, body: { ok: true, applied: false, reason } }]);
    const r = await postEntitlement({ publicId: 'p', siteId: SITE_ID, userId: USER, plan: 'hp', state: 'active', eventAt: T1, event: 'x' }, h.deps);
    assert.deepEqual([r.kind, (r as { result: string }).result, h.calls.length], ['done', reason, 1]);
  }
});

test('4xx は再送しない（1 回）。5xx・通信エラーだけ指数バックオフで 3 回まで', async () => {
  for (const status of [400, 401, 404, 409]) {
    const h = harness([{ status, body: { code: 'site_mismatch' } }]);
    const r = await postEntitlement({ publicId: 'p', siteId: SITE_ID, userId: USER, plan: 'hp', state: 'active', eventAt: T1, event: 'x' }, h.deps);
    assert.deepEqual([r.kind, (r as { retryable: boolean }).retryable, h.calls.length], ['failed', false, 1], String(status));
  }
  const h = harness([{ status: 503 }, 'throw', { status: 502 }, { status: 500 }]);
  const r = await postEntitlement({ publicId: 'p', siteId: SITE_ID, userId: USER, plan: 'hp', state: 'active', eventAt: T1, event: 'x' }, h.deps);
  assert.deepEqual([r.kind, (r as { retryable: boolean }).retryable, h.calls.length, h.sleeps], ['failed', true, 4, [300, 900, 2700]]);
});

test('plan：HP のプラン ID をそのまま送る。Bot Lite（lite）と Standard（hp-bot）は別の値。知らない値は送らない', () => {
  assert.deepEqual(['hp', 'lite', 'hp-bot', 'hp-bot-seo', 'agency'].map(entitlementPlan), ['hp', 'lite', 'hp-bot', 'hp-bot-seo', 'agency']);
  assert.notEqual(entitlementPlan('lite'), entitlementPlan('hp-bot'));
  assert.deepEqual([null, '', 'starter', 'pro', 'laru-cloud', 'toString'].map(entitlementPlan), [null, null, null, null, null, null]);
});

test('いつ送るか：新規・再契約・上げ下げは送る。解約予約・支払い遅延・回復・同じプランは送らない（権利を止めない）', () => {
  const A = (plan: string | null, status: string | null) => ({ plan, status });
  assert.deepEqual(entitlementChange(A(null, null), A('hp-bot', 'active')), { plan: 'hp-bot', state: 'active' });          // 新規
  assert.deepEqual(entitlementChange(A(null, 'canceled'), A('hp-bot-seo', 'active')), { plan: 'hp-bot-seo', state: 'active' }); // 再契約
  assert.deepEqual(entitlementChange(A('hp-bot', 'active'), A('hp-bot-seo', 'active')), { plan: 'hp-bot-seo', state: 'active' }); // 上げ
  assert.deepEqual(entitlementChange(A('hp-bot-seo', 'active'), A('lite', 'active')), { plan: 'lite', state: 'active' });      // 下げ
  assert.deepEqual(entitlementChange(A('hp-bot', 'active'), A('hp', 'active')), { plan: 'hp', state: 'active' });              // Bot を外す
  assert.equal(entitlementChange(A('hp-bot', 'active'), A('hp-bot', 'active')), null);       // 解約予約（期間中は同じ）
  assert.equal(entitlementChange(A('hp-bot', 'active'), A('hp-bot', 'past_due')), null);     // 支払い遅延
  assert.equal(entitlementChange(A('hp-bot', 'past_due'), A('hp-bot', 'active')), null);     // 回復
  assert.equal(entitlementChange(A('hp-bot', 'active'), A('hp-bot', 'canceled')), null);     // 解約は beforeCancel で（実際に終わったとき）
  assert.equal(entitlementChange(A('hp', 'active'), A('mystery', 'active')), null);
});

test('再送の控え：event_at は再送でも同じ。1分→5分→30分…、24 時間届かなければあきらめて運営へ', () => {
  const now = new Date(T2);
  const input = { plan: 'hp-bot', state: 'active' as const, eventAt: T1, userId: USER, event: 'x' };
  const fail = { kind: 'failed' as const, status: 503, code: null, retryable: true, attempts: 4 };
  const r1 = nextRecord(null, input, fail, now);
  assert.deepEqual([r1.status, r1.event_at, r1.attempts, Date.parse(r1.next_at!) - now.getTime()], ['pending', T1, 1, RETRY_DELAYS_MS[0]]);
  const r2 = nextRecord(r1, input, fail, now);
  assert.deepEqual([r2.attempts, Date.parse(r2.next_at!) - now.getTime(), r2.first_failed_at], [2, RETRY_DELAYS_MS[1], r1.first_failed_at]);
  const late = nextRecord(r2, input, fail, new Date(Date.parse(r1.first_failed_at!) + 24 * 3600_000));
  assert.deepEqual([late.status, late.next_at], ['failed', null]);
  const four = nextRecord(null, input, { ...fail, status: 409, retryable: false }, now);
  assert.deepEqual([four.status, four.next_at], ['failed', null]);
});

test('サイトごとの同期：成功は synced。5xx は pending（次の時刻つき）。同じ内容は送り直さない。新しい控えを古い状態で上書きしない', async () => {
  const db = fakeDb([site()]);
  let h = harness([APPLIED]);
  await syncSiteEntitlement(db, db.sites[0] as never, { plan: 'hp-bot-seo', state: 'active', eventAt: T1, event: 'x' }, h.deps);
  assert.deepEqual([record(db.sites[0]).status, record(db.sites[0]).event_at, record(db.sites[0]).result], ['synced', T1, 'applied']);
  h = harness([APPLIED]);
  const again = await syncSiteEntitlement(db, db.sites[0] as never, { plan: 'hp-bot-seo', state: 'active', eventAt: T1, event: 'x' }, h.deps);
  assert.deepEqual([again.kind, h.calls.length], ['skipped', 0]);
  h = harness([{ status: 503 }]);
  await syncSiteEntitlement(db, db.sites[0] as never, { plan: 'hp-bot', state: 'active', eventAt: T2, event: 'down' }, h.deps);
  assert.deepEqual([record(db.sites[0]).status, record(db.sites[0]).event_at, !!record(db.sites[0]).next_at], ['pending', T2, true]);
  h = harness([APPLIED]);
  const older = await syncSiteEntitlement(db, db.sites[0] as never, { plan: 'hp-bot-seo', state: 'active', eventAt: T1, event: 'late' }, h.deps);
  assert.deepEqual([older.kind, h.calls.length, record(db.sites[0]).event_at], ['skipped', 0, T2], '順序の逆転：古いイベントは送らない・控えも戻さない');
  // 直接契約・public_id・記事の設定は触らない
  assert.equal((db.sites[0].settings_json as Record<string, unknown>).larubotPublicId, 'pid-1');
});

test('再送：時刻を過ぎた pending だけ、控えた event_at のまま。成功したら（SEO 再追加なら）そのあと公開先を reactivate', async () => {
  const pending: EntRecord = { plan: 'hp-bot-seo', state: 'active', event_at: T1, user_id: USER, event: 'readd', status: 'pending', attempts: 1, first_failed_at: T1, next_at: T1, last_http: 503, last_code: null, result: null, reactivate_pt: true };
  const db = fakeDb([site({ [ENT_KEY]: pending }), { ...site({ [ENT_KEY]: { ...pending, next_at: '2999-01-01T00:00:00.000Z' } }), id: '22222222-2222-4222-8222-222222222222', settings_json: { larubotPublicId: 'pid-2', [ENT_KEY]: { ...pending, next_at: '2999-01-01T00:00:00.000Z' } } }]);
  const h = harness([APPLIED]);
  const c = await retryPendingEntitlements(db, { ...h.deps, now: () => new Date(T2) });
  assert.deepEqual(c, { due: 1, more: false, done: 1, pending: 0, failed: 0 });
  const ent = h.calls.filter((x) => x.url.endsWith('/api/hp/entitlement'));
  assert.deepEqual([ent.length, ent[0].body?.event_at, ent[0].body?.public_id], [1, T1, 'pid-1']);
  const order = h.calls.map((x) => (x.url.endsWith('/entitlement') ? 'entitlement' : x.url.endsWith('/articles') ? 'articles' : String(x.body?.action)));
  assert.deepEqual(order, ['entitlement', 'articles', 'reactivate']);
  assert.equal(record(db.sites[0]).status, 'synced');
});

test('SEO の再追加：entitlement が成功してから reactivate（いまの canonical_base）。entitlement が再送待ちなら reactivate しない', async () => {
  let db = fakeDb([site()]);
  let h = harness([APPLIED]);
  await afterBillingChange(db, USER, { plan: 'hp-bot', status: 'active' }, { plan: 'hp-bot-seo', status: 'active' }, 'upgrade', { ...h.deps, eventAt: T1 });
  const order = h.calls.map((x) => (x.url.endsWith('/entitlement') ? 'entitlement' : x.url.endsWith('/articles') ? 'articles' : String(x.body?.action)));
  assert.deepEqual(order, ['entitlement', 'articles', 'reactivate']);
  assert.equal(h.calls[2].body?.canonical_base, 'https://laruvisona.jp/hp/midori');
  db = fakeDb([site()]);
  h = harness([{ status: 503 }]);
  await afterBillingChange(db, USER, { plan: 'hp-bot', status: 'active' }, { plan: 'hp-bot-seo', status: 'active' }, 'upgrade', { ...h.deps, eventAt: T1 });
  assert.ok(!h.calls.some((x) => x.body?.action === 'reactivate'));
  assert.deepEqual([record(db.sites[0]).status, record(db.sites[0]).reactivate_pt], ['pending', true]);
  // 時刻が無い呼び出しでは送らない（作らない）
  h = harness([APPLIED]);
  await afterBillingChange(fakeDb([site()]), USER, { plan: 'hp-bot', status: 'active' }, { plan: 'lite', status: 'active' }, 'x', h.deps);
  assert.equal(h.calls.filter((x) => x.url.endsWith('/entitlement')).length, 0);
});

test('reactivate：未登録（409 not_registered）なら register で作る', async () => {
  const h = harness([APPLIED], [{ status: 409, body: { code: 'not_registered' } }, { status: 200, body: { ok: true, registration: { state: 'active' } } }]);
  const r = await reactivateWhenReady(site() as never, { event: 'x', ownerSeo: true }, h.deps);
  assert.equal(r.kind, 'done');
  assert.deepEqual(h.calls.filter((x) => x.body?.action).map((x) => x.body?.action), ['reactivate', 'register']);
});

test('解約：公開先を retire してから cancelled（plan は最後のもの）。Bot だけのプランでも送る。公開先を止められなければ送らない（保留）', async () => {
  let h = harness([APPLIED], [{ status: 200, body: { ok: true, registration: { state: 'retired' } } }]);
  assert.equal(await beforeCancel(fakeDb([site()]), USER, 'hp-bot-seo', 'cancel', { ...h.deps, eventAt: T1 }), true);
  const order = h.calls.map((x) => (x.url.endsWith('/entitlement') ? `entitlement:${x.body?.state}` : String(x.body?.action)));
  assert.deepEqual(order, ['retire', 'entitlement:cancelled']);
  assert.equal(h.calls[1].body?.plan, 'hp-bot-seo');
  h = harness([APPLIED]);
  await beforeCancel(fakeDb([site()]), USER, 'lite', 'cancel', { ...h.deps, eventAt: T1 });
  assert.deepEqual(h.calls.map((x) => x.body?.state), ['cancelled']);
  h = harness([APPLIED], [{ status: 503 }]);
  assert.equal(await beforeCancel(fakeDb([site()]), USER, 'hp-bot-seo', 'cancel', { ...h.deps, eventAt: T1 }), false);
  assert.ok(!h.calls.some((x) => x.url.endsWith('/entitlement')));
  // entitlement が届かなくても解約は止めない（再送待ち）
  const db = fakeDb([site()]);
  h = harness([{ status: 503 }]);
  assert.equal(await beforeCancel(db, USER, 'lite', 'cancel', { ...h.deps, eventAt: T1 }), true);
  assert.equal(record(db.sites[0]).status, 'pending');
});

test('サイト削除：site_deleted をその場で送る。5xx・通信エラーなら削除を保留、4xx は運営へ知らせて進める', async () => {
  let h = harness([APPLIED]);
  assert.equal(await entitlementBeforeSiteDelete(fakeDb([]), site() as never, 'hp-bot', h.deps), true);
  assert.deepEqual([h.calls[0].body?.state, h.calls[0].body?.plan, h.calls[0].body?.site_id], ['site_deleted', 'hp-bot', SITE_ID]);
  h = harness([{ status: 503 }]);
  assert.equal(await entitlementBeforeSiteDelete(fakeDb([]), site() as never, 'hp-bot', h.deps), false);
  h = harness([{ status: 409, body: { code: 'site_mismatch' } }]);
  assert.equal(await entitlementBeforeSiteDelete(fakeDb([]), site() as never, null, h.deps), true);
  h = harness([APPLIED]);
  assert.equal(await entitlementBeforeSiteDelete(fakeDb([]), { ...site(), settings_json: {} } as never, 'hp', h.deps), true);
  assert.equal(h.calls.length, 0, 'LARUbot に紐付いていないサイトは送らない');
});

test('持ち主の会社ごとに 1 回（同じ public_id のサイトが複数あっても二重に送らない）', async () => {
  const db = fakeDb([site(), { ...site(), id: '33333333-3333-4333-8333-333333333333' }]);
  const h = harness([APPLIED]);
  await syncUserEntitlement(db, USER, { plan: 'hp-bot', state: 'active', eventAt: T1, event: 'x' }, h.deps);
  assert.equal(h.calls.length, 1);
});

test('つなぎ込み（ソース）：event_at の出どころ・register にも event_at・順序・決済を止めない', () => {
  const read = (p: string) => readFileSync(p, 'utf8');
  const wh = read('app/api/stripe/webhook/route.ts');
  assert.match(wh, /checkoutEventAt = new Date\(event\.created \* 1000\)/);
  assert.match(wh, /provisionLarubotOnPlan\(\{ userId, email: adminCheck\?\.email, plan: plan \|\| 'hp', siteId, eventAt: checkoutEventAt \}\)/);
  assert.ok(wh.indexOf('provisionLarubotOnPlan({ userId, email') < wh.indexOf("'stripe_checkout_completed'"), 'register → entitlement');
  assert.match(wh, /ended_at \?\? event\.created/);
  assert.match(read('lib/larubot-provision.ts'), /\.\.\.\(eventAt \? \{ event_at: eventAt \} : \{\}\)/);
  for (const p of ['app/api/stripe/upgrade/route.ts', 'app/api/admin/users/[id]/route.ts', 'app/api/stripe/checkout/route.ts']) {
    const s = read(p);
    assert.ok(s.indexOf('planEventAt = new Date().toISOString()') > s.indexOf('stripe.subscriptions.update'), `${p}: 時刻は Stripe の変更が確定したあと`);
    assert.match(s, /eventAt: planEventAt/);
  }
  const del = read('app/api/sites/[id]/route.ts');
  assert.ok(del.indexOf('entitlementBeforeSiteDelete(') < del.indexOf('.delete()'));
  const cron = read('app/api/cron/subscription-sync/route.ts');
  assert.match(cron, /beforeCancel\(db, profile\.id, profile\.plan, 'subscription_sync_canceled', \{ eventAt:/);
  assert.match(read('server.js'), /\/api\/cron\/hp-entitlement-retry/);
  const lib = read('lib/hp-entitlement-sync.ts');
  assert.ok(!/stripe\.|price_|quota|generate/i.test(lib.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '')), '権利の同期は Stripe・料金・枠・記事に触らない');
  assert.match(read('lib/laru-entitlement.ts'), /SERVER_OWNED_SETTING_KEYS = \[[^\]]*'larubotEntitlement'/);
  assert.match(read('app/api/sites/[id]/versions/[versionId]/route.ts'), /keepServerOwnedSettings\(site\.settings_json/);
});

test('運営の一時テストサイト（M03 の除外の正本）：site_deleted を含むどの出来事でも送らない・控えも書かない。通常のサイトは従来どおり', async () => {
  const TEST_SITE = [...PT_EXCLUDED_SITE_IDS][0], TEST_PID = [...PT_EXCLUDED_PUBLIC_IDS][0];
  assert.deepEqual([TEST_SITE, TEST_PID], ['3a99d73a-e676-4b25-b6e6-6bb7e52706ba', 'f509753a-e62f-46e1-927e-d721dd934d1f']);
  const testSite = { ...site(), id: TEST_SITE, settings_json: { larubotPublicId: TEST_PID, laruseoPublicId: TEST_PID, laruseo: true } };
  const entCalls = (h: { calls: Call[] }) => h.calls.filter((x) => x.url.endsWith('/api/hp/entitlement')).length;
  // サイト削除：テストサイトは送らずに削除へ進む（運用で止めない）。通常のサイトは送る
  let h = harness([APPLIED]);
  assert.equal(await entitlementBeforeSiteDelete(fakeDb([]), testSite as never, 'hp-bot-seo', h.deps), true);
  assert.equal(entCalls(h), 0, '3a99d73a の site_deleted は送らない');
  h = harness([APPLIED]);
  assert.equal(await entitlementBeforeSiteDelete(fakeDb([]), site() as never, 'hp-bot-seo', h.deps), true);
  assert.deepEqual([entCalls(h), h.calls[0].body?.state], [1, 'site_deleted'], '通常のサイトの site_deleted は送る');
  // public_id だけ・site_id だけが一致しても止める
  for (const s of [{ ...site(), id: TEST_SITE }, { ...site(), settings_json: { larubotPublicId: TEST_PID } }]) {
    h = harness([APPLIED]);
    assert.equal(await entitlementBeforeSiteDelete(fakeDb([]), s as never, 'hp-bot', h.deps), true);
    assert.equal(entCalls(h), 0);
  }
  // 契約の変化・解約・SEO 再追加・再送・初回同期：テストサイトは送らない（同じ持ち主の通常サイトには送る）
  const db = fakeDb([testSite, site()]);
  h = harness([APPLIED]);
  await afterBillingChange(db, USER, { plan: 'hp-bot', status: 'active' }, { plan: 'hp-bot-seo', status: 'active' }, 'up', { ...h.deps, eventAt: T1 });
  await beforeCancel(db, USER, 'hp-bot-seo', 'cancel', { ...h.deps, eventAt: T2 });
  const sent = h.calls.filter((x) => x.url.endsWith('/api/hp/entitlement'));
  assert.deepEqual(sent.map((x) => [x.body?.site_id, x.body?.state]), [[SITE_ID, 'active'], [SITE_ID, 'cancelled']]);
  assert.equal(record(db.sites[0]), undefined, 'テストサイトには控えも書かない');
  h = harness([APPLIED]);
  const direct = await syncSiteEntitlement(db, testSite as never, { plan: 'hp-bot-seo', state: 'active', eventAt: T1, event: 'admin_initial_sync' }, h.deps);
  assert.deepEqual([direct.kind, (direct as { reason: string }).reason, entCalls(h)], ['skipped', 'excluded', 0]);
  const pending: EntRecord = { plan: 'hp-bot', state: 'active', event_at: T1, user_id: USER, event: 'x', status: 'pending', attempts: 1, first_failed_at: T1, next_at: T1, last_http: 503, last_code: null, result: null };
  h = harness([APPLIED]);
  await retryPendingEntitlements(fakeDb([{ ...testSite, settings_json: { ...testSite.settings_json, [ENT_KEY]: pending } }]), { ...h.deps, now: () => new Date(T2) });
  assert.equal(entCalls(h), 0, '再送でも送らない');
  h = harness([APPLIED]);
  const low = await postEntitlement({ publicId: TEST_PID, siteId: TEST_SITE, userId: USER, plan: 'hp', state: 'site_deleted', eventAt: T1, event: 'x' }, h.deps);
  assert.deepEqual([low.kind, entCalls(h)], ['skipped', 0], 'すべての送信が通る口で止める');
  assert.match(readFileSync('lib/hp-entitlement-sync.ts', 'utf8'), /import \{[^}]*PT_EXCLUDED_PUBLIC_IDS, PT_EXCLUDED_SITE_IDS[^}]*\} from '@\/lib\/publication-target-sync'/, '新しい除外リストを作らず M03 の正本を使う');
});

test('stale・最終状態で SEO なし：公開先を戻さない（古い再送の成功で、止めた公開先を復帰させない）', async () => {
  for (const reply of [
    { status: 200, body: { ok: true, applied: false, reason: 'stale', entitlement: { plan: 'starter', bot: true, seo: false } } },
    { status: 200, body: { ok: true, applied: false, reason: 'stale' } },
    { status: 200, body: { ok: true, applied: true, reason: 'applied', entitlement: { plan: 'starter', bot: true, seo: false } } },
  ]) {
    const h = harness([reply]);
    await afterBillingChange(fakeDb([site()]), USER, { plan: 'hp-bot', status: 'active' }, { plan: 'hp-bot-seo', status: 'active' }, 'late_upgrade', { ...h.deps, eventAt: T1 });
    assert.ok(!h.calls.some((x) => x.body?.action === 'reactivate' || x.body?.action === 'register'), JSON.stringify(reply.body));
  }
  // 再送で stale と返っても、控えの reactivate_pt で公開先を戻さない
  const pending: EntRecord = { plan: 'hp-bot-seo', state: 'active', event_at: T1, user_id: USER, event: 'readd', status: 'pending', attempts: 1, first_failed_at: T1, next_at: T1, last_http: 503, last_code: null, result: null, reactivate_pt: true };
  const db = fakeDb([site({ [ENT_KEY]: pending })]);
  const h = harness([{ status: 200, body: { ok: true, applied: false, reason: 'stale' } }]);
  await retryPendingEntitlements(db, { ...h.deps, now: () => new Date(T2) });
  assert.ok(!h.calls.some((x) => x.body?.action === 'reactivate'));
  assert.deepEqual([record(db.sites[0]).status, record(db.sites[0]).result, record(db.sites[0]).reactivate_pt], ['synced', 'stale', false]);
});

test('控えの保存：間に編集画面の保存が入ったら読み直して書く（編集中の設定を巻き戻さない）', async () => {
  const db = fakeDb([{ ...site(), updated_at: 't0' }]);
  let once = true;
  db.hooks.beforeUpdate = (rows) => {
    if (!once) return; once = false;
    // 控えを書く直前に、利用者が設定を保存した
    rows[0].settings_json = { ...(rows[0].settings_json as Record<string, unknown>), heroTitle: '利用者が今書いた見出し' };
    rows[0].updated_at = 't-user';
  };
  const h = harness([APPLIED]);
  await syncSiteEntitlement(db, db.sites[0] as never, { plan: 'hp-bot', state: 'active', eventAt: T1, event: 'x' }, h.deps);
  const st = db.sites[0].settings_json as Record<string, unknown>;
  assert.equal(st.heroTitle, '利用者が今書いた見出し', '利用者の保存を古い読み取りで消した');
  assert.equal((st[ENT_KEY] as EntRecord).status, 'synced');
  assert.equal(st.larubotPublicId, 'pid-1');
});

test('手元にもっと新しい状態がある（newer_recorded）・会社を読めない：公開先を戻さない（独立レビューの指摘）', async () => {
  const newer: EntRecord = { plan: 'hp-bot', state: 'active', event_at: T2, user_id: USER, event: 'down', status: 'synced', attempts: 0, first_failed_at: null, next_at: null, last_http: 200, last_code: null, result: 'applied' };
  let h = harness([APPLIED]);
  await afterBillingChange(fakeDb([site({ [ENT_KEY]: newer })]), USER, { plan: 'hp-bot', status: 'active' }, { plan: 'hp-bot-seo', status: 'active' }, 'late', { ...h.deps, eventAt: T1 });
  assert.deepEqual(h.calls.map((x) => x.body?.action ?? x.url.split('/').pop()), [], '古いイベントで送信・公開先の復帰をした');
  // 持ち主の契約に SEO が無ければ、支払いの回復（権利は送らない経路）でも戻さない
  h = harness([APPLIED]);
  await afterBillingChange(fakeDb([site()], { plan: 'hp-bot', subscription_status: 'active' }), USER, { plan: 'hp-bot-seo', status: 'past_due' }, { plan: 'hp-bot-seo', status: 'active' }, 'recover', { ...h.deps, eventAt: T1 });
  assert.ok(!h.calls.some((x) => x.body?.action === 'reactivate'));
});
