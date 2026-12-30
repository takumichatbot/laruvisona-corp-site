/*
  LARU の紹介：DB の控えの読み書き（supabase/newdb の 90 の 19）。2026-12-28
  表（laruhp_ref_*）を触るのは、このファイルだけ。どれも HP サービスのサーバー（service_role）で行う。
  表がまだ無い DB（段 19 を当てる前）では「まだ使えない」になり、ログインや支払いの処理は止めない。
*/
import { missingTable } from '../hp-account/company-brand';
import { REF, codeProblem, jstMonth, newCode, shiftMonth } from './rules';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type RefDb = { from: (table: string) => any; rpc: (fn: string, args: Record<string, unknown>) => any };
export class RefError extends Error { status: number; field: string; constructor(status: number, message: string, field = '') { super(message); this.name = 'RefError'; this.status = status; this.field = field; } }
const NOT_READY = '紹介の準備をしています。少し時間をおいてお試しください。';
/** 表・関数がまだ無い（PGRST202＝関数が見つからない） */
export const refMissing = (code?: string | null): boolean => missingTable(code) || code === 'PGRST202' || code === '42883';
type Answer = { data: unknown; error: { code?: string; message?: string } | null };
async function take(q: PromiseLike<Answer>): Promise<unknown> {
  const { data, error } = await q;
  if (!error) return data;
  if (refMissing(error.code)) throw new RefError(503, NOT_READY, 'not_ready');
  console.error('[referral] DB', error.code ?? '', error.message?.slice(0, 120) ?? '');
  throw new RefError(503, 'いま、読み書きができません。少し時間をおいてお試しください。');
}
const clean = (v: unknown, max: number, lines = false): string => (typeof v === 'string' ? Array.from(v.replace(/\r\n?/g, '\n').replace(lines ? /[\u0000-\u0009\u000b-\u001f\u007f\u200b-\u200f\u2028-\u202e]/g : /[\u0000-\u001f\u007f\u200b-\u200f\u2028-\u202e]/g, ' ').trim()).slice(0, max).join('') : '');

export type RefState = 'active' | 'stopped' | 'left';
export type RefMember = { cid: string; sub: string | null; name: string; email: string; places: string; terms: string; agreed_at: string; state: RefState; note: string; bank_hint: string | null; checked_at: string | null; created_at: string };
const MEMBER = 'cid, sub, name, email, places, terms, agreed_at, state, note, bank_hint, checked_at, created_at';

export async function refMember(db: RefDb, cid: string): Promise<{ member: RefMember | null; code: string }> {
  const member = (await take(db.from('laruhp_ref_members').select(MEMBER).eq('cid', cid).maybeSingle())) as RefMember | null;
  if (!member) return { member: null, code: '' };
  const row = (await take(db.from('laruhp_ref_codes').select('code').eq('cid', cid).eq('current', true).maybeSingle())) as { code: string } | null;
  return { member, code: row?.code ?? '' };
}

