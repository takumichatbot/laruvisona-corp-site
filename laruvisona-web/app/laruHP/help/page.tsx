import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import BrandFonts from '@/components/BrandFonts';
import HelpSearch from '@/components/help/HelpSearch';
import { HelpAsk, HelpIcon, HelpShell } from '@/components/help/parts';
import { HELP_URL, helpOpen, helpUrl } from '@/lib/help/live';
import { HELP_GROUPS, HELP_TOPICS } from '@/lib/help/topics';
import { laruhpOgImage } from '@/lib/laruhp-seo';
import { jsonForScript } from '@/lib/safe-markup';

/* 使い方の一覧（laruhp.com/help）。2026-12-31 */
const TITLE = 'LARU HP の使い方｜作る・直す・公開する・問い合わせに返信する', DESCRIPTION = 'ホームページの作り方、写真の替え方、公開のしかた、独自ドメイン、予約、問い合わせへの返信、解約まで。画面の写真を見ながら、順番に進められます。';
const OG = laruhpOgImage('LARU HP の使い方', '画面の写真を見ながら、順番に');
export const metadata: Metadata = {
  title: TITLE, description: DESCRIPTION, alternates: { canonical: HELP_URL }, robots: { index: true, follow: true },
  openGraph: { title: TITLE, description: DESCRIPTION, url: HELP_URL, type: 'website', siteName: 'LARU HP', images: [OG] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [OG.url] },
};
const QUICK = [['写真を替える', 'edit#photo'], ['直した内容をサイトに出す', 'publish#again'], ['独自ドメイン', 'domain#connect'], ['返信する', 'contacts#reply'], ['解約する', 'plan#cancel']].map(([word, to]) => [word, helpUrl(to)] as const);
const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'LARU HP', item: 'https://laruhp.com/' }, { '@type': 'ListItem', position: 2, name: '使い方', item: HELP_URL }] };

export default function HelpTop() {
  if (!helpOpen()) notFound();
  return (
    <HelpShell>
      <BrandFonts />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(crumbs) }} />
      <div className="gd-wrap">
        <div className="hh-hero">
          <h1>LARU HP の使い方</h1>
          <p>やりたいことを入れると、手順が出ます。</p>
          <HelpSearch quick={QUICK} />
        </div>
        <div className="hh-groups">
          {HELP_GROUPS.map((g) => (
            <section key={g.id} className="hh-group" aria-labelledby={`hh-g-${g.id}`}>
              <h2 id={`hh-g-${g.id}`}>{g.title}</h2>
              <ul>
                {HELP_TOPICS.filter((t) => t.group === g.id).map((t) => (
                  <li key={t.slug}><Link className="hh-card" href={helpUrl(t.slug)}><i><HelpIcon name={t.icon} /></i><div><b>{t.title}</b><span>{t.sub}</span></div></Link></li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </div>
      <HelpAsk />
    </HelpShell>
  );
}
