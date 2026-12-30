/*
  自動で送るメール（ステップ配信）：始める・止める・送る。2026-12-28 に、予約表の予約でも動くように作り直した
    始める  問い合わせ・日時の希望（app/api/contact）／予約表に入った予約（lib/scheduling/notify.ts）／来店の次の日の朝 10 時（enrollVisits）／自分で選んだ人
    止める  予約が取り消された・お客さまが「このお知らせを止める」を押した・次の予約が入った（来店のあとのご案内だけ）
    送る    15 分ごと（server.js → /api/sequences/execute）。順番と送り直しは DB の関数（laruhp_sequence_claim・finish）
  送る相手は contacts の 1 行（表の決まり）。予約表の予約には行が無いので、送るときに、予約と同じ番号の行を作る（対応は「完了」・既読で。印は extra_fields.appointment_id）
*/
import { createHmac, timingSafeEqual } from 'node:crypto';
import { accountModeOrInvalid } from './hp-account/mode';
import { buildMail, shopFacts, shopFoot, type Mail, type ShopRow } from './mail-layout';
import { mailChoiceSoon, stoppedAtLarubot, type MailStopDeps } from './mail-stop';
import { newsletterSecret } from './newsletter-tracking';
import { dateLabel, jstDay } from './scheduling/config';
import { BLOCK } from './scheduling/shop-booking';
import { fillSequence, fromStored, type SequenceStep, type SequenceTrigger, type StoredStep } from './sequence-contract';
import { dayStart } from './site-numbers';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
const DAY = 86_400_000;
/** 来店のお礼を送りはじめる時刻（日本時間）と、同じ人に続けて送らない日数 */
export const VISIT_HOUR = 10, VISIT_GAP_DAYS = 30;
type Row = { id: string; site_id: string; trigger: string; steps: StoredStep[] | null };
export type Appointment = { id: string; name: string; email: string; phone?: string | null; service_name: string; staff_name: string; starts_at: string };

/* ── 始める ── */
/** そのきっかけで動いているもの（同じきっかけのものが 2 つあるときは、先に作った方） */
async function activeOf(db: Db, siteId: string, trigger: SequenceTrigger): Promise<string | null> {
  const r = await db.from('hp_sequences').select('id,site_id,trigger,steps').eq('site_id', siteId).eq('active', true).is('deleted_at', null).order('created_at');
  if (r.error) { console.error('[sequences] could not be read:', r.error.code); return null; }
  return ((r.data ?? []) as Row[]).map(fromStored).find((x) => x.trigger === trigger)?.id ?? null;
}
/** at：いつ送るか・step：何通めから（0＝1 通めから） */
export async function enroll(db: Db, siteId: string, contactId: string, sequenceId: string, at = new Date(), step = 0): Promise<'added' | 'already' | 'error'> {
  const r = await db.from('hp_sequence_enrollments').upsert({ site_id: siteId, contact_id: contactId, sequence_id: sequenceId, next_send_at: at.toISOString(), ...(step ? { step_index: step } : {}) }, { onConflict: 'site_id,sequence_id,contact_id', ignoreDuplicates: true }).select('id');
  if (r.error) { console.error('[sequences] enrollment failed:', r.error.code); return 'error'; }
  return r.data?.length ? 'added' : 'already';
}
/** 問い合わせ・日時の希望が届いた（失敗しても、受け付けは止めない） */
export async function enrollContact(db: Db, siteId: string, contactId: string, trigger: 'contact_form' | 'booking'): Promise<void> {
  const id = await activeOf(db, siteId, trigger);
  if (id) await enroll(db, siteId, contactId, id);
}
/** 予約表の予約のお客さまを、送る相手の行に（予約と同じ番号。何度呼んでも 1 行） */
async function bookingContact(db: Db, siteId: string, a: Appointment): Promise<boolean> {
  const r = await db.from('contacts').upsert({
    id: a.id, site_id: siteId, type: 'booking', name: a.name, email: a.email, phone: a.phone || null, message: `${dateLabel(a.starts_at)}・${a.service_name}${a.staff_name ? `（${a.staff_name}）` : ''}`,
    read: true, crm_status: 'done', extra_fields: { appointment_id: a.id },
  }, { onConflict: 'id', ignoreDuplicates: true });
  if (r.error) console.error('[sequences] booking contact was not saved:', r.error.code);
  return !r.error;
}
/** 予約表の予約が動いたとき（lib/scheduling/notify.ts）：入った → 送り始める・取り消された → 残りを止める */
export async function followBooking(db: Db, siteId: string, action: string, a: Appointment): Promise<void> {
  if (action === 'cancel' || action === 'refund') {
    await db.from('hp_sequence_enrollments').update({ state: 'cancelled', updated_at: new Date().toISOString() }).eq('site_id', siteId).eq('contact_id', a.id).in('state', ['queued', 'failed']);
    return;
  }
  if ((action !== 'created' && action !== 'entered') || !a.email) return;
  const id = await activeOf(db, siteId, 'booking');
  if (id && await bookingContact(db, siteId, a)) await enroll(db, siteId, a.id, id);
}
/**
 * 来店の次の日：きのう終わった予約の方へ、送り始める。15 分ごとに呼ばれ、朝 10 時より前は何もしない。返すのは、お礼を送り始めた人の数。
 * お礼（1 通め）は、同じ方には 30 日に 1 回まで（毎週来る方に、毎回届かないように）。そのときも、2 通め（次のご案内）は、いちばん新しい来店から数えて送る。
 * 取り消した予約・受け付けない時間・メールの無い方には送らない
 */