/** 紹介する場所（サイトや SNS）。参加のときに聞く：広告主として、紹介の中身を確かめられるように（消費者庁の、アフィリエイト広告の管理の指針） */
export function readPlaces(v: unknown): string {
  const t = clean(v, 1000, true).replace(/\n{2,}/g, '\n');
  if (t.length < 4) throw new RefError(400, '紹介する場所（サイトや SNS の URL）を入れてください', 'places');
  return t;
}
export async function joinProgram(db: RefDb, i: { cid: string; sub: string; email: string; name: unknown; places: unknown; agree: unknown }): Promise<{ member: RefMember; code: string }> {
  if (i.agree !== true) throw new RefError(400, '参加の決まりを読んで、同意してください', 'agree');
  const name = clean(i.name, 80), places = readPlaces(i.places);
  if (name.length < 2) throw new RefError(400, 'お名前（振り込みの相手の名前）を入れてください', 'name');
  const had = await refMember(db, i.cid);
  if (had.member?.state === 'stopped') throw new RefError(403, 'いまは参加できません。info@laruvisona.jp へご連絡ください。');
  const row = { sub: i.sub, name, email: i.email, places, terms: REF.terms, agreed_at: new Date().toISOString(), state: 'active' };
  if (had.member) await take(db.from('laruhp_ref_members').update(row).eq('cid', i.cid));
  else await take(db.from('laruhp_ref_members').insert({ cid: i.cid, ...row }));
  if (!had.code) for (let n = 0; n < 5; n++) if ((await take(db.rpc('laruhp_ref_set_code', { p_cid: i.cid, p_code: newCode() }))) === 'ok') break;
  const now = await refMember(db, i.cid);
  if (!now.member || !now.code) throw new RefError(503, NOT_READY);
  return { member: now.member, code: now.code };
}
export async function changeCode(db: RefDb, cid: string, v: unknown): Promise<string> {
  const code = clean(v, 60).toLowerCase(), bad = codeProblem(code);
  if (bad) throw new RefError(400, bad, 'code');
  const r = await take(db.rpc('laruhp_ref_set_code', { p_cid: cid, p_code: code }));
  if (r === 'taken') throw new RefError(409, 'その文字は、ほかの人が使っています', 'code');
  if (r === 'too_many') throw new RefError(409, '文字を変えられるのは、9 回までです', 'code');
  if (r !== 'ok') throw new RefError(400, '文字を変えられませんでした', 'code');
  return code;
}
export async function changeMember(db: RefDb, cid: string, i: { name?: unknown; places?: unknown }): Promise<void> {
  const patch: Record<string, unknown> = {};
  if (i.name !== undefined) { const name = clean(i.name, 80); if (name.length < 2) throw new RefError(400, 'お名前を入れてください', 'name'); patch.name = name; }
  if (i.places !== undefined) patch.places = readPlaces(i.places);
  if (Object.keys(patch).length) await take(db.from('laruhp_ref_members').update(patch).eq('cid', cid));
}
export async function putBank(db: RefDb, cid: string, sealed: string | null, hint: string | null): Promise<void> {
  await take(db.from('laruhp_ref_members').update({ bank_enc: sealed, bank_hint: hint }).eq('cid', cid));
}
/** 参加をやめる：残りが leaveMin 円からあれば、その分の振込を作ってから止める */
export async function leaveProgram(db: RefDb, cid: string, now: Date): Promise<RefPayout[]> {
  const rows = (await take(db.rpc('laruhp_ref_close', { p_month: jstMonth(now), p_min: REF.leaveMin, p_only: cid }))) as RefPayout[] | null;
  await take(db.from('laruhp_ref_members').update({ state: 'left' }).eq('cid', cid).eq('state', 'active'));
  return rows ?? [];
}

export type RefSummary = {
  month: string; clicks: { month: number; total: number }; joined: number; paying: number;
  /** まだ振込に入れていない報酬の合計（円） */
  waiting: number;
  months: Array<{ month: string; paid: number; reward: number; count: number }>;
  payouts: Array<{ month: string; amount: number; due_on: string; state: 'due' | 'paid' | 'held'; paid_on: string | null }>;
};
export const refSummary = async (db: RefDb, cid: string): Promise<RefSummary> => (await take(db.rpc('laruhp_ref_summary', { p_cid: cid }))) as RefSummary;

