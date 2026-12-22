// ニュースレターの開封と、リンクのクリックを、自分のサーバーで数える。2026-12-22
// - メールの会社（Resend）の計測は、送るドメインの全部のメールに効き、DNS の設定も要る（使っていない）。ここでは、ニュースレターだけを数える
// - 開封：本文の終わりの 1×1 の画像（/api/newsletter/open/<札>）
// - クリック：本文の中の URL を押せるリンクにして、行き先を /api/newsletter/click/<札>?u=…&s=… に替える（記録してから、元の URL へ送る）
// - 札に入れるのは「どの送信の・どの登録者か」だけ（メールアドレスは入れない）。行き先の URL にも署名し、書き換えた先へは送らない
import { createHmac, timingSafeEqual } from 'node:crypto';
import { escapeNewsletterHtml } from './newsletter-contract';
import { serverKey } from './server-key';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export type MailTrack = { campaignId: string; subscriberId: string };
export type NewsletterEvent = 'opened' | 'clicked' | 'bounced' | 'complained' | 'delayed';

const hex = (id: string) => id.replaceAll('-', '').toLowerCase();
const uuidOf = (h: string) => `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
const mac = (secret: string, text: string) => createHmac('sha256', secret).update(text).digest().subarray(0, 16).toString('base64url');
const same = (a: string, b: string) => { const x = Buffer.from(a); const y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

export function signMailTrack(t: MailTrack, secret: string): string {
  if (secret.length < 32) throw Error('計測用の鍵が設定されていません');
  if (!UUID.test(t.campaignId) || !UUID.test(t.subscriberId)) throw Error('送信の記録を確認してください');
  const body = Buffer.from(hex(t.campaignId) + hex(t.subscriberId), 'hex').toString('base64url');
  return `${body}.${mac(secret, `track:${body}`)}`;
}
export function verifyMailTrack(token: unknown, secret: string): MailTrack | null {
  if (typeof token !== 'string' || token.length > 100 || secret.length < 32) return null;
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined || !same(sig, mac(secret, `track:${body}`))) return null;
  const h = Buffer.from(body, 'base64url').toString('hex');
  if (h.length !== 64) return null;
  const t = { campaignId: uuidOf(h.slice(0, 32)), subscriberId: uuidOf(h.slice(32)) };
  return UUID.test(t.campaignId) && UUID.test(t.subscriberId) ? t : null;
}
export const signMailLink = (token: string, url: string, secret: string) => mac(secret, `link:${token}:${url}`);
/** 行き先が、送ったときのままか（http・https だけ） */
export function verifyMailLink(token: string, url: unknown, sig: unknown, secret: string): url is string {
  return typeof url === 'string' && url.length <= 2000 && /^https?:\/\//i.test(url) && typeof sig === 'string' && secret.length >= 32 && same(sig, signMailLink(token, url, secret));
}

/** 本文の中の URL（半角の文字だけ。日本語の文に続けて書いても、文の方は含めない） */
const LINK = /https?:\/\/[\w\-.~:/?#[\]@!$&'()*+,;=%]+/gi;
/** 文の終わりの句読点・閉じかっこは、URL に含めない（開きかっこがある「…/page_(1)」はそのまま） */
function trimLink(url: string): string {
  let u = url.replace(/[.,;:!?'*]+$/, '');
  while (u.endsWith(')') && (u.match(/\(/g)?.length ?? 0) < (u.match(/\)/g)?.length ?? 0)) u = u.slice(0, -1);
  return u.replace(/[.,;:!?'*]+$/, '');
}

/** 書いた本文を、メールの HTML にする：改行はそのまま、URL は押せるリンクに。track を渡すと、クリックを数える行き先にする */
export function newsletterBodyHtml(body: string, track: { token: string; appUrl: string; secret: string } | null): string {
  let out = '', at = 0;
  for (const m of body.matchAll(LINK)) {
    const url = trimLink(m[0]);
    if (!/^https?:\/\/[^/?#]+/i.test(url)) continue;
    const href = track ? `${track.appUrl}/api/newsletter/click/${track.token}?u=${encodeURIComponent(url)}&s=${signMailLink(track.token, url, track.secret)}` : url;
    out += `${escapeNewsletterHtml(body.slice(at, m.index))}<a href="${escapeNewsletterHtml(href)}" style="color:#0369a1">${escapeNewsletterHtml(url)}</a>`;
    at = m.index + url.length;
  }
  return (out + escapeNewsletterHtml(body.slice(at))).replace(/\r?\n/g, '<br>');
}
export const openPixelHtml = (token: string, appUrl: string) => `<img src="${appUrl}/api/newsletter/open/${token}" width="1" height="1" alt="" style="display:block;border:0;width:1px;height:1px">`;

/* ── 記録 ── */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
type SentRow = { campaign_id: string; resend_email_id: string; recipient_email: string };

/** 1 通の出来事を控え、開封・クリックなら送信ごとの数を数え直す（同じ人の 2 回目からは数えない）。うまくいかなければ、わけを返す */
export async function recordNewsletterEvent(db: Db, sent: SentRow, type: NewsletterEvent): Promise<null | 'event' | 'count' | 'update'> {
  const put = await db.from('newsletter_email_events').upsert({
    campaign_id: sent.campaign_id, resend_email_id: sent.resend_email_id, recipient_email: sent.recipient_email, event_type: type,
  }, { onConflict: 'resend_email_id,event_type', ignoreDuplicates: true });
  if (put.error) return 'event';
  if (type !== 'opened' && type !== 'clicked') return null;
  const { count, error } = await db.from('newsletter_email_events').select('*', { count: 'exact', head: true }).eq('campaign_id', sent.campaign_id).eq('event_type', type);
  if (error) return 'count';
  const done = await db.from('newsletter_campaigns').update({ [type === 'opened' ? 'open_count' : 'click_count']: count ?? 0 }).eq('id', sent.campaign_id).select('id');
  return done.error || done.data?.length !== 1 ? 'update' : null;
}

/** 札（画像・リンク）から、送った 1 通を引いて控える。引けない・書けないときは、何もしない（受け取った人の画面は、いつもどおり動かす） */
export async function recordFromTrack(db: Db, track: MailTrack, types: Array<'opened' | 'clicked'>): Promise<boolean> {
  const who = await db.from('newsletter_subscribers').select('email').eq('id', track.subscriberId).maybeSingle();
  if (who.error || !who.data?.email) return false;
  const sent = await db.from('newsletter_email_events').select('campaign_id, resend_email_id, recipient_email')
    .eq('campaign_id', track.campaignId).eq('recipient_email', who.data.email).eq('event_type', 'sent').limit(1).maybeSingle();
  if (sent.error || !sent.data) return false;
  for (const type of types) if (await recordNewsletterEvent(db, sent.data as SentRow, type)) return false;
  return true;
}

/** 配信停止・計測の署名の鍵（32 文字以上。無ければ ''＝送れない） */
export const newsletterSecret = (env: Record<string, string | undefined> = process.env) => serverKey('newsletter', [env.NEWSLETTER_UNSUBSCRIBE_SECRET, env.ADMIN_SECRET], env);
