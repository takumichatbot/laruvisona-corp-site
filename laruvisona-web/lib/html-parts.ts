/*
  公開ページの部品のうち、2026-12-23 に足した 4 つ：スライド・写真つきカード・ご利用の流れ・会社概要（店舗情報）の表。
  （オーナーの問い「LARU HP は、スライドやカードなどを、ひと通りそろえているのか」。項目は lib/studio-schema.ts の BLOCK_DEFS）

  html-export.ts の renderBlockInner から呼ぶ。見た目は PARTS_CSS（いつも入れる）、スライドの動きは SLIDES_JS（スライドのあるページにだけ入れる）。

  決まり：
  ・ほかの節と同じ枠（.lhp-section・.lhp-section-title・.lhp-grid・.lhp-card）を使う：雰囲気（角の丸み・線・動き）と、濃い配色の文字の色が、そのまま効く
  ・何も入れていない行は、公開したページに出さない（足しただけの空の行・写真の無いスライド・内容の無い表の行）
  ・文字は必ず escape し、行き先と写真の URL は safeUrl を通す（javascript: などは出さない）
  ・スライド：自動で動くものは、見ている人が止められる（止めるボタン・触れているあいだは止まる・端末が「動きを減らす」設定なら動かさない）。
    JavaScript が動かなくても、横に送って見られる（CSS の scroll-snap）
*/
import { escapeHtml, safeUrl } from '@/lib/safe-markup';
import { srcsetOf } from './photo-sizes';

/**
 * うまくいかなかったわけを、押したボタンのすぐ下に出す（公開ページのスクリプトの中で使う）。text が空なら消す。
 * ブラウザの小窓（alert）は、アプリの中のブラウザでは出ないことがあるので使わない（2026-12-27）
 */
export const SAY_FOR_JS = `function lhpSay(after,text){if(!after)return;var n=after.nextElementSibling;if(!n||n.className!=='lhp-say'){if(!text)return;n=document.createElement('p');n.className='lhp-say';n.setAttribute('role','alert');after.insertAdjacentElement('afterend',n);}n.textContent=text||'';n.hidden=!text;}`;

type Data = Record<string, unknown>;
const text = (v: unknown): string => String(v ?? '').trim();
const rows = <T extends Record<string, unknown>>(d: Data, key: string): T[] =>
  (Array.isArray(d[key]) ? (d[key] as unknown[]) : []).filter((x): x is T => !!x && typeof x === 'object' && !Array.isArray(x));
/** 画面に合う大きさの版を選んでもらう（lib/photo-sizes.ts）。版が 1 つの写真では、何も付けない */
const sized = (src: string, sizes: string): string => { const set = srcsetOf(src); return set ? ` srcset="${escapeHtml(set)}" sizes="${sizes}"` : ''; };
const heading = (d: Data, tag: 'h1' | 'h2' = 'h2'): string => { const h = text(d.heading); return h ? `<${tag} class="lhp-section-title" style="text-align:center">${escapeHtml(h)}</${tag}>` : ''; };
const subtext = (d: Data): string => { const s = text(d.subtext); return s ? `<p class="lhp-section-sub" style="text-align:center">${escapeHtml(s)}</p>` : ''; };
const pick = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(String(v) as T) ? (String(v) as T) : fallback);

/* ── スライド ── */
/**
 * pageTitle：このスライドが、ページの題（h1）を持つ役のとき。「最初の画面」の節が無いページの、いちばん上に置いたスライド。
 * 1 枚目に重ねる見出しがあれば、それを h1 にする。無ければ、節の見出しを h1 にする（見た目は、どちらも変わらない）。
 */