/* ── リンク・登録・支払い ── */
/** 押された。その人が参加していれば true。表が無い・読めないときは false（案内のページへは、いつでも送る） */
export async function refClick(db: RefDb, code: string, count: boolean): Promise<boolean> {
  try { return typeof (await take(db.rpc('laruhp_ref_click', { p_code: code, p_count: count }))) === 'string'; } catch { return false; }
}
export type JoinAnswer = 'ok' | 'own' | 'not_new' | 'expired' | 'no_member' | 'invalid' | 'error';
/** 会社が、紹介リンクから来た。ログインと申し込みの途中で呼ぶので、うまくいかなくても投げない */
export async function refJoin(db: RefDb, i: { cid: string; sub: string | null; code: string; at: Date }): Promise<JoinAnswer> {
  try { return (await take(db.rpc('laruhp_ref_join', { p_customer: i.cid, p_sub: i.sub, p_code: i.code, p_clicked: i.at.toISOString(), p_days: REF.days }))) as JoinAnswer; } catch { return 'error'; }
}
export type RefSource = 'stripe' | 'app_store' | 'google_play' | 'larubot';
export type RefService = 'hp' | 'bot' | 'call' | 'seo';
/** 支払いを明細に足す（paid：税別の円）。紹介された会社でなければ何もしない */
export async function refPaid(db: RefDb, i: { cid: string; source: RefSource; ref: string; service: RefService; paid: number; at: string }): Promise<string> {
  return String(await take(db.rpc('laruhp_ref_paid', { p_customer: i.cid, p_source: i.source, p_ref: i.ref.slice(0, 150), p_service: i.service, p_paid: Math.round(i.paid), p_at: i.at, p_rate: REF.rate, p_months: REF.months })));
}
export async function refRefund(db: RefDb, i: { source: RefSource; of: string; ref: string; amount: number | null; at: string }): Promise<string> {
  return String(await take(db.rpc('laruhp_ref_refund', { p_source: i.source, p_of: i.of.slice(0, 150), p_ref: i.ref.slice(0, 40), p_amount: i.amount === null ? null : Math.round(i.amount), p_at: i.at })));
}
/** 紹介された会社のうち、まだ報酬の期間が続いているもの（毎晩の照らし合わせ） */
export type RefCustomer = { cid: string; joined_at: string; first_paid_at: string | null };
export async function refCustomers(db: RefDb, now: Date): Promise<RefCustomer[]> {
  const rows = (await take(db.from('laruhp_ref_customers').select('cid, joined_at, first_paid_at').is('void_note', null).limit(5000))) as RefCustomer[];
  const old = new Date(now); old.setMonth(old.getMonth() - REF.months - 1);
  return rows.filter((r) => !r.first_paid_at || Date.parse(r.first_paid_at) > old.getTime());
}
/** その支払いの明細があるか（返金のとき） */
export async function refRewardKnown(db: RefDb, source: RefSource, of: string): Promise<boolean> {
  const rows = (await take(db.from('laruhp_ref_rewards').select('id').eq('source', source).eq('source_ref', of).limit(1))) as unknown[];
  return rows.length > 0;
}

/** その会社の、もう入っている明細（返した分は負の数）。larubot の一覧と、毎晩くらべる */
export const refRows = async (db: RefDb, cid: string, source: RefSource): Promise<Array<{ source_ref: string; paid: number }>> =>
  (await take(db.from('laruhp_ref_rewards').select('source_ref, paid').eq('customer_cid', cid).eq('source', source).limit(1000))) as Array<{ source_ref: string; paid: number }>;

