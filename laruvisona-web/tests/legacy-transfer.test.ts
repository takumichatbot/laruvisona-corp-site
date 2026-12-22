import test from 'node:test';
import assert from 'node:assert/strict';
import { legacyOverview, transferLegacyUser } from '../lib/hp-account/legacy-transfer.ts';

/* 表を配列で持つ、PostgREST の書き方の一部だけの偽物（select・in・eq・not・limit・range・maybeSingle・upsert・update・insert） */
type Row = Record<string, unknown>;
function fakeDb(tables: Record<string, Row[]>) {
  const from = (table: string) => {
    const rows = () => (tables[table] ??= []);
    const filters: Array<(r: Row) => boolean> = [];
    let op: 'select' | 'upsert' | 'update' | 'insert' = 'select';
    let payload: Row | Row[] | null = null;
    let conflict = 'id';
    let range: [number, number] | null = null;
    let single = false;
    let limitN: number | null = null;
    const run = () => {
      if (op === 'upsert') {
        const keys = conflict.split(',');
        for (const r of payload as Row[]) {
          if (!rows().some((x) => keys.every((k) => x[k] === r[k]))) rows().push({ ...r });
        }
        return { data: null, error: null };
      }
      if (op === 'insert') { const list = Array.isArray(payload) ? payload : [payload!]; rows().push(...list.map((r) => ({ ...r }))); return { data: list, error: null }; }
      const hit = rows().filter((r) => filters.every((f) => f(r)));
      if (op === 'update') { for (const r of hit) Object.assign(r, payload); return { data: hit, error: null }; }
      let out = hit;
      if (range) out = out.slice(range[0], range[1] + 1);
      if (limitN !== null) out = out.slice(0, limitN);
      return single ? { data: out[0] ?? null, error: null } : { data: out, error: null };
    };
    const b = {
      select: () => b,
      in: (c: string, v: unknown[]) => { filters.push((r) => v.includes(r[c])); return b; },
      eq: (c: string, v: unknown) => { filters.push((r) => r[c] === v); return b; },
      not: (c: string) => { filters.push((r) => r[c] !== null && r[c] !== undefined); return b; },
      limit: (n: number) => { limitN = n; return b; },
      range: (a: number, z: number) => { range = [a, z]; return b; },
      maybeSingle: () => { single = true; return b; },
      upsert: (list: Row[], o: { onConflict?: string }) => { op = 'upsert'; payload = list; conflict = o?.onConflict ?? 'id'; return b; },
      update: (p: Row) => { op = 'update'; payload = p; return b; },
      insert: (p: Row | Row[]) => { op = 'insert'; payload = p; return b; },
      then: (res: (v: unknown) => unknown, rej?: (e: unknown) => unknown) => Promise.resolve(run()).then(res, rej),
    };
    return b;
  };
  return { from, tables };
}

const OLD_U = '11111111-1111-4111-8111-111111111111';
const OLD_V = '22222222-2222-4222-8222-222222222222';
const SUB = '33333333-3333-4333-8333-333333333333';
const SITE = '44444444-4444-4444-8444-444444444444';
const APPT = '55555555-5555-4555-8555-555555555555';

function world() {
  const old = fakeDb({
    sites: [{ id: SITE, user_id: OLD_U, name: '花の店', slug: 'hana', published: true, legacy_only: 'x' }],
    contacts: [{ id: 'c1', site_id: SITE, name: 'お客', email: 'g@example.com' }],
    news_posts: [{ id: 'n1', site_id: SITE, user_id: OLD_U, title: 'お知らせ' }],
    hp_appointments: [{ id: APPT, site_id: SITE }],
    hp_booking_payments: [{ appointment_id: APPT, site_id: SITE, amount: 1000 }],
    hp_booking_calendars: [{ site_id: SITE, name: '予約' }],
    profiles: [
      { id: OLD_U, plan: 'hp', subscription_status: 'active', business_name: '花の店', gmb_place_id: 'ChIJ1', digest_enabled: false },
      { id: OLD_V, plan: null, subscription_status: 'inactive' },
    ],
  });
  const admin = { auth: { admin: { listUsers: async () => ({ data: { users: [
    { id: OLD_U, email: 'Hana@Example.com', created_at: '2026-09-01' },
    { id: OLD_V, email: 'nosite@example.com', created_at: '2026-09-02' },
  ] }, error: null }) } } };
  const fresh = fakeDb({
    profiles: [{ id: SUB, email: 'hana@example.com', larubot_user_id: 7, larubot_company_public_id: 'cmp_hana', business_name: null, gmb_place_id: null, digest_enabled: true }],
    laruhp_company_plans: [],
  });
  return { old, admin, fresh };
}

