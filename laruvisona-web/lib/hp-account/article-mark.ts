/* LARU SEO の記事の公開先として larubot に登録してあるサイトの「印」（settings_json.laruseoTarget。サーバーだけが書く）。使い方は lib/hp-account/article-target.ts */

/** base：登録した住所。redirects：いま、記事の正規の住所がこのサイトか。seo：会社に LARU SEO が付いているか（登録したときの答え） */
export type TargetMark = { base: string; redirects: boolean | null; seo: boolean | null; at: string };
export const TARGET_KEY = 'laruseoTarget';
export function markOf(settings: unknown): TargetMark | null {
  const m = settings && typeof settings === 'object' && !Array.isArray(settings) ? (settings as Record<string, unknown>)[TARGET_KEY] : null;
  return m && typeof m === 'object' && typeof (m as TargetMark).base === 'string' ? m as TargetMark : null;
}
