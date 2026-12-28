/*
  「お知らせ・記事の一覧」の節の、ならべ方と、その CSS。2026-12-28
  お店のお知らせにも、ブログにも使う。ブログの着せ替え（lib/affiliate/looks.ts）は、ここの形と、最初の画面の「題の見せ方」・配色・書体の組み合わせ。
  記事 1 本のページ（components/PostArticle.tsx）も、トップの一覧の形にそろえる（postStyle）＝選ぶ所は 1 つで、サイト全体がそろう

    list  文字のならび（前からの形）
    cards 写真つきのカード（前からの形）
    lead  雑誌：1 本目を大きく、そのあとをカードで
    diary 日記：日付が主役。月ごとに区切る
    photo 写真：写真を大きく、題は小さく
    rank  番号つき：この 30 日に、よく読まれた順。読まれた記事が 3 本たまるまでは、節ごと出さない（順位が無いのに、あるように見せない）
    paper 新聞：段組みと罫線。文字で読ませる
    pop   太い線の、にぎやかなカード
    cover 映画：1 本目の写真を横いっぱいに敷いて、その上に題
*/
export const NEWS_LOOKS = ['list', 'cards', 'lead', 'diary', 'photo', 'rank', 'paper', 'pop', 'cover'] as const;
export type NewsLook = (typeof NEWS_LOOKS)[number];
export const newsLook = (v: unknown): NewsLook => ((NEWS_LOOKS as readonly unknown[]).includes(v) ? v as NewsLook : 'list');
export const NEWS_LOOK_OPTIONS: ReadonlyArray<{ value: NewsLook; label: string }> = [
  { value: 'list', label: '文字のならび' }, { value: 'cards', label: '写真つきのカード' }, { value: 'lead', label: '1 本目を大きく（雑誌のように）' }, { value: 'cover', label: '1 本目の写真を横いっぱいに（映画のように）' }, { value: 'photo', label: '写真を大きく' },
  { value: 'diary', label: '日付を大きく（日記のように）' }, { value: 'paper', label: '段組み（新聞のように）' }, { value: 'pop', label: '太い線のカード' }, { value: 'rank', label: 'よく読まれている順（番号つき）' },
];
/** 一覧の外の箱の名前（CSS）。list と cards は、以前に公開した HTML と同じ名前のまま */
export const newsClass = (look: NewsLook): string => (look === 'list' ? 'lhp-news' : look === 'cards' ? 'lhp-news lhp-news-cards' : `lhp-news lhp-nw-${look}`);

/** 編集画面と、記事の無いあいだに出す文 */
export const NEWS_SOON: Record<'new' | 'rank', string> = { new: '公開したページでは、ここに記事が新しい順に並びます。', rank: '公開したページでは、ここに、よく読まれている記事が順番に並びます。読まれた記事が 3 本たまるまでは、出ません。' };

