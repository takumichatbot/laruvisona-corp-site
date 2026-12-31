import { Fragment } from 'react';
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowRight, Check, Minus } from 'lucide-react';
import BrandFonts from '@/components/BrandFonts';
import LarubotContactForm from '@/components/LarubotContactForm';
import CompanyFooter from '@/components/company/CompanyFooter';
import Icon from '@/components/laru-app/Icon';
import SetAsk from '@/components/sets/SetAsk';
import SetBill from '@/components/sets/SetBill';
import '@/components/sets/sets.css';
import { COMPANY_PHONE } from '@/lib/company-contact';
import { companyShareMeta } from '@/lib/company-og';
import { beforeTax, offerPrice, shownWord, shownYen } from '@/lib/consumption-tax';
import { service } from '@/lib/laru-app';
import { breadcrumbLd } from '@/lib/organization-ld';
import { jsonForScript } from '@/lib/safe-markup';
import { SETS, SETS_LIVE, SET_ROWS, SET_TERMS, annualOf, savingOf, type SetService } from '@/lib/set-plans';

/*
  法人向けのセットの案内（laruvisona.jp/sets）。2026-12-30
  公開するまで（lib/set-plans.ts の SETS_LIVE）は 404。値段と中身は、全部 lib/set-plans.ts から。
  申し込みは /laruHP/set（会社と、お支払いの内訳を確かめて、カードで払う画面へ）。相談は、下のフォーム（選んだセットの名前と中身を入れて開く）。
*/
const TITLE = '法人向けセット｜電話・チャット・ホームページ・SEO を、ひとつの契約で | 株式会社LaruVisona';
const DESCRIPTION = `AI の電話受付・AI チャット・ホームページ・SEO の記事を、1 つの契約にまとめた法人向けのセットです。月額${shownYen(SETS[0].monthly)}円（${shownWord()}）から。はじめの月は無料。サービスごとの契約も選べます。`;

/** 公開の前は、題と説明にも、中身（名前・値段）を出さない */
const OPEN = SETS_LIVE || process.env.LARUHP_SETS_PREVIEW === '1';
export const metadata: Metadata = OPEN ? {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: 'https://laruvisona.jp/sets' },
  ...companyShareMeta('/sets', TITLE, DESCRIPTION),
  ...(SETS_LIVE ? {} : { robots: { index: false, follow: false } }),
} : { title: 'ページが見つかりません | 株式会社LaruVisona', robots: { index: false, follow: false } };

/** 数と、すぐ後ろの言葉（6 か月・30 件・1 回）のあいだで、行を折らない */
const nb = (t: string): string => t.replace(/(\d) (?=[^\s\d])/g, '$1\u00a0').replace(/([月に]) (?=\d)/g, '$1\u00a0');
const tone = (k: SetService) => ({ '--c': service(k).color, '--s': service(k).soft }) as React.CSSProperties;
const Mark = ({ k }: { k: SetService }) => <i className="st-mark" style={tone(k)} aria-hidden="true"><Icon name={k} /></i>;

/** いっしょに使うと、つながる所（どれも、いま動いているものだけを書く） */
const JOINS: Array<{ of: SetService[]; t: string; d: string }> = [
  // 電話の AI も予約まで入れる：larubot が、本物の電話で「予約 → 日時の変更 → 取り消し」を確かめた（2026-12-31。「Web の返事 25」の 2 章）
  { of: ['chat', 'hp', 'call'], t: 'チャットの AI も、電話の AI も、その場で予約まで取ります', d: 'ホームページの予約表を見て、空いている時間をお伝えし、そのまま予約を入れます。日時の変更と取り消しも、電話でできます。' },
  { of: ['chat', 'hp'], t: 'チャットの答えが、「よくある質問」になります', d: 'LARUbot に教えた答えを、ホームページの「よくある質問」に、そのまま出せます。' },
  { of: ['seo', 'hp'], t: 'AI が書いた記事が、ホームページに載ります', d: '検索から読みに来た人が、同じサイトの中で、問い合わせや予約へ進めます。' },
  { of: ['call', 'chat'], t: '電話もチャットも、1 つのアプリに届きます', d: 'スマートフォンのアプリで受けて、そのまま返せます。スタッフと分けることもできます。' },
];

