import { jsonForScript } from '@/lib/safe-markup';
import { notFound } from 'next/navigation';
import { headers } from 'next/headers';
import { canonicalBase, siteUrl, isHostForSite } from '@/lib/public-site-url';
import { loadPublicSite } from '@/lib/public-site';
import type { Metadata } from 'next';
import ShopClient from './ShopClient';
import { publicLook } from '@/lib/public-look';
import SiteFrame from '@/components/SiteFrame';
import SiteWords from '@/components/SiteWords';
import { pageWords, translateWord } from '@/lib/site-words';
import SiteExtras from '@/components/SiteExtras';

interface Props {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ payment?: string; lang?: string | string[] }>;
}

export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const d = await loadPublicSite((await params).slug);
  if (!d) return { title: 'Shop' };
  // 正規URLはトップ・記事・sitemap と同じ基点から作る。サイト名は公開した時点の名前（下書きの名前は出さない）
  const canonical = siteUrl(canonicalBase(d.site), 'shop'), title = `${d.name} — ショップ`;
  const { words } = pageWords(d.site.settings_json, (await searchParams).lang);
  return {
    title: (words && translateWord(words, title)) || title, icons: d.icons, alternates: { canonical },
    openGraph: { title, url: canonical, type: 'website', siteName: d.name, locale: 'ja_JP', images: [siteUrl(canonicalBase(d.site), 'opengraph-image')] },
  };
}

interface Product {
  id: string;
  name: string;
  description: string;
  price: number;
  images: string[];
  stock: number | null;
  active: boolean;
  category: string;
  variantLabel?: string;
  variants?: Array<{ id: string; name: string; priceDelta: number; stock: number | null }>;
}

export default async function PublicShopPage({ params, searchParams }: Props) {
  const { payment, lang } = await searchParams;
  const d = await loadPublicSite((await params).slug);
  if (!d) notFound();
  // 画面と構造化データに出すサイト名は、親サイトを公開した時点の名前
  const { site, name: siteName } = d;

  const settings = (site.settings_json as Record<string, unknown>) || {};
  const allProducts = (settings.products as Product[]) || [];
  const products = allProducts.filter(p => p.active && (p.stock === null || p.stock > 0));

  // このホストでこのサイトを配信してよいか
  const host = (await headers()).get('host');
  if (!isHostForSite(site, host)) notFound();

  // 会社ホストのURLを作らない。JSON-LD にも決済の戻り先にも同じ値を使うので、
  // ここがずれると購入者が別ホストへ戻される。
  const shopUrl = siteUrl(canonicalBase(site), 'shop');
  // 訳したサイトから来た人には、ショップのページも、その言葉で（lib/site-words.ts）
  const { words, langs } = pageWords(site.settings_json, lang);

  // Product JSON-LD (ItemList + individual Product schemas)
  const productJsonLd = products.length > 0 ? jsonForScript({
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: `${siteName} — ショップ`,
    url: shopUrl,
    numberOfItems: products.length,
    itemListElement: products.map((p, i) => ({
      '@type': 'ListItem',
      position: i + 1,
      item: {
        '@type': 'Product',
        name: p.name,
        description: p.description || undefined,
        offers: {
          '@type': 'Offer',
          price: p.price,
          priceCurrency: 'JPY',
          availability: (p.stock === null || p.stock > 0)
            ? 'https://schema.org/InStock'
            : 'https://schema.org/OutOfStock',
          url: shopUrl,
        },
      },
    })),
  }) : null;

  return (
    <>
    {productJsonLd && (
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: productJsonLd }} />
    )}
    <SiteFrame look={publicLook(site.published_html)} siteName={siteName} home={`${canonicalBase(site)}${words ? `?lang=${words.lang}` : ''}`} note="オンラインショップ" paper
      foot={<span style={{ fontSize: 12, opacity: 0.7 }}>Powered by LARU HP · Stripe による安全な決済</span>}>
      <h1 style={{ position: 'absolute', width: 1, height: 1, overflow: 'hidden', clipPath: 'inset(50%)' }}>{siteName} — ショップ</h1>
      {/* Payment success banner */}
      {payment === 'success' && (
        <div role="status" style={{ background: '#f0fdf4', borderBottom: '1px solid #86efac', padding: '12px 24px', textAlign: 'center' }}>
          <p style={{ color: '#15803d', fontWeight: 700, fontSize: 14, margin: 0 }}>
            ✅ ご購入ありがとうございます！確認メールをお送りしました。
          </p>
        </div>
      )}

      {/* Body */}
      <main style={{ maxWidth: 960, margin: '0 auto', padding: '36px 20px' }}>
        {products.length === 0 ? (
          <div style={{ textAlign: 'center', padding: '80px 24px' }}>
            <div style={{ fontSize: 56, marginBottom: 16 }}>🛍️</div>
            <p style={{ fontSize: 16, fontWeight: 600 }}>現在販売中の商品はありません</p>
            <p style={{ color: '#64748b', fontSize: 14, marginTop: 8 }}>しばらくしてからもう一度お確かめください</p>
          </div>
        ) : (
          <>
            <p style={{ fontSize: 13, fontWeight: 700, color: '#64748b', marginBottom: 20 }}>
              {products.length}件の商品・サービス
            </p>
            <ShopClient products={products} siteId={site.id} shopUrl={shopUrl} />
          </>
        )}
      </main>
    </SiteFrame>
    <SiteExtras site={site} path="/shop" />
    {langs.length > 0 && <SiteWords words={words} langs={langs} />}
    </>
  );
}

export const revalidate = 300;
