import { NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { aiAccessRefusal } from '@/lib/hp-account/plan';
import { companyChangedRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { meteredAnthropic } from '@/lib/hp-account/usage-budget';
import { CLAUDE_FAST, CLAUDE_WRITER, claudeText } from '@/lib/ai-claude';
import { readAiJson } from '@/lib/ai-access';
import { siteQueries } from '@/lib/search-console';
import { insertMark, cardMark } from '@/lib/affiliate/article';
import { readAffiliate } from '@/lib/affiliate/data';
import { loadStats } from '@/lib/affiliate/stats';
import { ASK_SYSTEM, IDEAS_SYSTEM, jsonIn, NEXT_SYSTEM, nextRequest, readStory, reviewAnswer, reviewIdeas, reviewNext, reviewWritten, WRITE_SYSTEM, writeRequest, type NextIn } from '@/lib/affiliate/write';

/** 長い答えを待つ（アプリの通信は 60 秒で切れるので、その前に答える） */
export const maxDuration = 60;
// アフィリエイトの、AI の手伝い（lib/affiliate/write.ts）。2026-12-28
//   { kind: 'ideas', likes }                      … テーマの案 5 つ（サイトがまだ無くても使える）
//   { kind: 'write', siteId, story, items?, save } … 使ってみた話を記事に整える。save なら下書きに入れる（公開はしない）
//   { kind: 'next', siteId }                      … 次に書くとよい記事
//   { kind: 'ask', question }                     … 分からない所の質問
const bad = (error: string, status = 400, extra: object = {}) => NextResponse.json({ error, ...extra }, { status });
/** 1 時間に使える回数（質問は、記事を作る回数とは別に数える）。月の上限は、使った分の原価で見る */
const LIMIT: Record<string, number> = { ideas: 24, write: 24, next: 24, ask: 40 };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function think(c: { ctx: HpContext }, o: { model: string; max: number; system: string; user: string }): Promise<string> {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 55_000, maxRetries: 0 });
  return claudeText(await meteredAnthropic(c.ctx, client).messages.create({ model: o.model, max_tokens: o.max, system: o.system, messages: [{ role: 'user', content: o.user }] }));
}

