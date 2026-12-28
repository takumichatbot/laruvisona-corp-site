import { NextResponse } from 'next/server';
import Anthropic from '@anthropic-ai/sdk';
import { hpContext } from '@/lib/hp-account/context';
import { aiAccessRefusal } from '@/lib/hp-account/plan';
import { companyChangedRefusal, siteWriteRefusal } from '@/lib/hp-account/scope';
import { meteredAnthropic } from '@/lib/hp-account/usage-budget';
import { CLAUDE_WRITER, claudeText } from '@/lib/ai-claude';
import { readAiJson } from '@/lib/ai-access';
import { FILL_SYSTEM, aboutFrom, fillParts, fillPlan, fillRequest, mergeFill, planIsEmpty, readAnswers, resultIsEmpty, reviewFill, type FillPlan, type FillResult } from '@/lib/draft-fill';
import type { Page } from '@/types/laruHP';

/** 長い答えを待つ（ひととおり書くと 20〜40 秒ほど。アプリの通信は 60 秒で切れるので、その前に答える） */
export const maxDuration = 60;

/**
 * 下書きに残っている例文を、本人が書いたことだけを使って、まとめて文章にする（lib/draft-fill.ts）。2026-12-23
 *   ・受け取るもの：ページの中身・店の名前と業種・会社の情報・本人の答え（6 つの欄。1 つ以上）
 *   ・返すもの：場所ごとの文の案。採用も保存もしない（画面で本人が読んで、直してから入れる）
 *   ・見本の文章は AI に渡さない。書かれていない数字・地名・資格などが入った文は、返す前に外す
 */
export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  // AI は作る・直すための機能。LARU アカウントでは admin と member だけ（閲覧のみは 403、画面の会社が違えば 409）
  const refused = siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  const parsed = await readAiJson(req, 400_000);
  if (!parsed.ok) return parsed.response;
  const input = parsed.data as { pages?: unknown; name?: unknown; industry?: unknown; facts?: unknown; info?: unknown; answers?: unknown };
  const pages = Array.isArray(input.pages) ? input.pages as Page[] : null;
  const okPages = pages && pages.length > 0 && pages.length <= 30 && pages.every((p) => p && typeof p === 'object' && typeof p.id === 'string' && Array.isArray(p.blocks)
    && p.blocks.length <= 80 && p.blocks.every((b) => b && typeof b === 'object' && typeof b.id === 'string' && typeof b.type === 'string'));
  if (!okPages) return NextResponse.json({ error: 'サイトの中身を確認できませんでした。画面を読み込み直してください。' }, { status: 400 });
  const read = readAnswers(input.answers);
  if (!read.ok) return NextResponse.json({ error: '長すぎる欄があります。短くしてください。', key: read.key }, { status: 400 });
  if (!Object.keys(read.answers).length) return NextResponse.json({ error: 'お店のことを、1 つ以上の欄に書いてください。' }, { status: 400 });
  const name = typeof input.name === 'string' ? input.name.slice(0, 120) : '';
  const plan = fillPlan(pages, name);
  if (planIsEmpty(plan)) return NextResponse.json({ error: '例文のままの所はありません。' }, { status: 409 });
  if (!process.env.ANTHROPIC_API_KEY) return NextResponse.json({ error: 'AIの準備ができていません。手動編集はそのまま使えます。' }, { status: 503 });
  // 利用回数は、頼める形だと分かってから数える（1 時間に 12 回まで。月の上限は、使った分の原価で）
  const denied = await aiAccessRefusal(c.ctx, 'site-copy', 12);
  if (denied) return denied;
  const about = aboutFrom({ name, industry: typeof input.industry === 'string' ? input.industry.slice(0, 40) : '', facts: input.facts, info: input.info });
  try {
    const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 55_000, maxRetries: 0 });
    const ask = async (part: FillPlan): Promise<FillResult> => {
      const message = await meteredAnthropic(c.ctx, client).messages.create({
        model: CLAUDE_WRITER,
        max_tokens: 8000,   // 考える分も、この中に入る
        system: FILL_SYSTEM,
        messages: [{ role: 'user', content: fillRequest(part, about, read.answers) }],
      });
      const match = claudeText(message).match(/\{[\s\S]*\}/);
      const r = match ? reviewFill(part, JSON.parse(match[0]), about, read.answers) : null;
      if (!r) throw new Error('答えの形が違います');
      return r;
    };
    // ページがいくつもあるサイトは、分けて同時に頼む（lib/draft-fill.ts の fillParts）。1 つでも書けていれば、書けた分を返す（残りは、例文のまま）
    const done = await Promise.allSettled(fillParts(plan).map(ask)), fine = done.flatMap((d) => (d.status === 'fulfilled' ? [d.value] : []));
    if (!fine.length) throw (done[0] as PromiseRejectedResult).reason;
    const result = mergeFill(fine);
    if (resultIsEmpty(result)) return NextResponse.json({ error: '書いてあることからは、文章を作れませんでした。もう少しくわしく書いて、お試しください。', missing: result.missing }, { status: 422 });
    return NextResponse.json({ result });
  } catch (e) {
    console.error('[draft-fill] 文章を作れませんでした', (e as Error)?.message?.slice(0, 160));
    return NextResponse.json({ error: '文章を作れませんでした。書いた内容はそのままです。時間をおいて、もう一度お試しください。' }, { status: 502 });
  }
}