/* ── 月のしめ・振込（運営） ── */
export type RefPayout = { id: string; cid: string; name: string; month: string; amount: number; due_on: string; state: 'due' | 'paid' | 'held'; paid_on: string | null; note: string };
/** 先月までをしめる。何度流しても同じ */
export async function closeLastMonth(db: RefDb, now: Date): Promise<RefPayout[]> {
  return ((await take(db.rpc('laruhp_ref_close', { p_month: shiftMonth(jstMonth(now), -1), p_min: REF.min, p_only: null }))) ?? []) as RefPayout[];
}
export type OperatorMember = RefMember & { code: string; clicks: number; joined: number; reward: number; waiting: number };
export async function operatorMembers(db: RefDb): Promise<OperatorMember[]> {
  const [members, codes, clicks, customers, rewards] = await Promise.all([
    take(db.from('laruhp_ref_members').select(MEMBER).order('created_at', { ascending: false }).limit(5000)),
    take(db.from('laruhp_ref_codes').select('cid, code').eq('current', true).limit(5000)),
    take(db.from('laruhp_ref_clicks').select('cid, n').limit(100_000)),
    take(db.from('laruhp_ref_customers').select('member_cid').is('void_note', null).limit(20_000)),
    take(db.from('laruhp_ref_rewards').select('member_cid, reward, payout_id').limit(100_000)),
  ]) as [RefMember[], Array<{ cid: string; code: string }>, Array<{ cid: string; n: number }>, Array<{ member_cid: string }>, Array<{ member_cid: string; reward: number; payout_id: string | null }>];
  const add = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  const code = new Map(codes.map((c) => [c.cid, c.code])), click = new Map<string, number>(), join = new Map<string, number>(), sum = new Map<string, number>(), wait = new Map<string, number>();
  for (const c of clicks) add(click, c.cid, c.n);
  for (const c of customers) add(join, c.member_cid, 1);
  for (const r of rewards) { add(sum, r.member_cid, r.reward); if (!r.payout_id) add(wait, r.member_cid, r.reward); }
  return members.map((m) => ({ ...m, code: code.get(m.cid) ?? '', clicks: click.get(m.cid) ?? 0, joined: join.get(m.cid) ?? 0, reward: sum.get(m.cid) ?? 0, waiting: wait.get(m.cid) ?? 0 }));
}
export async function operatorPayouts(db: RefDb): Promise<Array<RefPayout & { bank_enc: string | null; email: string }>> {
  const rows = (await take(db.from('laruhp_ref_payouts').select('id, cid, name, month, amount, due_on, state, paid_on, note').order('month', { ascending: false }).limit(2000))) as RefPayout[];
  const cids = [...new Set(rows.filter((r) => r.state !== 'paid').map((r) => r.cid))];
  const banks = cids.length ? (await take(db.from('laruhp_ref_members').select('cid, bank_enc, email').in('cid', cids))) as Array<{ cid: string; bank_enc: string | null; email: string }> : [];
  const by = new Map(banks.map((b) => [b.cid, b]));
  return rows.map((r) => ({ ...r, bank_enc: by.get(r.cid)?.bank_enc ?? null, email: by.get(r.cid)?.email ?? '' }));
}
/** 振り込んだ・確かめるまで待つ・戻す。変わった行を返す（同じ状態なら null） */
export async function setPayout(db: RefDb, id: string, i: { state: 'due' | 'paid' | 'held'; paidOn?: string; note?: string }): Promise<RefPayout | null> {
  const patch = { state: i.state, paid_on: i.state === 'paid' ? i.paidOn : null, ...(i.note !== undefined ? { note: clean(i.note, 1000, true) } : {}) };
  const rows = (await take(db.from('laruhp_ref_payouts').update(patch).eq('id', id).neq('state', i.state).select('id, cid, name, month, amount, due_on, state, paid_on, note'))) as RefPayout[];
  return rows[0] ?? null;
}
export async function setMember(db: RefDb, cid: string, i: { state?: 'active' | 'stopped'; note?: string; checked?: boolean }): Promise<RefMember | null> {
  const patch: Record<string, unknown> = { ...(i.state ? { state: i.state } : {}), ...(i.note !== undefined ? { note: clean(i.note, 1000, true) } : {}), ...(i.checked ? { checked_at: new Date().toISOString() } : {}) };
  const rows = (await take(db.from('laruhp_ref_members').update(patch).eq('cid', cid).select(MEMBER))) as RefMember[];
  return rows[0] ?? null;
}
export async function memberMail(db: RefDb, cid: string): Promise<{ email: string; name: string; bank: boolean } | null> {
  const r = (await take(db.from('laruhp_ref_members').select('email, name, bank_hint').eq('cid', cid).maybeSingle())) as { email: string; name: string; bank_hint: string | null } | null;
  return r ? { email: r.email, name: r.name, bank: !!r.bank_hint } : null;
}
/** 会社が消えたとき（lib/hp-account/company-gone.ts）：参加の控え・リンク・明細を消す。払った記録（laruhp_ref_payouts）は残す */
export async function forgetMember(db: RefDb, cid: string): Promise<void> {
  try { await take(db.from('laruhp_ref_members').delete().eq('cid', cid)); } catch (e) { if (!(e instanceof RefError && e.field === 'not_ready')) throw e; }
}
