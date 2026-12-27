'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { Check, Lock } from 'lucide-react';
import { AFF_CSS, cardHtml } from '@/lib/affiliate/render';
import type { AdItem } from '@/lib/affiliate/data';
import { ISSUE_TEXT, parseAds, type ShopLink } from '@/lib/affiliate/parse';

/*
  アフィリエイトの案内（laruhp.com/affiliate）の、動く所。2026-12-28
  ・絵の代わりに、本物を動かす：商品カードは、お客さまのサイトに出るものと同じ部品（lib/affiliate/render.ts）。貼ったリンクの読み取りも同じ（lib/affiliate/parse.ts）
  ・中の話は、見本のブログ「ひとりの台所」（lib/samples/daidokoro.ts）から。実在の人・商品ではない
  ・入れたリンクは、どこにも送らない（この画面の中だけで読み取る）。カードのボタンは、どこへも開かない
*/
const P = '/studio/samples/daidokoro';

/** 見えてから動かす */
function useSeen<T extends HTMLElement>(margin = '-15% 0px'): [React.RefObject<T | null>, boolean] {
  const ref = useRef<T>(null), [seen, setSeen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || seen) return;
    const io = new IntersectionObserver((xs) => { if (xs.some((x) => x.isIntersecting)) { setSeen(true); io.disconnect(); } }, { rootMargin: margin });
    io.observe(el);
    return () => io.disconnect();
  }, [margin, seen]);
  return [ref, seen];
}
const still = () => typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion:reduce)').matches;

/* ── 話したことが、記事のどこになったか ── */
const TOLD: ReadonlyArray<{ ask: string; said: string }> = [
  { ask: 'どのくらい', said: '引っ越した日に、つなぎで買った。もう 3 年' },
  { ask: '選ぶとき', said: '21cm は、一人には大きすぎた。15cm がちょうどいい' },
  { ask: 'よかった所', said: 'うどんが一玉、ちょうど入る。重ねてしまえる' },
  { ask: '困った所', said: '電子レンジには使えない' },
];
/** 文の中の [番号]…[/] が、話のどれから来たか */
const MADE: ReadonlyArray<ReadonlyArray<string | [number, string]>> = [
  [[0, '引っ越した日に、つなぎのつもりで買った鉢を、もう 3 年使っています。'], 'いちばん出番が多いのは、めん類でした。'],
  [[1, 'はじめに買った 21cm は、一人には大きすぎました。一人分なら 15cm。'], [2, 'うどんがちょうど一玉入って、重ねてしまえます。']],
  [[3, '電子レンジには使えません。'], '温めるものは、別の器にしています。'],
];
export function Told() {
  const [ref, seen] = useSeen<HTMLDivElement>(), [at, setAt] = useState(0), [mine, setMine] = useState(false);
  // はじめの一回りだけ、順に見せる。触ったら、その人にまかせる
  useEffect(() => {
    if (!seen || mine || still() || at >= TOLD.length - 1) return;
    const t = window.setTimeout(() => setAt((x) => x + 1), 2300);
    return () => window.clearTimeout(t);
  }, [at, mine, seen]);
  const pick = (i: number) => { setMine(true); setAt(i); };
  return (
    <div className="al-told" ref={ref}>
      <div className="al-memo">
        <p className="al-cap">話したこと</p>
        <ul>{TOLD.map((x, i) => <li key={x.ask}><button type="button" aria-pressed={at === i} onClick={() => pick(i)} onMouseEnter={() => pick(i)}><small>{x.ask}</small>{x.said}</button></li>)}</ul>
      </div>
      <div className="al-made">
        <p className="al-cap">記事になったところ</p>
        <h3>一人分の鉢を、3 年使って分かったこと</h3>
        {MADE.map((line, n) => <p key={n}>{line.map((x, i) => (typeof x === 'string' ? <span key={i}>{x}</span> : <mark key={i} data-on={at === x[0] || undefined}>{x[1]}</mark>))}</p>)}
      </div>
    </div>
  );
}

/* ── 貼ってみる ── */
const LINK = 'https://px.a8.net/svt/ejp?a8mat=SAMPLE+HACHI+0&a8ejpredirect=https%3A%2F%2Fexample.com%2Fhachi', DOT = 'https://www13.a8.net/0.gif?a8mat=SAMPLE+HACHI+0', NAME = '粉引きの鉢 15cm';
const CODE = `<a href="${LINK}" rel="nofollow">${NAME}</a>\n<img border="0" width="1" height="1" src="${DOT}" alt="">`;
const RAKUTEN: ShopLink = { asp: 'rakuten', url: 'https://hb.afl.rakuten.co.jp/ichiba/sample/?pc=https%3A%2F%2Fexample.com%2Fhachi', label: '楽天で見る' };
const MORE = [['photo', '写真を足す'], ['note', 'ひとことを足す'], ['shop', '楽天のリンクも足す']] as const;
type More = (typeof MORE)[number][0];
/** 見本のカードのボタンは、どこへも開かない（リンクの行き先を外してから出す） */
const quiet = (html: string) => html.replace(/ href="[^"]*" target="_blank"/g, ' href="#sample-ad"');

