// 代理店（エージェンシーのプラン）の画面の中身：クライアントのサイト（数字・問い合わせ・クライアントの情報）と、ブランドの設定。2026-12-17
// Web の /laruHP/agency とアプリの画面（lib/app-screens/hp/agency.ts）が読む。今の形（Supabase）と LARU アカウントの形（会社）の両方
//   GET   … allowed:false（エージェンシーのプランではない）か、サイトの一覧・ブランド
//   PATCH … ブランド（屋号・ロゴ・色・編集の画面のロゴ）を変える（LARU アカウントの形は会社の admin）
// LARU アカウントの形では、クライアントの会社（2026-12-27・lib/hp-account/client-companies.ts）も返す：
//   clients … 会社の一覧（名前・使っている／やめている・今月の AI の返事と記事・担当者の数）
//   sites   … 自分の会社のサイトと、クライアントの会社のサイトの全部（company：どの会社のサイトか）
//   inbox   … まだ見ていない問い合わせ・予約の、新しいもの（全部の会社から）
import { NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, siteAdminRefusal, siteOwner } from '@/lib/hp-account/scope';
import { agencyAllowed, parseBrandPatch, readBrand, writeBrand } from '@/lib/hp-account/company-brand';
import { chunks, listClients } from '@/lib/hp-account/client-companies';
import { hpServerClientFromEnv, type ClientsMeter } from '@/lib/laru-auth/hp-server-client';
import { readContactBody } from '@/lib/contact-contract';
import { renderConfig, renderTarget } from '@/lib/render-domains';

export const dynamic = 'force-dynamic';

export type AgencySite = {
  id: string; name: string; slug: string | null; published: boolean; view_count: number; updated_at: string; created_at: string;
  custom_domain: string | null;
  client: { name: string; email: string; phone: string; note: string };
  larubot: { on: boolean; plan: string | null; public_id: string | null };
  contacts: { total: number; unread: number };
  /** LARU アカウントの形だけ：サイトの会社（自分の会社か、クライアントの会社） */
  company?: string;
};
export type AgencyClient = {
  cid: string; name: string; state: 'active' | 'stopped';
  /** larubot に聞けなかったときは null */
  members: number | null; ai_replies: number | null; articles: number | null; created_at: string | null; stopped_at: string | null;
  sites: number; unread: number;
};
export type AgencyInbox = { id: string; site_id: string; company: string; name: string; type: 'contact' | 'booking'; created_at: string };

const str = (v: unknown) => (typeof v === 'string' ? v : '');
const COLUMNS = 'id, name, slug, published, view_count, updated_at, created_at, custom_domain, client_name:data->>clientName, client_email:data->>clientEmail, client_phone:data->>clientPhone, client_note:data->>clientNote, larubot:settings_json->>larubot, larubot_plan:settings_json->>larubotPlan, larubot_public_id:settings_json->>larubotPublicId';
const INBOX = 8;

/** サイト（会社の並びの全部）。今の形・ふつうの読み方は、その人の権限（RLS）で読む */
async function readSites(ctx: HpContext, cids: string[] | null): Promise<Array<Record<string, unknown>> | null> {
  if (!cids) {
    const owner = siteOwner(ctx.scope);
    const { data, error } = await ctx.db.from('sites').select(COLUMNS).eq(owner.column, owner.value).order('updated_at', { ascending: false });
    return error ? null : (data ?? []) as Array<Record<string, unknown>>;
  }
  const db = ctx.service();
  const parts = await Promise.all(chunks(cids).map((part) => db.from('sites').select(`${COLUMNS}, company_public_id`).in('company_public_id', part).order('updated_at', { ascending: false }).limit(2000)));
  if (parts.some((r) => r.error)) return null;
  return parts.flatMap((r) => (r.data ?? []) as unknown as Array<Record<string, unknown>>).sort((a, b) => str(b.updated_at).localeCompare(str(a.updated_at)));
}

