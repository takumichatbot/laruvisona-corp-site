/*
  お知らせのメールを止めた方を、LARUbot の「お客さま」の名簿と、HP で同じにする。2026-12-28（larubot の「Web の返事 22」の 1 章の 4）
  ・HP のメールで止めた：名簿のその方に mail: false を付ける。ニュースレターに登録しただけの方（名簿にいない方）は、登録者の番号で伝える（LARUbot のお知らせメールも、届かなくなる）
  ・HP で（もう一度）登録した：登録者の番号と、登録した時刻（again）で伝える。それより前に止めたものは、LARUbot のメールで止めた方でも戻る（「Web の返事 23」の 3 章）
  ・伝えられなかった分は、登録者の番号をサイトに控えておき、1 日 1 回送り直す（resendMailChoices）
  ・LARUbot のメールで止めた方：HP の一斉のメール・自動のメールを送る直前に聞いて、外す。HP の登録者の表にも、止めた印を付ける
  ・聞けなかったときは、送らない（止めた方に届いてしまうより、少し遅れるほうがよい）
  予約の確認・注文の控えのような、その方の手続きのメールは、ここを通らない（止めても届く）
*/
import { after } from 'next/server';
import { patchSettings, type TargetSite } from './hp-account/article-target';
import { customersOn, customerOf } from './hp-account/customers-sync';
import { accountModeOrInvalid } from './hp-account/mode';
import { LarubotApiError, hpServerClientFromEnv, type HpServerClient } from './laru-auth/hp-server-client';
import type { CustomerItem, MailChoice } from './laru-customers';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export type MailStopDeps = { larubot?: Pick<HpServerClient, 'mailStopped' | 'customers'> | null };
const clientOf = (d: MailStopDeps) => (d.larubot === undefined ? hpServerClientFromEnv() : d.larubot);
/** その会社が、もう LARUbot にいない */
const gone = (e: unknown) => e instanceof LarubotApiError && e.status === 404;
const plain = (e: unknown) => (e instanceof LarubotApiError ? `${e.status} ${e.code}` : (e as Error)?.message ?? String(e)).slice(0, 160);