test('引き継ぎ：同じメールの人を組にし、サイトも契約も無い人は出さない', async () => {
  const { old, admin, fresh } = world();
  const o = await legacyOverview(old, admin, fresh);
  assert.deepEqual(o.users.map((u) => [u.email, u.sites, u.plan]), [['hana@example.com', 1, 'hp']]);
  assert.deepEqual(o.pairs, [{ old: OLD_U, sub: SUB, cid: 'cmp_hana', email: 'hana@example.com' }]);
});

test('引き継ぎ：数えるだけでは書かない。引き継ぐと、サイトは会社・人へ付け替え、付いた行・人の設定（空の所だけ）・手動の契約を写す。2 回目は何も足さない', async () => {
  const { old, fresh } = world();
  const columns = new Map([['sites', new Set(['id', 'user_id', 'company_public_id', 'name', 'slug', 'published'])]]);
  const dry = await transferLegacyUser(old, fresh, { oldUserId: OLD_U, sub: SUB, cid: 'cmp_hana', withPlan: true, dryRun: true, columns });
  assert.equal(dry.dryRun, true);
  assert.equal(dry.sites, 1);
  assert.equal(dry.rows.contacts, 1);
  assert.equal(dry.plan, 'copied');
  assert.equal((fresh.tables.sites ?? []).length, 0, '数えるだけでは書かない');

  const r = await transferLegacyUser(old, fresh, { oldUserId: OLD_U, sub: SUB, cid: 'cmp_hana', withPlan: true, dryRun: false, columns });
  assert.equal(r.sites, 1);
  assert.deepEqual(fresh.tables.sites, [{ id: SITE, user_id: SUB, company_public_id: 'cmp_hana', name: '花の店', slug: 'hana', published: true }], '新しい DB に無い列は落とす');
  assert.equal(fresh.tables.contacts.length, 1);
  assert.equal(fresh.tables.news_posts[0].user_id, SUB, '記事の作った人は LARU アカウントの人');
  assert.equal(fresh.tables.hp_booking_payments.length, 1, '主キーが id でない表も写す');
  assert.equal(fresh.tables.hp_booking_calendars.length, 1);
  const me = fresh.tables.profiles[0];
  assert.equal(me.business_name, '花の店');
  assert.equal(me.gmb_place_id, 'ChIJ1');
  assert.equal(me.digest_enabled, false, '週次レポートを止めていた人は止めたまま');
  assert.deepEqual(fresh.tables.laruhp_company_plans.map((p) => [p.cid, p.plan, p.subscription_status, p.billing_source]), [['cmp_hana', 'hp', 'active', 'manual']]);

  const again = await transferLegacyUser(old, fresh, { oldUserId: OLD_U, sub: SUB, cid: 'cmp_hana', withPlan: true, dryRun: false, columns });
  assert.equal(again.sites, 0);
  assert.equal(again.skipped, 1);
  assert.equal(again.plan, 'kept', '会社に使える契約があれば変えない');
  assert.equal(fresh.tables.sites.length, 1);
  assert.equal(fresh.tables.contacts.length, 1, '同じ行は 2 回書かない');
});

test('引き継ぎ：途中で止まっても、もう一度押すと、写したサイトに付いた行の続きを写す', async () => {
  const { old, fresh } = world();
  fresh.tables.sites = [{ id: SITE, user_id: SUB, company_public_id: 'cmp_hana', name: '花の店' }];
  const r = await transferLegacyUser(old, fresh, { oldUserId: OLD_U, sub: SUB, cid: 'cmp_hana', withPlan: false, dryRun: false });
  assert.equal(r.sites, 0);
  assert.equal(fresh.tables.contacts.length, 1);
  assert.equal(r.plan, 'none');
  assert.equal((fresh.tables.laruhp_company_plans ?? []).length, 0, '選ばなければ契約は写さない');
});
