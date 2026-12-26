import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { isHostForSite, canonicalBase } from "@/lib/public-site-url";
import { loadPublicSite } from "@/lib/public-site";
import { publicLook } from "@/lib/public-look";
import PublicBooking from "@/components/scheduling/PublicBooking";
import SiteFrame from "@/components/SiteFrame";
export const dynamic = "force-dynamic";
type Props = { params: Promise<{ slug: string }> };
/** 名前・色・書体は、サイトを公開した時点のもの（lib/public-site.ts） */
export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const d = await loadPublicSite((await params).slug);
  return {
    title: d ? `ご予約 | ${d.name}` : "ご予約",
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}
export default async function ReservePage({ params }: Props) {
  const d = await loadPublicSite((await params).slug);
  if (!d || !isHostForSite(d.site, (await headers()).get("host"))) notFound();
  return (
    <SiteFrame look={publicLook(d.site.published_html)} siteName={d.name} home={canonicalBase(d.site)} paper>
      <PublicBooking siteId={d.site.id} />
    </SiteFrame>
  );
}
