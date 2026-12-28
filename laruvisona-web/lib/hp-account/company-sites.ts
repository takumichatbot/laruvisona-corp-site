// 会社の LARU HP の契約が変わったあとに、その会社のサイトでやること（LARU アカウントの形）。2026-12-22
//
// - 公開ページの作り置きを捨てる（LARUbot・LARU SEO を出すかが、すぐに変わるように）
// - LARUbot・LARU SEO が付いた：会社のサイトの入切を入れる（アプリの「チャットと SEO の記事」で、いつでも切れる）
// - LARU SEO が付いた・外れた：記事の公開先の登録と、サイトの印を合わせ直す（記事の正規の住所そのものは、larubot が自分で替える・戻す。lib/hp-account/article-target.ts）
// - 契約が終わった（解約・期限切れ）：記事の公開先をしまってから、案内のとおり、公開中のサイトを非公開にして、会社の人へメールで知らせる。
//   中身は消さない（もう一度契約して「公開する」を押せば、同じ内容で戻る）
// - お支払いの遅れ（past_due）では、何も止めない（ストア・カードの請求のやり直しを待つ）
// - エージェンシーの会社の契約が変わったときは、クライアントの会社のサイトでも、同じことをする（契約は、エージェンシーの会社のものなので。
//   エージェンシーのほかのプランに替えたときも、クライアントの会社にとっては「終わった」と同じ）。知らせのメールは、エージェンシーの会社の人へ 1 通にまとめる
//
// 今の形（人の契約）では、同じことを app/api/stripe/webhook と lib/publication-target-sync.ts がやっている。
// 契約そのもの（表の書き込み・larubot への権利の連携）は済んでいる。ここで何かがうまくいかなくても、契約の処理は止めない（記録に残す）
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { Resend } from 'resend';
import type { SupabaseClient } from '@supabase/supabase-js';
import { laruEntitlement } from '@/lib/laru-entitlement';
import { hasServiceAccess } from '@/lib/subscription-access';
import { siteLink } from '@/lib/public-site-url';
import { escapeEmailHtml } from '@/lib/scheduled-email';
import { releaseArticleTarget, syncArticleTarget, type TargetDeps } from './article-target';
import { contactPerson } from './company-people';
import { clientLinksOf } from './plan';
import { stopCompanyForms } from './site-form-sync';

export type PlanState = { plan: string | null; status: string | null };
type CompanySite = { id: string; name: string; slug: string | null; custom_domain: string | null; published: boolean; settings_json: unknown; updated_at?: string | null };
export type EndedMail = { to: string; sites: Array<{ name: string; url: string }>; key: string };
export type CompanySiteDeps = TargetDeps & {
  mail?: (m: EndedMail) => Promise<boolean>;
  /** 試しの購入（Sandbox。審査・TestFlight では 1 時間ほどで期限が切れる）：契約が終わっても、サイトは公開のままにする */
  keepPublished?: boolean;
};

const usable = (p: PlanState) => !!p.plan && hasServiceAccess(p.status);
const seo = (p: PlanState) => laruEntitlement(p.plan, p.status).seo;
const bot = (p: PlanState) => laruEntitlement(p.plan, p.status).bot;
/** 契約が終わったか（使えていた・遅れていた → 解約・期限切れ） */
export const planEnded = (before: PlanState, now: PlanState): boolean =>
  (usable(before) || before.status === 'past_due') && (now.status === 'canceled' || now.status === 'inactive');

const plain = (error: unknown) => (error instanceof Error ? error.message : String((error as { message?: unknown } | null)?.message ?? error)).slice(0, 160);

/**
 * LARUbot・LARU SEO が付いた：会社のサイトの入切を入れる（作ったときは切になっている。プランの変更の案内「公開サイトへ自動で設置されます」のとおり）。
 * 読んでから書くまでに、編集の画面の保存が入っていたら、読み直して 1 回だけやり直す（編集を上書きしない）
 */
async function switchOn(db: SupabaseClient, site: CompanySite, keys: Array<'larubot' | 'laruseo'>): Promise<void> {
  let s = site;
  for (let i = 0; i < 2; i++) {
    const cur = (s.settings_json && typeof s.settings_json === 'object' ? s.settings_json : {}) as Record<string, unknown>;
    if (keys.every((k) => cur[k] === true)) return;
    let q = db.from('sites').update({ settings_json: { ...cur, ...Object.fromEntries(keys.map((k) => [k, true])) } }).eq('id', s.id);
    if (s.updated_at) q = q.eq('updated_at', s.updated_at);
    const { data, error } = await q.select('id');
    if (error) { console.error('[company-sites] LARUbot・LARU SEO の入切を入れられません:', s.id, plain(error)); return; }
    if (data?.length) return;
    const again = await db.from('sites').select('id, name, slug, custom_domain, published, settings_json, updated_at').eq('id', s.id).maybeSingle();
    if (again.error || !again.data) return;
    s = again.data as CompanySite;
  }
}

