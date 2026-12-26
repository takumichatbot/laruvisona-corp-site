/*
  お客さまのサイトの、ブラウザのタブ・ホーム画面・Google の検索結果に出る小さなアイコン。2026-12-27
  前は、独自ドメインのサイトにも LaruVisona のアイコンが出ていた。
  ・「SEO設定」でアイコンの画像を選んであれば、それを正方形に切って出す。無ければ、店名の最初の文字を、サイトの色の上に描く
  ・中身は app/hp/[slug]/site-icon.png。名前と色と画像が変わると、URL の後ろ（?v=）が変わり、前のアイコンが残らない
*/
import { createHash } from 'node:crypto';
import type { Metadata } from 'next';
import { siteLink, type PublicSite } from './public-site-url';
import { publicLook } from './public-look';
import { httpUrl } from './published-head';

/** 店名の最初の文字（会社の種類・かっこは飛ばす。英字は大文字） */
export function siteInitial(name: string | null | undefined): string {
  const bare = String(name ?? '').normalize('NFKC').replace(/^\s*(?:(?:株式|有限|合同|合資|合名)会社|(?:一般|公益)(?:社団|財団)法人|(?:医療|学校|宗教|社会福祉|特定非営利活動|NPO|税理士|弁護士|行政書士)法人|\((?:株|有|同|社|医)\))\s*/, '');
  return (/[\p{L}\p{N}]/u.exec(bare)?.[0] ?? 'H').toUpperCase();
}

export type IconFacts = { initial: string; bg: string; fg: string; image: string };
export function iconFacts(o: { siteName: string; publishedHtml: string | null | undefined; businessInfo?: Record<string, unknown> | null }): IconFacts {
  const look = publicLook(o.publishedHtml);
  return { initial: siteInitial(o.siteName), bg: look.accent, fg: look.onAccent, image: httpUrl(o.businessInfo?.icon) };
}
export const iconVersion = (f: IconFacts): string => createHash('sha256').update(JSON.stringify(f)).digest('hex').slice(0, 10);

/** アイコンの住所（正規の URL の下） */
export const iconUrl = (site: PublicSite, f: IconFacts): string => `${siteLink(site, 'site-icon.png')}?v=${iconVersion(f)}`;
/** 公開ページの metadata.icons（正規の URL の住所で出す：独自ドメインでは、そのドメインの下） */
export function siteIcons(site: PublicSite, f: IconFacts): Metadata['icons'] {
  const url = iconUrl(site, f);
  return { icon: [{ url, sizes: '192x192', type: 'image/png' }], apple: [{ url: `${url}&s=1`, sizes: '192x192', type: 'image/png' }] };
}
