import { readFileSync } from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import type Stripe from 'stripe';
import { codeProblem, dueOn, jstDay, jstMonth, newCode, REF, REF_LIVE, REF_SHORT, rewardOf, shiftMonth, yen } from '../lib/referral/rules';
import { countable, readRef, refCookieName, refTarget, sealRef } from '../lib/referral/link';
import { bankHint, openBank, readBank, sealBank } from '../lib/referral/bank';
import { invoiceFacts, noteInvoice, noteStore, noteStripeRefund, storePaymentRef } from '../lib/referral/earn';
import { missingYen, storeYen, withoutTax } from '../lib/store/yen';
import { STORE_CATALOG } from '../lib/store/catalog';
import { payNote, refChange, refView } from '../lib/referral/service';
import { payoutCsv } from '../lib/referral/operator';
import { refWords } from '../lib/referral/words';
import { closedMail, joinedMail, operatorDue, paidMail } from '../lib/referral/mail';
import { paymentFailedMail, sendPaymentFailed } from '../lib/hp-account/billing-mail';
import { handleCompanyStripeEvent } from '../lib/hp-account/stripe-company';
import { RefError, type RefDb } from '../lib/referral/store';
import type { SessionKeys } from '../lib/hp-account/web-session';

/* LARU の紹介（lib/referral）。DB の関数そのものは supabase/newdb/95_checks.sql の N で見ている。2026-12-28 */
const keys: SessionKeys = { current: crypto.randomBytes(32), previous: [] };
type Call = [fn: string, args: Record<string, unknown>];
/** rpc は台本どおりに答える・from は 1 行だけ持つ、小さな DB */
function db(answer: Record<string, unknown> = {}, tables: Record<string, Array<Record<string, unknown>>> = {}): { db: RefDb; calls: Call[]; tables: typeof tables } {
  const calls: Call[] = [];
  const from = (t: string) => {
    const where: Array<[string, unknown]> = [], rows = () => (tables[t] ??= []); let write: Record<string, unknown> | null = null, gone = false;
    const settle = () => { const hit = rows().filter((r) => where.every(([k, v]) => r[k] === v)); if (write) hit.forEach((r) => Object.assign(r, write)); if (gone) tables[t] = rows().filter((r) => !hit.includes(r)); return { data: hit, error: null }; };
    const q: Record<string, unknown> = {
      select: () => q, eq: (k: string, v: unknown) => { where.push([k, v]); return q; }, update: (v: Record<string, unknown>) => { write = v; return q; }, delete: () => { gone = true; return q; },
      insert: async (v: Record<string, unknown>) => { rows().push({ note: '', bank_hint: null, ...v }); return { data: null, error: null }; }, maybeSingle: async () => ({ data: settle().data[0] ?? null, error: null }),
      then: (done: (v: unknown) => unknown) => Promise.resolve(settle()).then(done),
    };
    for (const k of ['is', 'in', 'neq', 'order', 'limit']) q[k] = () => q;
    return q;
  };
  return { calls, tables, db: { from: from as RefDb['from'], rpc: async (fn, args) => { calls.push([fn, args]); const a = answer[fn]; return { data: typeof a === 'function' ? (a as (x: unknown) => unknown)(args) : a ?? null, error: null }; } } };
}

test('決まり：20%・12 か月・90 日・5,000 円から。しめる月と、翌月の末', () => {
  assert.deepEqual([REF.rate, REF.months, REF.days, REF.min], [20, 12, 90, 5000]);
  assert.equal(rewardOf(1980), 396); assert.equal(rewardOf(1981), 396, '1 円に満たない分は切り捨て');
  assert.equal(jstMonth(new Date('2026-12-31T15:00:00Z')), '2027-01-01', '日本時間で月が替わる'); assert.equal(jstDay(new Date('2026-12-31T14:59:00Z')), '2026-12-31');
  assert.deepEqual([shiftMonth('2027-01-01', -1), shiftMonth('2026-12-01', 1), shiftMonth('2026-12-01', 14)], ['2026-12-01', '2027-01-01', '2028-02-01']);
  assert.deepEqual(['2026-12-01', '2027-01-01', '2027-12-01', '2028-01-01'].map(dueOn), ['2027-01-31', '2027-02-28', '2028-01-31', '2028-02-29']);
  assert.equal(yen(-396), '−396円'); assert.ok(REF_SHORT.some(([, v]) => v.includes('PR')));
  assert.equal(REF_LIVE, false, '決まりの確認と、本番の DB の用意がそろうまで、公開しない');
});