/** 契約が変わったときだけ動く。何をしたかを返す（記録・試験のため） */
export async function syncCompanySites(db: SupabaseClient, cid: string, before: PlanState, now: PlanState, event: string, deps: CompanySiteDeps = {}) {
  const did = { sites: 0, unpublished: 0, seo: 'same' as 'same' | 'on' | 'off', mailed: false };
  const ended = planEnded(before, now);
  if (before.plan === now.plan && usable(before) === usable(now) && !ended) return did;
  const read = await db.from('sites').select('id, name, slug, custom_domain, published, settings_json, updated_at').eq('company_public_id', cid);
  if (read.error) { console.error('[company-sites] 会社のサイトを読めません:', cid, plain(read.error)); return did; }
  const sites = (read.data ?? []) as CompanySite[];
  did.sites = sites.length;
  const live = sites.filter((s) => s.published);
  if (seo(before) !== seo(now)) did.seo = seo(now) ? 'on' : 'off';

  if (ended && live.length && !deps.keepPublished) {
    for (const s of live) await releaseArticleTarget(db, cid, s.id, 'plan_cancelled', event, { ...deps, whole: true });
    const gone = await db.from('sites').update({ published: false, published_html: null }).eq('company_public_id', cid).eq('published', true).select('id');
    if (gone.error) console.error('[company-sites] 契約の終わったサイトを非公開にできません:', cid, plain(gone.error));
    else {
      did.unpublished = gone.data?.length ?? 0;
      await stopCompanyForms(db, cid, live, event);   // LARUbot とつないでいた問い合わせの欄の、受け付けを止める
    }
  }
  const gained = [...(!bot(before) && bot(now) ? ['larubot' as const] : []), ...(!seo(before) && seo(now) ? ['laruseo' as const] : [])];
  if (gained.length) for (const s of sites) await switchOn(db, s, gained);
  const revalidate = deps.revalidate ?? ((path: string) => revalidatePath(path));
  for (const s of sites) if (s.slug) { try { revalidate(`/hp/${s.slug}`); } catch (e) { console.error('[company-sites] 公開ページを作り直せません:', s.id, plain(e)); } }

  if (did.seo !== 'same' && live.length && !did.unpublished) await syncArticleTarget(db, cid, event, deps);
  if (did.unpublished) {
    try {
      const who = await contactPerson(db, cid);
      if (who?.email) did.mailed = await (deps.mail ?? sendEndedMail)({ to: who.email, sites: live.map((s) => ({ name: s.name, url: siteLink(s) })), key: `laruhp-company-ended-${cid}-${new Date().toISOString().slice(0, 10)}` });
    } catch (e) { console.error('[company-sites] 契約の終わりを知らせられません:', cid, plain(e)); }
  }
  console.info('[company-sites]', event, `sites=${did.sites}`, `unpublished=${did.unpublished}`, `seo=${did.seo}`, `mailed=${did.mailed}`);
  return did;
}

/** クライアントの会社から見た、エージェンシーの会社の契約（エージェンシーのプランのときだけ効く） */
const forClients = (p: PlanState): PlanState => (p.plan === 'agency' ? p : { plan: null, status: 'inactive' });

/** 会社と、（エージェンシーなら）クライアントの会社の全部で、契約の変わったあとの処理をする */
export async function syncFamilySites(db: SupabaseClient, cid: string, before: PlanState, now: PlanState, event: string, deps: CompanySiteDeps = {}) {
  const send = deps.mail ?? sendEndedMail;
  const ended: EndedMail['sites'] = [];
  const a = forClients(before), b = forClients(now);
  if (a.plan || b.plan) {
    const links = await clientLinksOf(db, cid);
    if (!links) console.error('[company-sites] クライアントの会社を読めません:', cid);
    // 1 社ずつ、知らせのメールは送らずに集める（クライアントの会社の数だけ、同じ人にメールが届かないように）
    for (const l of links ?? []) {
      try { await syncCompanySites(db, l.cid, a, b, event, { ...deps, mail: async (m) => { ended.push(...m.sites); return true; } }); }
      catch (e) { console.error('[company-sites] クライアントの会社の処理に失敗しました:', l.cid, event, plain(e)); }
    }
  }
  const did = await syncCompanySites(db, cid, before, now, event, { ...deps, mail: (m) => send({ ...m, sites: [...m.sites, ...ended] }) });
  if (ended.length && !did.unpublished) {
    try {
      const who = await contactPerson(db, cid);
      if (who?.email) did.mailed = await send({ to: who.email, sites: ended, key: `laruhp-company-ended-${cid}-${new Date().toISOString().slice(0, 10)}` });
    } catch (e) { console.error('[company-sites] 契約の終わりを知らせられません:', cid, plain(e)); }
  }
  return did;
}

