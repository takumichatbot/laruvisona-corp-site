// お客さまの名簿を 1 つに：HP の段階・タグ・メモ・連絡する日の引っ越し・名簿で開く・消したら名簿からも消す（larubot の「Web の返事 22」）。2026-12-28
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { forgetRoster, dropSoon, moveSoon, rosterOpen, rosterRef, sweepCustomers } from '../lib/hp-account/customers-sync';
import { LarubotApiError } from '../lib/laru-auth/hp-server-client';
import { moveOf, type CustomerItem } from '../lib/laru-customers';
import { rosterDay, rosterPersonApp, rosterPersonWeb, rosterRows, rosterWeb } from '../lib/roster';
import { forgetSeatsReady } from '../lib/scheduling/seats-ready';
import { LARU_ENV, memDb, withEnv } from './_mem-db';

type Row = Record<string, unknown>;
const SITE = '11111111-1111-4111-8111-111111111111', CO = 'cmp-1', NOW = new Date('2026-12-28T10:00:00.000Z'), env = { ...LARU_ENV, NEXT_PUBLIC_APP_URL: 'https://laruvisona.jp', LARUHP_STORE_SANDBOX_CIDS: 'cmp-shinsa', LARUHP_CUSTOMERS: undefined };
const contact = (id: string, o: Row = {}): Row => ({ id, site_id: SITE, type: 'contact', name: '山田 花子', email: 'hanako@example.com', phone: '', message: '見積もり', extra_fields: {}, crm_status: 'new', crm_tags: [], crm_note: null, crm_followup_at: null, created_at: '2026-12-01T00:00:00Z', ...o });
const site = (o: Row = {}): Row => ({ id: SITE, name: '見本の店', slug: 'mihon', custom_domain: null, published: true, company_public_id: CO, settings_json: {}, created_at: '2026-12-01', updated_at: 't1', ...o });
const tables = (contacts: Row[], o: Row = {}) => ({ sites: [site(o)], contacts, hp_appointments: [], hp_orders: [], hp_members: [] } as Record<string, Row[]>);
const bot = (o: { fail?: number; refuse?: (x: CustomerItem) => boolean } = {}) => { const items: CustomerItem[] = []; return { items, larubot: { customers: async (_c: string, l: CustomerItem[]) => { if (o.fail) throw new LarubotApiError('x', o.fail); items.push(...l); const refused = l.filter((x) => o.refuse?.(x)).map((x) => ({ ref: x.ref, fields: { move: '形' } })); return { sent: l.length - refused.length, refused }; } } }; };
const run = (fn: () => Promise<void>) => withEnv(env, async () => { forgetSeatsReady(); forgetRoster(); try { await fn(); } finally { forgetSeatsReady(); forgetRoster(); } });

