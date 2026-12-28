import { createServiceClient } from '@/lib/supabase/server';
import { canonicalBase, decodeSlug, isHostForSite } from '@/lib/public-site-url';
import { siteLaru, siteOwnerColumn } from '@/lib/hp-account/site-laru';
import { accountModeOrInvalid } from '@/lib/hp-account/mode';
import { noteArticleTarget } from '@/lib/hp-account/article-target';
import { loadPublishedPresentation } from '@/lib/published-presentation';
import { normalizeDesign, type SiteDesign } from '@/lib/site-design';
import { iconFacts, iconUrl } from '@/lib/site-icon';
import { siteBar } from '@/lib/quick-bar';

/**
 * 記事ページで使う「このサイトで LARU SEO の記事を出してよいか」。
 *   公開中のサイト・このホストで配信してよい・記事を読むための ID がある（lib/hp-account/site-laru.ts）
 * 今の形では、公開ページで blog.js を出す条件（持ち主の今の契約に LARU SEO が含まれる・設定で切っていない）と同じ。
 * LARU アカウントの形では、記事の正規の公開先がこのサイトかどうか（larubot の答え）で出す。
 */
export interface ArticleSite {
  id: string;
  slug: string;
  base: string;
  publicId: string;
  siteName: string;
  /** サイトのアイコンの住所（lib/site-icon.ts） */
  icon: string;
  noIndex: boolean;
  design: SiteDesign | null;
  fontFamily: string;
  /** スマホの下に出すボタン（公開したサイトと同じもの。lib/quick-bar.ts） */
  bar: string;
  /** このサイトの住所（先頭が正規）。独自ドメインをつないだ・外した直後は、登録がまだ会社のドメインの /hp/<slug> のことがある */
  bases: string[];
  /** 正規の公開先がまだ LARU 側でも、記事のページを出すか（検索には出さない） */
  wanted: boolean;
  /** 正規の公開先がよそのとき、記事を開いた人を、いまの正規の住所へ送るか（LARU アカウントの形だけ） */
  forwards: boolean;
  /** larubot の答え（正規の公開先がこのサイトか）を見たあとで呼ぶ：サイトの印が前のままなら、合わせ直す（LARU アカウントの形だけ） */
  seen: (here: boolean) => Promise<void>;
}

export async function loadArticleSite(rawSlug: string, host: string | null): Promise<ArticleSite | null> {
  const slug = decodeSlug(rawSlug);
  if (!slug) return null;
  const supabase = createServiceClient();
  const { data: site } = await supabase
    .from('sites')
    .select(`id, name, slug, custom_domain, published, published_html, blocks_json, seo_json, settings_json, industry, ${siteOwnerColumn()}` as '*')
    .eq('slug', slug)
    .eq('published', true)
    .maybeSingle();
  if (!site || !site.published_html) return null;
  if (!isHostForSite(site, host)) return null;
  const settings = (site.settings_json ?? {}) as Record<string, unknown>;
  const laru = await siteLaru(supabase, site);
  if (!laru.articleId) return null;
  const company = accountModeOrInvalid() === 'larubot';
  const base = canonicalBase(site);
  const pub = await loadPublishedPresentation(supabase, site);
  return {
    id: String(site.id),
    slug: String(site.slug),
    base,
    publicId: laru.articleId,
    siteName: pub.siteName || String(site.name || ''),
    icon: iconUrl(site, iconFacts({ siteName: pub.siteName || String(site.name || ''), publishedHtml: site.published_html, businessInfo: pub.businessInfo })),
    noIndex: settings.noIndex === true,
    design: settings.design ? normalizeDesign(settings.design) : null,
    fontFamily: typeof settings.fontFamily === 'string' ? settings.fontFamily : '',
    bar: siteBar(site.published_html, base),
    bases: company && site.custom_domain ? [base, canonicalBase({ slug: site.slug, custom_domain: null })] : [base],
    wanted: laru.blogId !== '',
    forwards: company,
    seen: async (here) => { if (company) await noteArticleTarget(supabase, (site as { company_public_id?: string | null }).company_public_id, { id: String(site.id), settings_json: settings }, here); },
  };
}
