// サイト全体の見た目を、CSSを書かずに整えるための設定。
//
// これまで、色や余白や書体の細かい調整は customCss に手書きするしかなかった。
// 基準作品の美容室も、4,500文字ほどのCSSを人が書いて成り立っていた。
// それでは顧客は自分で直せないし、同じ調整を業種ごとに書き直すことになる。
//
// ここでは、顧客が言葉で選べる項目（文字の色・地の色・差し色・余白の広さ・
// 見出しの大きさ・角の丸み…）だけを持ち、CSSの生成はこちらで行う。
// 生成したCSSは公開HTMLと編集画面のプレビューの両方で同じものを使う。
//
// 互換性: settings.design が無いサイトは、これまでどおり何も足さない。
// 既存のサイトの見え方は変わらない。

import { DARK, inkOn, readableTheme, readableTint, veilOf, type GroundInk } from './readable';

export type SpaceScale = 'tight' | 'normal' | 'roomy' | 'airy';
export type ButtonShape = 'square' | 'soft' | 'pill';
export type PhotoRatio = '1:1' | '4:5' | '3:4' | '4:3' | '16:9';
export type TitleRule = 'none' | 'short' | 'underline';

export interface SiteDesign {
  /** 文字の色 */
  ink: string;
  /** 地の色 */
  bg: string;
  /** 差し色（ボタン・強調） */
  accent: string;
  /** 差し色の上に載る文字の色 */
  onAccent: string;
  /** 薄い面の色（カード・帯） */
  surface: string;
  /** 罫線の色 */
  line: string;
  /** 本文の大きさ（1 = 16px 相当） */
  bodyScale: number;
  /** 行の高さ */
  bodyLeading: number;
  /** 本文の字間（em） */
  bodyTracking: number;
  /** 見出しの大きさ（1 = 既定） */
  headingScale: number;
  /** 見出しの字間（em） */
  headingTracking: number;
  /** 見出しの太さ */
  headingWeight: number;
  /** 節と節のあいだの広さ */
  space: SpaceScale;
  /** 角の丸み（px） */
  radius: number;
  /** ボタンの形 */
  buttonShape: ButtonShape;
  /** 一行の読み幅（全角文字の数の目安） */
  readWidth: number;
  /** 写真の比率（ギャラリー） */
  photoRatio: PhotoRatio;
  /** 見出しの飾り線 */
  titleRule: TitleRule;
}

export const DEFAULT_DESIGN: SiteDesign = {
  ink: '#1f2937',
  bg: '#ffffff',
  accent: '#2563eb',
  onAccent: '#ffffff',
  surface: '#f7f8fa',
  line: '#e5e7eb',
  bodyScale: 1,
  bodyLeading: 1.9,
  bodyTracking: 0.01,
  headingScale: 1,
  headingTracking: 0.02,
  headingWeight: 700,
  space: 'normal',
  radius: 12,
  buttonShape: 'soft',
  readWidth: 34,
  photoRatio: '1:1',
  titleRule: 'none',
};

const SPACE_PAD: Record<SpaceScale, string> = {
  tight: 'clamp(32px,4.5vw,52px)',
  normal: 'clamp(44px,6vw,72px)',
  roomy: 'clamp(48px,7vw,80px)',
  airy: 'clamp(56px,8.5vw,104px)',
};

const BUTTON_RADIUS: Record<ButtonShape, string> = {
  square: '0px',
  soft: 'var(--lhp-d-r)',
  pill: '9999px',
};

const RATIO: Record<PhotoRatio, string> = {
  '1:1': '1/1', '4:5': '4/5', '3:4': '3/4', '4:3': '4/3', '16:9': '16/9',
};

/** 数値を範囲におさめる。設定画面の値をそのまま信用しない */
const clamp = (n: unknown, lo: number, hi: number, fallback: number) => {
  const v = typeof n === 'number' && Number.isFinite(n) ? n : fallback;
  return Math.min(hi, Math.max(lo, v));
};

/**
 * 色として安全に使える文字列だけを通す。
 * 設定は利用者が触れる値なので、CSSへそのまま差し込む前に形を確かめる。
 * `#fff` `#8a6a43` `rgb(0 0 0 / .3)` などを許し、それ以外は既定値に落とす。
 */