test('引っ越しの中身：対応中・失注は同じ名前の段階・タグ・メモ・連絡する日（日本の日付）。「完了」は問い合わせが済んだ印なので段階にしない。済んだ問い合わせの連絡する日は送らない', () => {
  assert.equal(moveOf(contact('c')), undefined);
  assert.deepEqual(moveOf(contact('c', { crm_status: 'in_progress', crm_tags: ['VIP', ' 要フォロー '], crm_note: ' 電話した\n---\n見積もり済み ', crm_followup_at: '2027-01-09T23:30:00Z' })), { stage: '対応中', tags: ['VIP', '要フォロー'], memo: '電話した\n---\n見積もり済み', follow: '2027-01-10' });
  assert.deepEqual(moveOf(contact('c', { crm_status: 'done', crm_followup_at: '2027-01-09T00:00:00Z' })), undefined); assert.deepEqual(moveOf(contact('c', { crm_status: 'lost', crm_followup_at: '2027-01-09T00:00:00Z' })), { stage: '失注' });
  assert.equal(Array.from(moveOf(contact('c', { crm_note: 'あ'.repeat(3000) }))!.memo!).length, 2000);
  // 前の CRM の画面が、別に持っていた値も移す
  assert.deepEqual(moveOf(contact('c', { extra_fields: { crm_status: '対応中', crm_note: '前のメモ' } })), { stage: '対応中', memo: '前のメモ' });
});
test('引っ越し：名簿に入れてある前からのサイトも、もう一度ぜんぶ送って移す。終わったら印を付けて、次からは付けない。受け取ってもらえなかったメモは、連絡先だけを送り直して、HP の欄に残す', async () => {
  await run(async () => {
    const t = tables([contact('c1', { crm_note: 'メモ', crm_tags: ['VIP'] }), contact('c2'), contact('c3', { crm_note: 'だめなメモ' }), contact('c4', { email: '', crm_note: '連絡先が無い' })], { settings_json: { laruCustomers: { cid: CO, at: 'x' } } }), db = memDb(t);
    const b = bot({ refuse: (x) => x.ref === 'contact:c3' && !!x.move }), r = await sweepCustomers(db, { larubot: b.larubot, now: () => NOW });
    assert.deepEqual(r, { sent: 3, refused: 1, first: 1, failed: 0 }); assert.deepEqual(b.items.map((x) => [x.ref, x.move ?? null]), [['contact:c1', { tags: ['VIP'], memo: 'メモ' }], ['contact:c2', null], ['contact:c3', { memo: 'だめなメモ' }], ['contact:c3', null]]);
    const s = t.sites[0].settings_json as Row; assert.deepEqual(s.laruCustomers, { cid: CO, at: NOW.toISOString(), moved: NOW.toISOString(), left: ['contact:c3'] });
    assert.deepEqual(['c1', 'c2', 'c3', 'c4'].map((id) => rosterRef(t.contacts.find((x) => x.id === id)!, s, CO)), ['contact:c1', 'contact:c2', null, null], 'c3：名簿が受け取らなかった・c4：連絡先が無い');
    assert.equal(rosterRef(t.contacts[0], s, 'cmp-other'), null, '別の会社へ移したサイト'); assert.equal(rosterRef(t.contacts[0], { laruCustomers: { cid: CO, at: 'x' } }, CO), null, '引っ越しがまだ');
    const again = bot(); assert.equal((await sweepCustomers(db, { larubot: again.larubot, now: () => NOW }))!.first, 0); assert.equal(again.items.length, 0);
    const down = tables([contact('c1', { crm_note: 'メモ' })]); await sweepCustomers(memDb(down), { larubot: bot({ fail: 503 }).larubot, now: () => NOW }); assert.deepEqual(down.sites[0].settings_json, {}, '送れなければ、印を付けない');
  });
});
test('名簿を使えない会社で、メモなどを変えたとき：名簿の方にも移しておく。送れなかったら印を外して、次の送り直しで、そのサイトの分をもう一度移す', async () => {
  await run(async () => {
    const mark = { laruCustomers: { cid: CO, at: 'x', moved: 'x' }, other: 1 }, t = tables([contact('c1', { crm_note: 'あとから書いた' })], { settings_json: mark }), db = memDb(t), b = bot();
    await moveSoon(db, 'c1', { larubot: b.larubot }); assert.deepEqual(b.items.map((x) => x.move), [{ memo: 'あとから書いた' }]); assert.deepEqual(t.sites[0].settings_json, mark);
    await moveSoon(db, 'c1', { larubot: bot({ fail: 503 }).larubot }); assert.deepEqual(t.sites[0].settings_json, { other: 1 });
  });
});
test('名簿を開けるか：有料プランのどれか（HP・アプリで買った LARUbot と CALL・larubot の契約）。larubot が答えないときは、使えないものとして扱い、おぼえている間は、また聞かない', async () => {
  await run(async () => {
    const db = (o: Record<string, Row[]> = {}) => memDb({ laruhp_company_plans: [], laruhp_store_subscriptions: [], ...o }), asked: string[] = [], meet = (max: number) => ({ meetings: async (c: string) => { asked.push(c); return { items: [], max, canAdd: true }; } });
    const t0 = 1_000_000; assert.equal(await rosterOpen(db({ laruhp_company_plans: [{ cid: 'a', plan: 'hp', subscription_status: 'active', features: null, is_suspended: false }] }), 'a', null, t0), true);
    assert.equal(await rosterOpen(db(), 'b', meet(5), t0), true); assert.equal(await rosterOpen(db(), 'b', meet(1), t0 + 500_000), true, 'おぼえている'); assert.equal(asked.length, 1); assert.equal(await rosterOpen(db(), 'b', meet(1), t0 + 700_000), false, '10 分たったら、また聞く');
    assert.equal(await rosterOpen(db(), 'c', meet(1), t0), false, '無料'); assert.equal(await rosterOpen(db(), 'd', { meetings: async () => { throw new LarubotApiError('x', 503); } }, t0), false); assert.equal(await rosterOpen(db(), 'cmp-shinsa', meet(5), t0), false, '審査用の見本の会社'); assert.equal(await rosterOpen(db(), null, meet(5), t0), false);
  });
  forgetRoster(); await withEnv({ ...env, LARUHP_ACCOUNTS: undefined }, async () => { assert.equal(await rosterOpen(memDb({}), 'a', null), false, '以前の形（Supabase）'); });
});
test('HP で消した：名簿からも、その 1 件を消す。答えないときは、もう一度。会社がもう無ければ、済んだ扱い', async () => {
  await run(async () => {
    const seen: string[][] = []; let n = 0; await dropSoon(CO, ['contact:c1'], { larubot: { dropCustomers: async (_c, refs) => { seen.push(refs); if (n++ === 0) throw new LarubotApiError('x', 503); } } }); assert.deepEqual(seen, [['contact:c1'], ['contact:c1']]);
    let m = 0; await dropSoon(CO, ['contact:c1'], { larubot: { dropCustomers: async () => { m++; throw new LarubotApiError('x', 404); } } }); assert.equal(m, 1); await dropSoon('cmp-shinsa', ['contact:c1'], { larubot: { dropCustomers: async () => { m++; } } }); assert.equal(m, 1);
  });
});
test('行き先と、画面に出す行。クライアントの会社を開いているタブでは、larubot の画面でも同じ会社を開く', () => {
  assert.equal(rosterPersonWeb('contact:a-1'), 'https://larubot.tokyo/crm/contacts/by-ref?ref=contact%3Aa-1'); assert.equal(rosterWeb(), 'https://larubot.tokyo/customers'); assert.equal(rosterWeb('cmp-9'), 'https://larubot.tokyo/customers?laru_co=cmp-9'); assert.match(rosterPersonWeb('contact:a', 'cmp-9'), /ref=contact%3Aa&laru_co=cmp-9$/);
  assert.deepEqual(rosterPersonApp('contact:a'), { laru: { service: 'chat', screen: 'bot.crm.contact', params: { ref: 'contact:a' } } });
  assert.deepEqual(rosterRows({ here: true, stage: '対応中', tags: ['リフォーム', 'VIP'], follow: '2027-01-10' }), [{ label: '段階', value: '対応中' }, { label: 'タグ', value: 'リフォーム・VIP' }, { label: '次に連絡する日', value: '1月10日(日)' }]); assert.deepEqual(rosterRows({ here: false, stage: 'x', tags: [], follow: '' }), []); assert.deepEqual(rosterRows(null), []); assert.equal(rosterDay('いつか'), '');
});
test('つなぎ込み：一覧に名簿の番号を付ける・メモを変えたら移す・消したら名簿からも消す。サイトを消しても、名簿の方は残る。書き置きは画面に渡さない', () => {
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'), c = src('app/api/contacts/route.ts');
  assert.match(c, /await moveSoon\(ctx\.service\(\), id\)/); assert.match(c, /await dropSoon\(ctx\.scope\.cid, \[`contact:\$\{id\}`\]\)/); assert.match(c, /rosterRef\(row, settings\.get\(row\.site_id\), cid\)/); assert.match(src('app/api/hp/members/manage/route.ts'), /await dropSoon\(c\.ctx\.scope\.cid, \[`member:\$\{memberId\}`\]\)/);
  assert.ok(!/dropSoon/.test(src('app/api/sites/[id]/route.ts'))); const r = src('app/api/contacts/roster/route.ts'); assert.match(r, /eq\(owner\.column, owner\.value\)/); assert.ok(!/followNote|follow_note/.test(r)); assert.match(src('app/laruHP/crm/page.tsx'), /window\.location\.replace\(url\)/);
});
