import type { Metadata } from 'next';
import Link from 'next/link';
import Image from 'next/image';
import BrandFonts from '@/components/BrandFonts';
import Phrase from '@/components/Phrase';
import CreationLab from '@/components/lp/CreationLab';
import HpHero from '@/components/lp/HpHero';
import HpSteps from '@/components/lp/HpSteps';
import HpShell from '@/components/lp/HpParts';
import { Arrow } from '@/components/lp/Arrow';
import PublicHeader, { HpLogo } from '@/components/laruhp/PublicHeader';
import SampleStrip from '@/components/lp/SampleStrip';
import { COMPANY_PHONE } from '@/lib/company-contact';
import { jsonForScript } from '@/lib/safe-markup';
import { PLANS, TERMS, PRIMARY_CTA, INDUSTRIES, FAQ as FACT_FAQ, AFTER_LAUNCH, SUITE_LINKS } from '@/lib/laruhp-facts';
import { ARTICLES } from './articles/articles-data';
import './landing.css';
import { beforeTax, priceText, shownWord, shownYen } from '@/lib/consumption-tax';
import { SETS_LIVE } from '@/lib/set-plans';

export const metadata: Metadata = {
  robots: { index: true, follow: true },
  alternates: { canonical: 'https://laruhp.com/' },
  // 検索結果で何のサービスかが読めるよう、ブランドの一文の前に「ホームページ作成」を置く（2026-10-06）。一文そのものは変えない
  title: 'ホームページ作成 LARU HP｜その仕事に、ふさわしいホームページを。',
  description:
    `写真と言葉から、お店や会社にふさわしいホームページへ。実際の完成像を見ながら構成・書体・写真・動きを選んで作る、LARU HP。${INDUSTRIES.length}業種の見本つき。HP単体は月額${priceText(PLANS[0].monthly)}から、${TERMS.firstMonthFree}。`,
  openGraph: {
    siteName: 'LARU HP',
    type: 'website',
    title: 'LARU HP｜その仕事に、ふさわしいホームページを。',
    description:
      '写真と言葉を選んで、完成を見ながら整える。お店にも、会社にも。',
    url: 'https://laruhp.com/',
    images: [{ url: 'https://laruhp.com/opengraph-image', width: 1200, height: 630 }],
  },
  twitter: {
    title: 'LARU HP｜その仕事に、ふさわしいホームページを。',
    description: '写真と言葉から、あなたの仕事が伝わるサイトへ。',
  },
};
const HOW_FAQ = [
  {
    q: '初めてでも作れますか？',
    a: '店名と業種、サイトで叶えたいことを入れるところから始めます。写真や文章は完成イメージを見ながら編集できます。HTMLやCSSの知識は必要ありません。',
  },
  {
    q: 'あとから、写真や文章を変えられますか？',
    a: '制作スタジオで編集し、保存して公開し直せます。変更を取り消したり、残した案と見比べたりしながら整えられます。',
  },
  {
    q: 'スマホだけでも編集できますか？',
    a: 'スマホ用の制作画面で、節の選択、写真の差し替え、文章や配色の編集、保存・公開を行えます。完成像と編集欄を切り替えて使います。',
  },
];
const features = [
  {
    title: '写真が主役になる。',
    body: '写真を入れて、いちばん見せたい位置へ。スマホとパソコン、それぞれの切り抜きまで整えられます。',
  },
  {
    title: '迷える。だから、試せる。',
    body: '色も書体も、思い切って。変更を取り消したり、残した案と並べて選んだりできます。',
  },
  {
    title: 'スマホでも、手の中で。',
    body: '写真を変える。お知らせを直す。出先でも完成像を確かめて、そのまま保存・公開できます。',
  },
];

