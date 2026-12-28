import { createServiceClient } from '@/lib/supabase/server';
import { jsonForScript } from '@/lib/safe-markup';
import { analyticsJs, cookieNotice, hasAnalytics, privacyLinkOf, siteAnalytics, withoutCookieNotice } from '@/lib/site-analytics';
import { trackingFor } from '@/lib/analytics-contract';
import { notFound, permanentRedirect, redirect } from 'next/navigation';
import { headers } from 'next/headers';
import { canonicalBase, isHostForSite, decodeSlug } from '@/lib/public-site-url';
import { buildJsonLd, type BusinessInfo } from '@/lib/site-jsonld';
import { withSeoArticleSlot, SEO_ARTICLE_TARGET } from '@/lib/larubot-public-id';
import { siteLaru, siteOwnerColumn } from '@/lib/hp-account/site-laru';
import { listUrl } from '@/lib/hp-seo-content';
import type { Metadata } from 'next';
import ChatEmbed from '@/components/ChatEmbed';
import PublishedSite from '@/components/PublishedSite';
import { stripDuplicateHeadMeta, applyAbWinner } from '@/lib/published-html';
import { publicPages, replaceOldPageSwitch, servePage } from '@/lib/page-switch';
import { phraseHtml } from '@/lib/phrase';
import { withoutNumberCount } from '@/lib/published-patch';
import { verificationCode } from '@/lib/google-verification';
import { iconFacts, siteIcons } from '@/lib/site-icon';
import { loadPublishedPresentation, type SiteRow } from '@/lib/published-presentation';
import { applyTranslationToHtml, isTranslationLocale, translateOne, translationFor, TRANSLATION_LOCALES } from '@/lib/translate-apply';
import { bodyWords, pageWords } from '@/lib/site-words';
import SiteWords from '@/components/SiteWords';
import { withMeetings } from '@/lib/meetings';
import { laruFormsFor, withLaruForm } from '@/lib/site-form';
import { readAffiliate } from '@/lib/affiliate/data';
import { affiliatePage } from '@/lib/affiliate/page';
import { fillNews, hasNewsBox } from '@/lib/news-list';
import { fillFaq, hasFaqBox } from '@/lib/site-faq';
import { withoutNotes } from '@/lib/html-notes';
import { siteFaq } from '@/lib/site-faq-read';
import { postsForLists } from '@/lib/news-posts';
import { adsLive } from '@/lib/affiliate/roadmap';
import { CLICK_JS } from '@/lib/affiliate/stats';
import { hasBar } from '@/lib/quick-bar';
import { movedPost } from '@/lib/affiliate/wordpress';
import { takesBookings } from '@/lib/scheduling/booking-only';
import { bookingPublicUrl } from '@/lib/scheduling/setup';

// 注: 以前ここで revalidateTag を再エクスポートしていたが、
// Next.js のページは決められた export しか持てないため、
// 本番用ビルドの型検査で失敗していた。
// 再検証が必要な箇所は next/cache から直接 import する。

function getServiceClient() {
  return createServiceClient();
}

interface Props {
  /* page：ページがいくつもあるサイトの、2 ページ目から先（/hp/<slug>/menu。app/hp/[slug]/[page]/page.tsx が、この部品をそのまま使う） */
  params: Promise<{ slug: string; page?: string }>;
  /* ?lang=en のように言語を指定して開ける。保存してある翻訳をあてる。 */
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const { slug: rawSlug, page: pageName = '' } = await params;
  const query = (await searchParams) ?? {};
  const lang = Array.isArray(query.lang) ? query.lang[0] : query.lang;
  const slug = decodeSlug(rawSlug);
  const supabase = getServiceClient();
  const { data } = await supabase
    .from('sites')
    .select('id, name, seo_json, settings_json, blocks_json, published_html, slug, custom_domain, industry')
    .eq('slug', slug)
    .eq('published', true)
    .single();

  if (!data) return { title: 'ページが見つかりません' };