export function safeColor(v: unknown, fallback: string): string {
  if (typeof v !== 'string') return fallback;
  const s = v.trim();
  if (/^#[0-9a-f]{3}$|^#[0-9a-f]{4}$|^#[0-9a-f]{6}$|^#[0-9a-f]{8}$/i.test(s)) return s;
  if (/^rgba?\([0-9a-z.,%/\s]{1,60}\)$/i.test(s)) return s;
  if (/^hsla?\([0-9a-z.,%/\s]{1,60}\)$/i.test(s)) return s;
  if (/^[a-z]{3,20}$/i.test(s)) return s; // transparent, white ...
  return fallback;
}

/** 保存されている値を、範囲と形を確かめたうえで SiteDesign にそろえる */
export function normalizeDesign(raw: unknown): SiteDesign {
  const d = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const space = (['tight', 'normal', 'roomy', 'airy'] as const).includes(d.space as SpaceScale)
    ? d.space as SpaceScale : DEFAULT_DESIGN.space;
  const buttonShape = (['square', 'soft', 'pill'] as const).includes(d.buttonShape as ButtonShape)
    ? d.buttonShape as ButtonShape : DEFAULT_DESIGN.buttonShape;
  const photoRatio = (['1:1', '4:5', '3:4', '4:3', '16:9'] as const).includes(d.photoRatio as PhotoRatio)
    ? d.photoRatio as PhotoRatio : DEFAULT_DESIGN.photoRatio;
  const titleRule = (['none', 'short', 'underline'] as const).includes(d.titleRule as TitleRule)
    ? d.titleRule as TitleRule : DEFAULT_DESIGN.titleRule;
  return {
    ink: safeColor(d.ink, DEFAULT_DESIGN.ink),
    bg: safeColor(d.bg, DEFAULT_DESIGN.bg),
    accent: safeColor(d.accent, DEFAULT_DESIGN.accent),
    onAccent: safeColor(d.onAccent, DEFAULT_DESIGN.onAccent),
    surface: safeColor(d.surface, DEFAULT_DESIGN.surface),
    line: safeColor(d.line, DEFAULT_DESIGN.line),
    bodyScale: clamp(d.bodyScale, 0.85, 1.25, DEFAULT_DESIGN.bodyScale),
    bodyLeading: clamp(d.bodyLeading, 1.5, 2.3, DEFAULT_DESIGN.bodyLeading),
    bodyTracking: clamp(d.bodyTracking, 0, 0.12, DEFAULT_DESIGN.bodyTracking),
    headingScale: clamp(d.headingScale, 0.8, 1.4, DEFAULT_DESIGN.headingScale),
    headingTracking: clamp(d.headingTracking, 0, 0.2, DEFAULT_DESIGN.headingTracking),
    headingWeight: clamp(d.headingWeight, 200, 900, DEFAULT_DESIGN.headingWeight),
    space,
    radius: clamp(d.radius, 0, 32, DEFAULT_DESIGN.radius),
    buttonShape,
    readWidth: clamp(d.readWidth, 24, 46, DEFAULT_DESIGN.readWidth),
    photoRatio,
    titleRule,
  };
}

/**
 * 設定から、公開HTMLと編集プレビューの両方で使うCSSを作る。
 *
 * 既定のCSSより後ろに置く前提。customCss はさらに後ろに来るので、
 * 顧客が細かく上書きしたい場合はこれまでどおり書ける。
 */
export function designCss(raw: unknown): string {
  const d = readableTheme(normalizeDesign(raw));   // 読めない組み合わせだけ、読める色に（保存してある色は変えない）
  const pad = SPACE_PAD[d.space];
  const teamPhotoPx = (d.space === 'roomy' || d.space === 'airy') ? 148 : 120;
  const bodyPx = (16 * d.bodyScale).toFixed(2);
  const bodyPxSp = (15.5 * d.bodyScale).toFixed(2);
  return `
/* サイト全体の見た目（設定から生成。手書きのCSSではない） */
:root{
  --lhp-d-ink:${d.ink};
  --lhp-d-bg:${d.bg};
  --lhp-d-accent:${d.accent};
  --lhp-d-on-accent:${d.onAccent};
  --lhp-d-surface:${d.surface};
  --lhp-d-line:${d.line};
  --lhp-veil-c:${veilOf(d.ink, d.bg)};
  --lhp-text:${d.ink};
  --lhp-d-r:${d.radius}px;
  --lhp-d-btn-r:${BUTTON_RADIUS[d.buttonShape]};
  --lhp-d-read:${d.readWidth}em;
  --lhp-d-pad:${pad};
  --lhp-d-photo:${RATIO[d.photoRatio]};
  --lhp-d-hw:${d.headingWeight};
  --lhp-d-ht:${d.headingTracking}em;
  --lhp-r:${d.radius}px;
  --lhp-img-r:${d.radius}px;
  --lhp-btn-r:${BUTTON_RADIUS[d.buttonShape]};
  --lhp-accent:${d.accent};
  --lhp-on-accent:${d.onAccent};
  --lhp-accent-ink:${d.night ? d.onBg.accent : readableTint(d.accent, d.deep ? d.bg : d.surface) ?? d.accent};
}
body{color:var(--lhp-d-ink);background:var(--lhp-d-bg)}

/* 本文。和文は行を広めに取らないと、面として読みにくい */
.lhp-section p,.lhp-faq-a,.lhp-price-desc,.lhp-col p,.lhp-section-sub,.lhp-hours-note,.lhp-price-features li,.lhp-testimonial p,.lhp-card p,.lhp-info th,.lhp-info td{
  font-size:${bodyPx}px;line-height:${d.bodyLeading};letter-spacing:${d.bodyTracking}em;
}
@media(max-width:640px){
  .lhp-section p,.lhp-faq-a,.lhp-col p,.lhp-price-features li,.lhp-testimonial p,.lhp-card p,.lhp-info th,.lhp-info td{font-size:${bodyPxSp}px;line-height:${Math.max(1.5, d.bodyLeading - 0.1).toFixed(2)}}
}
/* 一行が長くなりすぎないように読み幅で止める */
.lhp-section > p,.lhp-section-sub,.lhp-hours-note{max-width:var(--lhp-d-read);margin-left:auto;margin-right:auto}
/* 左・右に寄せた見出しの補足は、見出しと同じ端にそろえる（まん中の読み幅に置くと、段がずれて見える）。表示の動きが style を書き直すと、コロンのあとに空きが入る */
.lhp-section:is([style*="text-align:left"],[style*="text-align: left"])>:is(h1,h2)+.lhp-section-sub{margin-left:0}
.lhp-section:is([style*="text-align:right"],[style*="text-align: right"])>:is(h1,h2)+.lhp-section-sub{margin-right:0}
.lhp-section > p + p{margin-top:1.4em}
/* FAQの外枠と営業時間表も、読み幅に合わせる（html-export.ts側は720px/400px固定） */
.lhp-faq{max-width:var(--lhp-d-read)}
.lhp-hours{max-width:var(--lhp-d-read)}

/* 見出し */
.lhp-section-title{
  font-size:clamp(${(20 * d.headingScale).toFixed(1)}px,${(3 * d.headingScale).toFixed(2)}vw,${(28 * d.headingScale).toFixed(1)}px);
  letter-spacing:${d.headingTracking}em;font-weight:${d.headingWeight};color:var(--lhp-text,var(--lhp-d-ink));
  margin-bottom:.9em;border-bottom:none;padding-bottom:0;
}
/* スライドの写真に重ねる見出しも、字の間は見出しと同じ */
.lhp-slide-cap .lhp-slide-title{letter-spacing:${d.headingTracking}em}
${d.titleRule === 'short' ? `/* 飾り線は、見出しの寄せに合わせる。中央寄せの見出しには inline style が付く */
.lhp-section-title::after{content:"";display:block;width:34px;height:1px;background:var(--lhp-d-accent);margin:.7em auto 0 0}
.lhp-section-title[style*="text-align:center"]::after,.lhp-cta .lhp-section-title::after{margin-left:auto;margin-right:auto}` : ''}
${d.titleRule === 'underline' ? `.lhp-section-title{border-bottom:1px solid var(--lhp-d-line);padding-bottom:.5em}` : ''}
/* 最初の画面の見出し。既定のままだと 1440px で 52px になり、和文だと
   1行に入る字数が少なくて意図しない所で折り返す。設定の「見出しの大きさ」で決める */
.lhp-hero h1{
  font-size:clamp(${(26 * d.headingScale).toFixed(1)}px,${(3.4 * d.headingScale).toFixed(2)}vw,${(42 * d.headingScale).toFixed(1)}px);
  letter-spacing:${(d.headingTracking + 0.02).toFixed(3)}em;font-weight:${d.headingWeight};line-height:1.6;
}
/* 料金の金額。html-export.ts側は2.2rem固定なので、見出しの大きさに連動させる */
.lhp-price-amount{font-size:${(2.2 * d.headingScale).toFixed(2)}rem}

/* 節の間隔 */
.lhp-section{padding-top:var(--lhp-d-pad);padding-bottom:var(--lhp-d-pad)}
.lhp-contact,.lhp-cta,.lhp-testimonials-bg{padding-top:var(--lhp-d-pad);padding-bottom:var(--lhp-d-pad)}
/* 文字を左に置く最初の画面：文字の左端を、メニューと下の節の左端にそろえる（前は、まん中の 720px の枠の左端だったので、どことも合っていなかった） */
.lhp-hero-left .lhp-hero-inner{max-width:1052px}
.lhp-hero-left .lhp-hero-content{max-width:720px}
/* 画面の幅いっぱいのスライド：見出しとのあいだを、ほかの節と同じだけ空ける。スマホで写真の下に置く文の地は、サイトの文字の色に */
.lhp-slides-wide>.lhp-section-title{margin-bottom:clamp(28px,3vw,40px)}
${inkOn(d.ink) === DARK ? '' : `@media(max-width:640px){.lhp-slide-cap,.lhp-slides-wide .lhp-slide-cap{background:var(--lhp-d-ink)}}`}
/* 文が 2 つ続くときは、1 つの文章のように。見出しの無い節（写真つきのカードなど）が文のすぐ下に来るときも、余白を二重にしない */
.lhp-text-block:has(+ .lhp-text-block){padding-bottom:0}
.lhp-text-block + .lhp-text-block{padding-top:1.5em}
.lhp-text-block + .lhp-section:not(.lhp-text-block):not(:has(> :is(h1,h2))){padding-top:0}
/* 写真のすぐ下に文が続くときも、1 つのまとまりに見えるように */
.lhp-section:has(> .lhp-img:last-child):has(+ .lhp-text-block){padding-bottom:clamp(22px,2.6vw,34px)}
.lhp-section:has(> .lhp-img:last-child) + .lhp-text-block{padding-top:0}
/* 見出しだけ（とひとこと）の節は、次の節と余白が二重になる */
.lhp-section:has(> :is(h1,h2):only-child),.lhp-section:has(> :is(h1,h2) + .lhp-section-sub:last-child){padding-bottom:0}
.lhp-section:has(> :is(h1,h2):only-child) + .lhp-section,.lhp-section:has(> :is(h1,h2) + .lhp-section-sub:last-child) + .lhp-section{padding-top:0}
/* ひとことの下は、少し空ける（カードのならびは、自分で上を空けているので 0） */
.lhp-section:has(> :is(h1,h2) + .lhp-section-sub:last-child) > .lhp-section-sub{margin-bottom:clamp(24px,2.6vw,34px)}
.lhp-section:has(> :is(h1,h2) + .lhp-section-sub:last-child):has(+ .lhp-section > .lhp-grid:first-child) > .lhp-section-sub{margin-bottom:0}

/* ボタン */
.lhp-btn-primary,.lhp-btn-cta,.lhp-price-btn,.lhp-form button{
  background:var(--lhp-d-accent);color:var(--lhp-d-on-accent);border-radius:var(--lhp-d-btn-r);
  min-height:52px;letter-spacing:.06em;
}
.lhp-btn-primary,.lhp-btn-cta{display:inline-flex;align-items:center;justify-content:center}
.lhp-price-btn{display:flex;align-items:center;justify-content:center}

/* 面と罫線 */
.lhp-card,.lhp-price-card,.lhp-testimonial{border:1px solid var(--lhp-d-line);border-radius:var(--lhp-d-r)}
/* おすすめの札。地色を薄い面にするので、文字色は本文と同じに戻す。
   既定のスタイルは濃い地を前提に白文字を当てており、そのままだと読めない */
.lhp-price-featured{background:var(--lhp-d-surface);border-color:var(--lhp-d-accent)}
.lhp-price-featured,.lhp-price-featured *{color:var(--lhp-text,var(--lhp-d-ink))}
/* 既定CSSは「おすすめの札は差し色の地」を前提に、中のボタンを白地にしている
   （.lhp-price-featured .lhp-price-btn{background:#fff}）。
   サイト全体の設定を使うと札の地は surface（明るい面）になるので、
   白地のままだと白い文字が白いボタンに乗って消える。
   札の中でも、ほかのボタンと同じ「差し色の地＋その上の文字色」にそろえる。 */
.lhp-price-featured .lhp-price-btn{background:var(--lhp-d-accent);color:var(--lhp-d-on-accent)}
.lhp-price-badge,.lhp-price-featured .lhp-price-badge{background:var(--lhp-d-accent);color:var(--lhp-d-on-accent);letter-spacing:.08em;align-self:flex-start;padding:4px 12px;border-radius:999px;line-height:1.5}
/* 値段の札・お客様の声の地も、配色に合わせる（既定は青みの灰色） */
.lhp-price{background:var(--lhp-d-surface);color:var(--lhp-accent-ink)}
.lhp-testimonials-bg{background:var(--lhp-d-surface)}
.lhp-faq-item{border:none;border-bottom:1px solid var(--lhp-d-line);border-radius:0}
.lhp-faq-q{min-height:56px}
.lhp-hours th,.lhp-hours td{border-bottom:1px solid var(--lhp-d-line)}
/* 会社概要の表・ご利用の流れの線も、配色の線の色に（濃い配色のときは、その地で読める線の色＝--lhp-rule が先に効く） */
.lhp-info,.lhp-info th,.lhp-info td{border-color:var(--lhp-rule,var(--lhp-d-line))}
.lhp-step:not(:last-child)::before{background:var(--lhp-rule,var(--lhp-d-line))}
.lhp-col{background:var(--lhp-d-surface);border-radius:var(--lhp-d-r)}
/* スライドの文字（スマホでは写真の下に出る）：サイトの地と文字の色で。既定の紺の帯は、配色を決めたサイトでは浮いて見える */
@media(max-width:640px){
  .lhp-slide-cap{background:none;padding:12px 4px 0}
  .lhp-slides-wide .lhp-slide-cap{background:none;padding:16px 20px 0}
  .lhp-slide-cap .lhp-slide-title,.lhp-slide-cap .lhp-slide-text{color:var(--lhp-text,var(--lhp-d-ink))}
}

/* 写真 */
.lhp-gallery-img{aspect-ratio:var(--lhp-d-photo);object-fit:cover;border-radius:var(--lhp-d-r)}
/* スタッフの丸写真。html-export.ts側の既定は96px（互換のため）。
   設定を持つサイトはここで少し大きくする */
/* スタッフの丸写真。既定CSSは96px固定で、参考作品は customCss で148pxへ
   広げていた。人の顔は小さいと誰だか分からないので、余白の広さに合わせて
   ここで決める（tight/normal は 120px、roomy/airy は 148px）。
   設定を1つ増やすより、選んだ「余白」に従うほうが迷わない。 */
.lhp-team-photo{width:${teamPhotoPx}px;height:${teamPhotoPx}px}

/* 入力欄。指で押せる大きさにする */
.lhp-form input,.lhp-form select,.lhp-form textarea{
  min-height:52px;font-size:16px;border-radius:var(--lhp-d-r);border:1px solid var(--lhp-d-line);
}
/* 送ったあとのお礼：配色に合わせる（既定は、どのサイトでも明るい緑だった） */
.lhp-form-success{background:var(--lhp-d-bg);border:1px solid var(--lhp-d-accent);border-radius:var(--lhp-d-r);color:var(--lhp-d-ink);font-weight:500;line-height:1.9}
/* ページのメニュー（いくつもページがあるサイト）：サイトの配色と書体に合わせる。いまのページは、黒い丸ではなく差し色の線で（2026-12-28） */
.lhp-navbar{background:var(--lhp-d-bg);border-color:var(--lhp-d-line);box-shadow:none;backdrop-filter:none}
.lhp-navbar-inner{height:64px}
.lhp-navbar-brand{font-size:1.0625rem;font-weight:${Math.max(500, d.headingWeight)};letter-spacing:${d.headingTracking}em;color:var(--lhp-d-ink)}
.lhp-navbar .lhp-nav-link{position:relative;border-radius:0;color:var(--lhp-d-ink);opacity:.78;letter-spacing:.04em}
.lhp-navbar .lhp-nav-link:hover{background:none;color:var(--lhp-d-ink);opacity:1}
.lhp-navbar .lhp-nav-link.lhp-nav-active{background:none!important;color:var(--lhp-d-ink)!important;opacity:1}
.lhp-navbar .lhp-nav-active::after{content:"";position:absolute;left:14px;right:14px;bottom:4px;height:2px;background:var(--lhp-d-accent)}
@media(max-width:480px){.lhp-navbar-inner{padding:0 16px}}
@media(max-width:600px){.lhp-navbar .lhp-nav-menu{top:64px;background:var(--lhp-d-bg);border-color:var(--lhp-d-line)}.lhp-navbar .lhp-nav-link{border-bottom:1px solid var(--lhp-d-line)}.lhp-navbar li:last-child .lhp-nav-link{border-bottom:none}.lhp-navbar .lhp-nav-active::after{right:auto;top:10px;bottom:10px;left:0;width:3px;height:auto}}
${groundCss(d)}`.trim();
}

/**
 * 濃い地・濃い面を選んだサイトだけに出す CSS（明るい配色のサイトには、何も出さない）。
 * もとの CSS は「白い札・灰色の文字」が前提なので、濃い地のままだと、見出しも説明も読めなかった。2026-12-22
 */
function groundCss(d: ReturnType<typeof readableTheme<SiteDesign>>): string {
  if (!d.night && !d.deep) return '';
  const vars = (g: GroundInk) => `color:${g.text};--lhp-text:${g.text};--lhp-mute:${g.mute};--lhp-accent-ink:${g.accent};--lhp-rule:${g.line};--lhp-warn:${g.warn};--lhp-soft-row:${g.row}`;
  // 白い箱の中：もとの色（濃い文字・灰色の説明）に戻す
  const paper = `color:#1f2937;--lhp-text:#1f2937;--lhp-mute:#4b5563;--lhp-accent-ink:${readableTint(d.accent, '#ffffff') ?? d.accent};--lhp-rule:#e5e7eb;--lhp-warn:#b91c1c;--lhp-soft-row:#fafafa`;
  const face = '.lhp-col,.lhp-testimonials-bg,.lhp-price-card.lhp-price-featured,.lhp-price,.lhp-on-surface';
  return `
/* 濃い色の配色：地と面のそれぞれで、読める文字の色に */
${d.night ? `:root{${vars(d.onBg)};--lhp-card:${d.surface};--lhp-soft:${d.surface}}
.lhp-card,.lhp-price-card,.lhp-testimonial{background:${d.surface}!important;border-color:${d.onSurface.line}!important}
.lhp-price-card.lhp-price-featured{border-color:${d.accent}!important}
.lhp-card,.lhp-price-card,.lhp-testimonial,.lhp-faq-a,.lhp-review-card,.lhp-mform-confirm,${face}{${vars(d.onSurface)}}
.lhp-navbar{background:${d.bg};border-color:${d.onBg.line};color:${d.onBg.text}}
.lhp-navbar :is(.lhp-navbar-brand,.lhp-nav-toggle){color:${d.onBg.text}}
.lhp-navbar .lhp-nav-link{color:${d.onBg.mute}}
.lhp-navbar .lhp-nav-link:hover{background:${d.surface};color:${d.onSurface.text}}
.lhp-navbar .lhp-nav-link.lhp-nav-active{background:${d.accent}!important;color:${d.onAccent}!important}
@media(max-width:600px){.lhp-navbar .lhp-nav-menu{background:${d.bg};border-color:${d.onBg.line}}}` : `${face}{${vars(d.onSurface)}}
.lhp-testimonial{background:#fff!important;${paper}}`}
.lhp-mg-card,.lhp-buy-card,.lhp-light{${paper}}
.lhp-shop-card,.lhp-mg-card,.lhp-buy-card{${paper};--lhp-d-ink:#1f2937;--lhp-d-surface:#f1f5f9;--lhp-d-line:#e2e8f0}
`;
}

/* ── 雰囲気の見本 ─────────────────────────────────────────────────────
   はじめての人が「どんな感じにしたいか」だけ選べば、色・書体・余白・
   角の丸みがまとめて決まる。あとから1項目ずつ直せる。            */

export interface DesignPreset {
  id: string;
  name: string;
  /** どんな店に向くか。専門用語を使わない */
  note: string;
  designStyle: string;
  fontFamily: string;
  design: SiteDesign;
}

export const DESIGN_PRESETS: DesignPreset[] = [
  {
    id: 'calm',
    name: '落ち着いた',
    note: '白と墨。文字を読ませたいとき。士業・教室・クリニック',
    designStyle: 'minimal',
    fontFamily: 'noto',
    design: {
      ...DEFAULT_DESIGN,
      ink: '#20262e', bg: '#ffffff', accent: '#2f5d7c', onAccent: '#ffffff',
      surface: '#f4f6f8', line: '#e3e7eb',
      bodyLeading: 1.95, bodyTracking: 0.015, headingWeight: 600, headingTracking: 0.04,
      space: 'normal', radius: 6, buttonShape: 'soft', readWidth: 34, titleRule: 'underline',
    },
  },
  {
    id: 'warm',
    name: 'やわらかい',
    note: '生成りと木の色。丸みのある形。カフェ・パン屋・子ども向け',
    designStyle: 'rounded',
    fontFamily: 'rounded',
    design: {
      ...DEFAULT_DESIGN,
      ink: '#3b332c', bg: '#fffdf9', accent: '#9a6430', onAccent: '#ffffff',   // 白い文字が読める濃さに（2026-12-22。前は #c98b4b で 2.9:1）
      surface: '#fbf4ea', line: '#ece0d2',
      bodyLeading: 1.95, bodyTracking: 0.02, headingWeight: 700, headingTracking: 0.02,
      space: 'normal', radius: 20, buttonShape: 'pill', readWidth: 32, photoRatio: '4:5',
      titleRule: 'none',
    },
  },
  {
    id: 'refined',
    name: '上質',
    note: '明朝と広い余白。美容・和食・ブライダル',
    designStyle: 'elegant',
    fontFamily: 'mincho',
    design: {
      ...DEFAULT_DESIGN,
      ink: '#2a2724', bg: '#ffffff', accent: '#8a6a43', onAccent: '#ffffff',
      surface: '#f7f4ef', line: '#e2dcd2',
      bodyScale: 1.03, bodyLeading: 2.05, bodyTracking: 0.02,
      headingScale: 1, headingTracking: 0.06, headingWeight: 600,
      space: 'roomy', radius: 2, buttonShape: 'square', readWidth: 34,
      photoRatio: '4:5', titleRule: 'short',
    },
  },
  {
    id: 'strong',
    name: '力強い',
    note: '濃い地に太い文字。建設・整備・スポーツ',
    designStyle: 'bold',
    fontFamily: 'zen',
    design: {
      ...DEFAULT_DESIGN,
      ink: '#15181d', bg: '#ffffff', accent: '#c2410c', onAccent: '#ffffff',
      surface: '#f4f4f5', line: '#d9dadd',
      bodyLeading: 1.85, bodyTracking: 0.01, headingWeight: 800, headingTracking: 0,
      headingScale: 1.15, space: 'roomy', radius: 4, buttonShape: 'square',
      readWidth: 33, photoRatio: '4:3', titleRule: 'none',
    },
  },
  {
    id: 'fresh',
    name: '明るい',
    note: '白と青。清潔さを出したいとき。歯科・整体・教室',
    designStyle: 'modern',
    fontFamily: 'noto',
    design: {
      ...DEFAULT_DESIGN,
      ink: '#1f2937', bg: '#ffffff', accent: '#0e7490', onAccent: '#ffffff',
      surface: '#f0f7f9', line: '#dfe8ec',
      bodyLeading: 1.9, bodyTracking: 0.01, headingWeight: 700, headingTracking: 0.01,
      space: 'normal', radius: 14, buttonShape: 'pill', readWidth: 34, titleRule: 'none',
    },
  },
];

export const findPreset = (id: string) => DESIGN_PRESETS.find(p => p.id === id);

/** 書体の選び方（Web の制作スタジオとアプリで同じ。2026-12-17 にスタジオの画面から移した） */
export const SITE_FONTS = [
  { value: 'noto', label: 'すっきり（ゴシック）' },
  { value: 'mincho', label: '落ち着き（明朝）' },
  { value: 'rounded', label: 'やわらかい（丸ゴシック）' },
  { value: 'zen', label: 'はっきり（太めのゴシック）' },
  { value: 'biz', label: '読みやすさ優先' },
  { value: 'kaisei', label: '和の趣き' },
  { value: 'klee', label: '手書きのような文字' },
];