test('リンクの文字：公式に見える文字は使えない。はじめの文字は、そのまま使える形', () => {
  for (const ok of ['mihon', 'hanako-blog', 'a1b', 'kitchen2027']) assert.equal(codeProblem(ok), '', ok);
  for (const no of ['ab', 'Hanako', 'はなこ', '-abc', 'abc-', 'a--b', 'x'.repeat(31), 'laru', 'my-laruhp', 'official', 'support']) assert.notEqual(codeProblem(no), '', no);
  for (let i = 0; i < 50; i++) assert.match(newCode(), /^[a-km-np-z2-9]{7}$/);
});

test('cookie：文字と時刻だけ。書き替えたもの・90 日を過ぎたもの・ほかの用途の値は読まない', () => {
  const at = new Date('2026-12-28T00:00:00Z'), v = sealRef(keys, 'mihon', at), later = (d: number) => new Date(at.getTime() + d * 86_400_000);
  assert.deepEqual(readRef(keys, v, later(1)), { code: 'mihon', at }); assert.ok(readRef(keys, v, later(90))); assert.equal(readRef(keys, v, later(90.01)), null);
  assert.equal(readRef({ current: crypto.randomBytes(32), previous: [] }, v, later(1)), null); assert.equal(readRef(keys, `${v}x`, later(1)), null); assert.equal(readRef(keys, sealBank(keys, { bank: 'あ銀行', branch: '本店', kind: '普通', number: '1', holder: 'ア' }), later(1)), null);
  for (const x of [null, undefined, '', 'v1.a.b']) assert.equal(readRef(keys, x, at), null);
  assert.ok(!v.includes('mihon')); assert.equal(refCookieName(true), '__Host-laru_ref');
});

test('押された数：人だけを数える（LINE の中のブラウザは人・絵を取りに来る機械は数えない）', () => {
  const h = (ua: string, extra: Record<string, string> = {}) => new Headers({ 'user-agent': ua, ...extra });
  const phone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)';
  for (const ua of [`${phone} Version/19.0 Mobile/15E148 Safari/604.1`, `${phone} Mobile/15E148 Safari Line/15.1.0`, `${phone} Mobile/15E148 Instagram 350.0`, 'Mozilla/5.0 (Linux; Android 14; CUBOT_X90) AppleWebKit/537.36 Chrome/140 Mobile Safari/537.36']) assert.equal(countable(h(ua)), true, ua);
  for (const ua of ['', 'facebookexternalhit/1.1;line-poker/1.0', 'Twitterbot/1.0', 'Mozilla/5.0 (compatible; Googlebot/2.1; +http://www.google.com/bot.html)', 'Slackbot-LinkExpanding 1.0', 'curl/8.0', 'WhatsApp/2.23', 'Mozilla/5.0 HeadlessChrome/140']) assert.equal(countable(h(ua)), false, ua);
  assert.equal(countable(h(`${phone} Safari/604.1`, { 'sec-purpose': 'prefetch;prerender' })), false);
  assert.equal(refTarget('demo'), 'https://laruhp.com/demo?utm_source=partner&utm_medium=referral'); assert.match(refTarget('//evil.example'), /^https:\/\/laruhp\.com\/\?utm_/); assert.match(refTarget('constructor'), /^https:\/\/laruhp\.com\/\?/);
});

