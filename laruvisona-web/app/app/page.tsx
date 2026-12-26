import type { Metadata } from 'next';
import Link from 'next/link';
import QRCode from 'qrcode';
import { preload } from 'react-dom';
import BrandFonts from '@/components/BrandFonts';
import CompanyFooter from '@/components/company/CompanyFooter';
import Day from '@/components/laru-app/Day';
import { BackHead, Reveal, StickyCta } from '@/components/laru-app/Effects';
import Hero from '@/components/laru-app/Hero';
import Icon, { Bead } from '@/components/laru-app/Icon';
import TryPhone from '@/components/laru-app/TryPhone';
import '@/components/laru-app/laru-app.css';
import { APP_COMMON, APP_SERVICES, CALL_EXTRAS, CALL_NUMBER_FEE, LARU_APP, service, yen } from '@/lib/laru-app';
import { companyShareMeta } from '@/lib/company-og';
import { breadcrumbLd } from '@/lib/organization-ld';
import { jsonForScript } from '@/lib/safe-markup';

/*
  LARU アプリの紹介ページ（2026-12-26）。SNS・名刺・メールから案内する先。QR もこのページへ向ける（ストアの URL が変わっても刷り直さない）。
  オーナーの答え：「アプリの公開と同じ日に出していいよ。超最高なページにしてね」（12/26）。
  ストアのボタンは、公開された日に lib/laru-app.ts の released を true にすると出る。それまでは「審査中」。
  文：各サービスのひとことは、公開ページ・ストアの説明文と同じ。ほかは、アプリでできることだけを書く（できないこと・確かめていない数字は書かない）
*/
const ICON = '/laru-app/icon-192.webp';
const TITLE = 'アプリ「LARU」｜電話・チャット・HP・SEO を、ひとつに。 | 株式会社LaruVisona';
const DESCRIPTION = '出られない電話にはAIが出て、サイトの質問にはAIが答える。お店や会社に届く電話・チャット・問い合わせを、スマートフォンで受けて、そのまま返せるアプリです。ホームページづくりと、SEOの記事も。アプリは無料。';

const SHARE = companyShareMeta('/app', TITLE, DESCRIPTION);
const OG = 'https://laruvisona.jp/laru-app/og.jpg';   // tools/laru-app-page/og.mjs で、いちばん上の場面から作る

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: LARU_APP.url },
  openGraph: { ...SHARE.openGraph, images: [{ url: OG, width: 1200, height: 630, alt: 'LARU（ラル）電話・チャット・HP・SEO を、ひとつに。' }] },
  twitter: { ...SHARE.twitter, images: [OG] },
  // iPhone の Safari の上に出る、App Store への帯（公開してから）
  ...(LARU_APP.ios.released ? { itunes: { appId: LARU_APP.ios.appId } } : {}),
};

/** 検索・AI の要約のための、アプリの事実（評価や件数は書かない） */
function appLd() {
  const out = [LARU_APP.ios.released ? 'iOS' : '', LARU_APP.android.released ? 'Android' : ''].filter(Boolean);
  return {
    '@context': 'https://schema.org', '@type': 'MobileApplication', name: 'LARU', alternateName: 'ラル', url: LARU_APP.url, description: DESCRIPTION, inLanguage: 'ja',
    applicationCategory: 'BusinessApplication', operatingSystem: out.join(', ') || 'iOS, Android', image: 'https://laruvisona.jp/laru-app/icon-192.png',
    offers: { '@type': 'Offer', price: '0', priceCurrency: 'JPY' }, publisher: { '@type': 'Organization', name: '株式会社LaruVisona', url: 'https://laruvisona.jp' },
    ...(out.length ? { downloadUrl: [LARU_APP.ios, LARU_APP.android].filter((s) => s.released).map((s) => s.url) } : {}),
  };
}