export function renderSlides(blockId: string, d: Data, pageTitle = false): string {
  const items = rows<{ photo?: unknown; alt?: unknown; title?: unknown; text?: unknown; link?: unknown }>(d, 'items')
    .map((it) => ({ src: safeUrl(text(it.photo), ''), alt: text(it.alt), title: text(it.title), text: text(it.text), href: safeUrl(text(it.link), '') }))
    .filter((it) => it.src);
  if (!items.length) return '';
  const ratio = pick(d.ratio, ['16/9', '4/3', '1/1'] as const, '16/9');
  const secs = pick(d.autoplay, ['5', '8', '0'] as const, '5');
  const many = items.length > 1;
  // 画面の幅いっぱいに出す（ページのいちばん上に置いて、大きく見せる使い方）
  const wide = d.wide === true;
  const id = `sl-${blockId.replace(/[^a-z0-9]/gi, '')}`;
  const name = escapeHtml(text(d.heading) || 'スライド');
  // ページの題にするのは、1 枚目に重ねる見出し。無ければ、節の見出し
  const titleOnSlide = pageTitle && !!items[0].title;
  const slide = (it: (typeof items)[number], i: number): string => {
    const tag = titleOnSlide && i === 0 ? 'h1' : 'p';
    const cap = it.title || it.text
      ? `<div class="lhp-slide-cap">${it.title ? `<${tag} class="lhp-slide-title">${escapeHtml(it.title)}</${tag}>` : ''}${it.text ? `<p class="lhp-slide-text">${escapeHtml(it.text)}</p>` : ''}</div>`
      : '';
    // 2 枚目からは、近づいてから読み込む。1 枚目の読み込み方は、ページを組み立てる側が決める（html-export.ts の decoratePage：
    // 最初のページの 1 枚目の写真だけを優先し、ほかは後回しにする。ここで loading を書くと、その決まりから外れる）
    const img = `<img src="${escapeHtml(it.src)}" alt="${escapeHtml(it.alt || it.title)}"${sized(it.src, wide ? '100vw' : '(max-width:1000px) 100vw, 960px')}${i ? ' loading="lazy" decoding="async"' : ''} style="aspect-ratio:${ratio}">`;
    const inner = it.href ? `<a href="${escapeHtml(it.href)}">${img}${cap}</a>` : `${img}${cap}`;
    return `<div class="lhp-slide" role="group" aria-roledescription="スライド" aria-label="${i + 1} / ${items.length}">${inner}</div>`;
  };
  return `
<section data-lhp-anim class="lhp-section${wide ? ` lhp-wide lhp-slides-wide${text(d.heading) ? '' : ' lhp-slides-flush'}` : ''}">
  ${heading(d, pageTitle && !titleOnSlide ? 'h1' : 'h2')}
  <div class="lhp-slides" id="${id}" data-lhp-slides${many && secs !== '0' ? ` data-auto="${secs}"` : ''} role="region" aria-roledescription="カルーセル" aria-label="${name}">
    <div class="lhp-slides-view">
      <div class="lhp-slides-track" data-lhp-track${many ? ' tabindex="0"' : ''}>
        ${items.map(slide).join('\n        ')}
      </div>
      ${many ? `<button type="button" class="lhp-slides-btn lhp-slides-prev" data-lhp-prev aria-label="前の写真へ"><span aria-hidden="true">&#8249;</span></button>
      <button type="button" class="lhp-slides-btn lhp-slides-next" data-lhp-next aria-label="次の写真へ"><span aria-hidden="true">&#8250;</span></button>` : ''}
    </div>
    ${many ? `<div class="lhp-slides-dots">
      ${items.map((_, i) => `<button type="button" data-lhp-dot aria-label="${i + 1} 枚目を見る"${i === 0 ? ' aria-current="true"' : ''}></button>`).join('')}
      ${secs !== '0' ? '<button type="button" class="lhp-slides-pause" data-lhp-pause aria-label="自動の切り替えを止める" hidden>停止</button>' : ''}
    </div>` : ''}
  </div>
</section>`;
}

/* ── 写真つきカード ── */
export function renderCards(d: Data): string {
  const items = rows<{ photo?: unknown; title?: unknown; text?: unknown; linkText?: unknown; link?: unknown }>(d, 'items')
    .map((it) => ({ src: safeUrl(text(it.photo), ''), title: text(it.title), text: text(it.text), label: text(it.linkText), href: safeUrl(text(it.link), '') }))
    .filter((it) => it.src || it.title || it.text);
  if (!items.length) return '';
  const cols = pick(d.columns, ['2', '3', '4'] as const, '3');
  const sizes = cols === '2' ? '(max-width:768px) 100vw, 530px' : cols === '3' ? '(max-width:768px) 100vw, 350px' : '(max-width:900px) 50vw, 260px';
  return `
<section data-lhp-anim class="lhp-section">
  ${heading(d)}
  ${subtext(d)}
  <div class="lhp-grid lhp-grid-${cols} lhp-pcards">
    ${items.map((it) => `
    <div class="lhp-card lhp-pcard">
      ${it.src ? `<img class="lhp-pcard-img" src="${escapeHtml(it.src)}" alt="${escapeHtml(it.title)}"${sized(it.src, sizes)}>` : ''}
      <div class="lhp-pcard-body">
        ${it.title ? `<h3>${escapeHtml(it.title)}</h3>` : ''}
        ${it.text ? `<p>${escapeHtml(it.text)}</p>` : ''}
        ${it.href ? `<a class="lhp-pcard-link" href="${escapeHtml(it.href)}">${escapeHtml(it.label || 'くわしく見る')}<span aria-hidden="true"> &#8594;</span></a>` : ''}
      </div>
    </div>`).join('')}
  </div>
</section>`;
}

/* ── ご利用の流れ ── */
export function renderSteps(d: Data): string {
  const items = rows<{ title?: unknown; text?: unknown }>(d, 'items').map((it) => ({ title: text(it.title), text: text(it.text) })).filter((it) => it.title || it.text);
  if (!items.length) return '';
  return `
<section data-lhp-anim class="lhp-section">
  ${heading(d)}
  ${subtext(d)}
  <ol class="lhp-steps" role="list">
    ${items.map((it, i) => `
    <li class="lhp-step">
      <span class="lhp-step-n" aria-hidden="true">${i + 1}</span>
      <div class="lhp-step-body">
        ${it.title ? `<h3><span class="lhp-sr">${i + 1}. </span>${escapeHtml(it.title)}</h3>` : ''}
        ${it.text ? `<p>${escapeHtml(it.text)}</p>` : ''}
      </div>
    </li>`).join('')}
  </ol>
</section>`;
}

/* ── 会社概要・店舗情報（表） ── */
/**
 * 表の中の電話番号・メールアドレス・URL を、押せる形にする（スマホで、そのまま電話をかけられるように）。
 * 渡すのは escape したあとの文字。作るのは、決まった形の a だけ。
 */
export function linkifyInfo(escaped: string): string {
  // URL は、空白・かっこ・句読点・（escape された）引用符や不等号の手前まで
  // 電話番号の手前の字（長い番号の途中かどうか）は、下で見る。正規表現の「手前を見る書き方」（?<! など）は使わない：
  // iOS 16.3 までの端末では、その 1 つがあるだけで画面のコード全体を読めず、LARU アプリも制作スタジオも開かない（2026-12-31 に見つけた）
  const pattern = /(https?:\/\/(?:(?!&quot;|&#39;|&lt;|&gt;)[^\s（）「」、。])+)|([A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+)|(0\d{1,4}-\d{1,4}-\d{3,4}(?![0-9-]))/g;
  return escaped.replace(pattern, (whole, link: string | undefined, mail: string | undefined, tel: string | undefined, at: number) => {
    if (link) {
      // 文の終わりの記号（. , ) など）は、URL に入れない
      const tail = /[.,;:!?)\]]+$/.exec(link)?.[0] ?? '';
      const body = tail ? link.slice(0, -tail.length) : link;
      const href = safeUrl(body.replace(/&amp;/g, '&'), '');
      return href ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${body}</a>${tail}` : whole;
    }
    if (mail) return `<a href="mailto:${mail}">${mail}</a>`;
    if (tel && !/[0-9-]/.test(escaped.charAt(at - 1))) return `<a href="tel:${tel.replace(/-/g, '')}">${tel}</a>`;
    return whole;
  });
}

export function renderInfoTable(d: Data): string {
  const items = rows<{ label?: unknown; value?: unknown }>(d, 'items').map((it) => ({ label: text(it.label), value: text(it.value) })).filter((it) => it.value);
  if (!items.length) return '';
  // 写真のすぐ下などに置く、見出しの無い表。中身が短いもの（値段・時間）だけなら、お品書きの形（名前は左・値段は右）にする
  const plain = !text(d.heading), menu = plain && items.every((it) => [...it.value].length <= 10 && !it.value.includes('\n'));
  return `
<section data-lhp-anim class="lhp-section${plain ? ' lhp-info-plain' : ''}">
  ${heading(d)}
  <table class="lhp-info${menu ? ' lhp-info-menu' : ''}">
    <tbody>
      ${items.map((it) => `<tr><th scope="row">${escapeHtml(it.label)}</th><td>${linkifyInfo(escapeHtml(it.value))}</td></tr>`).join('\n      ')}
    </tbody>
  </table>
</section>`;
}

/** 4 つの部品の見た目（色・角の丸みは、サイト全体の変数に合わせる） */
export const PARTS_CSS = `
/* スライド */
.lhp-slides{max-width:960px;margin:24px auto 0}
.lhp-slides-view{position:relative}
.lhp-slides-track{display:flex;overflow-x:auto;scroll-snap-type:x mandatory;-webkit-overflow-scrolling:touch;scrollbar-width:none;border-radius:var(--lhp-img-r)}
.lhp-slides-track::-webkit-scrollbar{display:none}
.lhp-slides-track:focus-visible{outline:3px solid var(--lhp-accent-ink,#2563eb);outline-offset:3px}
@media(prefers-reduced-motion:no-preference){.lhp-slides-track{scroll-behavior:smooth}}
.lhp-slide{position:relative;flex:0 0 100%;min-width:0;scroll-snap-align:center;scroll-snap-stop:always}
.lhp-slide>a{display:block;color:inherit;text-decoration:none}
.lhp-slide img{display:block;width:100%;height:auto;object-fit:cover;background:var(--lhp-soft,#f3f4f6)}
.lhp-slide-cap{position:absolute;left:0;right:0;bottom:0;padding:56px 28px 22px;background:linear-gradient(to top,rgba(0,0,0,.74),rgba(0,0,0,0));text-align:left}
/* 字の間は、見出しと同じに（p でも h1 でも同じ見た目にする。ページの題を持つときは h1 になる） */
.lhp-slide-cap .lhp-slide-title{margin:0;color:#fff;font-weight:700;font-size:clamp(1.05rem,2.2vw,1.5rem);line-height:1.5;letter-spacing:var(--lhp-ttl-ls,normal);text-wrap:balance}
.lhp-slide-cap .lhp-slide-text{margin:4px 0 0;color:rgba(255,255,255,.94);font-size:.9375rem;line-height:1.7;max-width:none}
.lhp-slides-btn{position:absolute;top:50%;transform:translateY(-50%);display:flex;align-items:center;justify-content:center;width:44px;height:44px;padding:0 0 3px;border:none;border-radius:50%;background:rgba(0,0,0,.52);color:#fff;font-size:26px;line-height:1;cursor:pointer}
.lhp-slides-btn:hover{background:rgba(0,0,0,.72)}
.lhp-slides-btn:focus-visible,.lhp-slides-dots button:focus-visible{outline:3px solid var(--lhp-accent-ink,#2563eb);outline-offset:2px}
.lhp-slides-prev{left:12px}
.lhp-slides-next{right:12px}
.lhp-slides-dots{display:flex;flex-wrap:wrap;align-items:center;justify-content:center;gap:2px;margin-top:8px}
.lhp-slides-dots [data-lhp-dot]{position:relative;width:28px;height:28px;padding:0;border:none;background:none;cursor:pointer}
.lhp-slides-dots [data-lhp-dot]::before{content:'';position:absolute;inset:10px;border-radius:50%;background:var(--lhp-mute,#6b7280);opacity:.38}
.lhp-slides-dots [data-lhp-dot][aria-current="true"]::before{inset:8px;background:var(--lhp-accent-ink,#2563eb);opacity:1}
.lhp-slides-pause{min-height:28px;margin-left:8px;padding:2px 12px;border:1px solid var(--lhp-rule,#d1d5db);border-radius:999px;background:none;color:var(--lhp-mute,#4b5563);font-size:.75rem;cursor:pointer}
/* 画面の幅いっぱい：左右の余白と角の丸みを外す。パソコンの大きい画面では、高さを画面に収める（写真は、枠に合わせて切り取る） */
.lhp-section.lhp-slides-wide{padding-left:0;padding-right:0}
/* 見出しの無いとき：上の余白を取らない（ページのいちばん上に置くと、メニューのすぐ下から写真になる） */
.lhp-section.lhp-slides-flush{padding-top:0}
.lhp-slides-wide .lhp-slide-cap .lhp-slide-title{font-size:clamp(1.15rem,2.8vw,2.1rem)}
.lhp-slides-wide .lhp-slide-cap .lhp-slide-text{font-size:clamp(.9375rem,1.4vw,1.125rem)}
.lhp-slides-wide>.lhp-section-title{margin-bottom:20px}
.lhp-slides-wide .lhp-slides{max-width:none;margin-top:0}
.lhp-slides-wide .lhp-slides-track{border-radius:0}
.lhp-slides-wide .lhp-slide img{max-height:min(78vh,720px)}
.lhp-slides-wide .lhp-slide-cap{padding:72px max(28px,calc((100vw - 1100px)/2 + 24px)) 28px}
.lhp-slides-wide .lhp-slides-prev{left:max(12px,calc((100vw - 1260px)/2))}
.lhp-slides-wide .lhp-slides-next{right:max(12px,calc((100vw - 1260px)/2))}
@media(max-width:640px){
  /* スマホ：写真が小さいので、文字は写真の下に置く。左右のボタンは出さない（指で送る・下の点で選ぶ） */
  .lhp-slide-cap,.lhp-slides-wide .lhp-slide-cap{position:static;padding:12px 14px 14px;background:#111827}
  .lhp-slides-btn{display:none}
}
/* 写真つきカード */
.lhp-grid-4{grid-template-columns:repeat(4,1fr)}
@media(max-width:900px){.lhp-grid-4{grid-template-columns:repeat(2,1fr)}}
/* 写真をカードの端まで出す：.lhp-card の余白（スマホの幅の指定を含む）より強くする */
.lhp-card.lhp-pcard{display:flex;flex-direction:column;padding:0;overflow:hidden;text-align:left}
.lhp-pcard-img{display:block;width:100%;aspect-ratio:var(--lhp-d-photo,4/3);object-fit:cover;background:var(--lhp-soft,#f3f4f6)}
.lhp-pcard-body{display:flex;flex:1;flex-direction:column;padding:20px}
.lhp-pcard-body p{white-space:pre-line;margin-bottom:0}
.lhp-pcard-body h3+p{margin-top:0}
.lhp-pcard-link{align-self:flex-start;margin-top:auto;padding-top:14px;color:var(--lhp-accent-ink,#2563eb);font-size:.9rem;font-weight:700;text-decoration:underline;text-underline-offset:4px}
@media(max-width:640px){.lhp-pcard-body{padding:16px}.lhp-grid-4{gap:12px}.lhp-grid-4 .lhp-pcard-body{padding:12px}}
/* ご利用の流れ */
.lhp-steps{list-style:none;max-width:720px;margin:36px auto 0;padding:0}
.lhp-step{position:relative;display:flex;gap:18px;padding-bottom:30px}
.lhp-step:last-child{padding-bottom:0}
.lhp-step:not(:last-child)::before{content:'';position:absolute;left:19px;top:46px;bottom:6px;width:2px;background:var(--lhp-rule,#e5e7eb)}
.lhp-step-n{display:flex;flex:none;align-items:center;justify-content:center;width:40px;height:40px;border-radius:50%;background:var(--lhp-accent,#2563eb);color:var(--lhp-on-accent,#fff);font-size:1rem;font-weight:700;line-height:1}
.lhp-step-body{flex:1;min-width:0;padding-top:7px}
.lhp-step h3{margin-bottom:6px;color:var(--lhp-text,#111827);font-size:1.1rem;font-weight:700;line-height:1.5}
.lhp-step p{color:var(--lhp-mute,#555);font-size:.9rem;line-height:1.8;white-space:pre-line}
.lhp-sr{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;clip:rect(0,0,0,0);white-space:nowrap;border:0}
/* 会社概要・店舗情報 */
.lhp-info{width:100%;max-width:720px;margin:28px auto 0;border-collapse:collapse;border-top:1px solid var(--lhp-rule,#e5e7eb)}
/* 写真（スライド・写真）のすぐ下に置いた、見出しの無い表は、その写真の説明：間を詰めて、幅をそろえる */
.lhp-section:has(>.lhp-slides,>.lhp-img):has(+.lhp-info-plain){padding-bottom:0}
.lhp-section:has(>.lhp-slides,>.lhp-img)+.lhp-info-plain{padding-top:0}
.lhp-section:has(>.lhp-slides)+.lhp-info-plain>.lhp-info{max-width:960px}
.lhp-info th,.lhp-info td{padding:14px 12px;border-bottom:1px solid var(--lhp-rule,#e5e7eb);text-align:left;vertical-align:top;font-size:.95rem;line-height:1.8}
.lhp-info th{width:9.5em;color:var(--lhp-text,#374151);font-weight:700}
.lhp-info td{color:var(--lhp-text,#444);white-space:pre-line;overflow-wrap:anywhere}
.lhp-info a{color:var(--lhp-accent-ink,#2563eb);text-decoration:underline;text-underline-offset:3px}
/* スマホでは、7 文字の見出し（メールアドレス・個人情報のこと）が 1 行に入る幅 */
@media(max-width:520px){.lhp-info th{width:8.5em;padding-left:4px}.lhp-info td{padding-right:4px}}
.lhp-info.lhp-info-menu th{width:auto}
.lhp-info.lhp-info-menu td{width:1%;padding-left:24px;text-align:right;white-space:nowrap}
`;

/**
 * スライドの動き（左右のボタン・下の点・自動の切り替え）。スライドのあるページにだけ入れる。
 * 自動の切り替えは、端末が「動きを減らす」設定・編集画面のプレビュー・画面に見えていないときは動かさない。
 * 見ている人が自分で送ったら、そこで止める（「再生」で、また動かせる）。
 */
export const SLIDES_JS = `(function(){
  var reduce=!!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var preview=location.protocol==='about:';
  document.querySelectorAll('[data-lhp-slides]').forEach(function(box){
    var track=box.querySelector('[data-lhp-track]');
    if(!track)return;
    var n=track.children.length;
    if(n<2)return;
    var dots=box.querySelectorAll('[data-lhp-dot]');
    var cur=0;
    var mark=function(){for(var k=0;k<dots.length;k++){if(k===cur)dots[k].setAttribute('aria-current','true');else dots[k].removeAttribute('aria-current');}};
    var go=function(i){cur=(i+n)%n;track.scrollTo({left:cur*track.clientWidth,behavior:reduce?'auto':'smooth'});mark();};
    var busy=false;
    track.addEventListener('scroll',function(){
      if(busy)return;busy=true;
      requestAnimationFrame(function(){busy=false;var i=Math.round(track.scrollLeft/(track.clientWidth||1));if(i!==cur&&i>=0&&i<n){cur=i;mark();}});
    },{passive:true});
    var secs=parseInt(box.getAttribute('data-auto')||'0',10);
    var auto=secs>0&&!reduce&&!preview;
    var btn=box.querySelector('[data-lhp-pause]');
    var timer=null,paused=false,hold=false,seen=true;
    var label=function(){if(!btn)return;btn.textContent=paused?'再生':'停止';btn.setAttribute('aria-label',paused?'自動の切り替えを始める':'自動の切り替えを止める');};
    var run=function(){if(timer||!auto||paused)return;timer=setInterval(function(){if(hold||!seen||document.hidden)return;go(cur+1);},secs*1000);};
    var halt=function(){paused=true;if(timer){clearInterval(timer);timer=null;}label();};
    var by=function(fn){return function(){if(auto)halt();fn();};};
    var prev=box.querySelector('[data-lhp-prev]'),next=box.querySelector('[data-lhp-next]');
    if(prev)prev.addEventListener('click',by(function(){go(cur-1);}));
    if(next)next.addEventListener('click',by(function(){go(cur+1);}));
    for(var k=0;k<dots.length;k++)(function(k){dots[k].addEventListener('click',by(function(){go(k);}));})(k);
    track.addEventListener('keydown',function(e){
      if(e.key!=='ArrowRight'&&e.key!=='ArrowLeft')return;
      e.preventDefault();if(auto)halt();go(cur+(e.key==='ArrowRight'?1:-1));
    });
    if(btn&&auto){
      btn.hidden=false;
      btn.addEventListener('click',function(){if(paused){paused=false;label();run();}else halt();});
    }
    if(auto){
      ['pointerenter','focusin','touchstart'].forEach(function(ev){box.addEventListener(ev,function(){hold=true;},{passive:true});});
      ['pointerleave','focusout','touchend','touchcancel'].forEach(function(ev){box.addEventListener(ev,function(){hold=false;},{passive:true});});
      if('IntersectionObserver' in window){new IntersectionObserver(function(es){seen=es[0].isIntersecting;},{threshold:0.3}).observe(box);}
      run();
    }
  });
})();`;