export function PasteTry() {
  const [ref, seen] = useSeen<HTMLDivElement>('-30% 0px');
  const [step, setStep] = useState<0 | 1 | 2>(0), [touched, setTouched] = useState(false), [more, setMore] = useState<Record<More, boolean>>({ photo: false, note: false, shop: false });
  const [own, setOwn] = useState(false), [text, setText] = useState(''), [said, setSaid] = useState('');
  const ads = useMemo(() => (own && text.trim() ? parseAds(text) : null), [own, text]);
  const item = useMemo<AdItem | null>(() => {
    const at = '2026-12-28T00:00:00Z';
    if (own) { const x = ads?.ads[0]; return x ? { id: 'try00000', name: x.name || '（商品の名前は、自分で入れます）', note: '', photo: '', shops: ads.ads.filter((y) => !y.name || y.name === x.name).slice(0, 3).map((y) => ({ ...y.shop, banner: undefined })), at } : null; } // 広告の絵は、ここでは読み込まない（貼った人の広告が、この案内のページに出たことにならないように）
    const x = parseAds(CODE).ads[0];
    return step === 2 && x ? { id: 'try00000', name: x.name, note: more.note ? '3 年使って、週に 4 回は出しています。欠けは 1 回もありません。' : '', photo: more.photo ? `${P}/bowls.t87.w1200.webp` : '', shops: more.shop ? [x.shop, RAKUTEN] : [x.shop], at } : null;
  }, [ads, more, own, step]);
  // 見えてから少し待っても押されなければ、一度だけ、こちらで貼ってみせる
  useEffect(() => { if (!seen || touched || own || step) return; const t = window.setTimeout(() => setStep(1), 1800); return () => window.clearTimeout(t); }, [own, seen, step, touched]);
  // はじめに大事な所へ印を付けて、それからカードにする
  useEffect(() => { if (step !== 1) return; const t = window.setTimeout(() => setStep(2), still() ? 0 : 1100); return () => window.clearTimeout(t); }, [step]);
  useEffect(() => { if (!said) return; const t = window.setTimeout(() => setSaid(''), 3200); return () => window.clearTimeout(t); }, [said]);
  const stop = (e: React.MouseEvent) => { if ((e.target as Element).closest('a')) { e.preventDefault(); setSaid('見本なので、お店のページは開きません。'); } };
  const problem = own && ads && !ads.ads.length ? ISSUE_TEXT[ads.issues[0] ?? 'empty'] : '';
  return (
    <div className="al-try" ref={ref}>
      <style href="laru-aff" precedence="medium">{AFF_CSS}</style>
      <div className="al-code">
        <p className="al-cap">{own ? 'あなたのリンク' : '広告の会社でもらうコード'}</p>
        {own ? <textarea value={text} onChange={(e) => setText(e.target.value)} rows={8} spellCheck={false} autoCapitalize="none" placeholder="ここに貼ってください（コードでも、URL だけでも読み取ります）" aria-label="広告の会社でもらったリンク" />
          : <pre data-step={step}><code>{'<a href="'}<b data-n="行き先">{LINK}</b>{'" rel="nofollow">'}<b data-n="商品の名前">{NAME}</b>{'</a>\n<img border="0" width="1" height="1" src="'}<b data-n="数えるための画像">{DOT}</b>{'" alt="">'}</code></pre>}
        <div className="al-code-foot">
          {!own && <button type="button" className={step === 2 ? 'gd-button al-again' : 'gd-button'} onClick={() => { setTouched(true); setStep(step === 2 ? 0 : 1); if (step === 2) setMore({ photo: false, note: false, shop: false }); }}>{step === 2 ? 'もう一度、貼る前に戻す' : '貼ってみる'}</button>}
          <button type="button" className="al-switch" onClick={() => { setTouched(true); setOwn(!own); setStep(own ? 2 : 0); }}>{own ? '見本にもどす' : '自分のリンクで試す'}</button>
        </div>
        {own && <p className="al-tiny">入れたリンクは、どこにも送りません。この画面の中だけで読み取ります。</p>}
      </div>
      <div className="al-out" aria-live="polite">
        {item ? <div className="al-card" key={own ? 'own' : 'sample'} onClickCapture={stop} dangerouslySetInnerHTML={{ __html: quiet(cardHtml(item, { preview: true })) }} />
          : <p className="al-empty">{problem || (own ? '貼ると、ここに商品カードが出ます。' : step === 1 ? '読み取っています' : 'ここに、商品カードが出ます。')}</p>}
        {!own && <div className="al-more" role="group" aria-label="カードに足す" data-on={step === 2 || undefined}>{MORE.map(([k, n]) => <button key={k} type="button" aria-pressed={more[k]} disabled={step !== 2} onClick={() => setMore((o) => ({ ...o, [k]: !o[k] }))}>{more[k] && <Check size={15} aria-hidden="true" />}{n}</button>)}</div>}
        <p className="al-said" role="status">{said}</p>
      </div>
    </div>
  );
}