/** この中で、LARUbot のメールで止めた方（小文字）。確かめられなければ null。名簿を使わない会社（運営・見本・以前の形）は、だれもいない */
export async function stoppedAtLarubot(cid: string | null | undefined, emails: string[], d: MailStopDeps = {}): Promise<Set<string> | null> {
  const larubot = customersOn(cid) ? clientOf(d) : null, list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (!larubot || !list.length) return new Set();
  try { return new Set(await larubot.mailStopped(cid as string, list)); }
  catch (e) {
    if (gone(e)) return new Set();
    console.warn('[mail-stop] 止めた方を確かめられません（送らずに待つ）', cid, plain(e));
    return null;
  }
}
/** LARUbot のほうで止めた方に、HP の登録者の表でも、止めた印を付ける（一覧の「届く人」の数が合うように） */
export async function markStopped(db: Db, siteId: string, emails: string[]): Promise<void> {
  const now = new Date().toISOString();
  for (let i = 0; i < emails.length; i += 200) {
    const r = await db.from('newsletter_subscribers').update({ unsubscribed_at: now }).eq('site_id', siteId).in('email', emails.slice(i, i + 200)).is('unsubscribed_at', null);
    if (r.error) console.warn('[mail-stop] 止めた印を付けられません', siteId, r.error.message);
  }
}
type Reader = { id: string; email: string; subscribed_at: string | null; unsubscribed_at: string | null };
const READER = 'id, email, subscribed_at, unsubscribed_at';
/** 伝えられなかった方の、登録者の番号（サイトの印） */
const LEFT = 'laruMailLeft';
const leftOf = (settings: unknown): string[] => { const v = (settings as Record<string, unknown> | null)?.[LEFT]; return Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []; };
const SITE = 'id, slug, custom_domain, published, settings_json, created_at, updated_at, company_public_id';
/** 送る形。止めた方が名簿にいれば、いちばん新しい 1 件に付ける。いなければ、登録者の番号で */
async function choiceOf(db: Db, siteId: string, r: Reader, mail: boolean): Promise<CustomerItem | MailChoice> {
  const item = mail ? null : await customerOf(db, siteId, r.email), at = Date.parse(r.subscribed_at ?? '');
  return item ? { ...item, mail } : { ref: `subscriber:${r.id}` as const, email: r.email, mail, ...(mail && Number.isFinite(at) ? { again: new Date(at).toISOString() } : {}) };
}
async function keepLeft(db: Db, siteId: string, id: string): Promise<void> {
  const s = await db.from('sites').select(SITE).eq('id', siteId).maybeSingle();
  if (!s.data || !(await patchSettings(db, s.data as TargetSite, { [LEFT]: [...new Set([...leftOf(s.data.settings_json), id])].slice(-500) }))) console.error('[mail-stop] 送り直しの控えを残せません', siteId);
}
/** HP で止めた（mail: false）・登録した（true）を、LARUbot へ。登録者の表に無い方は、何もしない */
export async function shareMailChoice(db: Db, siteId: string, email: string, mail: boolean, d: MailStopDeps = {}): Promise<'sent' | 'none' | 'failed'> {
  if (accountModeOrInvalid() !== 'larubot') return 'none';
  let who = '';
  try {
    const site = await db.from('sites').select('company_public_id').eq('id', siteId).maybeSingle(), cid = site.data?.company_public_id as string | null | undefined, larubot = customersOn(cid) ? clientOf(d) : null;
    if (!larubot || !email) return 'none';
    const r = await db.from('newsletter_subscribers').select(READER).eq('site_id', siteId).eq('email', email.trim().toLowerCase()).maybeSingle();
    if (r.error) throw new Error(r.error.message);
    if (!r.data) return 'none';
    who = r.data.id;
    if ((await larubot.customers(cid as string, [await choiceOf(db, siteId, r.data as Reader, mail)])).refused.length) throw new Error('refused');
    return 'sent';
  } catch (e) {
    if (gone(e)) return 'none';
    console.warn('[mail-stop] お知らせを止めた・登録したことを、LARUbot に伝えられません（あとで送り直す）', siteId, plain(e));
    if (who) await keepLeft(db, siteId, who).catch(() => {});
    return 'failed';
  }
}
/** 伝えられなかった分を、いまの様子で送り直す（1 日 1 回と、サーバーが立ち上がったとき）。読めなければ null */
export async function resendMailChoices(db: Db, d: MailStopDeps = {}): Promise<{ sent: number; left: number } | null> {
  const out = { sent: 0, left: 0 };
  if (accountModeOrInvalid() !== 'larubot') return out;
  const sites = await db.from('sites').select(SITE).not(`settings_json->${LEFT}`, 'is', null).limit(1000);
  if (sites.error) return null;
  for (const s of (sites.data ?? []) as Array<TargetSite & { company_public_id: string | null }>) {
    const ids = leftOf(s.settings_json), cid = s.company_public_id, larubot = customersOn(cid) ? clientOf(d) : null;
    try {
      if (larubot && ids.length) {
        const rows: Reader[] = [];
        for (let i = 0; i < ids.length; i += 100) { const r = await db.from('newsletter_subscribers').select(READER).eq('site_id', s.id).in('id', ids.slice(i, i + 100)); if (r.error) throw new Error(r.error.message); rows.push(...r.data as Reader[]); }
        const items = await Promise.all(rows.map((r) => choiceOf(db, s.id, r, !r.unsubscribed_at)));
        if (items.length) { const r = await larubot.customers(cid as string, items).catch((e) => { if (gone(e)) return { sent: 0, refused: [] }; throw e; }); out.sent += r.sent; if (r.refused.length) console.error('[mail-stop] LARUbot が受け取りませんでした', s.id, r.refused.length, JSON.stringify(r.refused[0].fields).slice(0, 200)); }
      }
      // 送っているあいだに増えた分は残す
      const now = await db.from('sites').select(SITE).eq('id', s.id).maybeSingle(), rest = leftOf(now.data?.settings_json).filter((id) => !ids.includes(id));
      if (now.data) await patchSettings(db, now.data as TargetSite, { [LEFT]: rest.length ? rest : null });
    } catch (e) { out.left += ids.length; console.warn('[mail-stop] 送り直せませんでした（次にもう一度）', s.id, ids.length, plain(e)); }
  }
  return out;
}
/** 答えを返したあとで伝える（止めた人・登録した人を待たせない） */
export async function mailChoiceSoon(db: Db, siteId: string, email: string, mail: boolean, d: MailStopDeps = {}): Promise<void> {
  const run = async () => { await shareMailChoice(db, siteId, email, mail, d); };
  try { after(run); } catch { await run(); }
}