test('振込先：使える字にそろえる。画面に出すのは末尾 3 けただけ。暗号は、同じ鍵でだけ開く', () => {
  const r = readBank({ bank: 'みほん銀行 ', branch: '本店', kind: '普通', number: '１２３４５', holder: 'みほん　はなこ' });
  assert.ok(r.ok); assert.deepEqual(r.ok && r.bank, { bank: 'みほん銀行', branch: '本店', kind: '普通', number: '0012345', holder: 'ミホン ハナコ' });
  assert.equal(readBank({ bank: 'みほん銀行', branch: '001', kind: '当座', number: '123-4567', holder: 'ｶ)ﾐﾎﾝｼﾖｳｼﾞ' }).ok, true, '半角カナ・法人の略号');
  const small = readBank({ bank: 'みほん銀行', branch: '本店', kind: '普通', number: '1', holder: 'キャットショップ' }); assert.equal(small.ok && small.bank.holder, 'キヤツトシヨツプ');
  for (const [field, v] of [['bank', { bank: '' }], ['branch', { branch: '' }], ['kind', { kind: '外貨' }], ['number', { number: '12a' }], ['holder', { holder: '見本 花子' }]] as const) {
    const x = readBank(Object.assign({ bank: 'みほん銀行', branch: '本店', kind: '普通', number: '1', holder: 'ミホン' }, v)); assert.equal(!x.ok && x.field, field);
  }
  const bank = r.ok ? r.bank : null!, sealed = sealBank(keys, bank);
  assert.equal(bankHint(bank), 'みほん銀行　本店　普通　末尾\u00a0345'); assert.ok(!sealed.includes('345')); assert.deepEqual(openBank(keys, sealed), bank); assert.equal(openBank({ current: crypto.randomBytes(32), previous: [] }, sealed), null);
});

const invoice = (o: Record<string, unknown> = {}) => ({ id: 'in_1', currency: 'jpy', total: 1980, amount_paid: 1980, total_excluding_tax: 1980, total_taxes: [], created: 1_798_000_000, status_transitions: { paid_at: 1_798_000_100 }, parent: { subscription_details: { metadata: { cid: 'cmp_x1' } } }, ...o }) as unknown as Stripe.Invoice;
test('Stripe の請求書：税別の額で数える。初月 0 円・会社の契約でない請求書は数えない', async () => {
  assert.deepEqual(invoiceFacts(invoice()), { cid: 'cmp_x1', id: 'in_1', paid: 1980, at: new Date(1_798_000_100_000).toISOString() });
  assert.equal(invoiceFacts(invoice({ total: 2178, amount_paid: 2178, total_excluding_tax: 1980 }))!.paid, 1980, '外税を足した請求');
  assert.equal(invoiceFacts(invoice({ total: 2178, amount_paid: 2178, total_excluding_tax: null, total_taxes: [{ amount: 198 }] }))!.paid, 1980);
  assert.equal(invoiceFacts(invoice({ total: 1980, amount_paid: 990 }))!.paid, 990, '前の残り（クレジット）を使った分は数えない');
  for (const o of [{ total: 0, amount_paid: 0 }, { parent: null }, { parent: { subscription_details: { metadata: {} } } }, { currency: 'usd' }]) assert.equal(invoiceFacts(invoice(o)), null);
  const d = db({ laruhp_ref_paid: 'ok' }); assert.equal(await noteInvoice(d.db, invoice()), 'ok');
  assert.deepEqual(d.calls, [['laruhp_ref_paid', { p_customer: 'cmp_x1', p_source: 'stripe', p_ref: 'in_1', p_service: 'hp', p_paid: 1980, p_at: new Date(1_798_000_100_000).toISOString(), p_rate: 20, p_months: 12 }]]);
  assert.equal(await noteInvoice({ ...d.db, rpc: async () => { throw new Error('down'); } }, invoice()), 'error', '読み書きできなくても、投げない');
});

