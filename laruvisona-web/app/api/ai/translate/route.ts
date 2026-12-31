import { NextResponse } from 'next/server';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, scopeCid, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { linkedFormTexts, syncSiteFormsLater } from '@/lib/hp-account/site-form-sync';
import { aiAccessRefusal } from '@/lib/hp-account/plan';
import Anthropic from '@anthropic-ai/sdk';
import { readAiJson } from '@/lib/ai-access';
import { meteredAnthropic } from '@/lib/hp-account/usage-budget';
import { collectTexts, planTranslation, translateTexts, untranslatedCount, type SavedTranslation } from '@/lib/translate-site';
import { CLAUDE_FAST, claudeText } from '@/lib/ai-claude';

const LOCALE_NAMES: Record<string, string> = {
  en: 'English',
  zh: '中文（简体）',
  ko: '한국어',
};

/** 予約のメニューと担当者の名前（予約のページに出る。読めなくても、ほかの文は訳す） */
async function bookingNames(ctx: HpContext, siteId: string): Promise<string[]> {
  const calendar = await ctx.service().from('hp_booking_calendars').select('config').eq('site_id', siteId).maybeSingle();
  const booking = calendar.data?.config as { services?: Array<{ name?: unknown }>; staff?: Array<{ name?: unknown }> } | null | undefined;
  return [...(booking?.services ?? []), ...(booking?.staff ?? [])].map((x) => x?.name).filter((x): x is string => typeof x === 'string');
}

/** 公開ページの HTML に無い、訳す文：予約のメニューと担当者・LARUbot とつないだ問い合わせのフォーム（向こうの画面で足した項目も） */
const extraTexts = async (ctx: HpContext, site: { settings_json?: unknown }, siteId: string): Promise<string[]> =>
  (await Promise.all([bookingNames(ctx, siteId), linkedFormTexts({ id: siteId, settings_json: site.settings_json }, scopeCid(ctx.scope))])).flat();

