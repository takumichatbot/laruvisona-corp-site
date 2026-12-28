'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { ArrowUpRight, Hand } from 'lucide-react';
import PublicFooter from '@/components/laruhp/PublicFooter';
import { LANG_NAMES } from '@/components/SiteWords';
import { LARUHP_APP_ORIGIN } from '@/lib/laruhp-host';
import { INDUSTRIES, TERMS } from '@/lib/laruhp-facts';
import './demo.css';

/*
  見本の一覧。上に、本物の見本サイト（lib/samples）。絵（同じサイトを撮ったもの）を先に出し、「ここで触る」を押したら、その場で動くサイトに替える
  （はじめから 2 つ読み込むと、この一覧が重くなるため）。スマホでは額の中の額になるので、サイトそのものを開いてもらう
*/
type Shown = { slug: string; industry: string; kind: string; name: string; lead: string; pages: Array<[path: string, name: string]>; langs: string[]; does: Array<[what: string, note: string]>; /** 作りはじめる所 */ start: [path: string, text: string]; note: string };
const SHOWN: Shown[] = [
  {
    slug: 'yuian', industry: 'beauty', kind: '美容室・サロン', name: '結い庵',
    lead: '席が三つの、予約制の美容室。空いている時間を見て、担当の人を選んで、その場で予約が入るところまで触れます。',
    pages: [['', 'はじめに'], ['/menu', 'メニュー'], ['/style', '髪の例'], ['/salon', '人と店'], ['/yoyaku', 'ご予約']],
    langs: ['ja'],
    does: [
      ['空いている時間から選んで、その場で予約が入ります。変更も、取り消しもできます', 'すべてのプラン'],
      ['スマホでは、どこを読んでいても、画面の下に「予約する」が出ています', 'すべてのプラン'],
      ['予約が入ると、お店とお客さまの両方に、確認のメールが届きます', 'すべてのプラン'],
      ['「今週、空いていますか？」には、チャットが夜中でも答えます', 'Lite から'],
      ['写真は AI で作りました。写っている人も、実在しません', 'すべてのプラン'],
    ],
    start: ['/laruHP/studio?industry=beauty&sample=yuian', 'この形で作りはじめる'],
    note: '見本のために作った、架空の美容室です。予約は、お使いのブラウザの中だけに残ります。メールも届きません。チャットは、決まった答えを返します。',
  },
  {
    slug: 'ryokan', industry: 'hotel', kind: '旅館・ホテル', name: '旅宿 みなも',
    lead: '沢沿いに六室だけの、山の宿。泊まる一日を写真で見せて、空き状況の問い合わせまで迷わず進めるようにしています。',
    pages: [['', 'はじめに'], ['/rooms', 'お部屋'], ['/bath', '湯'], ['/dinner', 'お食事'], ['/guide', 'ご案内'], ['/stay', 'ご予約']],
    langs: ['ja', 'en', 'zh', 'ko'],
    does: [
      ['料金表で選んだ部屋が、そのまま問い合わせの欄に入ります', 'すべてのプラン'],
      ['お迎えの時間や食べられないもののことは、チャットが答えます', 'Lite から'],
      ['見ているページのまま、英語・中国語・韓国語に替わります', 'HP + Bot + SEO'],
      ['写真は AI で作りました。LARU HP の中でも作れます', 'すべてのプラン'],
    ],
    start: ['/laruHP/studio?industry=hotel&sample=ryokan', 'この形で作りはじめる'],
    note: '見本のために作った、架空の宿です。フォームは、送ってもどこにも届きません。チャットは、決まった答えを返します。',
  },
  {
    slug: 'kurashi', industry: 'construction', kind: '工務店・リフォーム', name: '暮らし設計室',
    lead: '一年に六棟だけの、木の家の工務店。建てた家の広さと費用まで見せて、相談の申し込みへつなげています。',
    pages: [['', 'はじめに'], ['/works', 'つくった家'], ['/how', '家ができるまで'], ['/cost', '費用'], ['/about', '会社のこと'], ['/soudan', 'ご相談']],
    langs: ['ja'],
    does: [
      ['費用の表で選んだ広さが、そのまま相談の欄に入ります', 'すべてのプラン'],
      ['お知らせの記事を公開すると、写真つきでトップにならびます', 'すべてのプラン'],
      ['費用や土地のことは、チャットが答えます', 'Lite から'],
      ['写真は AI で作りました。LARU HP の中でも作れます', 'すべてのプラン'],
    ],
    start: ['/laruHP/studio?industry=construction&sample=kurashi', 'この形で作りはじめる'],
    note: '見本のために作った、架空の工務店です。建てた家も、費用も、作ったものです。フォームは、送ってもどこにも届きません。チャットは、決まった答えを返します。',
  },
  {
    slug: 'kissa', industry: 'restaurant', kind: '飲食店・カフェ', name: '喫茶 余白',
    lead: '席が九つの、静かな喫茶店。写真と値段だけのお品書きを見せて、席と豆の取り置きを、一つの欄で受けられるようにしています。',
    pages: [['', 'はじめに'], ['/menu', 'メニュー'], ['/mame', '豆'], ['/mise', '店のこと'], ['/seki', '席と取り置き']],
    langs: ['ja'],
    does: [
      ['写真の下に品名と値段を入れると、お品書きの形にならびます', 'すべてのプラン'],
      ['値段表で選んだ豆が、そのまま取り置きの欄に入ります', 'すべてのプラン'],
      ['何時まで開いているか、仕事をしてもいいかは、チャットが答えます', 'Lite から'],
      ['写真は AI で作りました。LARU HP の中でも作れます', 'すべてのプラン'],
    ],
    start: ['/laruHP/studio?industry=restaurant&sample=kissa', 'この形で作りはじめる'],
    note: '見本のために作った、架空のお店です。フォームは、送ってもどこにも届きません。チャットは、決まった答えを返します。',
  },
  {
    slug: 'daidokoro', industry: 'blog', kind: 'ブログ・アフィリエイト', name: 'ひとりの台所',
    lead: '一人暮らしの台所の道具を、使った人の言葉で書くブログ。話したことが記事になり、広告のリンクを貼ると、商品のカードが入ります。',
    pages: [['', 'トップ'], ['/post/hachi-15cm', '記事'], ['/tools', '使っている物'], ['/about', '書いている人'], ['/contact', 'お問い合わせ']],
    langs: ['ja'],
    does: [
      ['広告のリンクを貼るだけで、商品のカードと比べる表になります', '独自ドメインで公開したとき'],
      ['「PR」の表示と、広告の断り書きは、自動で出ます', '独自ドメインで公開したとき'],
      ['記事を公開すると、写真つきでトップにならびます', 'すべてのプラン'],
      ['写真は AI で作りました。LARU HP の中でも作れます', 'すべてのプラン'],
    ],
    start: ['/laruHP/affiliate', 'アフィリエイトのサイトを作りはじめる'],
    note: '見本のために作った、架空の人のブログです。広告のリンクは、押してもお店のページへは行きません。',
  },
];