test('Stripe の返金：もとの請求書の明細があるときだけ、税別の割合で引く', async () => {
  const s = { invoicePayments: { list: async () => ({ data: [{ invoice: 'in_1' }] }) }, invoices: { retrieve: async () => invoice({ total: 2178, amount_paid: 2178, total_excluding_tax: 1980 }) } } as unknown as Stripe;
  const refund = { id: 're_1', status: 'succeeded', payment_intent: 'pi_1', amount: 1089, created: 1_798_100_000 } as unknown as Stripe.Refund;
  const known = db({ laruhp_ref_refund: 'ok' }, { laruhp_ref_rewards: [{ id: '1', source: 'stripe', source_ref: 'in_1' }] });
  assert.equal(await noteStripeRefund(known.db, s, refund), 'ok'); assert.deepEqual(known.calls[0], ['laruhp_ref_refund', { p_source: 'stripe', p_of: 'in_1', p_ref: 're_1', p_amount: 990, p_at: new Date(1_798_100_000_000).toISOString() }]);
  const other = db(); assert.equal(await noteStripeRefund(other.db, s, refund), 'none'); assert.equal(other.calls.length, 0, '紹介でない契約の返金では、何も書かない');
  assert.equal(await noteStripeRefund(known.db, s, { ...refund, status: 'pending' } as Stripe.Refund), 'skip');
});

test('アプリの支払い：値段の控えに、もれが無い。同じ月の期間は 1 回・試しの購入は数えない・返金は引く', async () => {
  assert.deepEqual(missingYen(), []); assert.equal(withoutTax(2180), 1981); assert.equal(withoutTax(55000), 50000);
  const hp = STORE_CATALOG.find((x) => x.service === 'hp' && x.plan === 'hp')!, option = STORE_CATALOG.find((x) => x.service === 'call_option')!;
  assert.equal(storeYen(hp), 2180);
  const row = { store_ref: 'a'.repeat(64), store: 'apple' as const, cid: 'cmp_x1', product: 'hp:hp:monthly', state: 'active', period_end: '2027-01-23T00:00:00.000Z', environment: 'production', event_at: '2026-12-23T00:00:00.000Z' };
  const d = db({ laruhp_ref_paid: 'ok', laruhp_ref_refund: 'ok' });
  assert.equal(await noteStore(d.db, row, hp), 'ok'); assert.deepEqual(d.calls[0][1], { p_customer: 'cmp_x1', p_source: 'app_store', p_ref: `${'a'.repeat(64)}:hp:hp:monthly:2027-01`, p_service: 'hp', p_paid: 1981, p_at: row.event_at, p_rate: 20, p_months: 12 });
  assert.ok(storePaymentRef(row).length <= 150);
  await noteStore(d.db, { ...row, product: 'call_option.ai_team.monthly', store: 'google' }, option); assert.equal(d.calls[1][1].p_service, 'call'); assert.equal(d.calls[1][1].p_source, 'google_play');
  assert.equal(await noteStore(d.db, { ...row, state: 'revoked' }, hp), 'ok'); assert.equal(d.calls[2][0], 'laruhp_ref_refund'); assert.equal(d.calls[2][1].p_of, storePaymentRef(row));
  for (const o of [{ environment: 'sandbox' }, { environment: 'xcode' }, { state: 'trial' }, { state: 'grace' }, { state: 'billing_retry' }, { state: 'expired' }, { period_end: null }]) assert.equal(await noteStore(d.db, { ...row, ...o }, hp), 'skip', JSON.stringify(o));
  assert.equal(d.calls.length, 3);
});