export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const parsed = await readAiJson(req, 60_000);
  if (!parsed.ok) return parsed.response;
  const v = parsed.data, kind = typeof v.kind === 'string' && Object.hasOwn(LIMIT, v.kind) ? v.kind : '';
  if (!kind) return bad('何をするかを選んでください');
  const likes = kind === 'ideas' && typeof v.likes === 'string' ? v.likes.trim().slice(0, 1200) : '', question = kind === 'ask' && typeof v.question === 'string' ? v.question.trim().slice(0, 600) : '';
  if (kind === 'ideas' && Array.from(likes).length < 4) return bad('好きなことや、長く使っている物を書いてください（1 つでも大丈夫です）。', 400, { key: 'likes' });
  if (kind === 'ask' && Array.from(question).length < 2) return bad('聞きたいことを書いてください。', 400, { key: 'question' });
  const story = kind === 'write' ? readStory(v.story) : null;
  if (story && !story.ok) return bad(story.error, 400, { key: story.key });

  // サイト（write・next）
  const needSite = kind === 'write' || kind === 'next', owner = siteOwner(ctx.scope), service = ctx.service();
  if (needSite && (typeof v.siteId !== 'string' || !UUID.test(v.siteId))) return bad('サイトを選んでください');
  const read = needSite ? await ctx.db.from('sites').select('id, name, custom_domain, settings_json').eq('id', v.siteId as string).eq(owner.column, owner.value).maybeSingle() : null;
  if (read?.error) return bad('サイトを読み込めませんでした', 503);
  if (needSite && !read?.data) return bad('サイトが見つかりませんでした', 404);
  const site = read?.data as { id: string; name: string; custom_domain: string | null; settings_json: unknown } | undefined, aff = readAffiliate(site?.settings_json);
  if (!process.env.ANTHROPIC_API_KEY) return bad('AI の準備ができていません。時間をおいて、もう一度お試しください', 503);
  const denied = await aiAccessRefusal(ctx, kind === 'ask' ? 'affiliate-ask' : 'affiliate', LIMIT[kind]);
  if (denied) return denied;

  try {
    if (kind === 'ideas') {
      const ideas = reviewIdeas(jsonIn(await think(c, { model: CLAUDE_WRITER, max: 4000, system: IDEAS_SYSTEM, user: JSON.stringify({ likes }) })));
      return ideas.length ? NextResponse.json({ ideas }) : bad('案を出せませんでした。もう少しくわしく書いて、お試しください', 422);
    }
    if (kind === 'ask') {
      const answer = reviewAnswer(await think(c, { model: CLAUDE_FAST, max: 900, system: ASK_SYSTEM, user: JSON.stringify({ question }) }));
      return answer ? NextResponse.json({ answer }) : bad('うまく答えられませんでした。言い方を変えて、もう一度お試しください', 422);
    }
    const { data: posts } = await service.from('news_posts').select('id, title, category, published').eq('site_id', site!.id).order('published_at', { ascending: false }).limit(200);
    const list = (posts ?? []) as Array<{ id: string; title: string; category: string | null; published: boolean | null }>;
    if (kind === 'next') {
      const [stats, queries] = await Promise.all([loadStats(service, site!.id, new Date()), siteQueries(service, ctx.user.id, site!.custom_domain, 50).catch(() => [])]);
      const n: NextIn = {
        theme: aff?.theme ?? '', reader: aff?.reader ?? '', titles: list.map((p) => p.title), queries: queries.filter((q) => q.clicks < q.impressions / 10).slice(0, 20),
        popular: list.map((p) => ({ title: p.title, views: stats.byPost[p.id]?.views ?? 0 })).sort((a, b) => b.views - a.views).slice(0, 5), products: (aff?.items ?? []).map((x) => x.name),
      };
      if (!n.theme && !n.titles.length) return bad('先に、テーマを決めるか、記事を 1 本書いてください', 409);
      const next = reviewNext(jsonIn(await think(c, { model: CLAUDE_FAST, max: 1500, system: NEXT_SYSTEM, user: nextRequest(n) })), n);
      return next.length ? NextResponse.json({ next, searched: queries.length > 0 }) : bad('案を出せませんでした。時間をおいて、もう一度お試しください', 422);
    }
    const s = (story as { ok: true; story: Parameters<typeof writeRequest>[0] }).story, about = { site: site!.name, theme: aff?.theme ?? '', reader: aff?.reader ?? '', categories: [...new Set(list.map((p) => p.category ?? '').filter(Boolean))].slice(0, 12) };
    const w = reviewWritten(jsonIn(await think(c, { model: CLAUDE_WRITER, max: 6000, system: WRITE_SYSTEM, user: writeRequest(s, about) })), s, about);
    if (!w) return bad('書いてあることだけでは、記事になりませんでした。使ってみた話を、もう少し足して、お試しください', 422);
    // 話に出てくる商品のカードも、書いた段落の下へ入れる
    const ids = Array.isArray(v.items) ? v.items : [];
    let content = w.content;
    for (const it of aff?.items ?? []) if (ids.includes(it.id)) content = insertMark(content, cardMark(it), it.name).content;
    if (v.save !== true) return NextResponse.json({ ...w, content });
    const { data: made, error } = await service.from('news_posts').insert({ site_id: site!.id, user_id: ctx.user.id, title: w.titles[0], content, category: w.category, published: false, published_at: new Date().toISOString() }).select('id').single();
    if (error || !made) return bad('下書きを保存できませんでした。時間をおいて、もう一度お試しください', 503);
    return NextResponse.json({ ...w, content, postId: made.id });
  } catch (e) {
    console.error(`[ai/affiliate] ${kind}`, (e as Error)?.message?.slice(0, 160));
    return bad(kind === 'write' ? '記事を作れませんでした。書いた内容はそのままです。時間をおいて、もう一度お試しください' : 'いまは答えられませんでした。時間をおいて、もう一度お試しください', 502);
  }
}