export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const allowed = await agencyAllowed(ctx);
  if (allowed === null) return NextResponse.json({ error: '契約を確認できませんでした' }, { status: 503 });
  if (!allowed) return NextResponse.json({ allowed: false });

  const unread503 = () => NextResponse.json({ error: '読み込めませんでした。時間をおいてもう一度お試しください' }, { status: 503 });
  const cid = ctx.scope.mode === 'larubot' ? ctx.scope.cid : null;
  const [brand, list] = await Promise.all([
    readBrand(ctx),
    cid ? listClients({ db: ctx.service() as unknown as SupabaseClient, larubot: hpServerClientFromEnv() }, cid) : null,
  ]);
  if (!brand.ok || (list && !list.ok)) return unread503();
  // クライアントの会社のサイトは、いまの札（エージェンシーの会社）の権限では読めないので、会社の並びを確かめてからサーバーが読む
  const cids = cid && list?.ok && list.links.length ? [cid, ...list.links.map((l) => l.cid)] : null;
  const rows = await readSites(ctx, cids);
  if (!rows) return unread503();
  const reader = cids ? ctx.service() : ctx.db;
  const ids = rows.map((r) => String(r.id));
  const companyOf = new Map(rows.map((r) => [String(r.id), str(r.company_public_id) || cid || '']));
  const counts = new Map<string, { total: number; unread: number }>();
  let inbox: AgencyInbox[] = [];
  // 問い合わせの数（サイトごと）。多い会社でも重くならないよう、列は 2 つだけ
  for (const part of chunks(ids)) {
    const [all, fresh] = await Promise.all([
      reader.from('contacts').select('site_id, read').in('site_id', part).is('extra_fields->>appointment_id', null).limit(50_000),
      cid ? reader.from('contacts').select('id, site_id, name, type, created_at').in('site_id', part).eq('read', false).order('created_at', { ascending: false }).limit(INBOX) : null,
    ]);
    if (all.error || fresh?.error) return NextResponse.json({ error: '問い合わせを読み込めませんでした' }, { status: 503 });
    for (const r of (all.data ?? []) as Array<{ site_id: string; read: boolean | null }>) {
      const n = counts.get(r.site_id) ?? { total: 0, unread: 0 };
      n.total++;
      if (!r.read) n.unread++;
      counts.set(r.site_id, n);
    }
    for (const r of (fresh?.data ?? []) as Array<Record<string, unknown>>) {
      inbox.push({ id: str(r.id), site_id: str(r.site_id), company: companyOf.get(str(r.site_id)) ?? '', name: str(r.name), type: r.type === 'booking' ? 'booking' : 'contact', created_at: str(r.created_at) });
    }
  }
  inbox = inbox.sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, INBOX);
  const sites: AgencySite[] = rows.map((r) => ({
    id: String(r.id), name: str(r.name), slug: typeof r.slug === 'string' ? r.slug : null, published: r.published === true,
    view_count: Number(r.view_count) || 0, updated_at: str(r.updated_at), created_at: str(r.created_at),
    custom_domain: typeof r.custom_domain === 'string' ? r.custom_domain : null,
    client: { name: str(r.client_name), email: str(r.client_email), phone: str(r.client_phone), note: str(r.client_note) },
    larubot: { on: r.larubot === 'true', plan: typeof r.larubot_plan === 'string' ? r.larubot_plan : null, public_id: typeof r.larubot_public_id === 'string' ? r.larubot_public_id : null },
    contacts: counts.get(String(r.id)) ?? { total: 0, unread: 0 },
    ...(cid ? { company: companyOf.get(String(r.id)) ?? cid } : {}),
  }));
  const remote = list?.ok ? list.remote : null;
  const clients: AgencyClient[] = (list?.ok ? list.links : []).map((l) => {
    const now = remote?.clients.find((x) => x.cid === l.cid);
    const mine = sites.filter((s) => s.company === l.cid);
    return {
      cid: l.cid, name: l.name, state: l.state, members: now?.members ?? null, ai_replies: now?.usage.aiReplies ?? null, articles: now?.usage.articles ?? null,
      created_at: now?.createdAt ?? null, stopped_at: now?.stoppedAt ?? null, sites: mine.length, unread: mine.reduce((n, s) => n + s.contacts.unread, 0),
    };
  });
  const meter = (m: ClientsMeter | null | undefined) => (m ? { used: m.used, included: m.included, left: m.left, resets_on: m.resetsOn } : null);
  const perm = ctx.scope.mode === 'larubot' ? ctx.scope.perm : 'admin';
  return NextResponse.json({
    allowed: true,
    mode: ctx.scope.mode,
    canEdit: perm === 'admin',
    canEditClients: perm === 'admin' || perm === 'member',
    brand: brand.brand,
    brandReady: brand.ready,
    // 管理画面の独自ドメインをつなげるか（Render の API の設定がある）と、DNS に向ける先
    domainAvailable: !!renderConfig(),
    // サイトの独自ドメインの画面（/api/sites/[id]/domain）と同じ向け先。以前の画面は NEXT_PUBLIC_RENDER_SLUG（本番に無い）を見て your-app と出していた
    cnameTarget: renderTarget(),
    sites,
    ...(cid ? {
      self: cid, clients, inbox,
      // larubot に聞けたか（false なら、今月の数は出せない・作る／直すもできないことがある）と、新しく作れるか
      clientsLive: !!remote, canAddClients: perm === 'admin' && (remote ? remote.available : true), clientLimit: remote?.limit ?? 999,
      usage: { ai_replies: meter(remote?.usage.aiReplies), articles: meter(remote?.usage.articles) },
    } : {}),
  });
}

export async function PATCH(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const allowed = await agencyAllowed(ctx);
  if (allowed === null) return NextResponse.json({ error: '契約を確認できませんでした' }, { status: 503 });
  if (!allowed) return NextResponse.json({ error: 'エージェンシーのプランの機能です', code: 'agency_plan_required' }, { status: 403 });
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 10_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  const parsed = parseBrandPatch(body);
  if (!parsed.ok) return NextResponse.json({ error: parsed.error }, { status: 400 });
  const w = await writeBrand(ctx, parsed.patch);
  if (!w.ok) return NextResponse.json({ error: w.error, ...(w.code ? { code: w.code } : {}) }, { status: w.status });
  const after = await readBrand(ctx);
  return NextResponse.json({ ok: true, brand: after.ok ? after.brand : null });
}