/** 同じ 3 件の、前と後。水の底：出られないまま、消えていく。光の中：AI が受けて、そろって届く（文と同じ中身の絵なので、読み上げには出さない） */
const THREE: Array<{ at: string; why: string; lost: string; kept: string; about: string; icon: 'call' | 'chat' }> = [
  { at: '10:42', why: '接客中', lost: '不在着信', kept: 'AI が電話を受けました', about: '雨どいの修理の相談', icon: 'call' },
  { at: '13:05', why: '作業中', lost: '不在着信', kept: 'AI が電話を受けました', about: '玄関ドアの交換の見積もり', icon: 'call' },
  { at: '16:20', why: '移動中', lost: '未読の問い合わせ', kept: 'AI がチャットで答えました', about: '見積もりは無料ですか？', icon: 'chat' },
];
const Three = ({ kept }: { kept?: boolean }) => (
  <ul className={`la-three ${kept ? 'la-kept' : 'la-lost'}`} aria-hidden="true">
    {THREE.map((x, i) => <li key={x.at} className={kept ? 'la-rv' : undefined} style={{ '--n': i, ...(kept ? { '--c': service(x.icon).color, '--s': service(x.icon).soft, '--g': service(x.icon).glow } : {}) } as React.CSSProperties}>{kept ? <Bead name={x.icon} /> : <i><Icon name={x.icon} /></i>}<span><b>{kept ? x.kept : x.lost}</b>{kept ? x.about : x.why}</span><time>{x.at}</time></li>)}
  </ul>
);

const NB = ({ x }: { x: string[] }) => <>{x.map((t) => <span key={t} className="la-nb">{t}</span>)}</>;

const Nav = () => <><a href="#day">使いどころ</a><a href="#try">さわってみる</a><a href="#price">料金</a><a href="#faq">よくある質問</a><a href="#get" className="la-top-cta">アプリを入手</a></>;

function StoreButtons() {
  const stores = [{ key: 'ios', name: 'App Store', note: 'iPhone', ...LARU_APP.ios }, { key: 'android', name: 'Google Play', note: 'Android™', ...LARU_APP.android }];
  const wait = stores.filter((s) => !s.released);
  return (
    <>
      <div className="la-stores">
        {stores.map((s) => (s.released
          ? <a key={s.key} className="la-store" data-on="1" href={s.url} aria-label={`${s.name} で入手（${s.note} の方・無料）`}><small>{s.note}・無料で入手</small><b>{s.name}</b></a>
          : <div key={s.key} className="la-store" data-on="0"><small>{s.note}・審査中</small><b>{s.name}</b></div>))}
      </div>
      {wait.length ? <p className="la-stores-note">{wait.length === 2 ? 'ストアの審査が終わりしだい、ここから入手できるようになります。' : `${wait[0].name} は審査中です。終わりしだい、ここから入手できるようになります。`}</p> : null}
    </>
  );
}

