import { createServiceClient } from '@/lib/supabase/server';
import { analyticsTrackingScript, signAnalyticsSite } from '@/lib/analytics-contract';
import { siteLaru } from '@/lib/hp-account/site-laru';
import { jsonForScript, safeToken } from '@/lib/safe-markup';

/**
 * お客さまのサイトの、記事とショップのページにも置く、公開ページと同じ 3 つ。2026-12-27
 * ・AI チャット（契約と設定は公開ページと同じ決まり。lib/hp-account/site-laru.ts）
 * ・訪問の記録（記事に直接来た人も、サイトの訪問に数える。前は、トップなどのページだけだった）
 * ・お店が自分で入れた Google アナリティクス
 */
export default async function SiteExtras({ site, path }: { site: { slug: string | null; settings_json?: unknown; user_id?: string | null; company_public_id?: string | null }; path: string }) {
  const { chatId } = await siteLaru(createServiceClient(), site).catch(() => ({ chatId: '' }));
  let token = '';
  try { token = signAnalyticsSite(String(site.slug)); } catch { console.error('[hp] アクセス計測の署名鍵が使えないため、計測を止めて表示します'); }
  const ga = safeToken((site.settings_json as { gaTrackingId?: string } | null)?.gaTrackingId ?? '');
  return (
    <>
      {chatId && <script src="https://larubot.tokyo/static/embed.js" data-public-id={chatId} defer />}
      {ga && (
        <>
          <script async src={`https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(ga)}`} />
          <script dangerouslySetInnerHTML={{ __html: `window.dataLayer=window.dataLayer||[];function gtag(){dataLayer.push(arguments)}gtag('js',new Date());gtag('config',${jsonForScript(ga)})` }} />
        </>
      )}
      {token && <script dangerouslySetInnerHTML={{ __html: analyticsTrackingScript(String(site.slug), token, path) }} />}
    </>
  );
}
