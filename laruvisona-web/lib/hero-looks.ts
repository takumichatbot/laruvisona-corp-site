/*
  「最初の画面」の節の、題の見せ方。2026-12-28
  いつもの形（写真を大きく・文字を重ねる・左右に分ける）は、お店のサイト向き。ブログや記事が主役のサイトでは、サイトの名前と記事を、すぐ見せる。
  ここの形では、写真は文字に重ねない（題の下、または横に置く）。

    mast  題字：サイトの名前を、雑誌や新聞の題のように大きく。名前の長さに合わせて、1 行におさまる大きさにする
    small 小さく：名前とひとことだけ。すぐ下から記事
    pop   太い線の箱に、大きな題
    band  うすい色の帯に、名前とひとこと（写真を入れると、右に出る）
    arch  帯の下を、ゆるく丸く
*/
export const HERO_LOOKS = ['mast', 'small', 'pop', 'band', 'arch'] as const;
export type HeroLook = (typeof HERO_LOOKS)[number];
export const heroLook = (v: unknown): HeroLook | '' => ((HERO_LOOKS as readonly unknown[]).includes(v) ? v as HeroLook : '');
/** 選べる形。plain はいつもの形（空にすると、編集画面の欄ごと消えるので、名前を付けておく） */
export const HERO_LOOK_OPTIONS: ReadonlyArray<{ value: HeroLook | 'plain'; label: string }> = [
  { value: 'plain', label: 'いつもの形' }, { value: 'mast', label: '題字のように大きく（雑誌・新聞）' }, { value: 'small', label: '小さく（すぐ下から記事）' }, { value: 'band', label: 'うすい色の帯に' }, { value: 'arch', label: 'うすい色の帯に（下を丸く）' }, { value: 'pop', label: '太い線の箱に入れる' },
];
const squash = (t: unknown) => String(t ?? '').replace(/\s+/g, '').toLowerCase();
/** いちばん長い行の長さ（全角を 1、英数字を 0.56 と数える） */
const wide = (t: string) => Math.max(1, ...t.split(/\r?\n/).map((l) => Array.from(l.trim()).reduce((n, c) => n + (/[\x20-\x7e]/.test(c) ? 0.56 : 1), 0)));

/** 節の HTML。文字は、呼ぶ側で逃がしてある（heading は、もとの文も渡す＝長さと、サイトの名前と同じかを見る） */
export function heroHtml(o: { look: HeroLook; heading: string; headingHtml: string; sub: string; button: string; photo: string; /** 文字をまん中に（帯のときだけ） */ center?: boolean; siteName: string; style: string; attrs: string }): string {
  // サイトの名前が題になっているときは、すぐ上のメニューの名前と 2 つならぶので、メニューの方を出さない（下の CSS）
  const named = (o.look === 'mast' || o.look === 'small') && !!squash(o.heading) && squash(o.heading) === squash(o.siteName);
  return `
<section data-lhp-anim class="lhp-dress lhp-dress-${o.look}${named ? ' lhp-dress-name' : ''}${o.photo ? ' lhp-dress-photo' : ''}${o.center && !o.photo ? ' lhp-dress-center' : ''}"${o.attrs} style="--lhp-n:${wide(o.heading).toFixed(1)};${o.style}">
  <div class="lhp-dress-in">
    <div class="lhp-dress-text">
      <h1>${o.headingHtml}</h1>
      <p class="lhp-hero-sub">${o.sub}</p>
      ${o.button}
    </div>
    ${o.photo ? `<div class="lhp-dress-pic">${o.photo}</div>` : ''}
  </div>
</section>`;
}

