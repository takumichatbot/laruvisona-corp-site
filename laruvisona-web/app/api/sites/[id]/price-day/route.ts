import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyPlanForSite } from '@/lib/hp-account/plan';
import { companyChangedRefusal, companyRefusal, scopeCid, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { laruForSettings } from '@/lib/hp-account/site-laru';
import { laruEntitlement } from '@/lib/laru-entitlement';
import { companyServices, serviceInUse } from '@/lib/laru-auth/company-plans';
import { readMarks, type PriceDayState } from '@/lib/price-day';
import { priceDone, priceNoteOf, PRICE_COLUMNS, syncPriceDays, syncSoon } from '@/lib/price-day-sync';
import { faqFromLaru } from '@/lib/site-faq';
import { pagesFromBlocksJson } from '@/lib/site-export';
import type { Page, SEOSettings } from '@/types/laruHP';

// /api/sites/[id]/price-day — LARUbot で決めた「料金を変える日」の知らせ（lib/price-day.ts）。2026-12-31
//   GET … { note, use, write }。?fresh=1（制作スタジオ・料金の節）では、larubot に聞き直してから答える。付けないとき（アプリのホーム）は、控えで答え、あとで聞き直しておく
//   POST … 「もう直しました」。来ている日の分を、出さないようにする
export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };
const headers = { 'Cache-Control': 'no-store' }, UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const missing = () => NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404, headers });
const down = () => NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503, headers });

export async function GET(req: Request, { params }: Ctx) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c, refused = companyRefusal(ctx.scope), { id } = await params, cid = scopeCid(ctx.scope), write = !siteWriteRefusal(ctx.scope);
  if (refused) return refused;
  if (!UUID.test(id)) return missing();
  if (!cid) return NextResponse.json({ note: null, use: false, write } satisfies PriceDayState, { headers });
  const db = ctx.service(), read = () => db.from('sites').select(`${PRICE_COLUMNS}, blocks_json, seo_json`).eq('id', id).eq('company_public_id', cid).maybeSingle();
  let site = await read(), use = false;
  if (site.error) return down();
  if (!site.data) return missing();
  if (new URL(req.url).searchParams.get('fresh') === '1') {
    const [sync, plan, services] = await Promise.all([syncPriceDays(db, cid), companyPlanForSite(db, cid), companyServices(ctx)]), s = site.data;
    // AI が、この会社のお客さまに答えているか：このサイトのチャット・LARUbot から出す質問・電話の契約・もう日を決めたことがある
    use = !!sync?.days || !!readMarks(s.data).length || (plan.ok && laruForSettings((s.settings_json ?? {}) as Record<string, unknown>, laruEntitlement(plan.plan, plan.status)).chat) || (!!services && serviceInUse(services.call))
      || pagesFromBlocksJson(s.blocks_json as Page['blocks'], (s.seo_json ?? {}) as SEOSettings).some((p) => (p.blocks ?? []).some(faqFromLaru));
    if (sync?.wrote) { site = await read(); if (site.error || !site.data) return down(); }
  } else await syncSoon(db, cid);
  return NextResponse.json({ note: await priceNoteOf(db, site.data), use, write } satisfies PriceDayState, { headers });
}

export async function POST(req: Request, { params }: Ctx) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c, refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope), { id } = await params;
  if (refused) return refused;
  if (!UUID.test(id) || !scopeCid(ctx.scope)) return missing();
  const r = await priceDone(ctx.service(), id, siteOwner(ctx.scope));
  return r.ok ? NextResponse.json({ ok: true }, { headers }) : r.status === 404 ? missing() : NextResponse.json({ error: '記録できませんでした。少し時間をおいて、もう一度お試しください' }, { status: r.status, headers });
}
