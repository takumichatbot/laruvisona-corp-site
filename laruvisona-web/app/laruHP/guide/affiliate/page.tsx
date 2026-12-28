import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowUpRight } from 'lucide-react';
import BrandFonts from '@/components/BrandFonts';
import { GuideFaq, guideFaqLd, GuideShell, signupTo, type GuideQa } from '@/components/laruhp/GuideParts';
import { ASPS } from '@/lib/affiliate/asp';
import { FOOT, NOTICE } from '@/lib/affiliate/render';
import { MONTHLY, TERMS } from '@/lib/laruhp-facts';
import { laruhpOgImage } from '@/lib/laruhp-seo';
import { jsonForScript } from '@/lib/safe-markup';
import { PasteTry, Road, Told } from './parts';
import './affiliate.css';
import { priceText } from '@/lib/consumption-tax';

/*
  アフィリエイトの案内（laruhp.com/affiliate）。2026-12-28
  読む人：はじめての人（使った物の話を書きたい人）と、前からブログをやっている人。
  書かないこと：「稼げる」「だれでも」のような約束・平均の報酬・使った人の声（どれも、裏が無い）。かかるお金と、報酬が 0 円のこともあることを、先に書く。
*/
const TITLE = 'アフィリエイトブログの作り方｜使った物の話を、記事と商品カードに - LARU HP';
const DESCRIPTION = '使ってみた話を入れると、AI が読みやすい記事に整えます。広告の会社でもらったリンクは、貼るだけで商品カードに。「PR」の表示も自動で入ります。はじめての人にも、次にすることを一つずつ出します。作って保存するまで無料。';
const URL_ = 'https://laruhp.com/affiliate', OG = laruhpOgImage('「これ、よかったよ」を、ブログに。', '使った物の話で、アフィリエイトをはじめる'), START = signupTo('/laruHP/affiliate');

export const metadata: Metadata = {
  title: TITLE, description: DESCRIPTION, alternates: { canonical: URL_ }, robots: { index: true, follow: true },
  openGraph: { title: TITLE, description: DESCRIPTION, url: URL_, type: 'website', siteName: 'LARU HP', images: [OG] },
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION, images: [OG] },
};

const yen = (n: number) => n.toLocaleString('ja-JP'), NAMES = ASPS.filter((a) => a.id !== 'laru').map((a) => a.name).join('、');
const PRO: ReadonlyArray<[string, string]> = [
  ['WordPress から移す', '記事と写真を、下書きとして入れます。本文の中の広告のコードは、商品カードに替わります。有料プランで使えます。'],
  ['いつもの AI から、下書きが届く', 'Muse・ChatGPT・Claude などが書いた記事を、下書きの箱で受け取ります。MCP でもつなげます。公開するのは、いつも自分です。'],
  ['一度直せば、全部替わる', '商品のリンクやひとことを直すと、その商品を使っている記事が、まとめて替わります。'],
  ['無くなった商品に気づく', '紹介している商品のお店のページを、毎晩見回ります。無くなっていたら、メールで知らせます。'],
  ['比べる表', '使った物を、同じ見方で 2 つ以上ならべます。商品の名前が、そのまま広告のリンクになります。'],
  ['書きすぎに気づく', '「最安値」「必ずやせる」のように、根拠の要る言葉を書くと、その場で知らせます。'],
];
/** 見本のブログの記事（lib/samples/daidokoro.ts と同じ題と写真） */
const POSTS: ReadonlyArray<[id: string, kind: string, title: string, img: string, alt: string]> = [
  ['hachi-15cm', 'うつわ', '一人分の鉢を、3 年使って分かったこと', 'noodle.t89', '木の机に置いた、うどんの入った鉢'],
  ['manaita', '包丁とまな板', '小さい台所の、まな板の置き場所', 'board.t88', '調理台の上の、丸いまな板と包丁'],
  ['tetsu-18cm', '鍋とフライパン', '鉄のフライパンは、18cm から始める', 'pan.t89', '鉄のフライパンで焼いた目玉焼き'],
];
const FAQ: readonly GuideQa[] = [
  { q: '何を書けばよいか、思いつきません。', text: '好きなことや、長く使っている物を入れると、AI がテーマの案を 5 つ出します。その中から、しばらく続けられそうなものを選んでください。' },
  { q: '文章を書いたことがありません。', text: '使った長さ、よかった所、困った所を、短い言葉で入れると、下書きができます。あとは読んで、ちがう所を直してください。' },
  { q: 'AI が書いた記事を、そのまま出してもよいですか？', text: '出す前に、かならず読んでください。AI は、話したことをもとに書きますが、言い方が実際とちがうことがあります。直す画面は、公開したときと同じ見た目です。' },
  { q: 'どの広告の会社のリンクが使えますか？', text: `${NAMES}のリンクを読み取ります。ほかの会社のリンクも、ふつうのリンクとして本文に書けます。` },
  { q: '学生や、18 歳より下でもできますか？', text: '広告の会社は、18 歳からの所が多くあります。楽天アフィリエイトは、18 歳より下でも、保護者の同意があれば登録できます。LARU HP のご契約にも、18 歳より下の人は、保護者の同意が要ります。' },
  { q: '税金は、どうなりますか？', text: '報酬から、かかった費用を引いた分が所得です。給与を 1 か所から受けている会社員の人は、給与と退職金のほかの所得が、1 年で 20 万円を超えると、確定申告が要ります。くわしくは、国税庁のページか税務署で確かめてください。',
    a: <>報酬から、かかった費用を引いた分が所得です。給与を 1 か所から受けている会社員の人は、給与と退職金のほかの所得が、1 年で 20 万円を超えると、確定申告が要ります。くわしくは、<a href="https://www.nta.go.jp/taxes/shiraberu/taxanswer/shotoku/1900.htm" target="_blank" rel="noopener noreferrer">国税庁のページ</a>か税務署で確かめてください。</> },
  { q: '途中でやめられますか？', text: `月払いは、最低利用期間が ${TERMS.minimumMonths} か月です。そのあとは、月ごとにいつでも解約できます。` },
].map((x) => ({ ...x, a: x.a ?? x.text }));
const crumbs = { '@context': 'https://schema.org', '@type': 'BreadcrumbList', itemListElement: [{ '@type': 'ListItem', position: 1, name: 'LARU HP', item: 'https://laruhp.com/' }, { '@type': 'ListItem', position: 2, name: 'アフィリエイト', item: URL_ }] };