const summary = { month: '2026-12-01', clicks: { month: 128, total: 300 }, joined: 5, paying: 3, waiting: 6480, months: [{ month: '2026-12-01', paid: 32400, reward: 6480, count: 3 }], payouts: [{ month: '2026-11-01', amount: 5200, due_on: '2026-12-31', state: 'due', paid_on: null }] };
test('画面：参加の前は決まりだけ・参加のあとはリンクと数字。お客さまの番号は出さない', async () => {
  const none = await refView(db().db, 'cmp_r1'); assert.equal(none.joined, false); assert.equal(none.me, null); assert.ok(none.rules.length >= 5); assert.match(none.promise, /約束するものではありません/);
  const member = { cid: 'cmp_r1', sub: 'u1', name: '紹介 はなこ', email: 'a@example.com', places: 'https://example.com', terms: 't', agreed_at: '2026-12-01', state: 'active', note: '運営のメモ', bank_hint: null };
  const v = await refView(db({ laruhp_ref_summary: summary }, { laruhp_ref_members: [member], laruhp_ref_codes: [{ cid: 'cmp_r1', code: 'mihon', current: true }] }).db, 'cmp_r1');
  assert.equal(v.me!.url, 'https://laruhp.com/r/mihon'); assert.equal(v.me!.now.amount, '6,480円'); assert.equal(v.me!.now.note, '振り込み先の口座を登録してください'); assert.deepEqual(v.me!.numbers, { clicks: 128, clicksAll: 300, joined: 5, paying: 3 });
  assert.ok(!JSON.stringify(v).includes('運営のメモ'), '運営のメモは、本人に見せない');
  assert.equal(payNote(summary, true), '今月の末にしめて、2027 年 1 月 31 日までに振り込みます'); assert.match(payNote({ month: '2026-12-01', waiting: 1188 }, true), /5,000\u00a0円に届いた月に、まとめて振り込みます（いま 1,188\u00a0円）/);
});

test('参加：同意・名前・場所が要る。リンクができて、本人と運営にメール。止められた人は入れない', async () => {
  const who = { cid: 'cmp_r1', sub: 'u1', email: 'a@example.com' }, now = new Date('2026-12-28T00:00:00Z'), sent: string[] = [];
  const send = async (to: string, m: { subject: string }) => { sent.push(`${to} ${m.subject}`); return true; };
  const d = db({ laruhp_ref_summary: { ...summary, waiting: 0, months: [], payouts: [] }, laruhp_ref_set_code: (a: { p_cid: string; p_code: string }) => { (d.tables.laruhp_ref_codes ??= []).push({ cid: a.p_cid, code: a.p_code, current: true }); return 'ok'; } });
  const bad = (body: object, field: string) => assert.rejects(refChange(d.db, who, { op: 'join', ...body }, now, send), (e: RefError) => e instanceof RefError && e.field === field);
  await bad({ name: '紹介 はなこ', places: 'https://example.com' }, 'agree'); await bad({ agree: true, name: '紹', places: 'https://example.com' }, 'name'); await bad({ agree: true, name: '紹介 はなこ', places: ' ' }, 'places');
  const r = await refChange(d.db, who, { op: 'join', agree: true, name: '紹介 はなこ', places: 'https://example.com\n\n\nX @mihon' }, now, send);
  assert.equal(r.view.joined, true); assert.match(r.view.me!.url, /^https:\/\/laruhp\.com\/r\/[a-z0-9]{7}$/); assert.equal(d.tables.laruhp_ref_members[0].places, 'https://example.com\nX @mihon'); assert.equal(d.tables.laruhp_ref_members[0].terms, REF.terms);
  assert.equal(sent.length, 2); assert.match(sent[0], /^a@example\.com 【LARU】紹介の参加/); assert.match(sent[1], /運営/);
  await assert.rejects(refChange(d.db, { ...who, email: null }, { op: 'join', agree: true, name: '紹介 はなこ', places: 'https://example.com' }, now, send), /メールアドレスの確認/);
  await assert.rejects(refChange(d.db, who, { op: 'code', code: 'laru-official' }, now, send), (e: RefError) => e.field === 'code');
  d.tables.laruhp_ref_members[0].state = 'stopped'; await assert.rejects(refChange(d.db, who, { op: 'join', agree: true, name: '紹介 はなこ', places: 'https://example.com' }, now, send), (e: RefError) => e.status === 403);
});