// GET /api/ai/translate?siteId= — 訳してある言葉ごとに、まだ訳していない文の数（訳したあとに増えた文章・商品・予約のメニュー）。AI は呼ばない
export async function GET(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = companyRefusal(c.ctx.scope);
  if (refused) return refused;
  const siteId = new URL(req.url).searchParams.get('siteId') ?? '';
  const owner = siteOwner(c.ctx.scope);
  const { data: site, error } = await c.ctx.db.from('sites').select('name, blocks_json, seo_json, settings_json, published_html').eq('id', siteId).eq(owner.column, owner.value).maybeSingle();
  if (error) return NextResponse.json({ error: '読み込めませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  const saved = ((site.settings_json as { translations?: Record<string, SavedTranslation> } | null)?.translations) ?? {};
  const done = Object.keys(LOCALE_NAMES).filter((l) => saved[l]);
  const texts = done.length ? collectTexts(site, await extraTexts(c.ctx, site, siteId)) : [];
  return NextResponse.json({ left: Object.fromEntries(done.map((l) => [l, untranslatedCount(texts, saved[l])])) });
}

// POST /api/ai/translate — サイトの文章を、選んだ言語に訳して保存する
export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  // AI は作る・直すための機能。LARU アカウントでは admin と member だけ（閲覧のみは 403、画面の会社が違えば 409）
  const refused = siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(c.ctx.scope);
  const denied=await aiAccessRefusal(c.ctx,'assistant',30);
  if(denied)return denied;
  const parsed=await readAiJson(req,64_000);
  if(!parsed.ok)return parsed.response;

  const { siteId, targetLocale } = parsed.data as { siteId: string; targetLocale: string };

  if (!siteId || !targetLocale) {
    return NextResponse.json({ error: 'siteId and targetLocale required' }, { status: 400 });
  }

  if (!LOCALE_NAMES[targetLocale]) {
    return NextResponse.json({ error: 'Unsupported locale. Use: en, zh, ko' }, { status: 400 });
  }

  const { data: site } = await c.ctx.db
    .from('sites')
    .select('name, blocks_json, seo_json, settings_json, published_html')
    .eq('id', siteId)
    .eq(owner.column, owner.value)
    .single();

  if (!site) return NextResponse.json({ error: 'この操作はできません' }, { status: 403 });

  // 訳す文章：公開中のページに出ている文と、編集中のブロックの文（集め方・分け方・受け取り方は lib/translate-site.ts）
  const texts = collectTexts(site, await extraTexts(c.ctx, site, siteId));
  if (!texts.length) return NextResponse.json({ error: '訳す文章が見つかりませんでした' }, { status: 400 });
  const before = (site.settings_json as { translations?: Record<string, SavedTranslation> } | null)?.translations?.[targetLocale];
  const { todo, kept } = planTranslation(texts, before);

  // 1 回ずつは短く（分けて、いくつかを並べて頼む）。全体で 50 秒まで：アプリの通信は 60 秒で切れる
  const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 40_000, maxRetries: 1 });
  const ask = async (prompt: string) => {
    const message = await meteredAnthropic(c.ctx, anthropic).messages.create({ model: CLAUDE_FAST, max_tokens: 12000, messages: [{ role: 'user', content: prompt }] });
    return claudeText(message);
  };
  let done: { map: Record<string, string>; rest: number };
  try {
    done = await translateTexts(todo, LOCALE_NAMES[targetLocale], ask, { until: Date.now() + 50_000 });
  } catch (e) {
    console.error('[translate] AI:', siteId, targetLocale, e instanceof Error ? e.message.slice(0, 200) : 'error');
    return NextResponse.json({ error: '翻訳サービスへの接続に失敗しました' }, { status: 503 });
  }
  if (!Object.keys(done.map).length) return NextResponse.json({ error: '翻訳結果を読み取れませんでした。もう一度お試しください' }, { status: 503 });

  const map = { ...kept, ...done.map };
  const entry: SavedTranslation = { v: 2, map, translatedAt: new Date().toISOString(), textCount: Object.keys(map).length, rest: done.rest };

  /*
    保存できたかを確かめてから「翻訳できました」と答える。

    以前は update の結果を一切見ず、翻訳の見本だけ返していた。
    保存に失敗していても画面には「英語への翻訳が完了しました（120件）」と出る。
    しかも画面側は成功前提で手元の控えを先に書き換えるので、
    **リロードするまで消えたことが分からない。** サーバにも記録が残らない。

    店主から見れば、お金と時間を使った翻訳が、翌日には無い。

    訳している間（数十秒）に、ほかの設定が保存されていることがある。読み直した最新の設定に重ね、
    読んだときのままなら書く（updated_at）。間に更新が入っていたら、読み直してやり直す。
  */
  for (let attempt = 0; attempt < 4; attempt++) {
    const now = await c.ctx.db.from('sites').select('settings_json, updated_at').eq('id', siteId).eq(owner.column, owner.value).maybeSingle();
    if (now.error || !now.data) break;
    const settings = (now.data.settings_json as Record<string, unknown> | null) || {};
    const merged = { ...settings, translations: { ...((settings.translations as Record<string, unknown> | undefined) || {}), [targetLocale]: entry } };
    const saved = await c.ctx.db.from('sites').update({ settings_json: merged }).eq('id', siteId).eq(owner.column, owner.value).eq('updated_at', now.data.updated_at).select('id').maybeSingle();
    if (saved.error) {
      console.error('[translate] settings not saved:', siteId, targetLocale, saved.error.message);
      break;
    }
    if (!saved.data) continue;
    // LARUbot とつないだ問い合わせのフォームにも、この訳を渡す（訳したページで、その言葉で出る）
    await syncSiteFormsLater(c.ctx.service(), scopeCid(c.ctx.scope), siteId, 'translated');
    return NextResponse.json({
      locale: targetLocale,
      textCount: entry.textCount,
      rest: done.rest,
      sample: Object.entries(done.map).slice(0, 5).map(([src, dst]) => ({ src, dst })),
    });
  }
  return NextResponse.json({ error: '翻訳はできましたが、保存できませんでした。もう一度お試しください' }, { status: 503 });
}
