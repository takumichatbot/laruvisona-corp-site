import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import BrandFonts from '@/components/BrandFonts';
import { HelpAsk, HelpShell, HelpTaskView, HelpText } from '@/components/help/parts';
import { HELP_SLUGS, HELP_URL, helpOpen, helpUrl } from '@/lib/help/live';
import { HELP_TOPICS, helpTopic, phoneNote, plainStep } from '@/lib/help/topics';
import { laruhpOgImage } from '@/lib/laruhp-seo';
import { jsonForScript } from '@/lib/safe-markup';

/* 使い方の 1 ページ（laruhp.com/help/<slug>）。中身は lib/help/topics.ts。2026-12-31 */
type Props = { params: Promise<{ slug: string }> };
export const generateStaticParams = () => HELP_SLUGS.map((slug) => ({ slug }));

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const t = helpTopic((await params).slug);
  if (!t || !helpOpen()) return {};
  const title = `${t.title}｜LARU HP の使い方`, url = helpUrl(t.slug), first = t.tasks[0], og = laruhpOgImage(t.title, 'LARU HP の使い方');
  const description = `${t.tasks.map((k) => k.title).join('・')}。${plainStep(first.steps[0].text, true)}`.slice(0, 150);
  return {
    title, description, alternates: { canonical: url }, robots: { index: true, follow: true },
    openGraph: { title, description, url, type: 'article', siteName: 'LARU HP', images: [og] }, twitter: { card: 'summary_large_image', title, description, images: [og.url] },
  };
}

export default async function HelpPage({ params }: Props) {
  const t = helpTopic((await params).slug);
  if (!t || !helpOpen()) notFound();
  const phone = phoneNote(t), at = HELP_TOPICS.indexOf(t), more = [...HELP_TOPICS.slice(at + 1), ...HELP_TOPICS.slice(0, at)].slice(0, 3);
  const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [['LARU HP', 'https://laruhp.com/'], ['使い方', HELP_URL], [t.title, helpUrl(t.slug)]].map(([name, item], i) => ({ '@type': 'ListItem', position: i + 1, name, item })) };
  return (
    <HelpShell>
      <BrandFonts />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(crumbs) }} />
      <div className="lv-experience hv-band hv-band-low">
        <div className="hv-band-in" style={{ maxWidth: 1080 }}>
          <nav className="hv-crumbs" aria-label="いまの場所"><Link href="https://laruhp.com/">LARU HP</Link><span><i aria-hidden="true">/</i><Link href={HELP_URL}>使い方</Link></span><span><i aria-hidden="true">/</i>{t.title}</span></nav>
          <h1>{t.title}</h1>
          <div className="hv-band-lead"><p>{t.sub}</p></div>
        </div>
      </div>
      <div className="gd-wrap hh-wrap">
        <div className="hh-page">
          <aside className="hh-side"><p>このページの内容</p><ul>{t.tasks.map((k) => <li key={k.id}><a href={`#${k.id}`}>{k.title}</a></li>)}</ul></aside>
          <div className="hh-main">
            {phone && <p className="hh-phone"><HelpText text={phone} /></p>}
            {t.tasks.length > 1 && <ul className="hh-jump" aria-label="このページの内容">{t.tasks.map((k) => <li key={k.id}><a href={`#${k.id}`}>{k.title}</a></li>)}</ul>}
            {t.tasks.map((k) => <HelpTaskView key={k.id} topic={t} task={k} />)}
            {t.links && <section className="hh-links"><h2>あわせて</h2><ul>{t.links.map((x) => <li key={x.href}><Link href={x.href}><b>{x.label}</b><span>{x.note}</span></Link></li>)}</ul></section>}
            <section className="hh-more"><h2>ほかの使い方</h2><ul>{more.map((x) => <li key={x.slug}><Link href={helpUrl(x.slug)}><b>{x.title}</b><span>{x.sub}</span></Link></li>)}</ul></section>
          </div>
        </div>
      </div>
      <HelpAsk />
    </HelpShell>
  );
}