test('そのまま使える文：どれも広告だと分かる・リンクが入る・大げさな言い方をしない', () => {
  for (const w of refWords('https://laruhp.com/r/mihon')) { assert.match(w.text, /PR|紹介のリンク/); assert.ok(w.text.includes('https://laruhp.com/r/mihon')); assert.doesNotMatch(w.text, /必ず|絶対|稼|いちばん|No\.?1|日本一|最安/); }
});

test('メール：お客さまのことは書かない。口座が無い人には、登録をお願いする', () => {
  const p = { name: '紹介 はなこ', month: '2026-12-01', amount: 6480, due_on: '2027-01-31' };
  assert.match(closedMail(p, true).text, /2027 年 1 月 31 日までに、登録の口座へ振り込みます/); assert.match(closedMail(p, false).text, /口座が、まだ登録されていません/); assert.match(joinedMail(p.name, 'mihon').text, /laruhp\.com\/r\/mihon[\s\S]*約束するものではありません/);
  assert.match(paidMail({ ...p, paid_on: '2027-01-29' }).subject, /6,480円を振り込みました/); assert.match(operatorDue([p, { ...p, amount: 5000 }], 'closed').text, /合計 11,480円/);
});

test('運営の振り込みの表：口座のある、これから払う分だけ。Excel の式にならない', () => {
  const row = { id: '1', cid: 'c', name: '=HYPERLINK("x")', month: '2026-12-01', amount: 6480, due_on: '2027-01-31', state: 'due' as const, paid_on: null, note: '', email: '', bank: { bank: 'みほん銀行', branch: '本店', kind: '普通' as const, number: '0012345', holder: 'ミホン' } };
  const csv = payoutCsv([row, { ...row, state: 'paid', paid_on: '2027-01-29' }, { ...row, bank: null }]).split('\r\n');
  assert.equal(csv.length, 3); assert.equal(csv[1], '2027-01-31,みほん銀行,本店,普通,0012345,ミホン,6480,"\'=HYPERLINK(""x"")",2026-12');
});

test('Stripe の知らせ：会社の契約の請求書は、ここで受けて終える。払えなかったら、申し込んだ人へ 1 回だけメール', async () => {
  const d = db({ laruhp_ref_paid: 'none' }), deps = { db: d.db, larubot: null }, ev = (type: string, object: unknown) => ({ id: 'evt_1', type, data: { object } }) as unknown as Stripe.Event;
  const paid = await handleCompanyStripeEvent(ev('invoice.payment_succeeded', invoice()), deps); assert.deepEqual(await paid!.json(), { received: true, invoice: 'paid', referral: 'none' });
  assert.equal(await handleCompanyStripeEvent(ev('invoice.payment_succeeded', invoice({ parent: null })), deps), null, '会員の月額などの請求書は、これまでどおりの処理へ');
  const people = db({}, { laruhp_company_plans: [{ cid: 'cmp_x1', billing_sub: 'u9' }], profiles: [{ id: 'u9', email: 'owner@example.com' }] }), got: string[] = [], send = async (to: string, m: { text: string }) => { got.push(`${to}|${m.text}`); return true; };
  const failed = (o: object) => invoice({ amount_due: 1980, attempt_count: 1, next_payment_attempt: 1_798_300_000, customer_email: 'card@example.com', ...o });
  assert.equal(await sendPaymentFailed(people.db, failed({}), 'e1', send), 'sent'); assert.match(got[0], /^owner@example\.com\|/); assert.match(got[0], /もう一度お支払いを試します/);
  assert.equal(await sendPaymentFailed(people.db, failed({ attempt_count: 2 }), 'e2', send), 'skip', '途中のやり直しでは送らない'); assert.equal(await sendPaymentFailed(people.db, failed({ attempt_count: 4, next_payment_attempt: null }), 'e3', send), 'sent'); assert.match(got[1], /サイトが止まることがあります/);
  assert.equal(await sendPaymentFailed(db().db, failed({}), 'e4', send), 'sent'); assert.match(got[2], /^card@example\.com/); assert.equal(await sendPaymentFailed(db().db, failed({ customer_email: null }), 'e5', send), 'no_address');
  assert.match(paymentFailedMail({ amount: 1980, last: false, next: '1 月 3 日' }).text, /1 月 3 日ごろに/);
});