export async function enrollVisits(db: Db, now = new Date()): Promise<number> {
  if (new Date(now.getTime() + 9 * 3_600_000).getUTCHours() < VISIT_HOUR) return 0;
  const r = await db.from('hp_sequences').select('id,site_id,trigger,steps').eq('trigger', 'booking').eq('steps->0->>after', 'visit').eq('active', true).is('deleted_at', null).order('created_at');
  if (r.error) { console.error('[sequences] visits could not be read:', r.error.code); return 0; }
  const first = new Map<string, Row>();
  for (const s of (r.data ?? []) as Row[]) if (!first.has(s.site_id)) first.set(s.site_id, s);
  const until = dayStart(jstDay(now)), from = new Date(Date.parse(until) - DAY).toISOString(), gap = new Date(now.getTime() - VISIT_GAP_DAYS * DAY).toISOString();
  let n = 0;
  for (const [siteId, s] of first) {
    const [visits, thanked] = await Promise.all([
      db.from('hp_appointments').select('id,name,email,phone,service_name,staff_name,starts_at').eq('site_id', siteId).eq('status', 'confirmed').neq('service_id', BLOCK).neq('email', '').gte('ends_at', from).lt('ends_at', until).order('ends_at').limit(1000),
      db.from('hp_sequence_deliveries').select('hp_sequence_enrollments!inner(site_id,sequence_id,contacts!inner(email))').eq('step_index', 0).eq('hp_sequence_enrollments.site_id', siteId).eq('hp_sequence_enrollments.sequence_id', s.id).gte('sent_at', gap).limit(10_000),
    ]);
    if (visits.error || thanked.error) { console.error('[sequences] visits could not be read:', (visits.error ?? thanked.error).code); continue; }
    const one = <T,>(v: T | T[] | null | undefined): T | undefined => [v].flat()[0] as T | undefined;
    type Sent = { hp_sequence_enrollments: { contacts: { email: string } | Array<{ email: string }> } | Array<{ contacts: { email: string } | Array<{ email: string }> }> };
    const seen = new Set(((thanked.data ?? []) as Sent[]).map((x) => String(one(one(x.hp_sequence_enrollments)?.contacts)?.email ?? '').toLowerCase()));
    const next = s.steps?.[1] ? new Date(now.getTime() + Math.max(0, Number(s.steps[1].delay) || 0) * 3_600_000) : null;
    for (const a of (visits.data ?? []) as Appointment[]) {
      const who = a.email.toLowerCase(), again = seen.has(who);
      if (again && !next) continue;
      seen.add(who);
      if (!await bookingContact(db, siteId, a)) continue;
      if (await (again ? enroll(db, siteId, a.id, s.id, next!, 1) : enroll(db, siteId, a.id, s.id, now)) === 'added' && !again) n++;
    }
  }
  return n;
}

