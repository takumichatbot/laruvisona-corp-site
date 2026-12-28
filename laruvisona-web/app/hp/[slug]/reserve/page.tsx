import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isHostForSite, canonicalBase } from "@/lib/public-site-url";
import { loadPublicSite } from "@/lib/public-site";
import { publicLook } from "@/lib/public-look";
import PublicBooking from "@/components/scheduling/PublicBooking";
import SiteFrame from "@/components/SiteFrame";
import SiteWords from "@/components/SiteWords";
import { pageWords, translateWord } from "@/lib/site-words";
import { trackingFor } from "@/lib/analytics-contract";
export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }>; searchParams: Promise<{ lang?: string | string[] }> };
/** 名前・色・書体は、サイトを公開した時点のもの（lib/public-site.ts） */
export async function generateMetadata({ params, searchParams }: Props): Promise<Metadata> {
  const d = await loadPublicSite((await params).slug);
  const title = d ? `ご予約 | ${d.name}` : "ご予約";
  const { words } = pageWords(d?.site.settings_json, (await searchParams).lang);
  return {
    title: (words && translateWord(words, title)) || title,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}
export default async function ReservePage({ params, searchParams }: Props) {
  const d = await loadPublicSite((await params).slug);
  if (!d || !isHostForSite(d.site, (await headers()).get("host"))) notFound();
  // 訳したサイトから来た人には、予約のページも、その言葉で（lib/site-words.ts）
  const { words, langs } = pageWords(d.site.settings_json, (await searchParams).lang);
  // 訪問と、このページが開かれた数（お店の計測とチャットは、ここには置かない：予約の控えの鍵が URL に入ることがあるため。ここで送るのは、決まった道の名前だけ）
  const tracking = trackingFor(d.site.slug, "/reserve");
  return (
    <SiteFrame look={publicLook(d.site.published_html)} siteName={d.name} home={`${canonicalBase(d.site)}${words ? `?lang=${words.lang}` : ""}`} paper>
      <PublicBooking siteId={d.site.id} />
      {langs.length > 0 && <SiteWords words={words} langs={langs} keep />}
      {tracking && <script dangerouslySetInnerHTML={{ __html: tracking }} />}
    </SiteFrame>
  );
}