export default function AffiliateGuide() {
  return (
    <>
      <BrandFonts />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(crumbs) }} />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(guideFaqLd(FAQ)) }} />
      <GuideShell nav={[['https://laruhp.com/demo/daidokoro', '見本のブログ'], ['https://laruhp.com/plans', '料金'], ['https://laruhp.com/faq', 'よくある質問']]} cta={{ href: START, name: '作りはじめる' }}>
        <section className="al-hero">
          <div className="al-hero-copy">
            <p className="al-kicker">アフィリエイトのブログ</p>
            <h1><span>「これ、</span>よかったよ」を、<em>ブログに。</em></h1>
            <p className="al-lead">使ってみた話を入れると、AI が読みやすい記事に整えます。広告の会社でもらったリンクを貼れば、そこから売れたときに、報酬が届きます。</p>
            <div className="gd-actions"><Link className="gd-button" href={START}>無料で作りはじめる<ArrowUpRight size={18} aria-hidden="true" /></Link><Link className="gd-link" href="https://laruhp.com/demo/daidokoro">見本のブログを触る<ArrowUpRight size={15} aria-hidden="true" /></Link></div>
            <p className="al-fee">作って保存するまでは無料。公開するときから、月 {priceText(MONTHLY.hp)}です。</p>
          </div>
          <div className="al-hero-photo">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img className="al-hero-bg" src="/studio/samples/daidokoro/desk.t92.w1200.webp" width={1200} height={896} alt="窓ぎわの机に置いた、ノートとマグカップ" fetchPriority="high" />
            <div className="al-phone">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <div><img src="/studio/samples/daidokoro/post-780.webp" width={780} height={3120} alt="見本のブログの記事。使った話のあいだに、商品カードが入っている" /></div>
            </div>
          </div>
        </section>

        <section className="al-sec gd-wrap" aria-labelledby="al-told">
          <div className="gd-head"><h2 id="al-told">書くのは、<br /><em>あなたの話だけ。</em></h2><p>AI は、話したことを並べ直して、読みやすい文章にします。使っていない感想や、調べていない数字は足しません。困った所も、そのまま書きます。</p></div>
          <Told />
        </section>

        <section className="al-dark" aria-labelledby="al-paste">
          <div className="gd-wrap">
            <div className="gd-head"><h2 id="al-paste">もらったリンクは、<br />貼るだけ。</h2><p>広告の会社でもらうのは、長いコードです。貼ると、大事な所だけを読み取って、商品カードにします。「PR」の表示も、いっしょに入ります。</p></div>
            <PasteTry />
          </div>
        </section>

        <section className="al-sec gd-wrap" aria-labelledby="al-road">
          <div className="gd-head"><h2 id="al-road">次にすることが、<br /><em>いつも一つだけ出る。</em></h2><p>はじめる前から、育てるところまで、7 つに分けてあります。画面には、いまの一つだけが大きく出ます。分からない言葉は、その場で AI に聞けます。</p></div>
          <Road />
        </section>

        <section className="al-sec gd-wrap" aria-labelledby="al-read">
          <div className="gd-head"><h2 id="al-read">できあがりを、<br /><em>先に読んでみる。</em></h2><p>LARU HP で作った、見本のブログです。写真も、LARU HP の「AI で写真を作る」で用意しました。書いているのは架空の人で、商品のボタンは、どこへも開きません。</p></div>
          <ul className="al-posts al-gap">{POSTS.map(([id, kind, title, img, alt]) => <li key={id}><Link href={`https://laruhp.com/demo/daidokoro/post/${id}`}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={`/studio/samples/daidokoro/${img}.w1200-640.webp`} srcSet={`/studio/samples/daidokoro/${img}.w1200-640.webp 640w, /studio/samples/daidokoro/${img}.w1200.webp 1200w`} sizes="(max-width:760px) calc(100vw - 40px), 370px" width={1200} height={896} alt={alt} loading="lazy" /><small>{kind}</small><h3>{title}</h3></Link></li>)}</ul>
          <Link className="gd-link al-all" href="https://laruhp.com/demo/daidokoro">見本のブログを開く<ArrowUpRight size={15} aria-hidden="true" /></Link>
        </section>

        <section className="al-sec al-pr gd-wrap" aria-labelledby="al-pr">
          <div>
            <h2 id="al-pr">広告だと分かる表示は、<em>自動で入る。</em></h2>
            <p>広告なのに広告だと分からない表示は、<a href="https://www.caa.go.jp/policies/policy/representation/fair_labeling/faq/stealth_marketing/" target="_blank" rel="noopener noreferrer">景品表示法</a>で問題になります。広告のリンクが 1 つでも入ると、次の 3 か所に表示が出ます。消す設定は、作っていません。</p>
          </div>
          <dl>
            <div><dt>記事のいちばん上</dt><dd><span className="al-notice">{NOTICE.post}</span></dd></div>
            <div><dt>商品カードと、リンク</dt><dd><span className="al-prname"><i>PR</i>粉引きの鉢 15cm</span></dd></div>
            <div><dt>サイトのいちばん下</dt><dd><small>{FOOT}</small></dd></div>
          </dl>
        </section>

        <section className="al-sec gd-wrap" aria-labelledby="al-pro">
          <div className="gd-head"><h2 id="al-pro">もう書いている人は、<br /><em>そのまま引っ越せる。</em></h2><p>記事が増えるほど、リンクの直しも、見落としも増えます。そこを軽くするための道具を、はじめから入れてあります。</p></div>
          <dl className="al-pro al-gap">{PRO.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
        </section>

        <section className="al-sec gd-wrap" aria-labelledby="al-money">
          <div className="gd-head"><h2 id="al-money">かかるお金と、<br /><em>もらえるお金。</em></h2><p>報酬は、人によって大きくちがいます。はじめの数か月は 0 円のことも多く、毎月の料金のほうが多くなることもあります。急がずに、続けられる題で始めてください。</p></div>
          <dl className="gd-rows al-gap">
            <div><dt>サイトを作る・記事を書く</dt><dd><b>0 円</b>作って、下書きに保存するまで。</dd></div>
            <div><dt>公開する（LARU HP）</dt><dd><b>月 {priceText(MONTHLY.hp)}</b>{TERMS.firstMonthFree}。最低利用期間は {TERMS.minimumMonths} か月です。<Link href="https://laruhp.com/plans">料金のページ</Link></dd></div>
            <div><dt>独自ドメイン（自分だけの住所）</dt><dd><b>年ごとに、ドメインの会社へ</b>料金は、会社と名前によってちがいます。<Link href="https://laruhp.com/domains">買い方と、つなぎ方</Link></dd></div>
            <div><dt>広告の会社への登録</dt><dd><b>0 円</b>楽天アフィリエイト、A8.net、もしもアフィリエイトなど。</dd></div>
            <div><dt>報酬</dt><dd><b>広告の会社から、あなたへ直接</b>LARU は間に入りません。手数料もいただきません。</dd></div>
          </dl>
        </section>

        <GuideFaq title={<>はじめる前に、<br />よく聞かれること</>} items={FAQ} />

        <section className="gd-final">
          <h2>はじめの一つは、<br className="gd-only-sp" />いま机にある物から。</h2>
          <Link className="gd-button gd-button-light" href={START}>無料で作りはじめる<ArrowUpRight size={18} aria-hidden="true" /></Link>
          <p>{TERMS.freeScope}。</p>
        </section>
      </GuideShell>
    </>
  );
}