/** 上の帯：このページの中の段へ */
const MENU = [['#samples', '作れるサイト'], ['#experience', '作り心地'], ['#price', '料金'], ['#faq', 'よくある質問']] as const;
const COMPARE = [['jimdo', 'Jimdo'], ['wix', 'Wix'], ['canva', 'Canva'], ['studio', 'STUDIO']] as const;
/** 「公開してからも」の 3 つ。機能の説明と、契約や別払いの断り */
const AFTER = [
  { title: '予約・問い合わせ', body: '希望受付のフォームと、営業時間・担当者・設備の空きを合わせた予約を用意できます。', note: '事前決済は実取引の確認後に順次提供します', link: null },
  { title: 'あなたのアドレスで', body: 'サーバーとSSLは月額に含まれます。独自ドメインの接続にも対応しています。', note: '取得・更新費は登録事業者への別払いです', link: ['https://laruhp.com/domains', '取得から接続までを見る'] },
  { title: '見つけてもらう準備', body: '検索結果の説明文やサイトマップを用意。必要に応じて、AIチャットやブログも組み合わせられます。', note: 'AIチャット・ブログは対応プランで利用できます', link: null },
] as const;

export default async function LaruHPLandingPage({ searchParams }: {
  searchParams?: Promise<Record<string, string | string[] | undefined>>;
}) {
  /* どこから来た人なのかを、制作スタジオまで引き継ぐ（?ref=larubot など）。
     引き継がないと、案内ページで途切れて「どの入口が効いたか」が分からない。
     使うのは短い英数字だけ。任意の文字列をURLに混ぜない。 */
  const query = (await searchParams) ?? {};
  const rawRef = Array.isArray(query.ref) ? query.ref[0] : query.ref;
  const ref = typeof rawRef === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(rawRef) ? rawRef : '';
  const studio = `https://laruvisona.jp/laruHP/studio${ref ? `?ref=${ref}` : ''}`;
  const signup = `https://laruvisona.jp${PRIMARY_CTA.href}${ref ? `?ref=${ref}` : ''}`;

  return (
    <HpShell>
      <BrandFonts />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript([
        {
          '@context': 'https://schema.org', '@type': 'WebSite',
          name: 'LARU HP', alternateName: 'LARUHP', url: 'https://laruhp.com/',
        },
        // 画面に出しているFAQを、検索側にも同じ内容で伝える。
        // 画面とズレると意味がないので、同じ配列から作る。
        {
          '@context': 'https://schema.org', '@type': 'FAQPage',
          mainEntity: [...HOW_FAQ, ...FACT_FAQ.slice(0, 3)].map(f => ({
            '@type': 'Question', name: f.q,
            acceptedAnswer: { '@type': 'Answer', text: f.a },
          })),
        },
      ]) }} />
      <a className="lv-skip" href="#lp-main">
        本文へ移動
      </a>
      <PublicHeader menu={MENU} shown={3} start={studio} />
      <main id="lp-main">
        <HpHero>
          <p className="lv-eyebrow">
            <span />
            お店にも、会社にも。自分でつくるホームページ。
          </p>
          <h1>
            その仕事に、
            <br />
            <span>
              ふさわしい
              <br />
              ホームページを。
            </span>
          </h1>
          <p className="lv-hero-description">
            写真を選ぶ。言葉を整える。
            <br />
            あなたの仕事が伝わるサイトを、ここで。
          </p>
          <div className="lv-hero-actions">
            <Link href={studio} className="lv-button">
              完成を見ながら、つくる
              <Arrow diagonal />
            </Link>
            <a href="#experience" className="lv-hero-secondary">
              まずは、触ってみる<span>↓</span>
            </a>
          </div>
          <p className="hv-price-hint">
            月額 <b>{shownYen(PLANS[0].monthly)}</b> 円〜（{shownWord()}）
            <span>{beforeTax(PLANS[0].monthly) && `${beforeTax(PLANS[0].monthly)}・`}初月無料・最低利用期間{TERMS.minimumMonths}ヶ月</span>
          </p>
        </HpHero>

        <section className="lv-products lv-solid" aria-labelledby="hv-make-title">
          <div className="lv-section-top"><span className="lv-index">01 — つくることを、もっと自由に。</span></div>
          <div className="lv-section-heading">
            <h2 id="hv-make-title">
              写真も、言葉も、
              <br />
              <span>あなたの仕事の顔になる。</span>
            </h2>
            <p>
              色だけでなく、構成から選べます。
              <br />
              写真を大きく。説明を丁寧に。内容を選びやすく。
              <br />
              LARU HPは、完成を眺めながら
              <br className="hv-pc" />
              手を動かせる制作スタジオです。
            </p>
          </div>
          <HpSteps studio={studio} />
        </section>

        <section id="samples" className="lv-concepts lv-solid hv-samples" aria-labelledby="hv-samples-title">
          <div className="lv-section-top"><span className="lv-index">02 — 仕事に合わせた設計から。</span></div>
          <div className="lv-section-heading">
            <h2 id="hv-samples-title">
              業種ごとの伝え方を、
              <br />
              <span>具体的に見る。</span>
            </h2>
            <p>
              載せる内容、公開前に確かめること、
              <br className="hv-pc" />
              相談や予約へのつなぎ方を
              <br className="hv-pc" />
              業種別に整理しました。
            </p>
          </div>
          <SampleStrip />
          <nav className="hv-trades" aria-label="業種別ホームページ作成">
            {INDUSTRIES.map(industry => <Link key={industry.id} href={`https://laruhp.com/${industry.id}`}>{industry.name}<Arrow /></Link>)}
            <Link href="https://laruhp.com/demo">業種別の見本を見る<Arrow /></Link>
          </nav>
        </section>

        <section id="experience" className="lv-solid hv-try" aria-labelledby="hv-try-title">
          <div className="lv-section-top"><span className="lv-index">03 — まずは、触れてみて。</span></div>
          <div className="hv-try-body">
            <div className="hv-try-copy">
              <h2 id="hv-try-title">
                ひとつ選ぶ。
                <br />
                <span>空気が、変わる。</span>
              </h2>
              <p>
                書体、色、余白。
                <br />
                写真と言葉を、あなたの事業へ。
                <br />
                ここでつくった一案から、制作を続けられます。
              </p>
              <p className="hv-try-note">
                業種を選んで、写真と言葉を変える。
                <br />
                同じ内容のまま、制作スタジオへ。
              </p>
              <a href="#studio" className="lv-text-link">
                制作スタジオも見てみる
                <Arrow />
              </a>
            </div>
            <CreationLab />
          </div>
        </section>

        <section id="studio" className="lv-products lv-solid hv-studio" aria-labelledby="hv-studio-title">
          <div className="lv-section-top"><span className="lv-index">04 — 思いどおりに、近づける。</span></div>
          <div className="lv-section-heading">
            <h2 id="hv-studio-title">
              完成を見ながら。
              <br />
              <span>直したい、その場所から。</span>
            </h2>
            <p>
              写真を押したら、写真の編集へ。
              <br />
              文章を押したら、言葉の編集へ。
              <br />
              操作のたびに、あなたのサイトになっていく。
            </p>
          </div>
          <figure className="hv-screen">
            <Image
              src="/lp/studio-2701.webp"
              width={1920}
              height={1248}
              alt="完成像と設定を並べて編集する、LARU HPの制作スタジオ"
              sizes="(max-width: 760px) 94vw, 1240px"
            />
          </figure>
          <ul className="hv-rows">
            {features.map(({ title, body }) => (
              <li key={title}>
                <h3>{title}</h3>
                <p>{body}</p>
              </li>
            ))}
          </ul>
          <Link className="lv-text-link" href={studio}>
            あなたのお店で試してみる
            <Arrow />
          </Link>
        </section>

        <section className="lv-users lv-solid hv-after" aria-labelledby="hv-after-title">
          <div className="lv-section-top"><span className="lv-index">05 — 公開してからも、育てていく。</span></div>
          <div className="lv-section-heading">
            <h2 id="hv-after-title">
              きれいで終わらない。
              <br />
              <span>お店の、頼れる入口に。</span>
            </h2>
            <p>
              知ってもらう。相談してもらう。足を運んでもらう。
              <br />
              その先の行動につながる機能も、一緒に。
            </p>
          </div>
          <ul className="hv-after-list">
            {AFTER.map((a) => (
              <li key={a.title}>
                <h3>{a.title}</h3>
                <p>{a.body}</p>
                <span>{a.note}</span>
                {a.link && <Link className="lv-text-link" href={a.link[0]}>{a.link[1]}<Arrow /></Link>}
              </li>
            ))}
          </ul>

          {/* 公開後の問い合わせ・相談の続き・電話と、プランとの関係（lib/laruhp-facts.ts AFTER_LAUNCH）。
              製品の詳しい案内は LARUbot 側の正本へ。ここでは「どれが、どの契約で付くか」だけを並べる */}
          <div className="hv-reach" aria-labelledby="hv-reach-title">
            <div className="hv-reach-head">
              <h3 id="hv-reach-title">問い合わせも、<br />その先の相談も、電話も。</h3>
              <p>
                サイトで聞かれたこと、あとから続く相談、かかってきた電話。
                <br className="hv-pc" />
                それぞれを受ける仕組みと、プランとの関係です。
              </p>
            </div>
            <ol>
              {AFTER_LAUNCH.map((s) => (
                <li key={s.id}>
                  <div>
                    <p className="hv-reach-ask">{s.ask}</p>
                    <h4>{s.product}</h4>
                  </div>
                  <div>
                    <p>{s.body}</p>
                    {s.note && <p className="hv-reach-note">{s.note}</p>}
                  </div>
                  <div className="hv-reach-plan">
                    <span className="lv-pill">{s.kind === 'included' ? 'Bot付きのプランに含む' : '別契約'}</span>
                    <span>{s.plan}</span>
                    {s.id === 'call' && (
                      <a className="lv-text-link" href={SUITE_LINKS.call} target="_blank" rel="noopener noreferrer">
                        LARU CALL を詳しく見る
                        <Arrow />
                      </a>
                    )}
                    {s.id === 'os' && SUITE_LINKS.os && (
                      <a className="lv-text-link" href={SUITE_LINKS.os} target="_blank" rel="noopener noreferrer">
                        LARU OS を詳しく見る
                        <Arrow />
                      </a>
                    )}
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section id="price" className="lv-products lv-solid hv-price" aria-labelledby="hv-price-title">
          <div className="lv-section-top"><span className="lv-index">06 — 必要なものから、はじめよう。</span></div>
          <div className="lv-section-heading">
            <h2 id="hv-price-title">
              あなたに合った
              <br />
              <span>ひとつのプランを。</span>
            </h2>
            <p>
              {TERMS.firstMonthFree}。<br />
              {TERMS.taxNote}。
            </p>
          </div>
          <div className="hv-plans">
            {PLANS.filter((p) => p.landing).map((p) => (
              <article key={p.id} className="hv-plan" data-pick={p.highlight || undefined}>
                <h3>{p.name}{p.badge && <span>{p.badge}</span>}</h3>
                <p className="hv-plan-lead">{p.lead}</p>
                <p className="hv-plan-price">
                  <strong>{shownYen(p.monthly)}</strong>
                  <span>円 / 月（{shownWord()}）</span>
                </p>
                <p className="hv-plan-annual">
                  {beforeTax(p.monthly) && <span>{beforeTax(p.monthly)}</span>}
                  年払いなら月 {priceText(p.annualPerMonth)}換算
                </p>
                <Link className="lv-button" href={signup}>
                  {PRIMARY_CTA.label}
                  <Arrow diagonal />
                </Link>
                <ul>
                  {p.includes.map((f) => <li key={f}>{f}</li>)}
                </ul>
              </article>
            ))}
          </div>
          <div className="hv-contract">
            <p>
              {TERMS.cancelNote}。{TERMS.cancel}。
              <br />
              {TERMS.annualNote}。{TERMS.domainNote}。{TERMS.payment}。
            </p>
            <div>
              <Link className="lv-text-link" href="https://laruhp.com/simulator">
                やりたいことから、うちの場合を見積る
                <Arrow />
              </Link>
              <Link className="lv-text-link" href="https://laruhp.com/plans">
                プランの詳しい内容を見る
                <Arrow />
              </Link>
              {SETS_LIVE && (
                <Link className="lv-text-link" href="https://laruvisona.jp/sets">
                  電話の受付や記事も、まとめて使う（法人向けセット）
                  <Arrow />
                </Link>
              )}
            </div>
          </div>
        </section>

        <section id="faq" className="lv-services lv-solid hv-faq" aria-labelledby="hv-faq-title">
          <div className="lv-section-top"><span className="lv-index">07 — 気になることを、先に。</span></div>
          <div className="hv-faq-body">
            <div>
              <h2 id="hv-faq-title">よくある質問</h2>
              <p>迷ったら、お気軽に。</p>
              <Link href="https://laruhp.com/faq" className="lv-text-link">
                質問と答えを全部見る
                <Arrow />
              </Link>
              <Link href="https://laruhp.com/contact" className="lv-text-link">
                相談する
                <Arrow />
              </Link>
            </div>
            <div className="lv-service-list">
              {[...HOW_FAQ, ...FACT_FAQ.slice(0, 3)].map((f) => (
                <details key={f.q} className="lv-service">
                  <summary>
                    <h3>{f.q}</h3>
                    <span className="lv-service-plus" aria-hidden="true">+</span>
                  </summary>
                  <div className="lv-service-body"><p>{f.a}</p></div>
                </details>
              ))}
            </div>
          </div>
          {/* 比較のページと、作成ガイドへの入口 */}
          <div className="hv-more">
            <div>
              <h3>ほかの道具と迷っているなら。</h3>
              <ul>
                {COMPARE.map(([slug, name]) => <li key={slug}><Link href={`https://laruhp.com/vs/${slug}`}>{name} と比べる<Arrow /></Link></li>)}
              </ul>
            </div>
            <div>
              <h3><Phrase>作る前と、公開した後に読む。</Phrase></h3>
              <ul>
                {ARTICLES.slice(0, 3).map(article => (
                  <li key={article.slug}><Link href={`https://laruhp.com/articles/${article.slug}`}><span>{article.title}</span><Arrow /></Link></li>
                ))}
                <li><Link href="https://laruhp.com/articles">すべての記事を見る<Arrow /></Link></li>
              </ul>
            </div>
          </div>
        </section>

        <section className="lv-contact" id="lv-contact" aria-labelledby="hv-final-title">
          <div className="lv-contact-glow" aria-hidden="true" />
          <div className="lv-contact-copy">
            <span className="lv-index">あなたらしい一枚は、ここから。</span>
            <h2 id="hv-final-title">
              次は、
              <br />
              あなたの
              <br />
              <span>サイトを。</span>
            </h2>
            <p>
              まだ、言葉になりきっていなくても。
              <br />
              作りながら、見つけていきましょう。
            </p>
            <Link className="lv-button" href={studio}>
              自分のサイトをつくる
              <Arrow diagonal />
            </Link>
            <p className="hv-final-note">{TERMS.freeScope}。</p>
          </div>
        </section>
      </main>
      <div className="lv-company lv-solid">
        <div>
          <HpLogo />
          <p>その仕事に、ふさわしいホームページを。</p>
        </div>
        <dl>
          <div><dt>運営</dt><dd><Link href="https://laruvisona.jp/">株式会社LaruVisona</Link></dd></div>
          <div><dt>本店</dt><dd>東京都板橋区南常盤台1丁目11-6-101号室</dd></div>
          <div><dt>電話</dt><dd><a href={COMPANY_PHONE.href}>{COMPANY_PHONE.display}</a>（{COMPANY_PHONE.note}）</dd></div>
        </dl>
      </div>
      <footer className="lv-footer lv-solid">
        <span>© LaruVisona Inc.</span>
        <nav aria-label="フッター">
          <Link href="https://laruhp.com/demo">業種別の見本</Link>
          <Link href="https://laruhp.com/simulator">料金を見積る</Link>
          <Link href="https://laruhp.com/faq">よくある質問</Link>
          <Link href="https://laruhp.com/articles">作成ガイド</Link>
          <Link href="https://laruhp.com/contact">お問い合わせ</Link>
          <Link href="https://laruhp.com/terms">利用規約</Link>
          <Link href="https://laruhp.com/privacy">プライバシー</Link>
          <Link href="https://laruhp.com/tokusho">特定商取引法</Link>
        </nav>
        <a href="#lp-main" className="lv-to-top" aria-label="ページの先頭へ">↑</a>
      </footer>
    </HpShell>
  );
}