/** 答えを返したあとで動かす（画面・Stripe・ストアを待たせない）。要求の外から呼ばれたときは、その場で動かす */
export async function companyPlanChanged(db: SupabaseClient, cid: string, before: PlanState, now: PlanState, event: string, deps: CompanySiteDeps = {}): Promise<void> {
  const run = async () => {
    try { await syncFamilySites(db, cid, before, now, event, deps); }
    catch (e) { console.error('[company-sites] 契約の変わったあとの処理に失敗しました:', cid, event, plain(e)); }
  };
  try { after(run); } catch { await run(); }
}

/** 契約が終わったときに、何を閉じたか：公開中のサイト・予約のページだけ（lib/scheduling/booking-page.ts） */
const ENDED = {
  site: { title: 'ご契約が終わったため、サイトを非公開にしました', lead: 'LARU HP をご利用いただき、ありがとうございました。ご契約の期間が終わったため、公開中だった次のサイトを非公開にしました。',
    after: 'サイトの内容・問い合わせ・記事は、そのまま残っています。もう一度ご契約のうえ「公開する」を押すと、同じ内容で公開できます。', path: '/laruHP/dashboard', app: 'アプリでは、HP のタブから開けます。' },
  booking: { title: 'ご契約が終わったため、予約のページを閉じました', lead: 'ご契約の期間が終わったため、出していた次の予約のページを閉じました。新しい予約は入りません。',
    after: 'もう入っている予約と、受付の設定は、そのまま残っています。もう一度ご契約のうえ、予約管理の「設置・共有」で「予約のページを出す」を押すと、同じ内容で再開できます。', path: '/laruHP/booking/schedule', app: 'アプリでは、HP の「予約管理」から開けます。' },
} as const;
export function endedMailHtml(sites: EndedMail['sites'], appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp', kind: keyof typeof ENDED = 'site'): string {
  const t = ENDED[kind];
  return `<!DOCTYPE html><html lang="ja"><head><meta charset="UTF-8"></head>
<body style="margin:0;padding:0;background:#f8fafc;font-family:-apple-system,BlinkMacSystemFont,'Hiragino Sans','Yu Gothic UI',sans-serif">
  <div style="max-width:560px;margin:40px auto;background:#fff;border-radius:16px;overflow:hidden;border:1px solid #e2e8f0">
    <div style="background:#334155;padding:28px 36px"><div style="font-size:14px;font-weight:800;color:#fff;margin-bottom:12px">LARU HP</div>
      <h1 style="color:#fff;font-size:20px;font-weight:800;margin:0">${t.title}</h1></div>
    <div style="padding:28px 36px;color:#374151;font-size:15px;line-height:1.8">
      <p style="margin:0 0 16px">${t.lead}</p>
      <ul style="margin:0 0 20px;padding-left:20px">${sites.map((s) => `<li>${escapeEmailHtml(s.name)}（${escapeEmailHtml(s.url.replace(/^https?:\/\//, ''))}）</li>`).join('')}</ul>
      <p style="margin:0 0 20px">${t.after}</p>
      <a href="${appUrl}${t.path}" style="display:block;text-align:center;background:#0369a1;color:#fff;font-weight:700;font-size:15px;text-decoration:none;padding:14px 24px;border-radius:12px">管理画面を開く</a>
      <p style="color:#6b7280;font-size:12px;margin:20px 0 0">${t.app}ご不明な点は <a href="mailto:info@laruvisona.jp" style="color:#0369a1">info@laruvisona.jp</a> まで。</p>
    </div>
  </div>
</body></html>`;
}
export async function sendEndedMail(m: EndedMail, kind: keyof typeof ENDED = 'site'): Promise<boolean> {
  if (!process.env.RESEND_API_KEY) return false;
  const r = await new Resend(process.env.RESEND_API_KEY).emails.send(
    { from: 'LARU HP <noreply@laruvisona.jp>', to: m.to, subject: `【LARU HP】${ENDED[kind].title}`, html: endedMailHtml(m.sites, undefined, kind) },
    { idempotencyKey: m.key });
  return !r.error;
}
