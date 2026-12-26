import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { aiAccessRefusal } from '@/lib/hp-account/plan';
import Anthropic from '@anthropic-ai/sdk';
import { safeErrorMessage, logError } from '@/lib/api-error';
import { readAiJson } from '@/lib/ai-access';
import { meteredAnthropic } from '@/lib/hp-account/usage-budget';
import { CLAUDE_FAST, claudeText } from '@/lib/ai-claude';
import { validContactId as isUuid } from '@/lib/contact-contract';
import { pagesFromBlocksJson } from '@/lib/site-export';
import { siteLaru, siteOwnerColumn } from '@/lib/hp-account/site-laru';
import { jstDay } from '@/lib/scheduling/config';
import { auditFacts, auditPrompt, readAudit } from '@/lib/site-audit';
import type { Block, Page, SEOSettings } from '@/types/laruHP';

// POST /api/ai/site-audit … { siteId } を受けて、点数・まとめ・直すとよい所を返す（材料と頼み方は lib/site-audit.ts）

type Row = {
  id: string; name: string | null; industry: string | null; slug: string | null; custom_domain: string | null; blocks_json: unknown; seo_json: Record<string, unknown> | null; published: boolean | null;
  settings_json: Record<string, unknown> | null; updated_at: string | null; user_id?: string | null; company_public_id?: string | null;
};

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  // AI は作る・直すための機能。LARU アカウントでは admin と member だけ（閲覧のみは 403、画面の会社が違えば 409）
  const refused = siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(c.ctx.scope);
  const denied = await aiAccessRefusal(c.ctx, 'assistant', 30);
  if (denied) return denied;
  const parsed = await readAiJson(req, 64_000);
  if (!parsed.ok) return parsed.response;

  const { siteId } = parsed.data as { siteId?: unknown };
  if (typeof siteId !== 'string' || !isUuid(siteId)) return NextResponse.json({ error: 'サイトを確認してください' }, { status: 400 });

  // page_title・meta_description は sites に無い列（入れると、問い合わせが丸ごと失敗する）。題と説明は seo_json にある
  const { data, error } = await c.ctx.db.from('sites')
    .select(`id, name, industry, slug, custom_domain, blocks_json, seo_json, published, settings_json, updated_at, ${siteOwnerColumn()}` as '*')
    .eq('id', siteId).eq(owner.column, owner.value).maybeSingle();
  if (error) return NextResponse.json({ error: 'サイトを読み込めませんでした。時間をおいて、もう一度お試しください。' }, { status: 503 });
  if (!data) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  const site = data as unknown as Row;

  const db = c.ctx.service();
  const since = new Date(Date.now() - 30 * 86_400_000);
  // 数えるだけ。読めなかったものは「不明」にして、診断は続ける
  const [posts, calendar, views, contacts, laru] = await Promise.all([
    db.from('news_posts').select('id', { count: 'exact', head: true }).eq('site_id', site.id).eq('published', true),
    db.from('hp_booking_calendars').select('config').eq('site_id', site.id).maybeSingle(),
    db.from('daily_views').select('views').eq('site_id', site.id).gte('date', jstDay(since)),
    db.from('contacts').select('id', { count: 'exact', head: true }).eq('site_id', site.id).gte('created_at', since.toISOString()),
    siteLaru(db, site).catch(() => null),
  ]);
  const settings = site.settings_json ?? {};
  const pages = pagesFromBlocksJson(site.blocks_json as Block[] | { v: number; pages: Page[] }, (site.seo_json ?? {}) as unknown as SEOSettings);
  const facts = auditFacts({
    name: site.name ?? '', industry: site.industry, published: !!site.published, customDomain: !!site.custom_domain, pages, seo: site.seo_json, settings,
    counts: {
      posts: posts.error ? null : posts.count ?? 0,
      products: Array.isArray(settings.products) ? settings.products.length : 0,
      bookingOpen: calendar.error ? null : (calendar.data as { config?: { enabled?: boolean } } | null)?.config?.enabled === true,
      views30: views.error ? null : ((views.data ?? []) as Array<{ views: number | null }>).reduce((n, v) => n + (v.views ?? 0), 0),
      contacts30: contacts.error ? null : contacts.count ?? 0,
      chat: laru ? !!laru.chatId : null,
    },
  });

  try {
    const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
    const messages: Anthropic.MessageParam[] = [{ role: 'user', content: auditPrompt(facts) }];
    let result = null;
    // 形の違う答えは、1 回だけ頼み直す
    for (let i = 0; i < 2 && !result; i++) result = readAudit(claudeText(await meteredAnthropic(c.ctx, anthropic).messages.create({ model: CLAUDE_FAST, max_tokens: 3000, messages })));
    if (!result) return NextResponse.json({ error: '診断の結果を読み取れませんでした。もう一度お試しください。' }, { status: 502 });

    // 前の診断を覚えておく（Web の一覧で、開き直しても出す）。診断の間に保存されたサイトの設定を上書きしない：同じ版のときだけ書く
    const auditedAt = new Date().toISOString();
    let save = c.ctx.db.from('sites').update({ settings_json: { ...settings, last_audit: result, last_audit_at: auditedAt } }).eq('id', site.id).eq(owner.column, owner.value);
    if (site.updated_at) save = save.eq('updated_at', site.updated_at);
    await save;
    return NextResponse.json({ ok: true, audit: result, auditedAt });
  } catch (e) {
    logError('ai/site-audit', e);
    return NextResponse.json({ error: safeErrorMessage(e) }, { status: 500 });
  }
}
