import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { appointmentItem, inquiryItem, memberItem, orderItem, type CustomerItem } from '../lib/laru-customers';
import { customerSoon, sendCustomer, sweepCustomers } from '../lib/hp-account/customers-sync';
import { LarubotApiError, createHpServerClient } from '../lib/laru-auth/hp-server-client';
import { keepServerOwnedSettings } from '../lib/laru-entitlement';
import { LARU_ENV, memDb, withEnv } from './_mem-db';

/*
  LARU HP に来た方を、LARU の「お客さま」の名簿に入れる（2026-12-28。larubot の「Web の返事 20・21」）
  大事なこと：受付・予約・注文を止めない・同じ人の 1 件を 2 つにしない・連絡先の無い方や、人でないもの（受け付けない時間）は送らない
*/
type Row = Record<string, unknown>;
const BASE = 'https://laruvisona.jp', SITE = '11111111-1111-4111-8111-111111111111', AT = '2026-12-28T03:00:00.000Z', NOW = new Date('2026-12-28T10:00:00.000Z');
const env = { ...LARU_ENV, NEXT_PUBLIC_APP_URL: BASE, LARUHP_STORE_SANDBOX_CIDS: 'cmp-shinsa', LARUHP_CUSTOMERS: undefined };
const contact = (o: Row = {}): Row => ({ id: 'c-1', site_id: SITE, type: 'contact', name: '山田 花子', email: 'hanako@example.com', phone: '090-0000-0000', message: '見積もりを\nお願いします', extra_fields: {}, created_at: AT, ...o });
const appt = (o: Row = {}): Row => ({ id: 'a-1', site_id: SITE, service_id: 'cut', service_name: 'カット', staff_name: '佐藤', starts_at: '2027-01-06T05:00:00.000Z', price: 5500, name: '山田 花子', email: 'hanako@example.com', phone: '', status: 'confirmed', created_at: AT, updated_at: AT, ...o });
const order = (o: Row = {}): Row => ({ id: 'o-1', site_id: SITE, customer_name: '山田 花子', customer_email: 'hanako@example.com', customer_phone: null, amount: 3300, items: [{ name: '焼き菓子', quantity: 1 }, { name: '紅茶', quantity: 2 }], status: 'paid', created_at: AT, ...o });
const member = (o: Row = {}): Row => ({ id: 'm-1', site_id: SITE, email: 'hanako@example.com', name: null, status: 'active', created_at: AT, password_hash: 'x', ...o });
const siteRow = (o: Row = {}): Row => ({ id: SITE, name: '見本の店', slug: 'mihon', custom_domain: null, published: true, company_public_id: 'cmp-1', settings_json: {}, created_at: '2026-12-01', updated_at: 't1', ...o });
function bot(o: { fail?: boolean; refuse?: string } = {}) {
  const calls: Array<{ cid: string; items: CustomerItem[] }> = [];
  return { calls, refs: () => calls.map((c) => [c.cid, c.items.map((x) => x.ref)]), larubot: { customers: async (cid: string, items: CustomerItem[]) => { calls.push({ cid, items }); if (o.fail) throw new LarubotApiError('temporarily_unavailable', 503); const refused = items.filter((x) => x.ref === o.refuse).map((x) => ({ ref: x.ref, fields: { email: '形' } })); return { sent: items.length - refused.length, refused }; } } };
}