  /*
    「保存」は下書き、「公開」は外部への反映。title・description・og:・twitter: は、
    下書き（name / seo_json / settings_json）ではなく、公開HTMLに焼き込まれた公開時点の値を使う
    （lib/published-presentation.ts）。下書きのSEO題名が公開せずに出ていた（2026-10 確認）。
    noindex（検索エンジンへの指示）・正規URL・翻訳の一覧は、今の設定で決める（従来どおり）。
  */
  const pub = await loadPublishedPresentation(supabase, data);
  const settings = (data.settings_json ?? {}) as {
    noIndex?: boolean;
    googleSiteVerification?: unknown;
    translations?: Record<string, { map?: Record<string, string> }>;
  };
  /*
    OGP画像は2か所で入力できる。ビルダー（seo_json.ogImage）と、SEO設定画面
    （settings_json.businessInfo.ogImage）。どちらも「次の公開時に反映」なので、
    公開HTMLの og:image（公開時点の値）を使う。自動生成のカード（/api/og）は
    指定とみなさず、opengraph-image.tsx に任せる。http(s) の絶対URLだけ。
  */
  const ogImage = pub.explicitOgImage;
  const translated = isTranslationLocale(lang) ? translationFor(settings as Record<string, unknown>, lang) : null;
  // 同じサイトがパス形式・サブドメイン形式・独自ドメイン形式で開ける。
  // 開かれたホストに合わせて、そのサイトの正規URLを1つに決める。
  // 正規URLは保存された公開先の方針から一意に決める（入口のホストで変えない）
  const top = canonicalBase(data as { slug?: string | null; custom_domain?: string | null });
  // 2 ページ目から先：題・説明・正規URLは、そのページのもの（公開した HTML に入っている値。lib/page-switch.ts）
  const own = pageName ? publicPages(String(data.published_html ?? '')).find((x) => x.path === `/${pageName.toLowerCase()}`) : undefined;
  if (pageName && !own) return { title: 'ページが見つかりません' };
  const canonical = own ? `${top}${own.path}` : top;
  const title = own?.title || pub.title, description = own?.desc || pub.description;
  const ogTitle = own?.title || pub.ogTitle;
  const ogDesc = own?.desc || pub.ogDescription;

  // 用意してある言語を検索側へ伝える。翻訳済みのページは、その言語のURLを正規とする。
  const locales = Object.keys((settings.translations ?? {})).filter(isTranslationLocale);
  const languages = locales.length
    ? Object.fromEntries([
        ['ja', canonical],
        ...locales.map(code => [TRANSLATION_LOCALES[code].hreflang, `${canonical}?lang=${code}`]),
      ])
    : undefined;

  const google = verificationCode(settings.googleSiteVerification);
  const metadata: Metadata = {
    ...(google ? { verification: { google } } : {}),
    icons: siteIcons(data, iconFacts({ siteName: pub.siteName, publishedHtml: data.published_html, businessInfo: pub.businessInfo })),
    title: translateOne(translated?.map, title) || title,
    description: translateOne(translated?.map, description) || description,
    alternates: {
      canonical: translated && isTranslationLocale(lang) ? `${canonical}?lang=${lang}` : canonical,
      ...(languages ? { languages } : {}),
    },
    robots: settings.noIndex
      ? { index: false, follow: false }
      : { index: true, follow: true },
    openGraph: {
      title: ogTitle,
      description: ogDesc,
      url: canonical,
      type: 'website',
      siteName: pub.siteName,
      locale: 'ja_JP',
      // If ogImage is explicitly set in builder, use it; otherwise opengraph-image.tsx handles it
      // （2 ページ目から先は、自動生成のカードがそのままでは付かないので、サイトのカードの URL を書く）
      ...(ogImage ? { images: [{ url: ogImage, width: 1200, height: 630, alt: ogTitle }] } : own ? { images: [{ url: `${top}/opengraph-image`, width: 1200, height: 630, alt: ogTitle }] } : {}),
    },
    twitter: {
      card: 'summary_large_image',
      title: ogTitle,
      description: ogDesc,
      ...(ogImage ? { images: [ogImage] } : {}),
    },
  };

  return metadata;
}