/* ── 止める ── */
const mac = (enrollment: string, secret: string) => createHmac('sha256', secret).update(`sequence-stop:v1:${enrollment}`).digest('base64url');
/** 「このお知らせを止める」の URL（お客さまのメールアドレスは、URL に入れない） */
export function stopUrl(app: string, enrollment: string, secret = newsletterSecret()): string {
  return secret ? `${app}/api/sequences/stop?e=${enrollment}&k=${mac(enrollment, secret)}` : '';
}
export function verifyStop(enrollment: unknown, key: unknown, secret = newsletterSecret()): enrollment is string {
  if (typeof enrollment !== 'string' || typeof key !== 'string' || !secret || !/^[0-9a-f-]{36}$/i.test(enrollment)) return false;
  const a = Buffer.from(mac(enrollment, secret)), b = Buffer.from(key);
  return a.length === b.length && timingSafeEqual(a, b);
}
/** お客さまが止めた：このお店からの自動のメールと一斉のメールを、もう送らない（印は、メールの登録者の表の unsubscribed_at） */
export async function stopFor(db: Db, enrollment: string): Promise<boolean> {
  const e = await db.from('hp_sequence_enrollments').select('site_id,contact_id').eq('id', enrollment).maybeSingle();
  if (e.error || !e.data) return false;
  const c = await db.from('contacts').select('email').eq('id', e.data.contact_id).maybeSingle(), email = String(c.data?.email ?? '').toLowerCase();
  if (c.error || !email) return false;
  const now = new Date().toISOString(), siteId = e.data.site_id;
  const put = await db.from('newsletter_subscribers').upsert({ site_id: siteId, email, unsubscribed_at: now }, { onConflict: 'site_id,email' });
  if (put.error) return false;
  const same = await db.from('contacts').select('id').eq('site_id', siteId).ilike('email', email.replace(/[\\%_]/g, '\\$&')).limit(1000), ids = ((same.data ?? []) as Array<{ id: string }>).map((x) => x.id);
  for (let i = 0; i < ids.length; i += 100) await db.from('hp_sequence_enrollments').update({ state: 'cancelled', updated_at: now }).eq('site_id', siteId).in('contact_id', ids.slice(i, i + 100)).in('state', ['queued', 'failed']);
  await mailChoiceSoon(db, siteId, email, false);
  return true;
}

