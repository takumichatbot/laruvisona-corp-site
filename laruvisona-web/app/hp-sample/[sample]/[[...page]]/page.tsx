import type { Metadata } from 'next';
import { headers } from 'next/headers';
import { notFound } from 'next/navigation';
import PostArticle from '@/components/PostArticle';
import PublishedSite from '@/components/PublishedSite';
import SiteFrame from '@/components/SiteFrame';
import SiteWords from '@/components/SiteWords';
import SampleExtras from '@/components/laruhp/SampleExtras';
import SampleReserve from '@/components/laruhp/SampleReserve';
import { isLaruHpHost, LARUHP_APP_ORIGIN } from '@/lib/laruhp-host';
import { phraseHtml } from '@/lib/phrase';
import { publicLook } from '@/lib/public-look';
import { stripDuplicateHeadMeta } from '@/lib/published-html';
import { SAMPLE_OF_INDUSTRY } from '@/lib/samples/paths';
import { SAMPLE_STUB_JS } from '@/lib/samples/stub';
import { sampleHtml, sampleIcon, sampleLook, sampleOf, samplePost, sampleView } from '@/lib/samples';
import { TRANSLATION_LOCALES } from '@/lib/translate-apply';

/*
  業種別の見本のサイト（laruhp.com/demo/<slug>/<page>）。proxy.ts がここへ渡す。2026-12-28
  出し方は、お客さまの公開ページ（app/hp/[slug]/page.tsx）と同じ部品。違うのは、中身がコードにあること・何も送らないこと（lib/samples/stub.ts）・
  「見本です」の札と、決まった答えを返すチャットの見本が付くこと。実在のお店ではないので、検索には出さない
*/
type Props = { params: Promise<{ sample: string; page?: string[] }>; searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

async function load({ params, searchParams }: Props) {
  const { sample: slug, page = [] } = await params;
  const query = await searchParams;
  const sample = sampleOf(slug);
  if (!sample || page.length > 2) return null;
  const host = ((await headers()).get('host') ?? '').split(':')[0];
  const base = isLaruHpHost(host) ? `/demo/${slug}` : `/hp-sample/${slug}`, look = sampleLook(sample, one(query.look));
  // 記事（/demo/<slug>/post/<記事>）は、お客さまのサイトの記事と同じ部品で出す（components/PostArticle.tsx）
  if (page.length === 2) { const post = page[0] === 'post' ? samplePost(sample, { id: page[1], base, look }) : null; return post ? { sample, post, view: null, reserve: false, base } : null; }
  // 予約の画面（/demo/<slug>/reserve）：お客さまのサイトの予約のページと同じ部品（app/hp/[slug]/reserve/page.tsx）
  const reserve = page[0] === 'reserve' && !!sample.booking;
  const view = sampleView(sample, { page: reserve ? '' : page[0] ?? '', base, lang: one(query.lang), look });
  return view ? { sample, view, post: null, reserve, base } : null;
}

export async function generateMetadata(props: Props): Promise<Metadata> {
  const d = await load(props);
  if (!d) return { title: 'ページが見つかりません', robots: { index: false } };
  const { view, post, sample, reserve } = d;
  const url = `https://laruhp.com/demo/${sample.slug}${post ? `/post/${(await props.params).page![1]}` : reserve ? '/reserve' : view.path}`;
  // リンクを貼ったときのカードでは、見本だと分かるように（実在のお店に見えないように）
  const card = `LARU HP の見本サイト：${sample.name}`, description = (post ?? view).description, title = post ? `${post.post.title} | ${sample.name}` : reserve ? `ご予約 | ${sample.name}` : view.title;
  const image = { url: `https://laruhp.com/studio/samples/${sample.slug}/og.jpg`, width: 1200, height: 630, alt: sample.name };
  return {
    title, description,
    robots: { index: false, follow: true },
    alternates: {
      canonical: view?.lang ? `${url}?lang=${view.lang}` : url,
      languages: Object.fromEntries([['ja', url], ...(view?.langs ?? []).map((l) => [TRANSLATION_LOCALES[l].hreflang, `${url}?lang=${l}`])]),
    },
    openGraph: { title: card, description, url, siteName: 'LARU HP', type: 'website', images: [image] },
    twitter: { card: 'summary_large_image', title: card, description, images: [image.url] },
    icons: { icon: [{ url: sampleIcon(sample), type: 'image/svg+xml' }] },
  };
}

export default async function SamplePage(props: Props) {
  const d = await load(props);
  if (!d) notFound();
  const { view, post, sample, reserve, base } = d;
  const design = (sample.settings as { design?: { accent?: string; onAccent?: string; bg?: string; ink?: string; line?: string } }).design ?? {};
  return (
    <>
      <script dangerouslySetInnerHTML={{ __html: SAMPLE_STUB_JS }} />
      {post ? <PostArticle {...post} /> : reserve ? <SiteFrame look={publicLook(sampleHtml(sample))} siteName={sample.name} home={base} paper><SampleReserve slug={sample.slug} booking={sample.booking!} /></SiteFrame> : <PublishedSite html={(view.lang ? (h: string) => h : phraseHtml)(stripDuplicateHeadMeta(view.html).replace(/<img\s/, '<img fetchpriority="high" loading="eager" '))} style={{ minHeight: '100vh' }} />}
      {view && view.langs.length > 0 && <SiteWords words={view.words} langs={view.langs} />}
      <SampleExtras name={view?.name ?? sample.name} note={sample.note} lang={view?.lang ?? null} chat={view?.chat ?? null}
        make={SAMPLE_OF_INDUSTRY[sample.industry] === sample.slug ? `${LARUHP_APP_ORIGIN}/laruHP/studio?industry=${sample.industry}&sample=${sample.slug}` : null}
        look={{ accent: design.accent ?? '#1f2937', onAccent: design.onAccent ?? '#ffffff', bg: design.bg ?? '#ffffff', ink: design.ink ?? '#111827', line: design.line ?? '#e5e7eb' }} />
    </>
  );
}