function Frame({ kind, src, live, poster, alt, width, height }: { kind: 'pc' | 'sp'; src: string; live: boolean; poster: React.ReactNode; alt: string; width: number; height: number }) {
  const box = useRef<HTMLDivElement>(null), [scale, setScale] = useState(0);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const fit = () => setScale(el.clientWidth / width);
    fit();
    const watch = new ResizeObserver(fit);
    watch.observe(el);
    return () => watch.disconnect();
  }, [width]);
  return (
    <div className={`dm-frame dm-${kind}`}>
      {kind === 'pc' && <div className="dm-bar" aria-hidden="true"><i /><i /><i /></div>}
      <div ref={box} className="dm-screen" style={{ aspectRatio: `${width} / ${height}` }}>
        {live && scale > 0
          ? <iframe key={src} src={src} title={alt} width={width} height={height} style={{ transform: `scale(${scale})` }} />
          : poster}
      </div>
    </div>
  );
}

function Sample({ s, at, first }: { s: Shown; at: string; first: boolean }) {
  const [live, setLive] = useState(false), [lang, setLang] = useState('ja'), [page, setPage] = useState('');
  const base = `${at}/${s.slug}`, url = `${base}${page}${lang === 'ja' ? '' : `?lang=${lang}`}`, img = `/studio/samples/${s.slug}`;
  const pick = (set: (v: string) => void, v: string) => { set(v); setLive(true); };
  return (
    <section className="dm-sample" aria-labelledby={`dm-${s.slug}`}>
      <div className="dm-stage">
        <Frame kind="pc" src={url} live={live} width={1280} height={800} alt={`${s.name}（パソコンの画面）`} poster={
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`${img}/pc-1600.webp`} srcSet={`${img}/pc-800.webp 800w, ${img}/pc-1600.webp 1600w`} sizes="(max-width:760px) 100vw, 900px" width={1600} height={1000} alt={`${s.name}の見本サイト。パソコンで見たところ`} {...(first ? { fetchPriority: 'high' as const } : { loading: 'lazy' as const })} />} />
        <Frame kind="sp" src={url} live={live} width={390} height={844} alt={`${s.name}（スマホの画面）`} poster={
          // eslint-disable-next-line @next/next/no-img-element
          <img src={`${img}/sp-780.webp`} width={780} height={1688} alt={`${s.name}の見本サイト。スマホで見たところ`} loading="lazy" />} />
        {!live && <button type="button" className="dm-touch" onClick={() => setLive(true)}><Hand size={18} aria-hidden="true" />ここで触る</button>}
      </div>
      <div className="dm-tools">
        <div role="group" aria-label="ページ">{s.pages.map(([v, n]) => <button key={v} type="button" aria-pressed={page === v} onClick={() => pick(setPage, v)}>{n}</button>)}</div>
        {s.langs.length > 1 && <div role="group" aria-label="言葉">{s.langs.map((v) => <button key={v} type="button" aria-pressed={lang === v} lang={v} onClick={() => pick(setLang, v)}>{LANG_NAMES[v]}</button>)}</div>}
      </div>
      <div className="dm-about">
        <div>
          <p className="dm-kind">{s.kind}</p>
          <h2 id={`dm-${s.slug}`}>{s.name}</h2>
          <p className="dm-lead">{s.lead}</p>
          <div className="dm-actions">
            <a className="dm-button" href={url}>見本のサイトを開く<ArrowUpRight size={18} aria-hidden="true" /></a>
            <Link className="dm-link" href={`${LARUHP_APP_ORIGIN}${s.start[0]}`}>{s.start[1]}<ArrowUpRight size={15} aria-hidden="true" /></Link>
          </div>
          <p className="dm-note">{s.note}</p>
        </div>
        <dl>{s.does.map(([what, note]) => <div key={what}><dt>{what}</dt><dd>{note}</dd></div>)}</dl>
      </div>
    </section>
  );
}

