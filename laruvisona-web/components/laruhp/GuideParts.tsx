import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import PublicFooter from './PublicFooter';
import { LARUHP_APP_ORIGIN } from '@/lib/laruhp-host';
import './guide.css';

/*
  案内のページ（laruhp.com/affiliate・/partner）の、上の帯・締めの帯・下の一覧。2026-12-28
  見た目は、見本の一覧（/demo）と同じ（色・字・ボタン）
*/
export const appUrl = (path: string) => `${LARUHP_APP_ORIGIN}${path}`;
/** 登録してから、その画面へ（もう登録している人は、登録の画面からログインへ行ける） */
export const signupTo = (path: string) => appUrl(`/laruHP/auth/signup?redirectTo=${encodeURIComponent(path)}`);

export function GuideShell({ nav, cta, children }: { nav: ReadonlyArray<readonly [href: string, name: string]>; cta: { href: string; name: string }; children: React.ReactNode }) {
  return (
    <div className="gd">
      <header className="gd-header">
        <Link className="gd-wordmark" href="https://laruhp.com/" aria-label="LARU HP ホーム">LARU<span>HP</span><i aria-hidden="true" /></Link>
        <nav aria-label="ページの案内">{nav.map(([href, name]) => <Link key={href} href={href}>{name}</Link>)}</nav>
        <Link className="gd-button gd-button-small" href={cta.href}>{cta.name}<ArrowUpRight size={15} aria-hidden="true" /></Link>
      </header>
      <main>{children}</main>
      <PublicFooter />
    </div>
  );
}

/** よくある質問。答えは、文か、リンクの入った文 */
export type GuideQa = { q: string; a: React.ReactNode; /** 構造化データに入れる文（リンクの無い形） */ text: string };
export const GuideFaq = ({ title, items }: { title: React.ReactNode; items: readonly GuideQa[] }) => (
  <section className="gd-faq gd-wrap" aria-labelledby="gd-faq">
    <h2 id="gd-faq">{title}</h2>
    <div>{items.map((x) => <details key={x.q}><summary>{x.q}</summary><div className="gd-answer">{x.a}</div></details>)}</div>
  </section>
);
export const guideFaqLd = (items: readonly GuideQa[]) => ({ '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: items.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.text } })) });