const TITLE = 'display:block;min-width:0;word-break:auto-phrase;text-wrap:pretty';
const LINE = 'var(--lhp-rule,var(--lhp-d-line,#e5e7eb))';
const CLAMP = (n: number) => `display:-webkit-box;-webkit-box-orient:vertical;-webkit-line-clamp:${n};overflow:hidden`;
/** 形ごとの CSS。使っている形の分だけを、公開する HTML に入れる */
const CSS: Record<NewsLook, string> = {
  list: '', cards: '',
  lead: `
.lhp-nw-lead{max-width:1052px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:46px 30px;border-top:0}
.lhp-news-lead{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:0 clamp(26px,4.4vw,60px);align-items:center;color:inherit;text-decoration:none;padding-bottom:46px;border-bottom:1px solid ${LINE}}
.lhp-news-lead:only-child{border-bottom:0}
.lhp-news-lead .lhp-news-photo{aspect-ratio:4/3}
.lhp-news-lead .lhp-news-meta{margin:0 0 14px}
.lhp-news-lead .lhp-news-title{${TITLE};font-size:clamp(1.45rem,2.9vw,2.2rem);line-height:1.55;font-weight:var(--lhp-d-hw,600);letter-spacing:.02em}
.lhp-news-lead .lhp-news-text{display:block;margin-top:18px;font-size:.95rem;line-height:2;opacity:.84}
.lhp-news-lead:hover img{transform:scale(1.02)}
.lhp-news-lead-word{grid-template-columns:minmax(0,1fr)}
.lhp-nw-lead .lhp-news-tag{background:none;padding:0;border-radius:0;letter-spacing:.06em}
.lhp-nw-lead .lhp-news-card .lhp-news-photo{aspect-ratio:3/2}
@media(max-width:860px){.lhp-nw-lead{grid-template-columns:repeat(2,minmax(0,1fr));gap:32px 18px}.lhp-news-lead{grid-template-columns:minmax(0,1fr);padding-bottom:32px}.lhp-news-lead .lhp-news-in{padding-top:20px}.lhp-news-lead .lhp-news-text{margin-top:12px}}
@media(max-width:480px){.lhp-nw-lead .lhp-news-card .lhp-news-title{font-size:.92rem}.lhp-nw-lead .lhp-news-card .lhp-news-meta{flex-wrap:wrap;gap:2px 10px}}`,
  diary: `
.lhp-nw-diary{max-width:640px;border-top:0}
.lhp-news-ym{margin:46px 0 4px!important;font-size:.8rem!important;letter-spacing:.16em!important;color:var(--lhp-mute,#6b7280)}
.lhp-news-ym:first-child{margin-top:0!important}
.lhp-news-day{display:grid;grid-template-columns:3.2rem minmax(0,1fr) auto;gap:0 20px;align-items:start;padding:24px 0;border-top:1px solid ${LINE};color:inherit;text-decoration:none}
.lhp-news-dd{font-size:2.1rem;line-height:1;font-weight:400;font-variant-numeric:lining-nums tabular-nums;color:var(--lhp-accent-ink,#2563eb)}
.lhp-news-day .lhp-news-title{${TITLE};font-size:1.1rem;line-height:1.75}
.lhp-news-day .lhp-news-text{${CLAMP(2)};margin-top:6px;font-size:.88rem;line-height:1.95;opacity:.8;word-break:auto-phrase}
.lhp-news-day .lhp-news-photo{width:104px;aspect-ratio:1/1}
.lhp-news-day:hover .lhp-news-title{text-decoration:underline;text-underline-offset:6px;text-decoration-thickness:1px}
@media(max-width:520px){.lhp-news-day{grid-template-columns:2.2rem minmax(0,1fr) auto;gap:0 14px;padding:20px 0}.lhp-news-dd{font-size:1.55rem}.lhp-news-day .lhp-news-title{font-size:1rem}.lhp-news-day .lhp-news-photo{width:78px}}`,
  photo: `
.lhp-nw-photo{max-width:1052px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:30px 12px;border-top:0}
.lhp-news-shot{display:block;color:inherit;text-decoration:none}
.lhp-news-shot .lhp-news-photo{aspect-ratio:4/5;border-radius:0}
.lhp-news-shot .lhp-news-title{${TITLE};margin-top:12px;font-size:.84rem;font-weight:500;line-height:1.75}
.lhp-news-shot:hover img{transform:scale(1.03)}
.lhp-news-word{display:grid;align-content:center;height:100%;padding:11%;font-size:clamp(.95rem,1.9vw,1.4rem);line-height:1.8;word-break:auto-phrase}
@media(max-width:700px){.lhp-nw-photo{grid-template-columns:repeat(2,minmax(0,1fr));gap:22px 6px;margin-left:-16px;margin-right:-16px}.lhp-news-shot .lhp-news-title{padding:0 8px;margin-top:8px;font-size:.8rem}}`,
  rank: `
.lhp-nw-rank{max-width:860px;display:grid;gap:14px;border-top:0}
.lhp-news-rank{position:relative;display:grid;grid-template-columns:208px minmax(0,1fr);gap:0 24px;align-items:center;padding:14px 22px 14px 14px;border:1px solid ${LINE};border-radius:var(--lhp-r,12px);background:var(--lhp-card,#fff);color:var(--lhp-text,inherit);text-decoration:none;transition:border-color .2s}
.lhp-news-rank:hover{border-color:var(--lhp-accent-ink,#2563eb)}
.lhp-news-rank .lhp-news-photo{aspect-ratio:4/3;border-radius:calc(var(--lhp-r,12px)*.6)}
.lhp-news-no{position:absolute;z-index:1;top:-1px;left:-1px;display:grid;place-items:center;min-width:44px;height:44px;padding:0 8px;border-radius:var(--lhp-r,12px) 0 var(--lhp-r,12px) 0;background:var(--lhp-accent,#2563eb);color:var(--lhp-on-accent,#fff);font-size:1.2rem;font-weight:800;line-height:1;font-variant-numeric:lining-nums}
.lhp-news-rank:first-child .lhp-news-no{min-width:58px;height:58px;font-size:1.65rem}
.lhp-news-rank .lhp-news-meta{margin:0 0 6px}
.lhp-news-rank .lhp-news-title{${TITLE};font-size:1.08rem;line-height:1.65}
.lhp-news-rank:first-child .lhp-news-title{font-size:1.24rem}
.lhp-news-rank .lhp-news-text{${CLAMP(2)};margin-top:8px;font-size:.86rem;line-height:1.85;opacity:.82}
@media(max-width:560px){.lhp-news-rank{grid-template-columns:116px minmax(0,1fr);gap:0 14px;padding:10px 14px 10px 10px}.lhp-news-no,.lhp-news-rank:first-child .lhp-news-no{min-width:34px;height:34px;font-size:1rem}.lhp-news-rank .lhp-news-title,.lhp-news-rank:first-child .lhp-news-title{font-size:.95rem}.lhp-news-rank .lhp-news-text{display:none}}`,
  paper: `
.lhp-nw-paper{max-width:1052px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:32px 48px;border-top:0}
.lhp-news-col{position:relative;display:block;color:inherit;text-decoration:none}
.lhp-news-col:nth-child(n+3)::before{content:'';position:absolute;top:0;bottom:0;left:-24px;border-left:1px solid ${LINE}}
.lhp-news-col:nth-child(3n+2)::before{display:none}
.lhp-news-col .lhp-news-meta{margin:0 0 8px}
.lhp-nw-paper .lhp-news-tag{background:none;padding:0;border-radius:0}
.lhp-news-col .lhp-news-photo{aspect-ratio:3/2;border-radius:0;margin-bottom:14px}
.lhp-nw-paper .lhp-news-photo img{filter:grayscale(1) contrast(1.04);transition:filter .4s}
.lhp-nw-paper a:hover .lhp-news-photo img{filter:none}
.lhp-news-col .lhp-news-title{${TITLE};font-size:1.14rem;font-weight:var(--lhp-d-hw,800);line-height:1.7}
.lhp-news-col .lhp-news-text{display:block;margin-top:8px;font-size:.87rem;line-height:2;opacity:.86;text-align:justify}
.lhp-nw-paper .lhp-news-top{grid-column:1/-1;display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:0 48px;align-items:start;padding:0 0 32px;border-bottom:3px double var(--lhp-text,#111827)}
.lhp-nw-paper .lhp-news-top .lhp-news-photo{margin:0;aspect-ratio:4/3}
.lhp-news-top .lhp-news-title{font-size:clamp(1.5rem,3.2vw,2.5rem);line-height:1.5;letter-spacing:.03em}
.lhp-news-top .lhp-news-text{margin-top:16px;font-size:.95rem}
.lhp-nw-paper .lhp-news-top-word{grid-template-columns:minmax(0,1fr)}
.lhp-news-col:hover .lhp-news-title{text-decoration:underline;text-underline-offset:6px;text-decoration-thickness:1px}
.lhp-dress-mast:has(+ .lhp-nsec-paper) .lhp-dress-in{padding-top:clamp(20px,2.6vw,30px);border-top:5px solid currentColor}
.lhp-dress-mast:has(+ .lhp-nsec-paper) .lhp-hero-sub{border-style:solid solid double;border-width:1px 0 4px}
@media(max-width:900px){.lhp-nw-paper{grid-template-columns:repeat(2,minmax(0,1fr));gap:30px 40px}.lhp-news-col:nth-child(n+3)::before{display:block;left:-20px}.lhp-news-col:nth-child(2n+2)::before{display:none}.lhp-nw-paper .lhp-news-top{gap:0 30px}}
@media(max-width:600px){.lhp-nw-paper{grid-template-columns:minmax(0,1fr);gap:24px 0}.lhp-news-col:nth-child(n+2){padding:0 0 24px;border-bottom:1px solid ${LINE}}.lhp-news-col:nth-child(n)::before{display:none}.lhp-nw-paper .lhp-news-top{grid-template-columns:minmax(0,1fr);padding-bottom:24px}.lhp-nw-paper .lhp-news-top .lhp-news-photo{margin-bottom:18px}}`,
  pop: `
.lhp-nw-pop{max-width:1052px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:34px 28px;border-top:0;padding:0 8px 8px 0}
.lhp-news-pop{display:block;overflow:hidden;color:var(--lhp-text,inherit);text-decoration:none;background:var(--lhp-card,#fff);border:2.5px solid var(--lhp-text,#111827);border-radius:var(--lhp-r,18px);box-shadow:7px 7px 0 var(--lhp-accent,#2563eb);transition:transform .18s,box-shadow .18s}
.lhp-news-pop:nth-child(3n+2){box-shadow:7px 7px 0 var(--lhp-d-surface,#fde047)}
.lhp-news-pop:nth-child(3n){box-shadow:7px 7px 0 var(--lhp-text,#111827)}
.lhp-news-pop:hover{transform:translate(4px,4px);box-shadow:3px 3px 0 var(--lhp-text,#111827)}
.lhp-news-pop .lhp-news-photo{border-radius:0;border-bottom:2.5px solid var(--lhp-text,#111827)}
.lhp-news-pop .lhp-news-in{display:block;padding:16px 18px 20px}
.lhp-news-pop .lhp-news-meta{margin:0 0 8px;flex-wrap:wrap}
.lhp-news-pop .lhp-news-title{${TITLE};font-size:1.06rem;font-weight:800;line-height:1.65}
@media(max-width:860px){.lhp-nw-pop{grid-template-columns:repeat(2,minmax(0,1fr));gap:26px 20px}}
@media(max-width:520px){.lhp-nw-pop{grid-template-columns:minmax(0,1fr)}}`,
  cover: `
.lhp-nw-cover{max-width:1052px;display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:40px 24px;border-top:0}
.lhp-news-cover{position:relative;grid-column:1/-1;display:flex;align-items:flex-end;min-height:clamp(320px,42vw,500px);overflow:hidden;border-radius:var(--lhp-r,8px);background:var(--lhp-soft,var(--lhp-d-surface,#1f2937));color:#fff;text-decoration:none;isolation:isolate}
.lhp-news-cover .lhp-news-photo{position:absolute;inset:0;z-index:-2;aspect-ratio:auto;border-radius:0}
.lhp-news-cover::after{content:'';position:absolute;inset:0;z-index:-1;background:linear-gradient(180deg,rgba(8,10,14,0) 20%,rgba(8,10,14,.55) 58%,rgba(8,10,14,.88) 100%)}
.lhp-news-cover .lhp-news-in{display:block;padding:clamp(22px,4vw,46px);max-width:46rem}
.lhp-news-cover .lhp-news-meta{margin:0 0 12px}
.lhp-news-cover .lhp-news-date{color:rgba(255,255,255,.82)}
.lhp-news-cover .lhp-news-tag{background:rgba(255,255,255,.18);color:#fff}
.lhp-news-cover .lhp-news-title{${TITLE};font-size:clamp(1.45rem,3.3vw,2.5rem);line-height:1.5;font-weight:var(--lhp-d-hw,700);letter-spacing:.03em;text-shadow:0 1px 18px rgba(8,10,14,.5)}
.lhp-news-cover .lhp-news-text{${CLAMP(2)};margin-top:12px;font-size:.93rem;line-height:1.95;opacity:.92}
.lhp-news-cover-word{min-height:0;color:var(--lhp-text,inherit)}
.lhp-news-cover-word::after{display:none}
.lhp-news-cover-word .lhp-news-title{text-shadow:none}
.lhp-news-cover-word .lhp-news-date{color:var(--lhp-mute,#6b7280)}
.lhp-news-cover-word .lhp-news-tag{background:color-mix(in srgb,var(--lhp-accent-ink,#2563eb) 14%,transparent);color:var(--lhp-accent-ink,#2563eb)}
.lhp-nw-cover .lhp-news-card .lhp-news-photo{aspect-ratio:16/9}
@media(max-width:860px){.lhp-nw-cover{grid-template-columns:repeat(2,minmax(0,1fr));gap:28px 16px}}
@media(max-width:600px){.lhp-news-cover{min-height:116vw;margin:0 -8px}.lhp-news-cover-word{min-height:0}}
@media(max-width:480px){.lhp-nw-cover .lhp-news-card .lhp-news-title{font-size:.92rem}.lhp-nw-cover .lhp-news-card .lhp-news-meta{flex-wrap:wrap;gap:2px 10px}}`,
};
/** 節の見出し（h2）と一覧のあいだ：形ごとの、見出しの置き方 */
const HEAD_CSS = `
.lhp-nsec>.lhp-section-title{max-width:1052px;margin:0 auto 26px;text-align:left!important}
.lhp-nsec:is(.lhp-nsec-lead,.lhp-nsec-paper,.lhp-nsec-cover)>.lhp-section-title{font-size:.86rem;letter-spacing:.2em;font-weight:600}
.lhp-nsec-diary>.lhp-section-title{max-width:640px;font-size:.86rem;letter-spacing:.14em}
.lhp-nsec-photo>.lhp-section-title{font-size:.86rem;letter-spacing:.14em;font-weight:500}
.lhp-nsec-rank>.lhp-section-title{text-align:center!important}
.lhp-nsec-rank+.lhp-section{padding-top:0}
.lhp-nsec-pop>.lhp-section-title{font-weight:900}
.lhp-nsec>.lhp-news{margin-top:0}
/* 題字・小さい題のすぐ下では、上を詰める（記事を早く見せる） */
:is(.lhp-dress-mast,.lhp-dress-small)+.lhp-nsec{padding-top:clamp(28px,3.6vw,46px)}`;
export const newsCss = (looks: Iterable<NewsLook>): string => {
  const own = [...new Set(looks)].filter((x) => CSS[x]);
  return own.length ? `/* 記事の一覧の、ならべ方（lib/news-looks.ts） */${HEAD_CSS}${own.map((x) => CSS[x]).join('')}` : '';
};
/** 節の class に足す名前 */
export const newsSection = (look: NewsLook): string => (CSS[look] ? ` lhp-nsec lhp-nsec-${look}` : '');

/** 公開した HTML の、記事の一覧の形（出てくる順） */
export const looksIn = (html: string): NewsLook[] => [...html.matchAll(/ data-lhp-news="([a-z]+)"/g)].map((m) => newsLook(m[1]));
/** 記事 1 本のページの形：トップの一覧（よく読まれている順の節は、のぞく）にそろえる */
export const postStyle = (html: string | null | undefined): NewsLook => looksIn(String(html ?? '')).find((x) => x !== 'rank') ?? 'list';