const TRUST: Array<{ t: string[]; d: string }> = [
  { t: ['ロック画面に、', 'お客さまの名前や', '用件は出ません。'], d: '知らせは「電話の受付が 1 件あります。」のような、短い文だけ。中身は、アプリを開いてから読めます。' },
  { t: ['AI に送る内容は、', '確かめてから', '選べます。'], d: 'どの会社の AI に、何を送るのか。はじめに見てから、同意するかを決められます。あとからでも変えられます。' },
  { t: ['スタッフごとに、', 'できることを', '分けられます。'], d: '管理者・メンバー・閲覧のみ。招待も、役割の変更も、外すのも、アプリの中で。' },
  { t: ['ログインは、', '顔や指紋で。'], d: 'この端末に保存すると、次からは Face ID や指紋で開けます。二要素認証も使えます。' },
];
const START = [
  { t: 'アプリを入れる', d: 'iPhone は App Store、Android は Google Play から。アプリは無料です。' },
  { t: 'LARU アカウントを作る', d: 'メールアドレスとパスワードで、アプリの中で作れます。もうお持ちの方は、そのままログイン。' },
  { t: '使いたいものから始める', d: 'チャットと HP は、無料の範囲から。電話と SEO は、使うときにプランを選びます。' },
];
const FAQ: Array<{ q: string; a: React.ReactNode }> = [
  { q: 'いまの電話番号のまま、使えますか。', a: <>使えます。いまの番号から、LARU CALL の受付用の番号へ転送します。転送の設定は電話会社で行い、転送の通話料は、ご契約中の電話会社からの請求になります。回線によって設定が違うので、導入のときに確かめます。</> },
  { q: '無料で、どこまで使えますか。', a: <>LARUbot は、AI の返事が月 100 回まで。LARU HP は、サイトを 1 つ作って、プレビューするところまでです。LARU CALL と LARU SEO は、有料のプランからになります。</> },
  { q: 'Web で契約しているサービスも、アプリで使えますか。', a: <>使えます。同じ LARU アカウントでログインすると、いまのご契約のまま使えます。</> },
  { q: 'パソコンでも使えますか。', a: <>使えます。同じ LARU アカウントで、パソコンのブラウザの管理画面も開けます。アプリで直したことは、そのまま管理画面にも出ます。</> },
  { q: 'スタッフと一緒に使えますか。', a: <>使えます。会社にスタッフを招待すると、電話やチャットの担当を分けられます。知らせも、それぞれのスマートフォンに届きます。</> },
  { q: '解約は、いつでもできますか。', a: <>アプリの中で申し込んだプランは、購入したストアの「サブスクリプション」から、いつでも自動更新を止められます。止めても、その期間の終わりまでは使えます。</> },
  { q: '使える機種は。', a: <>iPhone は {LARU_APP.ios.os}、Android は {LARU_APP.android.os}です。</> },
  { q: 'アカウントを消したいときは。', a: <>アプリの「アカウントと契約」から消せます。アプリが手元に無いときは、<Link href="/account-deletion">アカウントの削除のページ</Link>からご依頼ください。</> },
];
/** 商標の断り（Apple・Google の決まり：ページの中で 1 回）。https://developer.apple.com/jp/app-store/marketing/guidelines/ ・ https://developer.android.com/distribute/marketing-tools/brand-guidelines?hl=ja */
const CREDIT = 'iPhone、Face ID は、米国およびその他の国で登録された Apple Inc. の商標です。iPhone の商標は、アイホン株式会社のライセンスにもとづき使用されています。App Store は、米国およびその他の国で登録された Apple Inc. のサービスマークです。Android、Google Play は、Google LLC の商標です。そのほかの会社名・製品名は、それぞれの会社の商標または登録商標です。';
/** LARU の L（ロゴと同じ 10 個の点。x・y・半径） */
const DROPS: Array<[number, number, number]> = [[50.8, 181.3, 50.8], [50.8, 304.3, 50.8], [50.8, 427.3, 50.8], [50.8, 550.3, 50.8], [50.8, 673.4, 50.8], [50.8, 796.4, 50.8], [173.9, 796.4, 50.8], [296.9, 796.4, 50.8], [167.7, 89, 32.8], [266.1, 21.4, 21.4]];

