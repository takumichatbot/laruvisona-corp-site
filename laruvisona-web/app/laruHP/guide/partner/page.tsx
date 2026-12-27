import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowUpRight } from 'lucide-react';
import BrandFonts from '@/components/BrandFonts';
import { GuideFaq, guideFaqLd, GuideShell, signupTo, type GuideQa } from '@/components/laruhp/GuideParts';
import { laruhpOgImage } from '@/lib/laruhp-seo';
import { refLive } from '@/lib/referral/open';
import { REF, REF_SCOPE, yenIn } from '@/lib/referral/rules';
import { REF_TERMS } from '@/lib/referral/terms';
import { refWords } from '@/lib/referral/words';
import { jsonForScript } from '@/lib/safe-markup';
import Months from './Months';
import './partner-guide.css';

/*
  LARU の紹介プログラムの案内（laruhp.com/partner）。2026-12-28
  公開するまで（lib/referral/rules.ts の REF_LIVE）は 404。数字は rules.ts・laruhp-facts.ts から。
  書かないこと：「稼げる」・平均の報酬・参加している人の数や声
*/
const TITLE = 'LARU の紹介プログラム - LARU HP', DESCRIPTION = `紹介リンクから来たお客さまが LARU の有料プランを契約すると、支払った料金の ${REF.rate}% を ${REF.months} か月お支払いします。参加は無料。LARU を契約していない方も参加できます。`;
const URL_ = 'https://laruhp.com/partner', TERMS_URL = 'https://laruhp.com/partner/terms', OG = laruhpOgImage('LARU の紹介プログラム', `料金の ${REF.rate}% を ${REF.months} か月`), JOIN = signupTo('/laruHP/partner');
export const metadata: Metadata = {
  title: TITLE, description: DESCRIPTION, alternates: { canonical: URL_ }, robots: { index: true, follow: true },
  openGraph: { title: TITLE, description: DESCRIPTION, url: URL_, type: 'website', siteName: 'LARU HP', images: [OG] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [OG] },
};
const STEPS: ReadonlyArray<[string, string]> = [
  ['参加する', 'LARU アカウントに登録して、お名前と、紹介する場所（ブログや SNS）を入れます。その場で、あなたのリンクができます。'],
  ['リンクを貼る', 'ブログの記事、SNS の投稿、知り合いへのメッセージに。使える文と画像も、画面に用意してあります。'],
  ['お客さまが登録する', `リンクを押してから ${REF.days} 日のうちに登録すれば、あなたの紹介です。そのあと有料プランを契約すると、報酬が付きます。`],
  ['口座に届く', `毎月の末にしめて、翌月の末までに振り込みます。合計が ${yenIn(REF.min)}に届かない月は、次の月へ繰り越します。`],
];
const section = (id: string) => REF_TERMS.find((x) => x.id === id)?.items ?? [];
const FAQ: readonly GuideQa[] = [
  { q: 'LARU を契約していなくても、参加できますか？', text: '参加できます。LARU アカウント（無料）があれば十分です。使ったことが無いまま紹介するときは、見本や無料の範囲で、一度触ってからにしてください。' },
  { q: 'どの契約が、報酬の対象ですか？', text: `${REF_SCOPE}です。番号の用意代のような 1 回だけの料金と、制作や開発の代金は、対象になりません。` },
  { q: '自分のお店や、自分の会社は紹介できますか？', text: '自分や、自分の会社の契約には、報酬は付きません。' },
  { q: '紹介した人の名前は、見えますか？', text: '見えません。画面に出るのは、押された数・登録の数・契約中の数と、報酬の額だけです。' },
  { q: 'アプリだけで登録した人は、数えられますか？', text: '数えられません。リンクを押して、ブラウザで登録してもらってください。そのあとの契約は、Web でもアプリでも数えます。' },
  { q: '紹介した人が、さらに人を紹介したら？', text: '紹介した方を紹介したことへの報酬は、ありません。' },
].map((x) => ({ ...x, a: x.text }));

export default function PartnerGuide() {
  if (!refLive()) notFound();
  const word = refWords('https://laruhp.com/r/hanako-blog')[0];
  return (
    <>
      <BrandFonts />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(guideFaqLd(FAQ)) }} />
      <GuideShell nav={[['https://laruhp.com/', 'LARU HP'], ['https://laruhp.com/demo', '見本'], [TERMS_URL, '参加の決まり']]} cta={{ href: JOIN, name: '参加する' }}>
        <section className="pn-hero gd-wrap">
          <div>
            <p className="pn-kicker">LARU の紹介プログラム</p>
            <h1>いいと思ったら、<em>紹介してください。</em></h1>
            <p className="pn-lead">あなたのリンクから来たお客さまが、LARU の有料プランを契約すると、支払った料金の {REF.rate}% を、{REF.months} か月お支払いします。</p>
            <div className="gd-actions"><Link className="gd-button" href={JOIN}>無料で参加する<ArrowUpRight size={18} aria-hidden="true" /></Link><Link className="gd-link" href={TERMS_URL}>参加の決まりを読む<ArrowUpRight size={15} aria-hidden="true" /></Link></div>
            <p className="pn-fee">LARU を契約していない方も、参加できます。</p>
          </div>
          <Months />
        </section>

        <section className="pn-sec gd-wrap" aria-labelledby="pn-steps">
          <h2 id="pn-steps">参加してから、<br className="gd-only-sp" /><em>口座に届くまで。</em></h2>
          <ol className="pn-steps">{STEPS.map(([t, d], i) => <li key={t}><i aria-hidden="true">{i + 1}</i><h3>{t}</h3><p>{d}</p></li>)}</ol>
        </section>

        <section className="pn-sec pn-ready gd-wrap" aria-labelledby="pn-ready">
          <div><h2 id="pn-ready">文と画像は、<br /><em>用意してあります。</em></h2><p>どれも、はじめから「PR」の文字が入っています。使ってみた感想を、ひとこと足して使ってください。</p>
            <blockquote><small>{word.where}</small>{word.text}</blockquote></div>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/partner/laru-hp-1080x1080.png" width={1080} height={1080} alt="紹介に使える画像（LARU HP・PR の文字入り）" loading="lazy" />
        </section>

        <section className="pn-sec gd-wrap" aria-labelledby="pn-please">
          <h2 id="pn-please">読む人に、<em>正直に。</em></h2>
          <div className="pn-two">
            <div><h3>お願いしたいこと</h3><ul>{section('please').map((t) => <li key={t}>{t}</li>)}</ul></div>
            <div><h3>してはいけないこと</h3><ul>{section('never').slice(0, 6).map((t) => <li key={t}>{t}</li>)}</ul></div>
          </div>
          <Link className="gd-link" href={TERMS_URL}>参加の決まりを、全部読む<ArrowUpRight size={15} aria-hidden="true" /></Link>
        </section>

        <GuideFaq title={<>よく聞かれること</>} items={FAQ} />

        <section className="gd-final">
          <h2>まず、自分で触ってから。</h2>
          <Link className="gd-button gd-button-light" href={JOIN}>無料で参加する<ArrowUpRight size={18} aria-hidden="true" /></Link>
          <p>18 歳以上の方が参加できます。収入を約束するものではありません。</p>
        </section>
      </GuideShell>
    </>
  );
}
