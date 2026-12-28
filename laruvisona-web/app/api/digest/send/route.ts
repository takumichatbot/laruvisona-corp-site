import { jstDay } from '@/lib/scheduling/config';
import { addUp, dayStart, lastDays, loadMany, type SiteNumbers } from '@/lib/site-numbers';
import { weeklyReport } from '@/lib/weekly-report';
import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { Resend } from 'resend';
import {
  claimScheduledEmail, finishScheduledEmail, isoWeekKey, requireBearer,
} from '@/lib/scheduled-email';
import { accountMode } from '@/lib/hp-account/mode';
import { companiesInUse } from '@/lib/hp-account/plan';

const APP_URL = process.env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp';

/** 送る人と、その人に知らせるサイト。lookup：送る直前に読む（今の形は、宛先も名前もそのとき読む） */
type Target = { id: string; lookup: () => Promise<{ email: string; name: string | null; sites: Site[] }> };
type Site = { id: string; name: string | null; published: boolean };
type Service = ReturnType<typeof createServiceClient>;

/** 今の形：契約中の人の、その人のサイト */
async function ownerTargets(service: Service): Promise<Target[] | null> {
  const r = await service.from('profiles').select('id').eq('subscription_status', 'active').eq('digest_enabled', true);
  if (r.error) return null;
  return (r.data || []).map((profile) => ({
    id: profile.id as string,
    lookup: async () => {
      const [userResult, sitesResult] = await Promise.all([
        service.auth.admin.getUserById(profile.id),
        service.from('sites').select('id,name,published').eq('user_id', profile.id),
      ]);
      if (userResult.error || sitesResult.error) throw new Error('recipient data unavailable');
      const user = userResult.data.user;
      if (!user?.email) throw new Error('recipient email unavailable');
      return { email: user.email, name: (user.user_metadata?.name as string | undefined) ?? null, sites: sitesResult.data || [] };
    },
  }));
}

/**
 * LARU アカウントの形：有料の契約がある会社の、サイトの数字を、その会社を最後に使った人（設定で止めていない人）へ。
 * 会社から外れた人の印は、larubot の知らせで外している（lib/hp-account/company-people.ts）。
 * エージェンシーの会社の人には、クライアントの会社のサイトも合わせた数字を出す（クライアントの会社の人には、その会社の分だけ）
 */
async function companyTargets(service: Service): Promise<Target[] | null> {
  const use = await companiesInUse(service);
  if (!use) return null;
  const byCompany = new Map<string, Site[]>();
  const add = (cid: string, site: Site) => byCompany.set(cid, [...(byCompany.get(cid) ?? []), site]);
  for (let i = 0; i < use.cids.length; i += 100) {
    const sites = await service.from('sites').select('id,name,published,company_public_id').in('company_public_id', use.cids.slice(i, i + 100));
    if (sites.error) return null;
    for (const s of (sites.data ?? []) as Array<Site & { company_public_id: string }>) {
      const site = { id: s.id, name: s.name, published: s.published };
      add(s.company_public_id, site);
      const agency = use.clients.get(s.company_public_id);
      if (agency) add(agency, site);
    }
  }
  const out: Target[] = [];
  for (let i = 0; i < use.cids.length; i += 100) {
    const people = await service.from('profiles').select('id,email,display_name,larubot_company_public_id').in('larubot_company_public_id', use.cids.slice(i, i + 100)).eq('digest_enabled', true).not('email', 'is', null);
    if (people.error) return null;
    for (const p of (people.data ?? []) as Array<{ id: string; email: string; display_name: string | null; larubot_company_public_id: string }>) {
      const mine = byCompany.get(p.larubot_company_public_id);
      if (mine?.length) out.push({ id: p.id, lookup: async () => ({ email: p.email, name: p.display_name, sites: mine }) });
    }
  }
  return out;
}

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.RETENTION_SECRET)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  if (!process.env.RESEND_API_KEY) return NextResponse.json({ error: 'RESEND_API_KEY not set' }, { status: 503 });

  const service = createServiceClient();
  const targets = await (accountMode() === 'larubot' ? companyTargets(service) : ownerTargets(service));
  if (!targets) return NextResponse.json({ error: 'profiles unavailable' }, { status: 503 });

  const resend = new Resend(process.env.RESEND_API_KEY);
  // きのうまでの 7 日（日本の日付）と、その前の 7 日。今日の途中の数は入れない（前の週と同じ長さで比べるため）
  const yesterday = new Date(Date.parse(dayStart(jstDay())) - 1), days = lastDays(yesterday, 7);
  const key = isoWeekKey();
  let sent = 0;
  const failed: string[] = [];

  for (const profile of targets) {
    let claim: { delivery_id: string; claim_token: string } | undefined;
    try {
      claim = await claimScheduledEmail(service, profile.id, 'weekly_digest', key);
      if (!claim) continue;

      const { email, name, sites } = await profile.lookup();
      const siteIds = sites.map(site => site.id);

      const numbers = new Map<string, SiteNumbers>();
      let unreadContacts = 0;
      // エージェンシーの会社はサイトが多いので、まとまりに分けて数える（URL が長くなりすぎないように）
      for (let i = 0; i < siteIds.length; i += 100) {
        const part = siteIds.slice(i, i + 100);
        const [read, contactResult] = await Promise.all([
          loadMany(service, part, { days: 7, now: yesterday }),
          service.from('contacts').select('id', { count: 'exact', head: true }).in('site_id', part).eq('read', false),
        ]);
        if (!read || contactResult.error) throw new Error('report data unavailable');
        read.forEach((n, id) => numbers.set(id, n));
        unreadContacts += contactResult.count || 0;
      }
      const all = [...numbers.values()], sum = addUp(all.map((n) => n.now)), before = addUp(all.map((n) => n.before));
      const live = sites.filter((x) => x.published), bySite = live.map((x) => ({ id: x.id, name: x.name || 'サイト', now: numbers.get(x.id)!.now })).sort((a, b) => b.now.views - a.now.views);

      const userName = String(name || email.split('@')[0]).slice(0, 80);
      const response = await resend.emails.send({
        from: 'LARU HP <noreply@laruvisona.jp>', to: email,
        ...weeklyReport({ app: APP_URL, userName, days, now: sum, before, bySite, unread: unreadContacts, hidden: sites.length - live.length }),
      }, { idempotencyKey: `hp-weekly-${claim.delivery_id}` });
      if (response.error) throw new Error(response.error.message);
      await finishScheduledEmail(service, claim, true, response.data?.id);
      sent++;
    } catch (error) {
      const message = error instanceof Error ? error.message : 'send failed';
      failed.push(profile.id);
      if (claim) {
        try { await finishScheduledEmail(service, claim, false, undefined, message); } catch {}
      }
    }
  }
  return NextResponse.json({ sent, failed, total: targets.length }, { status: failed.length ? 503 : 200 });
}
