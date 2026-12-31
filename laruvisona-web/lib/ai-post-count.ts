/*
  AI に書いてもらった記事の、月の件数（契約のプランごと）。2026-12-31
  前は、その月にできた記事を全部数えていたので、自分で書いた記事が多い会社では、AI を 1 回も使っていないのに「上限に達しました」と出た。
  いまは、AI が書いた分だけを、サイトの設定（settings_json.aiPosts。サーバーだけが書く）に数えて、会社のサイトの分を足す。
*/
export const AI_POSTS_KEY = 'aiPosts';
/** 使えるプランと、月の件数 */
export const AI_POST_LIMIT: Record<string, number> = { 'hp-bot-seo': 20, agency: 100 };

/** 日本の時刻での、いまの月（2026-12） */
export const jstMonth = (now: Date = new Date()): string => new Date(now.getTime() + 9 * 3_600_000).toISOString().slice(0, 7);
const readOne = (v: unknown): { month: string; used: number } => {
  const o = v && typeof v === 'object' ? v as Record<string, unknown> : {};
  return { month: typeof o.month === 'string' ? o.month : '', used: Number.isSafeInteger(o.used) && (o.used as number) > 0 ? o.used as number : 0 };
};
/** counters：会社の各サイトの settings_json.aiPosts */
export const aiPostsUsed = (counters: unknown[], month: string): number => counters.map(readOne).reduce((n, c) => n + (c.month === month ? c.used : 0), 0);
/** 1 件書いたあとの控え */
export const aiPostsNext = (counter: unknown, month: string): { month: string; used: number } => { const c = readOne(counter); return { month, used: (c.month === month ? c.used : 0) + 1 }; };
