import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import BrandFonts from '@/components/BrandFonts';
import { GuideShell } from '@/components/laruhp/GuideParts';
import { refLive } from '@/lib/referral/open';
import { REF } from '@/lib/referral/rules';
import { REF_TERMS } from '@/lib/referral/terms';
import '../partner-guide.css';

/* LARU の紹介プログラム：参加の決まり（laruhp.com/partner/terms）。文は lib/referral/terms.ts。2026-12-28 */
const URL_ = 'https://laruhp.com/partner/terms', [Y, M] = REF.terms.split('-').map(Number);
export const metadata: Metadata = { title: '参加の決まり｜LARU の紹介プログラム - LARU HP', description: 'LARU の紹介プログラムの、報酬・お支払い・してはいけないことの決まりです。', alternates: { canonical: URL_ }, robots: { index: true, follow: true } };

export default function PartnerTerms() {
  if (!refLive()) notFound();
  return (
    <>
      <BrandFonts />
      <GuideShell>
        <div className="lv-experience hv-band hv-band-low">
          <div className="hv-band-in" style={{ maxWidth: 1160 }}>
            <h1>LARU の紹介プログラム<br /><em>参加の決まり</em></h1>
            <div className="hv-band-lead"><p>{Y} 年 {M} 月の版</p></div>
          </div>
        </div>
        <div className="pn-doc gd-wrap">
          <nav aria-label="決まりの目次"><ol>{REF_TERMS.map((x) => <li key={x.id}><a href={`#${x.id}`}>{x.title}</a></li>)}</ol></nav>
          <article>
            {REF_TERMS.map((x, i) => (
              <section key={x.id} id={x.id}><h2><span>{i + 1}</span>{x.title}</h2>
                {x.lead && <p>{x.lead}</p>}{x.items && <ul>{x.items.map((t) => <li key={t}>{t}</li>)}</ul>}{x.tail && <p>{x.id === 'privacy' ? <>くわしくは、<Link href="https://laruhp.com/privacy">プライバシーポリシー</Link>をご覧ください。</> : x.tail}</p>}
              </section>))}
          </article>
        </div>
      </GuideShell>
    </>
  );
}