export default async function PublishedSitePage({ params, searchParams }: Props) {
  const { slug: rawSlug, page: pageName = '' } = await params;
  const query = (await searchParams) ?? {};
  const langParam = Array.isArray(query.lang) ? query.lang[0] : query.lang;
  const slug = decodeSlug(rawSlug);
  const supabase = getServiceClient();

  const { data: site } = await supabase
    .from('sites')
    .select(`id, published_html, name, settings_json, seo_json, blocks_json, slug, custom_domain, industry, ${siteOwnerColumn()}` as '*')
    .eq('slug', slug)
    .eq('published', true)
    .single();

  if (!site || !site.published_html) {
    // ホームページは公開せずに、予約のページだけを出しているお店：そのページへ（lib/scheduling/booking-page.ts）
    if (!pageName) {
      const only = await supabase.from('sites').select('slug, custom_domain, published, only:settings_json->>bookingOnly').eq('slug', slug).maybeSingle();
      if (only.data && !only.data.published && takesBookings(only.data)) redirect(bookingPublicUrl(only.data));
    }
    notFound();
  }

  // ページビューは ISR キャッシュ下では再生成時しか走らず過少カウントになるため、
  // クライアント側ビーコン（下部の script）で訪問ごとに /api/pageview へ記録する。

  const settings = (site.settings_json ?? {}) as {
    larubotPublicId?: string;
    laruseoPublicId?: string;
    larubot?: boolean;
    laruseo?: boolean;
    popups?: Array<{ enabled: boolean; buttonUrl?: unknown }>;
    businessInfo?: BusinessInfo;
  };
  const analytics = siteAnalytics(settings);
  /*
    チャットとブログの設置タグは、**ここだけが出す。**

    以前は、公開HTML（lib/html-export.ts が焼き込む）とここの両方が
    出していた。公開HTMLの中の script は配信時に本物へ作り直して実行される
    （components/PublishedSite.tsx）ので、**両方が動いていた。**
      ・ブログの記事一覧が二重に描かれる
      ・チャットの窓が二重に立ち上がりうる

    判定も食い違っていた。あちらは
      ・chatPublicId / blogPublicId（片方が空なら、もう片方から補う）
      ・settings.larubot / settings.laruseo の入切を見る
    こちらは生の laruseoPublicId だけを見ていたので、
      ・チャットの識別子しか入っていない人には**何も出ない**
      ・LARUSEOを「切」にしても、識別子があれば**出し続ける**
    同じ規則に揃える。
  */
  /*
    さらに、持ち主の今の契約で絞る（lib/laru-entitlement.ts）。
    識別子が残っていても、HP単体へ下げたらチャットを、SEOなしへ下げたら記事を出さない。
    識別子は消さない（再契約で同じテナントに戻す）。
  */
  // どの会社の物を・出してよいか（今の形は作った人の契約、LARU アカウントの形は会社の契約。lib/hp-account/site-laru.ts）
  const { chatId, blogId, articles: hasArticlePages } = await siteLaru(supabase, site);
  const hasActivePopup = (settings.popups || []).some(p => p.enabled);

  // このホストでこのサイトを配信してよいか。
  // proxy がホストから slug を決めていても、内部パス /hp/<slug> を
  // 直接指定されれば別サイトを指せる。表示側でも必ず確認する。
  const host = (await headers()).get('host');
  if (!isHostForSite(site as { slug?: string | null; custom_domain?: string | null }, host)) notFound();

  const base = canonicalBase(site as { slug?: string | null; custom_domain?: string | null });

  // ?lang= が指定され、その言語の翻訳が保存してあれば、本文にあてる。
  // 無い言語・壊れた指定は、そのまま日本語で出す（404にはしない）。
  const translation = isTranslationLocale(langParam)
    ? translationFor(site.settings_json as Record<string, unknown>, langParam)
    : null;
  const wholeHtml = translation
    ? applyTranslationToHtml(site.published_html, bodyWords(langParam, translation.map ?? {}))
    : site.published_html;
  // ページがいくつもあるサイト：開かれたページだけを残して、ほかのページへは本物の URL でつなぐ（lib/page-switch.ts）
  // 訳してある言葉があれば、メニューの右に言葉の切り替えも出す
  const { words, langs } = pageWords(site.settings_json, translation ? langParam : null, site.published_html);
  const served = servePage(wholeHtml, { page: pageName, base, lang: translation ? langParam : null, langs });
  // 前のブログ（WordPress）の URL を開いた人は、移した記事へ送る（lib/affiliate/wordpress.ts）
  const affiliate = readAffiliate(site.settings_json);
  const moved = movedPost(affiliate, pageName ? `/${pageName}` : typeof query.p === 'string' ? `/?p=${query.p}` : '');
  if (moved && (!pageName || served === 'none' || !served)) permanentRedirect(`${base}/post/${moved}`);
  if (served === 'none' || (pageName && !served)) notFound();
  // 訪問・開かれたページ・押された所の記録（自社の計測）。署名の鍵が用意できないときは空＝計測だけを諦めて、お客さまのサイトは出す（trackingFor）
  const tracking = trackingFor(slug, served ? served.path : '/');
  // 「LARUbot とつなぐ」にした問い合わせの欄を、LARUbot の Web フォームで包む（lib/site-form.ts）。訳したページでは、その言葉で出す
  const formLang = translation ? langParam : null;
  const formed: string = withLaruForm(served ? served.html : wholeHtml, laruFormsFor(site as { company_public_id?: string | null; settings_json?: unknown }, undefined, formLang), formLang);
  // 「打ち合わせの予約」の節を、LARUbot の日程調整の部品にする（lib/meetings.ts）
  // 「よくある質問」を LARUbot の Q&A から出すサイト：いまの質問と答えを書き込む（出すものが無い・訳したページでは、節ごと出さない。lib/site-faq.ts）
  const asked: string = hasFaqBox(formed) ? fillFaq(formed, translation ? [] : (await siteFaq((site as { company_public_id?: string | null }).company_public_id)).items) : formed;
  const met: string = withMeetings(asked, formLang);
  // アフィリエイトの商品カード・比べる表を、いまの商品で作り直して、「PR」の表示を付ける（独自ドメインで公開していないサイトでは、広告を出さない。lib/affiliate/page.ts）
  const { html: finished, ads: hasAds } = affiliatePage(met, affiliate, { live: adsLive(site as { custom_domain?: string | null }), siteName: site.name || '' });
  // 記事の一覧の節：記事への本物のリンクを、はじめから書き込む（lib/news-list.ts）
  const listed = hasNewsBox(finished) ? fillNews(finished, await postsForLists(supabase, site.id, finished), base) : finished;
  // 訳したページ：いま足したもの（商品カード・「PR」の文・記事の一覧）も、その言葉に
  const spokenHtml = translation && (hasAds || listed !== finished) ? applyTranslationToHtml(listed, bodyWords(langParam, translation.map ?? {})) : listed;
  // 作る人のための注は、ここで外す（前に公開したページの分も、いま足した部品の分も。lib/html-notes.ts）
  const localizedHtml = withoutNotes(spokenHtml);

  // Ensure the first <img> in the page is eager-loaded (improves LCP)
  /*
    公開済みのHTMLに焼き込まれている古い設置タグを、配信時に落とす。

    この直しより前に公開した人のHTMLには、まだ焼き込みが入っている。
    上で出すぶんと合わせて二重に動くので、そこだけ取り除く
    （larubot の2本だけを名指しする。他の script には触らない）。
    公開し直せば焼き込み自体が無くなるが、それを待たない。
  */
  const withoutBakedEmbeds = localizedHtml.replace(
    /<script[^>]*src="https:\/\/larubot\.tokyo\/(?:static\/embed|embed\/blog)\.js"[^>]*><\/script>/g,
    '',
  );

  // 旧ビルダーの「LARUbot」の節が焼き込んだ、押しても動かない「相談」のボタンも落とす（lib/html-export.ts。2026-12-22）
  // ページの切り替えは、以前に公開した HTML でも、いまの形で動かす（まっ白になる・前のサイトへ戻れない不具合の直し。lib/page-switch.ts）
  const withoutDeadChat = withoutNumberCount(replaceOldPageSwitch(withoutBakedEmbeds.replace(/<!-- LARUbot widget -->\s*<script>[\s\S]*?<\/script>/g, '')));

  /*
    書き出し用の <head> に入っている身元のタグ（title・description・og:・
    twitter:・canonical）を、配信のときだけ落とす。
    残すと、このページ自身が <head> で出しているものと二重になり、
    og:image と canonical が **食い違ったまま2つ** 名乗る状態になる。
    詳しい経緯は lib/published-html.ts。
  */
  const deduped = withoutCookieNotice(stripDuplicateHeadMeta(withoutDeadChat));

  // A/Bテストで勝者を確定してあれば、その版だけを出す（lib/published-html.ts）
  const decided = applyAbWinner(deduped, (settings as Record<string, unknown>).abWinner);

  const eagerHtml = decided.replace(/<img\s/, '<img fetchpriority="high" loading="eager" ');

  // 記事一覧の置き場（LARU SEO を読むときだけ）。blog.js には data-target で渡す。
  // 記事一覧ページ（/articles）への通常のリンクも置く（サーバーの HTML から記事ページへたどれるように）
  const withSlot = blogId ? withSeoArticleSlot(eagerHtml, hasArticlePages ? listUrl(base) : '', translation ? langParam : null) : eagerHtml;

  /*
    businessInfo が無くても出す。

    以前は「入れてある人にだけ出す」だったが、公開HTML側にも別のものが
    あったので、入れていない人にも最低限のものが出ていた。
    こちらへ寄せた以上、ここで出さないと**構造化データが丸ごと無くなる。**
  */
  /* 構造化データも公開時点の名前・説明・事業者情報で出す（下書きでは出さない）。
     以前の公開HTMLで公開時点の事業者情報を確かめられないときは、事業者情報を付けない。 */
  const pub = await loadPublishedPresentation(supabase, site as SiteRow);
  const jsonLdStr = buildJsonLd(pub.siteName, base, { description: pub.description }, pub.businessInfo as BusinessInfo, site.industry);

  // ポップアップのボタンの行き先が、ほかのページ（の中の場所）にあるときの、本物の URL
  const popupLinks = Object.fromEntries((hasActivePopup && served ? settings.popups ?? [] : []).flatMap((p) => {
    const to = p.enabled && typeof p.buttonUrl === 'string' && p.buttonUrl.startsWith('#') ? p.buttonUrl : '';
    const url = to ? served!.link(to.slice(1)) : null;
    return url ? [[to, url]] : [];
  }));

  // 訳したページ：押したあとに出る言葉・欄の見本・ポップアップも、その言葉で（words。lib/site-words.ts）
  return (
    <>
      {/* 見出しは、文節の切れ目でだけ折り返す（iPhone でも。訳したページには入れない。lib/phrase.ts） */}
      <PublishedSite html={translation ? withSlot : phraseHtml(withSlot)} style={{ minHeight: '100vh' }} />
      {langs.length > 0 && <SiteWords words={words} langs={langs} />}
      {jsonLdStr && (
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonLdStr }} />
      )}
      {/* お店が自分で入れた計測と、その Cookie のお知らせ（計測が無ければ出さない・「拒否」で本当に止まる。lib/site-analytics.ts） */}
      {hasAnalytics(analytics) && <script dangerouslySetInnerHTML={{ __html: analyticsJs(analytics) }} />}
      {hasAnalytics(analytics) && <div suppressHydrationWarning dangerouslySetInnerHTML={{ __html: cookieNotice(analytics, privacyLinkOf(settings)) }} />}
      {chatId && <ChatEmbed id={chatId} lifted={hasBar(withSlot)} />}
      {blogId && (
        <script src="https://larubot.tokyo/embed/blog.js" data-id={blogId} data-limit="6" data-target={SEO_ARTICLE_TARGET} defer />
      )}
      {tracking && <script dangerouslySetInnerHTML={{ __html: tracking }} />}
      {hasAds && <script dangerouslySetInnerHTML={{ __html: `window.__LHPP=${jsonForScript(served ? served.path : '/')};${CLICK_JS}` }} />}
      {/* Popup */}
      {hasActivePopup && (
        <script src={`/api/popup?slug=${slug}`} data-links={jsonForScript(popupLinks)} defer />
      )}
    </>
  );
}

// ISR: cache 1 hour, bust on publish via revalidateTag('site-${slug}')
export const revalidate = 3600;

/* 契約の判定は lib/hp-account/site-laru.ts（記事ページ・サイトマップと共通）。
   読めなければ出さない（無料で出し続けるより、1時間だけ消えるほうを選ぶ）。 */
