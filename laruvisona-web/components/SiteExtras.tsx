import ChatEmbed from '@/components/ChatEmbed';
import { createServiceClient } from '@/lib/supabase/server';
import { analyticsTrackingScript, signAnalyticsSite } from '@/lib/analytics-contract';
import { siteLaru } from '@/lib/hp-account/site-laru';
import { analyticsJs, cookieNotice, hasAnalytics, privacyLinkOf, siteAnalytics } from '@/lib/site-analytics';

/**
 * お客さまのサイトの、記事とショップのページにも置く、公開ページと同じ 3 つ。2026-12-27
 * ・AI チャット（契約と設定は公開ページと同じ決まり。lib/hp-account/site-laru.ts）
 * ・訪問の記録（記事に直接来た人も、サイトの訪問に数える。前は、トップなどのページだけだった）
 * ・お店が自分で入れた計測と、その Cookie のお知らせ（計測が無ければ出さない。lib/site-analytics.ts）
 */
/** bar：スマホの下の帯（lib/quick-bar.ts）を出しているページ。チャットの丸いボタンを、その上に置く */
export default async function SiteExtras({ site, path, bar = false }: { site: { slug: string | null; settings_json?: unknown; user_id?: string | null; company_public_id?: string | null }; path: string; bar?: boolean }) {
  const { chatId } = await siteLaru(createServiceClient(), site).catch(() => ({ chatId: '' }));
  let token = '';
  try { token = signAnalyticsSite(String(site.slug)); } catch { console.error('[hp] アクセス計測の署名鍵が使えないため、計測を止めて表示します'); }
  const analytics = siteAnalytics(site.settings_json);
  return (
    <>
      {chatId && <ChatEmbed id={chatId} lifted={bar} />}
      {hasAnalytics(analytics) && <script dangerouslySetInnerHTML={{ __html: analyticsJs(analytics) }} />}
      {hasAnalytics(analytics) && <div suppressHydrationWarning dangerouslySetInnerHTML={{ __html: cookieNotice(analytics, privacyLinkOf(site.settings_json)) }} />}
      {token && <script dangerouslySetInnerHTML={{ __html: analyticsTrackingScript(String(site.slug), token, path) }} />}
    </>
  );
}
