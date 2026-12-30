/*
  話を、記事に整える（AI に頼む所）。画面から押したとき（app/api/ai/affiliate）と、自動で投稿（auto-run.ts）で同じ道を使う。2026-12-28
*/
import Anthropic from '@anthropic-ai/sdk';
import { claudeText, CLAUDE_WRITER } from '../ai-claude';
import type { HpContext } from '../hp-account/context';
import { meteredAnthropic } from '../hp-account/usage-budget';
import { cardMark, insertMark } from './article';
import type { Affiliate } from './data';
import { jsonIn, reviewWritten, WRITE_SYSTEM, writeRequest, type Story, type Written } from './write';

export type Think = (o: { model: string; max: number; system: string; user: string }) => Promise<string>;
/** 会社の月の枠に数えて、Claude に頼む（先に aiAccessRefusal か backgroundAi を通す） */
export const thinker = (ctx: HpContext): Think => async (o) => {
  const client = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, timeout: 55_000, maxRetries: 0 });
  return claudeText(await meteredAnthropic(ctx, client).messages.create({ model: o.model, max_tokens: o.max, system: o.system, messages: [{ role: 'user', content: o.user }] }));
};
/** 記事にできなければ null。items：話に出てくる商品（書いた段落の下へ、カードを入れる） */
export async function composeStory(think: Think, o: { site: string; aff: Affiliate | null; categories: string[]; story: Story; items: unknown }): Promise<Written | null> {
  const about = { site: o.site, theme: o.aff?.theme ?? '', reader: o.aff?.reader ?? '', categories: [...new Set(o.categories.filter(Boolean))].slice(0, 12) };
  const w = reviewWritten(jsonIn(await think({ model: CLAUDE_WRITER, max: 6000, system: WRITE_SYSTEM, user: writeRequest(o.story, about) })), o.story, about);
  if (!w) return null;
  const ids = Array.isArray(o.items) ? o.items : [];
  let content = w.content;
  for (const it of o.aff?.items ?? []) if (ids.includes(it.id)) content = insertMark(content, cardMark(it), it.name).content;
  return { ...w, content };
}