const FAQ: Array<{ q: string; a: string }> = [
  { q: '使わないサービスがあるときは。', a: '別々に契約するほうが、安いことがあります。いま困っていることを教えていただければ、安く済むほうをお伝えします。' },
  { q: 'いま、別々に契約しています。セットに替えられますか。', a: '替えられます。いまの契約の残りの日数は、日割りで差し引きます。会話の履歴やホームページの中身は、そのまま残ります。' },
  { q: '途中で、セットの大きさを変えられますか。', a: '大きいほうへは、いつでも替えられます。小さいほうへは、最低 6 か月のあとからです。' },
  { q: 'いまの電話番号のまま、使えますか。', a: '使えます。いまの番号から、受付用の番号へ転送します。転送の設定と通話料は、ご契約中の電話会社のものになります。' },
  { q: '請求書で払えますか。', a: '年払いのときに使えます。銀行振込で、カードは要りません。月払いは、クレジットカードです。' },
  { q: 'スマートフォンのアプリからも申し込めますか。', a: 'セットの申し込みは、Web だけです。契約したあとは、同じアカウントでアプリにログインすれば、そのまま使えます。' },
];

function ld() {
  return [
    breadcrumbLd([{ name: 'ホーム', path: '/' }, { name: '法人向けセット', path: '/sets' }]),
    {
      '@context': 'https://schema.org', '@type': 'Service', name: 'LARU 法人向けセット', serviceType: 'AI電話受付・AIチャットボット・ホームページ作成・SEO記事作成', url: 'https://laruvisona.jp/sets', areaServed: 'JP',
      provider: { '@type': 'Organization', name: '株式会社LaruVisona', url: 'https://laruvisona.jp' },
      offers: SETS.map((s) => ({
        '@type': 'Offer', name: s.name, price: offerPrice(s.monthly), priceCurrency: 'JPY', description: s.items.map((x) => x.name).join('・'),
        priceSpecification: { '@type': 'UnitPriceSpecification', price: offerPrice(s.monthly), priceCurrency: 'JPY', valueAddedTaxIncluded: true, unitCode: 'MON' },
      })),
    },
    { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: FAQ.map((x) => ({ '@type': 'Question', name: x.q, acceptedAnswer: { '@type': 'Answer', text: x.a } })) },
  ];
}

const Cell = ({ v }: { v: string | boolean }) => (typeof v === 'string' ? <>{v}</> : v ? <><Check size={18} strokeWidth={2.6} aria-hidden="true" /><span className="st-sr">使えます</span></> : <><Minus size={16} aria-hidden="true" /><span className="st-sr">ありません</span></>);