test('形：問い合わせ・予約・注文・会員。ref は種類と番号、1 行の説明、管理画面のその 1 件', () => {
  assert.deepEqual(inquiryItem(contact({ extra_fields: { inquiry_type: '見積もり', '会社名・屋号': '花子工房' } }), BASE), { ref: 'contact:c-1', kind: 'inquiry', at: AT, name: '山田 花子', email: 'hanako@example.com', phone: '090-0000-0000', company: '花子工房', title: 'お問い合わせ（見積もり）：見積もりを お願いします', url: `${BASE}/laruHP/contacts?site=${SITE}&id=c-1` });
  const a = appointmentItem(appt(), BASE)!; assert.deepEqual([a.ref, a.kind, a.amount, a.title, 'cancelled' in a, 'phone' in a], ['booking:a-1', 'booking', 5500, 'カット（1月6日(水) 14:00・佐藤）', false, false]); assert.equal(a.url, `${BASE}/laruHP/booking/schedule?siteId=${SITE}&date=2027-01-06&id=a-1`);
  assert.equal(appointmentItem(appt({ status: 'canceled' }), BASE)!.cancelled, true); assert.deepEqual([orderItem(order(), BASE)!.title, orderItem(order(), BASE)!.amount, orderItem(order({ items: [{ name: '紅茶' }], status: 'refunded' }), BASE)!.title, orderItem(order({ status: 'refunded' }), BASE)!.cancelled], ['焼き菓子 ほか 1 点', 3300, '紅茶', true]);
  assert.deepEqual(memberItem(member(), BASE), { ref: 'member:m-1', kind: 'member', at: AT, email: 'hanako@example.com', title: '会員登録', url: `${BASE}/laruHP/members?siteId=${SITE}` });
});
test('送らないもの：連絡先の無い方・予約の控え（予約として送る）・支払い待ちと期限切れ・受け付けない時間。仮のお名前は、名前を付けない', () => {
  assert.equal(inquiryItem(contact({ email: '', phone: '' }), BASE), null); assert.equal(inquiryItem(contact({ email: '', phone: '03-1111-2222' }), BASE)!.phone, '03-1111-2222'); assert.equal(inquiryItem(contact({ extra_fields: { appointment_id: 'a-1' } }), BASE), null);
  for (const status of ['pending_payment', 'expired']) assert.equal(appointmentItem(appt({ status }), BASE), null); assert.equal(appointmentItem(appt({ service_id: 'laru-block', name: '受け付けない時間' }), BASE), null);
  const held = appointmentItem(appt({ name: 'お電話のお客様', email: '', phone: '09011112222' }), BASE)!; assert.equal('name' in held, false); assert.equal(inquiryItem(contact({ type: 'booking', message: '' }), BASE)!.title, '予約のリクエスト'); assert.equal(inquiryItem(contact({ type: 'booking' }), BASE)!.kind, 'booking');
  assert.equal(Array.from(inquiryItem(contact({ message: 'あ'.repeat(500) }), BASE)!.title!).length, 67, '長い文は、はじめだけ');
});
test('1 件を送る：いまの行を読み直す。運営の会社・審査の会社・会社の無いサイトは送らない。larubot が止まっていても、受付は続く', async () => {
  await withEnv(env, async () => {
    const db = memDb({ sites: [siteRow()], contacts: [contact()] }), b = bot(); assert.equal(await sendCustomer(db, 'contacts', 'c-1', { larubot: b.larubot }), true); assert.deepEqual(b.refs(), [['cmp-1', ['contact:c-1']]]);
    for (const company_public_id of ['cmp-shinsa', null]) { const x = bot(); assert.equal(await sendCustomer(memDb({ sites: [siteRow({ company_public_id })], contacts: [contact()] }), 'contacts', 'c-1', { larubot: x.larubot }), true); assert.equal(x.calls.length, 0); }
    assert.equal(await sendCustomer(db, 'contacts', 'nai', { larubot: b.larubot }), false); await customerSoon(db, 'contacts', 'c-1', { larubot: bot({ fail: true }).larubot });
    await withEnv({ LARUHP_CUSTOMERS: 'off' }, async () => { const x = bot(); await customerSoon(db, 'contacts', 'c-1', { larubot: x.larubot }); assert.equal(x.calls.length, 0, '止める印'); });
  });
  await withEnv({ ...env, LARUHP_ACCOUNTS: undefined }, async () => { const x = bot(); await customerSoon(memDb({ sites: [siteRow()], contacts: [contact()] }), 'contacts', 'c-1', { larubot: x.larubot }); assert.equal(x.calls.length, 0, 'LARU アカウントの形だけ'); });
});
test('送り直し：はじめてのサイトは前からの全部を送って、印を付ける。次からは、この数日の分だけ。失敗したら、印を付けない', async () => {
  await withEnv(env, async () => {
    const old = '2026-01-10T00:00:00.000Z', tables = { sites: [siteRow(), siteRow({ id: 's-b', company_public_id: 'cmp-shinsa' })], contacts: [contact(), contact({ id: 'c-old', created_at: old }), contact({ id: 'c-b', site_id: 's-b' })], hp_appointments: [appt(), appt({ id: 'a-old', created_at: old, updated_at: old })], hp_orders: [order({ created_at: '2026-11-20T00:00:00.000Z', status: 'refunded' })], hp_members: [member({ created_at: old })] };
    const db = memDb(tables), down = bot({ fail: true }); assert.deepEqual(await sweepCustomers(db, { larubot: down.larubot, now: () => NOW }), { sent: 0, refused: 0, first: 0, failed: 1 }); assert.deepEqual(tables.sites[0].settings_json, {});
    const b = bot(); assert.deepEqual(await sweepCustomers(db, { larubot: b.larubot, now: () => NOW }), { sent: 6, refused: 0, first: 1, failed: 0 }); assert.deepEqual((tables.sites[0].settings_json as Row).laruCustomers, { cid: 'cmp-1', at: NOW.toISOString(), moved: NOW.toISOString() }); assert.ok(b.calls.every((c) => c.cid === 'cmp-1'), '審査の会社には送らない');
    const again = bot({ refuse: 'contact:c-1' }); assert.deepEqual(await sweepCustomers(db, { larubot: again.larubot, now: () => NOW }), { sent: 2, refused: 1, first: 0, failed: 0 }); assert.deepEqual(again.refs(), [['cmp-1', ['contact:c-1', 'booking:a-1', 'order:o-1']]], '注文は、返金の時刻が残らないので長めに');
    // 別の会社へ移したサイト：移った先に、もう一度全部
    tables.sites[0].company_public_id = 'cmp-2'; const moved = bot(); assert.equal((await sweepCustomers(db, { larubot: moved.larubot, now: () => NOW }))!.first, 1); assert.equal(moved.calls[0].cid, 'cmp-2'); assert.equal(moved.calls[0].items.length, 6);
    assert.equal(await sweepCustomers(memDb(tables, { fail: (t) => t === 'sites' }), { larubot: b.larubot, now: () => NOW }), null);
  });
});
test('larubot の口：100 件ずつ・フォームと同じ scope。入れられなかった物は、番号で返す', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), seen: Array<{ url: string; n: number }> = [], scopes: string[] = [];
  const client = createHpServerClient({ issuer: 'https://larubot.tokyo', key: { kid: 'k', privateKey, publicJwk: {} } as never, fetchImpl: (async (url: string, init: RequestInit) => {
    if (url.endsWith('/oauth/token')) { scopes.push(new URLSearchParams(String(init.body)).get('scope') ?? ''); return Response.json({ access_token: 't', token_type: 'Bearer', expires_in: 300 }); }
    const items = JSON.parse(String(init.body)).items as CustomerItem[]; seen.push({ url, n: items.length }); return Response.json({ items: items.map((x) => (x.ref === 'contact:7' ? { ref: x.ref, ok: false, fields: { email: '形' } } : { ref: x.ref, ok: true })) });
  }) as unknown as typeof fetch });
  const many = Array.from({ length: 130 }, (_, i) => inquiryItem(contact({ id: String(i) }), BASE)!); assert.deepEqual(await client.customers('cmp/1', many), { sent: 129, refused: [{ ref: 'contact:7', fields: { email: '形' } }] });
  assert.deepEqual(seen, [{ url: 'https://larubot.tokyo/api/hp/v1/companies/cmp%2F1/customers', n: 100 }, { url: 'https://larubot.tokyo/api/hp/v1/companies/cmp%2F1/customers', n: 30 }]); assert.deepEqual(scopes, ['hp.forms.write']); assert.deepEqual(await client.customers('cmp-1', []), { sent: 0, refused: [] });
});
test('つなぎ込み：来た・変わった・取り消した、の所から送る。印は、画面から書けない。会員の合言葉は読まない', () => {
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(src('app/api/contact/route.ts'), /customerSoon\(supabase, 'contacts', contactRow\.id\)/); assert.match(src('lib/scheduling/notify.ts'), /customerSoon\(db, "hp_appointments", id\)/); assert.match(src('lib/shop-notification.ts'), /customerSoon\(db, 'hp_orders', order\.id\)/);
  assert.match(src('lib/shop-refunds.ts'), /if\(status==='refunded'\|\|status==='canceled'\)await customerSoon\(db,'hp_orders',order\.id\)/); assert.match(src('app/api/orders/route.ts'), /customerSoon\(ctx\.service\(\), 'hp_orders', update\.id\)/); assert.match(src('app/api/hp/members/signup/route.ts'), /customerSoon\(supabase, 'hp_members', member\.id\)/);
  assert.equal(src('server.js').split('/api/cron/customers').length, 3, '1 日 1 回と、立ち上がったとき'); assert.doesNotMatch(src('lib/hp-account/customers-sync.ts'), /password/);
  assert.deepEqual(keepServerOwnedSettings({ laruCustomers: { cid: 'cmp-1' } }, { laruCustomers: { cid: 'yoso' }, a: 1 }), { laruCustomers: { cid: 'cmp-1' }, a: 1 });
});