/* ── 送る ── */
export type Claim = { enrollment_id: string; claim_token: string; step_index: number; email: string; contact_name: string | null; site_name: string; sequence_steps: StoredStep[] };
type Enrolled = { id: string; site_id: string; contact_id: string };
/** 送る前に：もう送らない人（enrollment の番号）と、お店の名前・連絡先 */
export async function checkClaims(db: Db, claims: Claim[], d: MailStopDeps = {}): Promise<{ stop: Set<string>; shops: Map<string, ShopRow> } | null> {
  const ids = claims.map((c) => c.enrollment_id);
  const e = await db.from('hp_sequence_enrollments').select('id,site_id,contact_id').in('id', ids);
  if (e.error) return null;
  const by = new Map(((e.data ?? []) as Enrolled[]).map((x) => [x.id, x])), sites = [...new Set([...by.values()].map((x) => x.site_id))], emails = [...new Set(claims.flatMap((c) => [c.email, c.email?.toLowerCase()]).filter(Boolean))];
  const [shops, off, own] = await Promise.all([
    db.from('sites').select(`id,name,slug,custom_domain,settings_json${accountModeOrInvalid() === 'larubot' ? ',company_public_id' : ''}`).in('id', sites),
    db.from('newsletter_subscribers').select('site_id,email').in('site_id', sites).in('email', emails).not('unsubscribed_at', 'is', null),
    db.from('hp_appointments').select('id,site_id,email,status,starts_at').in('id', [...by.values()].map((x) => x.contact_id)),
  ]);
  if (shops.error || off.error || own.error) return null;
  const quiet = new Set(((off.data ?? []) as Array<{ site_id: string; email: string }>).map((x) => `${x.site_id}:${x.email.toLowerCase()}`));
  // LARUbot のお知らせメールで止めた方（会社ごとに、1 回で聞く。確かめられなければ、今回は送らない）
  const firms = new Map<string, string[]>();
  for (const x of (shops.data ?? []) as Array<{ id: string; company_public_id?: string | null }>) if (x.company_public_id) firms.set(x.company_public_id, [...(firms.get(x.company_public_id) ?? []), x.id]);
  for (const [cid, own] of firms) {
    const mine = claims.filter((c) => own.includes(by.get(c.enrollment_id)?.site_id ?? '')), gone = await stoppedAtLarubot(cid, mine.map((c) => c.email ?? ''), d);
    if (!gone) return null;
    for (const c of mine) if (gone.has((c.email ?? '').toLowerCase())) quiet.add(`${by.get(c.enrollment_id)!.site_id}:${(c.email ?? '').toLowerCase()}`);
  }
  const booked = new Map(((own.data ?? []) as Array<{ id: string; site_id: string; email: string; status: string; starts_at: string }>).map((x) => [x.id, x]));
  const stop = new Set<string>(), again: Array<{ id: string; a: { site_id: string; email: string; starts_at: string } }> = [];
  for (const c of claims) {
    const x = by.get(c.enrollment_id), a = x && booked.get(x.contact_id);
    if (!x) continue;
    if (quiet.has(`${x.site_id}:${(c.email ?? '').toLowerCase()}`) || (a && a.status !== 'confirmed')) stop.add(c.enrollment_id);
    else if (a && c.step_index > 0 && c.sequence_steps?.[0]?.after === 'visit') again.push({ id: c.enrollment_id, a });
  }
  // 来店のあとのご案内：次の予約がもう入っている方には、続きを送らない
  if (again.length) {
    const later = await db.from('hp_appointments').select('site_id,email,starts_at').in('site_id', [...new Set(again.map((x) => x.a.site_id))]).in('email', [...new Set(again.map((x) => x.a.email))]).eq('status', 'confirmed').limit(10_000);
    if (later.error) return null;
    for (const x of again) if (((later.data ?? []) as Array<{ site_id: string; email: string; starts_at: string }>).some((l) => l.site_id === x.a.site_id && l.email === x.a.email && Date.parse(l.starts_at) > Date.parse(x.a.starts_at))) stop.add(x.id);
  }
  const rows = new Map(((shops.data ?? []) as ShopRow[]).map((x) => [x.id, x]));
  return { stop, shops: new Map([...by].flatMap(([id, x]) => { const s = rows.get(x.site_id); return s ? [[id, s] as const] : []; })) };
}
export const cancelClaim = (db: Db, c: Claim) => db.from('hp_sequence_enrollments').update({ state: 'cancelled', claim_token: null, claimed_at: null, updated_at: new Date().toISOString() }).eq('id', c.enrollment_id).eq('claim_token', c.claim_token);

/** お客さまに届く 1 通：お店の名前・連絡先と、「このお知らせを止める」を付ける */
export function sequenceMail(site: ShopRow, step: SequenceStep, name: string | null, stop: string): Mail {
  const shop = shopFacts(site);
  return buildMail(fillSequence(step.subject, name), { head: shop.name, lead: [], body: fillSequence(step.body, name), rows: [], foot: shopFoot(shop), ...(stop ? { stop } : {}) });
}
