/*
  お知らせのメールを止めた方を、LARUbot の「お客さま」の名簿と、HP で同じにする。2026-12-28（larubot の「Web の返事 22」の 1 章の 4）
  ・HP のメールで止めた・もう一度登録した：名簿のその方に、mail: false・true を付ける（LARUbot のお知らせメールも、届かなくなる）
  ・LARUbot のメールで止めた方：HP の一斉のメール・自動のメールを送る直前に聞いて、外す。HP の登録者の表にも、止めた印を付ける
  ・聞けなかったときは、送らない（止めた方に届いてしまうより、少し遅れるほうがよい）
  予約の確認・注文の控えのような、その方の手続きのメールは、ここを通らない（止めても届く）
*/
import { after } from 'next/server';
import { customersOn, customerOf } from './hp-account/customers-sync';
import { accountModeOrInvalid } from './hp-account/mode';
import { LarubotApiError, hpServerClientFromEnv, type HpServerClient } from './laru-auth/hp-server-client';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export type MailStopDeps = { larubot?: Pick<HpServerClient, 'mailStopped' | 'customers'> | null };
const clientOf = (d: MailStopDeps) => (d.larubot === undefined ? hpServerClientFromEnv() : d.larubot);
const plain = (e: unknown) => (e instanceof LarubotApiError ? `${e.status} ${e.code}` : (e as Error)?.message ?? String(e)).slice(0, 160);

/** この中で、LARUbot のメールで止めた方（小文字）。確かめられなければ null。名簿を使わない会社（運営・見本・以前の形）は、だれもいない */
export async function stoppedAtLarubot(cid: string | null | undefined, emails: string[], d: MailStopDeps = {}): Promise<Set<string> | null> {
  const larubot = customersOn(cid) ? clientOf(d) : null, list = [...new Set(emails.map((e) => e.trim().toLowerCase()).filter(Boolean))];
  if (!larubot || !list.length) return new Set();
  try { return new Set(await larubot.mailStopped(cid as string, list)); }
  catch (e) {
    if (e instanceof LarubotApiError && e.status === 404) return new Set();   // その会社が、もう LARUbot にいない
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
/** HP で止めた（mail: false）・もう一度登録した（true）を、名簿のその方へ。名簿にいない方（問い合わせも予約もしていない方）は、伝える先が無いので何もしない */
export async function shareMailChoice(db: Db, siteId: string, email: string, mail: boolean, d: MailStopDeps = {}): Promise<'sent' | 'none' | 'failed'> {
  if (accountModeOrInvalid() !== 'larubot') return 'none';
  try {
    const site = await db.from('sites').select('company_public_id').eq('id', siteId).maybeSingle(), cid = site.data?.company_public_id as string | null | undefined, larubot = customersOn(cid) ? clientOf(d) : null;
    if (!larubot || !email) return 'none';
    const item = await customerOf(db, siteId, email);
    if (!item) return 'none';
    const r = await larubot.customers(cid as string, [{ ...item, mail }]);
    return r.refused.length ? 'failed' : 'sent';
  } catch (e) { console.warn('[mail-stop] 配信を止めたことを、名簿に伝えられません', siteId, plain(e)); return 'failed'; }
}
/** 答えを返したあとで伝える（止めた人を待たせない） */
export async function mailChoiceSoon(db: Db, siteId: string, email: string, mail: boolean, d: MailStopDeps = {}): Promise<void> {
  const run = async () => { await shareMailChoice(db, siteId, email, mail, d); };
  try { after(run); } catch { await run(); }
}