export default function DemoClient({ samplesAt }: { samplesAt: string }) {
  const rest = INDUSTRIES.filter((x) => !SHOWN.some((s) => s.industry === x.id));
  return (
    <div className="dm">
      <header className="dm-header">
        <Link className="dm-wordmark" href="https://laruhp.com/" aria-label="LARU HP ホーム">LARU<span>HP</span><i aria-hidden="true" /></Link>
        <nav aria-label="ページの案内">
          <Link href="https://laruhp.com/plans">料金</Link>
          <Link href="https://laruhp.com/faq">よくある質問</Link>
        </nav>
        <Link className="dm-button dm-button-small" href={`${LARUHP_APP_ORIGIN}/laruHP/studio`}>作りはじめる<ArrowUpRight size={15} aria-hidden="true" /></Link>
      </header>
      <main>
        <div className="dm-head">
          <h1>完成したサイトを、<br /><em>先に歩いてみる。</em></h1>
          <p>LARU HP の部品だけで作った、見本のサイトです。<br />ページを移る。予約を入れる。言葉を替える。チャットで聞く。<br />ひと通り、このまま動きます。</p>
        </div>
        {SHOWN.map((s, i) => <Sample key={s.slug} s={s} at={samplesAt} first={i === 0} />)}
        <section className="dm-more" aria-labelledby="dm-more">
          <div>
            <h2 id="dm-more">ほかの業種は、<br /><em>下書きから。</em></h2>
            <p>業種を選ぶと、制作スタジオに、その業種の下書きが出ます。写真と言葉を替えながら、そのまま続きを作れます。</p>
          </div>
          <ul>{rest.map((x) => <li key={x.id}><Link href={`${LARUHP_APP_ORIGIN}/laruHP/studio?industry=${x.id}`}>{x.name}<ArrowUpRight size={15} aria-hidden="true" /></Link></li>)}</ul>
        </section>
        <section className="dm-final">
          <h2>次は、<br className="dm-sp" />あなたのサイトを。</h2>
          <Link className="dm-button dm-button-light" href={`${LARUHP_APP_ORIGIN}/laruHP/studio`}>自分のサイトをつくる<ArrowUpRight size={18} aria-hidden="true" /></Link>
          <p>{TERMS.freeScope}。月払いは初月0円です（{TERMS.minimumMonths}ヶ月の最低利用期間があります）。</p>
        </section>
      </main>
      <PublicFooter />
    </div>
  );
}