export default function SetsPage() {
  if (!OPEN) notFound();
  return (
    <div className="st">
      <BrandFonts />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(ld()) }} />

      <header className="st-top"><div className="st-wrap">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <Link href="/" prefetch={false} className="st-logo"><img src="/laru-app/laru-logo.svg" alt="LARU" width={84} height={27} /></Link>
        <nav aria-label="このページの案内"><a href="#sets">3 つのセット</a><a href="#compare">くらべる</a><a href="#terms">契約の決まり</a><a href="#faq">よくある質問</a><a href="#ask" className="st-top-ask">相談する（無料）</a></nav>
      </div></header>

      <main>
        <section className="st-hero" aria-labelledby="st-title"><div className="st-wrap">
          <div className="st-hero-text">
            <p className="st-tag">法人向けセット</p>
            <h1 id="st-title"><span>電話も、チャットも、</span><span>ホームページも。</span><span>ひとつの契約で。</span></h1>
            <p className="st-lead">LARU の 4 つのサービスを、会社の大きさに合わせてまとめました。申し込みも、毎月のお支払いも、1 回で済みます。サービスごとの契約も、これまでどおり選べます。</p>
            <p className="st-from"><span>月額</span><b>{shownYen(SETS[0].monthly)}</b><span>円〜（{shownWord()}）</span><small>{beforeTax(SETS[0].monthly) && `${beforeTax(SETS[0].monthly)}・`}はじめの月は無料</small></p>
            <div className="st-go"><a href="#sets" className="st-btn">3 つのセットを見る<ArrowRight size={18} aria-hidden="true" /></a><a href="#ask" className="st-link">相談する（無料）</a></div>
          </div>
          <SetBill />
        </div></section>

        <section id="sets" className="st-sets" aria-label="3 つのセット"><div className="st-wrap">
          <div className="st-cards">
            {SETS.map((s) => (
              <article key={s.id} className="st-card" data-main={s.main ? '1' : undefined}>
                {s.main && <p className="st-rec">おすすめ</p>}
                <h2>{s.name}</h2>
                <p className="st-card-lead">{s.lead}</p>
                <p className="st-price"><b>{shownYen(s.monthly)}</b><span>円 / 月（{shownWord()}）</span></p>
                {beforeTax(s.monthly) && <p className="st-ex">{beforeTax(s.monthly)}</p>}
                <p className="st-save"><b>別々に契約するより、月 {savingOf(s).toLocaleString('ja-JP')}円 お得</b><span>{s.singlesOf}の合計は {s.singles.toLocaleString('ja-JP')}円</span></p>
                <ul>{s.items.map((x) => <li key={x.service}><Mark k={x.service} /><span><b>{x.name}</b>{nb(x.what)}</span></li>)}</ul>
                <p className="st-year">年払いなら {shownYen(annualOf(s))}円（{shownWord()}）<span>10 か月分の値段で、1 年使えます</span></p>
                <Link href={`/laruHP/set?plan=${s.id}`} prefetch={false} className="st-card-go">このセットで申し込む<ArrowRight size={17} aria-hidden="true" /></Link>
                <SetAsk id={s.id} className="st-card-ask">先に相談する</SetAsk>
              </article>
            ))}
          </div>
        </div></section>

        <section className="st-joins" aria-labelledby="st-joins-h"><div className="st-wrap">
          <h2 id="st-joins-h"><span>いっしょに使うと、</span><span>つながります。</span></h2>
          <ul>{JOINS.map((x) => <li key={x.t}><div className="st-pair" aria-hidden="true">{x.of.map((k, i) => <Fragment key={k}>{i > 0 && <u />}<Mark k={k} /></Fragment>)}</div><h3>{x.t}</h3><p>{x.d}</p></li>)}</ul>
        </div></section>

        <section id="compare" className="st-compare" aria-labelledby="st-compare-h"><div className="st-wrap">
          <h2 id="st-compare-h">中身をくらべる</h2>
          <table>
            <thead><tr><th scope="col"><span className="st-sr">できること</span></th>{SETS.map((s) => <th key={s.id} scope="col"><b>{s.name}</b><span>{shownYen(s.monthly)}円</span></th>)}</tr></thead>
            {SET_ROWS.map((g) => (
              <tbody key={g.service}>
                <tr className="st-group"><th colSpan={4} scope="colgroup"><Mark k={g.service} />{g.head}</th></tr>
                {g.rows.map((r) => <tr key={r.label}><th scope="row">{r.label}</th>{r.values.map((v, i) => <td key={i} data-main={i === 1 ? '1' : undefined}><Cell v={v} /></td>)}</tr>)}
              </tbody>
            ))}
          </table>
          <p className="st-note">どのセットでも、スマートフォンのアプリ「LARU」が使えます。もっと多く使う会社は、ご相談ください。</p>
        </div></section>

        <section id="terms" className="st-terms" aria-labelledby="st-terms-h"><div className="st-wrap">
          <h2 id="st-terms-h">契約の決まり</h2>
          <dl>{SET_TERMS.map((x) => <div key={x.t}><dt>{nb(x.t)}</dt><dd>{nb(x.d)}</dd></div>)}</dl>
        </div></section>

        <section id="faq" className="st-faq" aria-labelledby="st-faq-h"><div className="st-wrap">
          <h2 id="st-faq-h">よくある質問</h2>
          <div>{FAQ.map((x) => <details key={x.q}><summary>{x.q}<span aria-hidden="true" /></summary><p>{nb(x.a)}</p></details>)}</div>
        </div></section>

        <section id="ask" className="st-ask" aria-labelledby="st-ask-h"><div className="st-wrap">
          <div className="st-ask-text">
            <h2 id="st-ask-h"><span>どれが合うか、</span><span>一緒に決めましょう。</span></h2>
            <p>いま届いている電話や問い合わせの数を教えていただければ、合うセットをお伝えします。別々に契約するほうが安いときは、そうお伝えします。ご相談は無料です。</p>
            <p className="st-tel">お電話でも：<a href={COMPANY_PHONE.href}>{COMPANY_PHONE.display}</a><small>（{COMPANY_PHONE.note}）</small></p>
          </div>
          <LarubotContactForm />
        </div></section>
      </main>
      <CompanyFooter />
    </div>
  );
}