test('表が無いあいだ（本番の DB に足す前）：ログイン・支払い・押したリンクの処理を止めない', async () => {
  const none = { from: () => { throw new Error('x'); }, rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'no function' } }) } as unknown as RefDb;
  const { refClick, refJoin } = await import('../lib/referral/store'); const { referralNight } = await import('../lib/referral/night');
  assert.equal(await refClick(none, 'mihon', true), false); assert.equal(await refJoin(none, { cid: 'c', sub: null, code: 'mihon', at: new Date() }), 'error');
  const missing = { from: () => { const q: Record<string, unknown> = { then: (f: (v: unknown) => unknown) => Promise.resolve({ data: null, error: { code: 'PGRST205' } }).then(f) }; for (const k of ['select', 'is', 'limit']) q[k] = () => q; return q; }, rpc: none.rpc } as unknown as RefDb;
  assert.equal((await referralNight(missing, {} as Stripe, new Date())).ready, false);
});

test('紹介の表を触るのは lib/referral/store.ts だけ。値と文は 1 か所', () => {
  const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  for (const f of ['lib/referral/service.ts', 'lib/referral/night.ts', 'lib/referral/operator.ts', 'lib/referral/earn.ts', 'lib/referral/arrive.ts', 'app/laruHP/r/[code]/route.ts']) assert.doesNotMatch(read(f), /laruhp_ref_[a-z]+'/, f);
  const sql = read('supabase/newdb/90_newdb_changes.sql'); for (const fn of ['laruhp_ref_set_code', 'laruhp_ref_click', 'laruhp_ref_join', 'laruhp_ref_paid', 'laruhp_ref_refund', 'laruhp_ref_close', 'laruhp_ref_summary']) assert.ok(sql.includes(`function public.${fn}(`), fn);
});

test('LARUbot・LARU CALL・LARU SEO を紹介するリンク：larubot.tokyo へは、印（laru_ref）を付けて送る。laruhp.com へは付けない', () => {
  const mark = sealRef(keys, 'mihon', new Date('2026-12-28T10:00:00Z'));
  assert.equal(refTarget('call', mark), `https://larubot.tokyo/laru-call?utm_source=partner&utm_medium=referral&laru_ref=${mark}`); assert.equal(refTarget('bot', mark).startsWith('https://larubot.tokyo/?utm_'), true); assert.equal(refTarget('seo'), 'https://larubot.tokyo/laru-seo?utm_source=partner&utm_medium=referral');
  assert.doesNotMatch(refTarget('demo', mark) + refTarget('', mark), /laru_ref/); assert.ok(!mark.includes('mihon'), '中身は、HP だけが読める'); assert.equal(encodeURIComponent(mark), mark, 'URL に、そのまま入る');
  // larubot から戻ってきた印は、同じ読み方で読む（90 日・書き替えられたものは使わない）
  assert.equal(readRef(keys, mark, new Date('2027-03-01T00:00:00Z'))?.code, 'mihon'); assert.equal(readRef(keys, mark, new Date('2027-04-01T00:00:00Z')), null);
});
test('larubot からの登録の知らせ：札の scope は hp.referral。答えは、使えた・使えないに関わらず 202', () => {
  const src = readFileSync(new URL('../app/api/laru/v1/referrals/route.ts', import.meta.url), 'utf8');
  assert.match(src, /REFERRAL_SCOPE = 'hp\.referral'/); assert.match(src, /if \(!who\.ok\) return who\.response;/); assert.match(src, /if \(!mark \|\| !pg \|\| !refLive\(\)\) return done;/); assert.equal(src.match(/status: 202/g)?.length, 1); assert.doesNotMatch(src, /NextResponse\.json\(\{[^}]*(?:answer|reason|result)/);
});
