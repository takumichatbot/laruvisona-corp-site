/*
  サイトの表示の速さ（Google の PageSpeed Insights API v5）。2026-12-22
  ・測る項目（category）を頼まないと、「速さ」しか返らない（https://developers.google.com/speed/docs/insights/rest/v5/pagespeedapi/runpagespeed）。
    頼んでいなかったため、SEO・使いやすさ・作りの良さが、いつも 0 点と出ていた。4 つとも頼む
  ・測るのに 20〜40 秒かかるので、スマホと PC を同時に、55 秒まで待つ（前は 20 秒で切っていた）
  ・片方・一部だけ測れなかったときは、その分を null にする（0 点と言わない）
  ・鍵が要る。鍵なしの枠は 0 になっている（2026-12-27 に確かめた：429・quota_limit_value 0）。専用の鍵（PAGESPEED_API_KEY）が無ければ、
    お店さがしの鍵（GOOGLE_PLACES_API_KEY）で聞く（同じ Google のプロジェクトで、この API を有効にし、鍵の制限にも足してある）
*/
const API = 'https://www.googleapis.com/pagespeedonline/v5/runPagespeed';
const CATEGORIES = ['performance', 'accessibility', 'best-practices', 'seo'];
export const speedKey = (env: Record<string, string | undefined> = process.env): string => env.PAGESPEED_API_KEY || env.GOOGLE_PLACES_API_KEY || '';
export type SpeedScore = { performance: number | null; accessibility: number | null; seo: number | null; bestPractices: number | null };
export type SpeedResult = { mobile: SpeedScore | null; desktop: SpeedScore | null; busy: boolean };

type Raw = { lighthouseResult?: { categories?: Record<string, { score?: number | null }> } };
export function speedScore(raw: unknown): SpeedScore | null {
  const cats = (raw as Raw | null)?.lighthouseResult?.categories;
  if (!cats) return null;
  const of = (key: string) => { const s = cats[key]?.score; return typeof s === 'number' && Number.isFinite(s) ? Math.round(s * 100) : null; };
  const out = { performance: of('performance'), accessibility: of('accessibility'), seo: of('seo'), bestPractices: of('best-practices') };
  return Object.values(out).some((v) => v !== null) ? out : null;
}

export async function measureSpeed(target: string, key = '', get: typeof fetch = fetch, waitMs = 55_000): Promise<SpeedResult> {
  let busy = false;
  const one = async (strategy: 'mobile' | 'desktop'): Promise<SpeedScore | null> => {
    const u = new URL(API);
    u.searchParams.set('url', target); u.searchParams.set('strategy', strategy); u.searchParams.set('locale', 'ja');
    for (const c of CATEGORIES) u.searchParams.append('category', c);
    if (key) u.searchParams.set('key', key);
    try {
      const r = await get(u, { signal: AbortSignal.timeout(waitMs) });
      if (r.ok) return speedScore(await r.json());
      if (r.status === 429) busy = true;
      console.error('[pagespeed] 測れませんでした', strategy, r.status);   // 鍵を含む URL は書かない
    } catch (e) { console.error('[pagespeed] 測れませんでした', strategy, (e as Error)?.name); }
    return null;
  };
  const [mobile, desktop] = await Promise.all([one('mobile'), one('desktop')]);
  return { mobile, desktop, busy };
}