const BAND = `
:is(.lhp-dress-band,.lhp-dress-arch){padding-top:clamp(34px,5vw,62px);padding-bottom:clamp(36px,5.4vw,68px)}
:is(.lhp-dress-band,.lhp-dress-arch) h1{font-size:clamp(1.7rem,3.7vw,2.75rem);line-height:1.5}
:is(.lhp-dress-band,.lhp-dress-arch) .lhp-hero-sub{max-width:42em;margin:10px 0 0;font-size:1rem;line-height:1.95;opacity:.88}
.lhp-dress-center{text-align:center}
.lhp-dress-center .lhp-hero-sub{margin-left:auto;margin-right:auto}
:is(.lhp-dress-band,.lhp-dress-arch).lhp-dress-photo .lhp-dress-in{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:clamp(26px,4vw,52px);align-items:center}
:is(.lhp-dress-band,.lhp-dress-arch) .lhp-hero-img{width:100%;height:auto;aspect-ratio:4/3;object-fit:cover;border-radius:var(--lhp-img-r,12px)}
@media(max-width:760px){:is(.lhp-dress-band,.lhp-dress-arch).lhp-dress-photo .lhp-dress-in{grid-template-columns:minmax(0,1fr)}}`;
const CSS: Record<HeroLook, string> = {
  band: BAND,
  arch: `${BAND}
.lhp-dress-arch{border-radius:0 0 50% 50%/0 0 clamp(20px,3.4vw,44px) clamp(20px,3.4vw,44px);padding-bottom:clamp(48px,6.6vw,86px)}`,
  mast: `
.lhp-dress-mast{text-align:center;padding-top:clamp(30px,5.4vw,68px)}
.lhp-dress-mast h1{font-size:clamp(1.9rem,calc(min(100vw - 48px,1052px)/(var(--lhp-n)*1.12)),5.6rem);line-height:1.24;letter-spacing:.05em;margin-right:-.05em}
.lhp-dress-mast .lhp-hero-sub{max-width:none;margin:clamp(20px,3.2vw,38px) 0 0;padding:13px 0;border:solid currentColor;border-width:1px 0;font-size:.92rem;line-height:1.8;letter-spacing:.06em;opacity:1}
.lhp-dress-mast .lhp-dress-pic{margin-top:clamp(22px,3vw,36px)}
.lhp-dress-mast .lhp-hero-img{width:100%;height:auto;aspect-ratio:21/9;object-fit:cover;border-radius:var(--lhp-img-r,0)}
@media(max-width:600px){.lhp-dress-mast .lhp-hero-img{aspect-ratio:3/2}.lhp-dress-mast .lhp-hero-sub{font-size:.84rem;letter-spacing:.03em}}`,
  small: `
.lhp-dress-small{padding-top:clamp(30px,4.4vw,56px)}
.lhp-dress-small h1{font-size:clamp(1.3rem,2.3vw,1.7rem);line-height:1.6}
.lhp-dress-small .lhp-hero-sub{margin:6px 0 0;font-size:.92rem;line-height:1.9;opacity:.82}
.lhp-dress-small .lhp-dress-pic{margin-top:26px}
.lhp-dress-small .lhp-hero-img{width:100%;height:auto;aspect-ratio:21/9;object-fit:cover;border-radius:var(--lhp-img-r,0)}
.lhp-dress-small:has(+ .lhp-nsec-diary) .lhp-dress-in{max-width:640px}
@media(max-width:600px){.lhp-dress-small .lhp-hero-img{aspect-ratio:3/2}}`,
  pop: `
.lhp-dress-pop{padding-top:clamp(28px,4.6vw,60px);padding-bottom:clamp(36px,5vw,68px);border-bottom:2.5px solid currentColor}
.lhp-dress-pop .lhp-dress-text{position:relative;padding:clamp(24px,4vw,48px) clamp(20px,4vw,52px);background:var(--lhp-card,#fff);color:var(--lhp-text,inherit);border:2.5px solid var(--lhp-text,#111827);border-radius:var(--lhp-r,18px);box-shadow:10px 10px 0 var(--lhp-accent,#2563eb)}
.lhp-dress-pop h1{font-size:clamp(1.8rem,calc(min(100vw - 100px,900px)/(var(--lhp-n)*1.1)),4.2rem);line-height:1.3;font-weight:900}
.lhp-dress-pop .lhp-hero-sub{margin:12px 0 0;font-size:1rem;line-height:1.9;font-weight:500;opacity:1}
.lhp-dress-pop.lhp-dress-photo .lhp-dress-in{display:grid;grid-template-columns:minmax(0,7fr) minmax(0,5fr);gap:34px;align-items:stretch}
.lhp-dress-pop .lhp-hero-img{width:100%;height:100%;min-height:220px;object-fit:cover;border:2.5px solid var(--lhp-text,#111827);border-radius:var(--lhp-r,18px)}
@media(max-width:760px){.lhp-dress-pop.lhp-dress-photo .lhp-dress-in{grid-template-columns:minmax(0,1fr)}.lhp-dress-pop .lhp-hero-img{height:auto;aspect-ratio:3/2}.lhp-dress-pop .lhp-dress-text{box-shadow:7px 7px 0 var(--lhp-accent,#2563eb)}}`,
};
/** 使っている形の CSS（使っていないサイトには、何も入れない） */
export const heroCss = (looks: Iterable<HeroLook | ''>): string => {
  const own = [...new Set(looks)].filter((x): x is HeroLook => !!x);
  return own.length ? `/* 最初の画面の、題の見せ方（lib/hero-looks.ts） */
.lhp-dress{padding-left:24px;padding-right:24px}
@media(max-width:768px){.lhp-dress{padding-left:20px;padding-right:20px}}
@media(max-width:480px){.lhp-dress{padding-left:16px;padding-right:16px}}
.lhp-dress-in{max-width:1052px;margin:0 auto}
.lhp-dress h1{font-weight:var(--lhp-d-hw,700);letter-spacing:var(--lhp-d-ht,.02em);word-break:auto-phrase;text-wrap:balance}
.lhp-dress .lhp-btn-primary{margin-top:24px}
.lhp-dress-pic{position:relative}
.lhp-dress .lhp-hero-img{object-position:var(--lhp-hero-pos,center)}
@media(max-width:768px){.lhp-dress .lhp-hero-img{object-position:var(--lhp-hero-pos-sp,var(--lhp-hero-pos,center))}}
/* 題が、サイトの名前のとき：上のメニューには名前を出さず、まん中に */
body:has(.lhp-page:not([hidden]) .lhp-dress-name) .lhp-navbar-brand{display:none}
@media(min-width:601px){body:has(.lhp-page:not([hidden]) .lhp-dress-name) .lhp-navbar-inner{justify-content:center}body:has(.lhp-page:not([hidden]) .lhp-dress-name) .lhp-nav-menu{margin-left:0}}
@media(max-width:600px){body:has(.lhp-page:not([hidden]) .lhp-dress-name) .lhp-navbar-inner{justify-content:flex-end}}
/* 暗い配色でも、いまのページは線で示す（塗った札だと、題より目立つ） */
body:has(.lhp-dress) .lhp-navbar .lhp-nav-link.lhp-nav-active{background:none!important;color:inherit!important;opacity:1}${own.map((x) => CSS[x]).join('')}` : '';
};