export default async function LaruAppPage() {
  preload('/laru-app/wallpaper.webp', { as: 'image', fetchPriority: 'high' });   // いちばん上のスマートフォンの待ち受け（最初に目に入る絵）
  const qr = await QRCode.toString(LARU_APP.url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#04202f', light: '#0000' } });
  return (
    <div className="la">
      <BrandFonts />
      <Reveal />
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript([breadcrumbLd([{ name: 'ホーム', path: '/' }, { name: 'アプリ「LARU」', path: '/app' }]), appLd()]) }} />

      <header className="la-top"><div className="la-wrap la-top-in">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <Link href="/app" prefetch={false} className="la-top-logo"><img src="/laru-app/laru-logo-dark.svg" alt="LARU" width={94} height={30} /></Link>
        <nav className="la-top-nav" aria-label="このページの案内"><Nav /></nav>
      </div></header>
      <BackHead><div className="la-wrap la-top-in">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <Link href="/app" prefetch={false} className="la-top-logo"><img src="/laru-app/laru-logo.svg" alt="LARU" width={84} height={27} loading="lazy" /></Link>
        <nav className="la-top-nav" aria-label="このページの案内（上の帯）"><Nav /></nav>
      </div></BackHead>

      <main>
        <Hero icon={ICON}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <div className="la-id"><img src={ICON} alt="" width={58} height={58} /><div><b>LARU（ラル）</b><span>お店と会社のための、スマートフォンアプリ</span></div></div>
          <h1 id="la-title"><span className="la-nb">電話・チャット・</span><span className="la-nb">HP・SEO を、</span><span className="la-nb la-one">ひとつに。</span></h1>
          <p className="la-hero-lead">出られなかった電話も、サイトのチャットも、ホームページの問い合わせも。お店や会社に届くものを、スマートフォンで受けて、そのまま返せるアプリです。</p>
          <div className="la-hero-get"><StoreButtons /></div>
        </Hero>

        {/* 水の底から、光のほうへ */}
        <section className="la-rise" aria-label="LARU ができること">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src="/laru-app/caustics.webp" alt="" width={900} height={550} loading="lazy" decoding="async" />
          <div className="la-wrap">
            <div className="la-say la-say-1">
              <div className="la-rv">
                <h2><NB x={['手が離せないときに', '限って、', '電話は鳴る。']} /></h2>
                <p>接客中。作業中。移動中。出られなかった電話も、気づけなかった問い合わせも、そのままにすれば、そこで終わってしまいます。</p>
              </div>
              <Three />
            </div>
            <div className="la-say la-say-2">
              <div className="la-rv">
                <h2><NB x={['だから、', 'AI が先に受けて、', 'あなたの手元に', '届けます。']} /></h2>
                <p><NB x={['用件を聞いて、まとめて、知らせるところまで。', 'あなたは、手が空いたときに返すだけです。']} /></p>
              </div>
              <Three kept />
            </div>
          </div>
        </section>

        <section id="day" className="la-day la-light" aria-labelledby="la-day-h">
          <div className="la-wrap">
            <div className="la-head la-rv"><h2 id="la-day-h"><NB x={['ある日の、', 'さくら住まい工房。']} /></h2><p>工務店の 1 日で、アプリの使いどころを見てみます。<small>会社とお客さまは架空です。画面は本物のアプリで、中身は見本です。</small></p></div>
            <Day />
          </div>
        </section>

        <section id="try" className="la-trybox la-light" aria-labelledby="la-try-h">
          <div className="la-wrap">
            <div className="la-head la-head-c la-rv"><h2 id="la-try-h"><NB x={['入れる前に、', 'さわってみてください。']} /></h2><p><NB x={['本物のアプリの画面です。', '押すと、本物と同じように進みます。']} /></p></div>
            <TryPhone />
          </div>
        </section>

        <section id="all" className="la-all la-light" aria-labelledby="la-all-h">
          <div className="la-wrap">
            <div className="la-head la-rv"><h2 id="la-all-h"><NB x={['設定も、毎日の仕事も、', '解約も。', 'アプリの中で。']} /></h2><p>はじめから終わりまで、スマートフォンだけで済みます。</p></div>
            <div className="la-cols">
              {APP_SERVICES.map((s) => (
                <div key={s.key} className="la-col la-rv" style={{ '--c': s.color, '--s': s.soft, '--g': s.glow } as React.CSSProperties}>
                  <h3><Bead name={s.key} /><b>{s.label}</b><span>{s.product}</span></h3>
                  <ul>{s.can.map((x) => <li key={x}>{x}</li>)}</ul>
                </div>
              ))}
            </div>
            <div className="la-common la-rv"><h3>どのサービスでも</h3><ul>{APP_COMMON.map((x) => <li key={x}>{x}</li>)}</ul></div>
          </div>
        </section>

        <section id="price" className="la-price la-light" aria-labelledby="la-price-h">
          <div className="la-wrap">
            <div className="la-head la-rv"><h2 id="la-price-h"><NB x={['使うものだけ、', '月ごとに。']} /></h2><p><NB x={['アプリは無料です。', 'チャットと HP は、無料の範囲から始められます。']} /></p></div>
            <div className="la-plans">
              {APP_SERVICES.map((s) => (
                <details key={s.key} className="la-plan la-rv" style={{ '--c': s.color, '--s': s.soft, '--g': s.glow } as React.CSSProperties}>
                  <summary>
                    <span className="la-plan-name"><Bead name={s.key} /><span><b>{s.label}</b>{s.product}</span></span>
                    <span className="la-plan-free">{s.free ? <><i>無料</i>{s.free}</> : s.key === 'call' && CALL_NUMBER_FEE.live ? `有料のプランから・はじめに 1 回だけ、番号の用意代 ${yen(CALL_NUMBER_FEE.yen)}` : '有料のプランから'}</span>
                    <span className="la-plan-from"><b>{yen(s.plans[0].yen)}</b>〜／月</span>
                    <span className="la-plan-open" aria-hidden="true" />
                  </summary>
                  <ul>
                    {s.free ? <li><b>無料</b><span>{s.free}</span><em>¥0</em></li> : null}
                    {s.plans.map((p) => <li key={p.id}><b>{p.name}</b><span>{p.what}</span><em>{yen(p.yen)}<small>／月</small></em></li>)}
                    {s.key === 'call' && CALL_NUMBER_FEE.live ? <li><b>番号の用意代</b><span>受付に使う番号を用意する費用（はじめの 1 回だけ）</span><em>{yen(CALL_NUMBER_FEE.yen)}</em></li> : null}
                    {s.key === 'call' ? CALL_EXTRAS.map((x) => <li key={x.id}><b>追加 {x.calls} 件</b><span>受付の件数を足す（1 回ごとのお支払い）</span><em>{yen(x.yen)}</em></li>) : null}
                  </ul>
                  {s.key === 'call' ? <p>含む件数に達すると、次のお電話から留守番電話でお受けします。超えた分の請求はありません。</p> : null}
                  {s.key === 'hp' ? <p>Lite・HP + Bot・HP + Bot + SEO には、LARUbot のチャットが付いています（別に申し込む必要はありません）。</p> : null}
                </details>
              ))}
            </div>
            <p className="la-fine">アプリの中で申し込むときの月額（税込）です。1 か月ごとに自動で更新され、いつでも止められます。最新の価格は、アプリの「プランとお支払い」に出ます。</p>
          </div>
        </section>

        <section className="la-trust" aria-labelledby="la-trust-h">
          <div className="la-wrap">
            <div className="la-head la-rv"><h2 id="la-trust-h"><NB x={['お客さまのことを、', 'たいせつに扱うために。']} /></h2></div>
            <ul className="la-trusts">{TRUST.map((x) => <li key={x.d} className="la-rv"><h3><NB x={x.t} /></h3><p>{x.d}</p></li>)}</ul>
          </div>
        </section>

        <section id="faq" className="la-faq la-light" aria-labelledby="la-faq-h">
          <div className="la-wrap la-faq-in">
            <div className="la-head la-rv"><h2 id="la-faq-h">よくある質問</h2><p><span className="la-nb">ほかに気になることは、</span><span className="la-nb"><Link href="/contact">お問い合わせ</Link>か、右下のチャットへ。</span></p></div>
            <div className="la-qs">{FAQ.map((x) => <details key={x.q} className="la-rv"><summary>{x.q}<span aria-hidden="true" /></summary><p>{x.a}</p></details>)}</div>
          </div>
        </section>

        <section id="get" className="la-get" aria-label="アプリを入手する">
          <div className="la-beams" aria-hidden="true"><i /><i /><i /><i /></div>
          <div className="la-wrap">
            <h2 className="la-start-h la-rv"><NB x={['はじめ方は、', '3 つだけ。']} /></h2>
            <ol className="la-start la-rv">{START.map((x, i) => <li key={x.t}><i>{i + 1}</i><h3>{x.t}</h3><p>{x.d}</p></li>)}</ol>
            <div className="la-get-in">
              <div className="la-mark-l la-rv" aria-hidden="true">{DROPS.map(([x, y, r], i) => <i key={i} style={{ '--x': `${(x / 347.7) * 100}%`, '--y': `${(y / 847.2) * 100}%`, '--r': `${((r * 2) / 347.7) * 100}%`, '--n': i } as React.CSSProperties} />)}</div>
              <div className="la-get-text la-rv">
                <h2><NB x={['届いた電話も、', '問い合わせも、', '手元のアプリで。']} /></h2>
                <StoreButtons />
              </div>
              <figure className="la-qr la-rv"><div role="img" aria-label="このページを開く QR コード" dangerouslySetInnerHTML={{ __html: qr }} /><figcaption>スマートフォンで読み取る</figcaption></figure>
            </div>
            <p className="la-credit">{CREDIT}</p>
          </div>
        </section>
      </main>
      <CompanyFooter />
      <StickyCta icon={ICON} />
    </div>
  );
}
