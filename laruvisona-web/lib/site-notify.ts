// サイトの知らせ（問い合わせ・予約・注文）を、だれに・どの端末へ出すか。2026-12-22
// - メール：サイトの設定の「問い合わせの届け先」。無ければ作った人（LARU アカウントの形で、作った人が居なければ、契約をした人・会社を最後に使った人）
// - アプリの通知：今の形は作った人の端末。LARU アカウントの形は、その会社をアプリで使っている人みんなの端末
//   （電話・チャットの知らせと同じ決まり。設定でその種類を止めた人は除く。会社が違えば、アプリが切り替えて開く）
// - ブラウザの通知：今の形は作った人。LARU アカウントの形は、その会社を使っている人（申し込んだブラウザだけ）
// - エージェンシーのクライアントの会社のサイト：その会社の人（担当者）と、エージェンシーの会社の人の両方へ（larubot の「Web の返事 10」の 2-4 と同じ）
import type { SupabaseClient } from '@supabase/supabase-js';
import { Resend } from 'resend';
import { sendAppPushToTokens, sendAppPushToUser, type AppPushPayload, type AppPushSender } from '@/lib/app-push';
import type { PushKind } from '@/lib/app-push-prefs';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { agencyOf, companyPeople, contactPerson } from '@/lib/hp-account/company-people';
import { companyTargets } from '@/lib/laru-auth/activity-push';
import { mailFrom } from '@/lib/mail-from';
import type { Mail } from '@/lib/mail-layout';
import { sendUsersPush, type PushPayload, type PushSender } from '@/lib/push-notification';

export type NotifySite = { id: string; name: string; user_id: string | null; company_public_id?: string | null; settings_json?: unknown };
/** 知らせに要る列（今の形の DB には company_public_id が無いので、形で選ぶ） */
export const notifySiteColumns = (): string => `id, name, user_id, settings_json${accountModeOrInvalid() === 'larubot' ? ', company_public_id' : ''}`;
const companyOf = (site: NotifySite): string | null => (accountModeOrInvalid() === 'larubot' ? site.company_public_id ?? null : null);

/** サイトの知らせのメールの届け先（読めないときは例外。居ないときは null） */
export async function siteNotifyEmail(db: SupabaseClient, site: NotifySite): Promise<string | null> {
  const st = (site.settings_json && typeof site.settings_json === 'object' ? site.settings_json : {}) as Record<string, unknown>;
  const set = typeof st.notifyEmail === 'string' ? st.notifyEmail.trim() : '';
  if (set) return set;
  const cid = companyOf(site);
  if (cid) return (await contactPerson(db, cid, [site.user_id]))?.email ?? null;
  if (!site.user_id) return null;
  const { data, error } = await db.auth.admin.getUserById(site.user_id);
  if (error) throw new Error('site_owner_unavailable');
  return data?.user?.email ?? null;
}

/** アプリの通知。url は、アプリの routes.ts が受け付ける相対パス（LARU アカウントの形では、会社の ID を付ける）。kind が無ければ、「種類ごとの受け取り」では止まらない */
export async function sendSiteAppPush(db: SupabaseClient, site: NotifySite, payload: AppPushPayload, kind?: PushKind, sender?: AppPushSender) {
  const cid = companyOf(site);
  if (!cid) return site.user_id ? sendAppPushToUser(site.user_id, payload, db, sender, kind) : { sent: 0, failed: 0, skipped: 0 };
  const targets = await companyTargets(db, cid, { kind });
  if (!Array.isArray(targets)) return { sent: 0, failed: 0, skipped: 0, error: targets.error };
  if (!targets.length) return { sent: 0, failed: 0, skipped: 0 };
  return sendAppPushToTokens(targets, { ...payload, url: `${payload.url}${payload.url.includes('?') ? '&' : '?'}cid=${encodeURIComponent(cid)}` }, db, sender);
}

/** ブラウザの通知 */
export async function sendSiteWebPush(db: SupabaseClient, site: NotifySite, payload: PushPayload, sender?: PushSender) {
  const ids = new Set<string>(site.user_id ? [site.user_id] : []);
  const cid = companyOf(site);
  if (cid) {
    const agency = await agencyOf(db, cid);
    for (const c of agency ? [cid, agency] : [cid]) {
      const people = await companyPeople(db, c);
      if (Array.isArray(people)) for (const p of people) ids.add(p.id);
    }
  }
  return sendUsersPush([...ids], payload, db, sender);
}

/** app・web：アプリと Web で開く所・tag：前の同じ知らせを置き換える・key：メールの重なりを防ぐ */
export type SiteNews = { title: string; body: string; app: string; web: string; tag: string; kind?: PushKind; mail: () => Mail; key: string };
/** LARU HP からの知らせ（自動で投稿・料金を変える日）を、端末（アプリ・ブラウザ）へ。だれの端末にも届かなければ、メール。届いたか */
export async function tellSite(db: SupabaseClient, site: NotifySite, n: SiteNews): Promise<boolean> {
  const none = { sent: 0 }, say = { title: n.title, body: n.body };
  const app = await sendSiteAppPush(db, site, { ...say, url: n.app }, n.kind).catch(() => none);
  const web = await sendSiteWebPush(db, site, { ...say, url: n.web, tag: n.tag }).catch(() => none);
  if (app.sent + web.sent > 0) return true;
  const to = process.env.RESEND_API_KEY ? await siteNotifyEmail(db, site) : null;
  if (!to) return false;
  const m = n.mail(), r = await new Resend(process.env.RESEND_API_KEY).emails.send({ from: mailFrom('LARU HP'), to, subject: m.subject, text: m.text, html: m.html }, { idempotencyKey: n.key });
  if (r.error) console.error('[site-notify] 知らせのメールを送れませんでした', n.tag, r.error.name);
  return !r.error;
}