/* ── 7 つの道しるべ ── */
const Scene = {
  theme: <div className="al-s-theme"><p>一人暮らしの台所の道具</p><p>はじめての手帳と、続くペン</p><p>ベランダで育てる野菜</p><p>子どもと行った、近くの公園</p></div>,
  // eslint-disable-next-line @next/next/no-img-element
  site: <div className="al-s-site"><div aria-hidden="true"><i /><i /><i /></div><img src={`${P}/pc-800.webp`} width={800} height={500} alt="できあがったサイトの、トップのページ" loading="lazy" /></div>,
  posts: <div className="al-s-form"><p><small>何について</small>粉引きの鉢 15cm</p><p><small>どのくらい使いましたか</small>3 年。週に 4 回くらい</p><p><small>よかった所</small>うどんが一玉、ちょうど入る</p><p><small>困った所</small>電子レンジには使えない</p><b>記事にする</b></div>,
  domain: <div className="al-s-domain"><p><Lock size={17} aria-hidden="true" />hitori-daidokoro.com</p><small>自分だけの住所で、公開しています</small></div>,
  asp: <div className="al-s-asp"><p><span><small>サイトの名前</small>ひとりの台所</span><i>コピー</i></p><p><span><small>サイトの URL</small>https://hitori-daidokoro.com</span><i>コピー</i></p><p><span><small>サイトの紹介</small>一人暮らしの台所の道具を、使って確かめて書いています。</span><i>コピー</i></p></div>,
  links: <div className="al-s-card"><div className="al-card" dangerouslySetInnerHTML={{ __html: quiet(cardHtml({ id: 'road0000', name: NAME, note: '3 年使って、週に 4 回は出しています。', photo: `${P}/bowls.t87.w1200.webp`, shops: [{ asp: 'a8', url: LINK, label: 'お店で見る' }, RAKUTEN], at: '' }, { preview: true })).replace(/<a /g, '<a tabindex="-1" aria-hidden="true" ') }} /></div>,
  grow: <div className="al-s-grow"><table><thead><tr><th scope="col">記事</th><th scope="col">読まれた</th><th scope="col">押された</th></tr></thead><tbody>{([['一人分の鉢を、3 年使って…', 820, 96], ['小さい台所の、まな板の…', 540, 41], ['鉄のフライパンは、18cm…', 480, 52]] as const).map(([t, v, c]) => <tr key={t}><th scope="row">{t}</th><td>{v}</td><td>{c}</td></tr>)}</tbody></table><p><small>次に書くとよい記事</small>一枚目に買うなら、どの大きさにするか</p></div>,
} as const;
const ROAD: ReadonlyArray<{ key: keyof typeof Scene; title: string; text: string }> = [
  { key: 'theme', title: 'テーマを決める', text: '好きなことや、長く使っている物から決めます。思いつかないときは、AI が案を 5 つ出します。' },
  { key: 'site', title: 'サイトを用意する', text: '名前を決めると、サイトの形ができます。色も写真も言葉も、あとから替えられます。' },
  { key: 'posts', title: 'はじめの記事を 3 本', text: '使った長さ、よかった所、困った所を、短い言葉で入れます。できた記事は、公開したときと同じ見た目のまま直せます。' },
  { key: 'domain', title: '独自ドメインで公開する', text: '自分だけの住所を買って、つなぎます。広告を載せるのは、このあとです。広告の会社に登録するときにも聞かれます。' },
  { key: 'asp', title: '広告の会社に登録する', text: '登録は無料です。聞かれることは、コピーできる形で出しておきます。まず 2 つで十分です。' },
  { key: 'links', title: 'もらったリンクを貼る', text: '貼ると、商品カードになります。写真とひとことを足して、記事に入れます。' },
  { key: 'grow', title: '育てる', text: '読まれた数と、押された数を見て、次に書く記事を決めます。' },
];
export function Road() {
  const [at, setAt] = useState(0);
  return (
    <ol className="al-road">{ROAD.map((x, i) => (
      <li key={x.key} data-on={i === at || undefined}>
        <button type="button" aria-expanded={i === at} aria-controls={`al-${x.key}`} onClick={() => setAt(i)}><i aria-hidden="true">{i + 1}</i>{x.title}</button>
        <div id={`al-${x.key}`} className="al-scene" hidden={i !== at}><div className="al-stage" data-scene={x.key}>{Scene[x.key]}</div><p>{x.text}</p></div>
      </li>))}
    </ol>
  );
}
