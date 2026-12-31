import type { Block, Page, SEOSettings, SiteSettings } from '@/types/laruHP';
import { autoDescription } from './auto-description';
import { isPlaceholderText } from './placeholder-text';
import { photoFor, PHOTO_FOR_JS, photoTone, srcsetOf, veilFor } from './photo-sizes';
import { httpUrl, pickPublicBusinessInfo, publishedMetaComment } from './published-head';
import { DESIGN_PRESETS, designCss, normalizeDesign } from '@/lib/site-design';
import { STUDIO_PALETTES } from '@/lib/studio-palettes';
import { COMPOSITION_CSS } from '@/lib/composition-css';
import { isDirection } from '@/lib/studio-direction';
import { resolveColorRoles } from '@/lib/theme-roles';
import { heroCss, heroHtml, heroLook } from '@/lib/hero-looks';
import { NEWS_SOON, newsClass, newsCss, newsLook, newsSection } from '@/lib/news-looks';
import { FAQ_FROM_LARU, faqBox, faqRows } from '@/lib/site-faq';
import { withoutNotes } from '@/lib/html-notes';
import { STYLE_DIRECTION_CSS, CALM_MOTION_CSS } from '@/lib/style-direction-css';
import { isStarterSamplePhoto } from '@/lib/studio-image';
import { pageBox, pageMenu, pagePaths, pageSwitchJs } from '@/lib/page-switch';
import { DARK, groundClass, hexRgb, inkOn, labelOn, LIGHT, readableTheme, readableTint, textOn, type ReadableTheme } from '@/lib/readable';
import { escapeHtml, safeUrl, safeCssValue, jsonForScript, safeStyleText, safeCssColor } from '@/lib/safe-markup';
import { analyticsJs, cookieNotice, hasAnalytics, privacyLinkOf, siteAnalytics } from '@/lib/site-analytics';
import { PARTS_CSS, SAY_FOR_JS, SLIDES_JS, renderCards, renderInfoTable, renderSlides, renderSteps } from '@/lib/html-parts';
import { meetingBox } from '@/lib/meetings';
import { BAR_CSS, BAR_JS, barHtml, barLinks } from '@/lib/quick-bar';
import { readAffiliate, type Affiliate } from './affiliate/data';
import { affCardsBox, affTableBox, affiliatePage } from './affiliate/page';
import { contactFormHtml, OWN_FORM_JS, thanksJs } from '@/lib/contact-form-html';
import { contactItems, formVia, hasOwnItems, laruMark } from '@/lib/contact-items';

// 公開HTMLの生成ロジック（ブロックHTML・埋め込みスクリプト・CSS）を変更したら必ず +1 すること。
// 生成HTML末尾に <!--lhpv:N--> として埋め込む。既存の公開HTMLの再生成は別操作。
// 起動時の再生成は REPUBLISH_ON_BOOT=1 を明示したときだけ。
export const EXPORT_VERSION = 31;


/**
 * 動画の URL を、ページの中で見られる形にする。YouTube（ふつうの URL・短い URL・ショート・ライブ・埋め込み）・Vimeo・動画のファイル（https の mp4・webm・mov）。
 * ほかのページの URL は出さない（知らないページを、そのまま枠に入れて見せない）
 */
export function videoSource(input: string): { kind: 'embed' | 'file'; src: string } | null {
  let u: URL;
  try { u = new URL(input.trim()); } catch { return null; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return null;
  const host = u.hostname.replace(/^(www|m)\./, '');
  const id = (v: string | null | undefined) => (v && /^[\w-]{6,20}$/.test(v) ? v : null);
  if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    const v = id(u.searchParams.get('v')) ?? id(/^\/(?:shorts|live|embed)\/([^/?]+)/.exec(u.pathname)?.[1]);
    return v ? { kind: 'embed', src: `https://www.youtube.com/embed/${v}` } : null;
  }
  if (host === 'youtu.be') { const v = id(u.pathname.split('/')[1]); return v ? { kind: 'embed', src: `https://www.youtube.com/embed/${v}` } : null; }
  if (host === 'vimeo.com' || host === 'player.vimeo.com') { const v = /\/(\d{6,12})(?:\/|$)/.exec(u.pathname)?.[1]; return v ? { kind: 'embed', src: `https://player.vimeo.com/video/${v}` } : null; }
  return u.protocol === 'https:' && /\.(mp4|webm|mov|m4v)$/i.test(u.pathname) ? { kind: 'file', src: u.toString() } : null;
}

function renderEditorialMark(value: unknown, index: number): string {
  const text = String(value ?? '').trim();
  // 既存テンプレートの絵文字は端末ごとに形が変わり、サイト全体の造形を崩す。
  // 顧客が入力した短い文字記号は残し、絵文字・空欄だけを静かな連番へ置き換える。
  if (!text || /\p{Extended_Pictographic}/u.test(text)) {
    return `<span class="lhp-editorial-mark" aria-hidden="true">${String(index).padStart(2, '0')}</span>`;
  }
  return `<span class="lhp-editorial-mark lhp-editorial-mark-text">${escapeHtml(text)}</span>`;
}

/** 用意した配色の「文字の色」。最初の画面にこの色が入っているのは、自分で選んだのではなく、組み方や配色を替えて残ったもの */
const BUILT_IN_INKS = new Set([...DESIGN_PRESETS.map((p) => p.design.ink), ...STUDIO_PALETTES.map((p) => p.ink)].map((c) => c.toLowerCase()));

/** 画面に合う大きさの版を選んでもらう（lib/photo-sizes.ts）。版が 1 つの写真では、何も付けない。sizes：画面の中での幅 */
const sized = (src: unknown, sizes: string): string => { const set = srcsetOf(String(src ?? '')); return set ? ` srcset="${escapeHtml(set)}" sizes="${sizes}"` : ''; };

function renderBlockInner(block: Block, ctx?: { heroLayout: string; accentColor: string; bookingUrl?: string; imagePriority?: boolean; abVariantFor?: (block: Block) => 'a' | 'b' | null; styleDirection?: string; theme?: ReadableTheme; pageTitle?: boolean; ads?: Affiliate | null; quickBar?: boolean; siteName?: string }): string {
  const d = block.data;
  const str = (key: string) => escapeHtml(String(d[key] ?? ''));
  /* 属性・style に入れる値。エスケープしてから出す。
     以前は生のまま差し込んでいたので、色やリンクの欄に " を入れるだけで
     属性から抜け出せた（取り込みやAI生成の文字列も同じ欄に入る）。 */
  const raw = (key: string) => escapeHtml(String(d[key] ?? ''));
  /* エスケープしない生の値。jsonForScript を通して <script> に渡すときだけ使う。
     JSON.stringify だけでは </script> がそのまま残り、札を閉じて外へ出られる。 */
  const rawValue = (key: string) => String(d[key] ?? '');
  /* <script> の中に置くJSON。ここを通さずに JSON.stringify を直接書かない */
  const js = (value: unknown) => jsonForScript(value);
  /* href / src。javascript: などは押した瞬間に動くので、形で弾く */
  const url = (key: string, fallback = '#') => escapeHtml(safeUrl(d[key], fallback));
  // 選んだ色のボタンの上の、文字の色（配色に合わせる色＝CSS の変数のときは、書かずに既定の決まりに任せる。lib/readable.ts）
  const btnInk = (color: string) => { const t = labelOn(color); return t ? `;color:${t}` : ''; };
  /* サイト全体の配色（theme）での、実際の色。役割で持つ色（var(--lhp-d-…)）を、数値に直して比べる */
  const theme = ctx?.theme;
  const real = (color: string) => {
    const m = /^var\(--lhp-d-(accent|on-accent|ink|bg|surface|line)\)$/.exec(color.trim());
    return m && theme ? theme[m[1] === 'on-accent' ? 'onAccent' : (m[1] as 'accent' | 'ink' | 'bg' | 'surface' | 'line')] : color;
  };
  /* 地の色を選んだ節の印。役割の色は、配色の CSS の側で文字の色が決まる（designCss の groundCss）。濃い配色のサイトの中の明るい節は、濃い文字に戻す */
  const ground = (color: string) => {
    const v = color.trim();
    if (v === 'var(--lhp-d-surface)') return theme && (theme.night || theme.deep) ? ' lhp-on-surface' : '';
    return groundClass(v) || (theme?.night && hexRgb(v) ? ' lhp-light' : '');
  };
  /* 選んだ地と文字の組み合わせが読めなければ、読める色に。役割の色のまま読めるときは、役割のまま（配色を替えたら付いてくる） */
  const inkFor = (groundColor: string, picked: string) => { const want = real(picked), best = textOn(real(groundColor) || theme?.bg || LIGHT, want); return best === want ? picked : best; };
  /* 一覧の中の、何か書いてある行だけ（足しただけの空の行を、公開のページに出さない。2026-12-22） */
  const filled = <T,>(key: string, keys: string[]): T[] => (Array.isArray(d[key]) ? (d[key] as unknown[]) : []).filter((x): x is T => !!x && typeof x === 'object'
    && keys.some((k) => { const v = (x as Record<string, unknown>)[k]; return Array.isArray(v) ? v.some((y) => String(y ?? '').trim()) : typeof v === 'boolean' ? v : !!String(v ?? '').trim(); }));
  /* style の値。区切り文字を含むものは既定値に落とす */
  const css = (key: string, fallback = '') => escapeHtml(safeCssValue(d[key], fallback));

  switch (block.type) {
    case 'nav': {
      const links = (d['links'] as { label: string; href: string }[] | undefined) || [];
      const linkHtml = links.map(l => `<a href="${escapeHtml(l.href)}" class="lhp-nav-link">${escapeHtml(l.label)}</a>`).join('');
      const cta = d['showCta'] ? `<a href="${url('ctaLink')}" class="lhp-nav-cta">${str('ctaText')}</a>` : '';
      const sticky = d['sticky'] ? ' lhp-nav-sticky' : '';
      return `
<nav class="lhp-nav${sticky}" style="background-color:${raw('bgColor') || '#fff'};color:${raw('textColor') || '#111'}">
  <div class="lhp-nav-inner">
    <span class="lhp-nav-logo">${str('logo')}</span>
    <button class="lhp-nav-toggle" aria-label="メニュー">&#9776;</button>
    <div class="lhp-nav-links" id="lhp-nav-links">${linkHtml}${cta}</div>
  </div>
</nav>`;
    }

    case 'hero': {
      /*
        A/B の印は、**対になっているときだけ**付ける。

        編集画面にあるのは「このブロックをBバリアントに設定」の1つだけで、
        Aを指定する手立てが無い。書き出す側はBにしか印を付けていなかった。
        振り分けの script は、印が自分の側と違うものを隠す。つまり:

          ・ヒーローが1つで、それにBを付けた
            → **来訪者の半分に、トップの主役が丸ごと出ない**
          ・ヒーローが2つで、片方だけBを付けた
            → 残り半分には、AとBが縦に2つ並ぶ

        振り分けは sessionStorage で固定されるので、作った本人は毎回
        同じ側しか見ない。**自分の画面では、いつまでも正常に見える。**

        対（同じページに、印の無い同種のブロック）があるときだけ、
        印の無いほうを a、付けたほうを b とする。
        対が無ければ印を付けない ＝ 全員に出す。
      */
      const abVariant = ctx?.abVariantFor?.(block) ?? null;
      const abAttr = abVariant ? ` data-ab="${abVariant}"` : '';
      const layout = ['split', 'center', 'left'].includes(String(d.heroLayout)) ? String(d.heroLayout) : ctx?.heroLayout || 'center';
      const heroInnerStyle = layout === 'center'
        ? 'text-align:center;align-items:center'
        // 左右に分ける組み方：文字は、写真の高さのまん中に（下の splitHero の CSS）。ここで上に寄せると、写真の横の下半分が空く（2026-12-28）
        : layout === 'split' ? 'text-align:left' : 'text-align:left;align-items:flex-start';
      // ヒーローの写真。
      // 最初の画面に出るので、遅延読み込みにしない・優先で取りに行く。
      // 幅と高さを書いて、読み込み前後で位置がずれないようにする。
      // bgImageSources があれば <picture> にして、対応している形式（AVIF/WebP）と
      // 画面幅に合った大きさだけを落とす。media を付ければ、スマホだけ別の
      // 切り取りを配ることもできる。
      type HeroSource = { type?: string; srcset?: string; sizes?: string; media?: string };
      const heroSources = (d['bgImageSources'] as HeroSource[] | undefined) || [];
      const heroW = raw('bgImageWidth');
      const heroH = raw('bgImageHeight');
      const heroSizes = raw('bgImageSizes') || '(max-width: 768px) 100vw, 62vw';
      // 見出しは改行を活かす。
      //
      // 日本語の見出しは語の途中でも折り返せてしまうので、幅と文字サイズ次第で
      // 「朝、鏡の前でう／まくいく髪を。」のように読めない切れ方になる。
      // 折り返しの位置だけは書き手が決められるようにし、改行を <br> にして出す。
      // （text-wrap:balance も word-break:auto-phrase も、和文の語の切れ目までは
      //   見てくれない。実測しても切れ方は変わらなかった。）
      const headingText = String(d['heading'] ?? '');
      const headingHtml = escapeHtml(headingText).replace(/\r?\n/g, '<br>');
      // 代替テキストに改行は要らない
      const heroAlt = str('bgImageAlt') || escapeHtml(headingText.replace(/\s+/g, ' ').trim());
      // 写真のどこを見せるか。パソコンとスマホで別に決められる。
      // スマホは切り取りが縦に長くなるので、同じ位置だと主役が外れることがある。
      const heroPos = css('bgImagePosition');
      const heroPosSp = css('bgImagePositionSp');
      const heroLoad = ctx?.imagePriority === false
        ? ' loading="lazy" decoding="async"'
        : ' loading="eager" fetchpriority="high" decoding="async"';
      // 書き手が別の版（bgImageSources）を用意していないときは、置いた写真の小さい版をスマホに渡す
      const heroSet = heroSources.length ? '' : srcsetOf(String(d['bgImage'] ?? ''));
      const heroImgTag = `<img class="lhp-hero-img" src="${url('bgImage', '')}" alt="${heroAlt}"`
        + (heroW ? ` width="${heroW}"` : '') + (heroH ? ` height="${heroH}"` : '')
        + (heroSet ? ` srcset="${escapeHtml(heroSet)}"` : '')
        + ` sizes="${heroSizes}"${heroLoad}>`;
      const heroPicture = heroSources.length
        ? `<picture>${heroSources.map(sc => `<source${sc.type ? ` type="${escapeHtml(sc.type)}"` : ''}`
            + `${sc.media ? ` media="${escapeHtml(sc.media)}"` : ''}`
            + `${sc.srcset ? ` srcset="${escapeHtml(sc.srcset)}"` : ''}`
            + ` sizes="${escapeHtml(sc.sizes || heroSizes)}">`).join('')}${heroImgTag}</picture>`
        : heroImgTag;
      /* 動きのあるヒーロー。
         写真（poster）を先に出し、動画はあとから重ねる。読み込みで見出しや
         ボタンを待たせない。音は出さず、画面の中で再生し、止める手段を置く。
         端末が「動きを減らす」設定のときは、そもそも取りに行かない（poster のまま）。
         作品側の「動き」の設定（スクロール演出の強弱）とは別に扱う。
         静かな作品でも、書き手が動く背景を置いたなら出す。 */
      const heroVideo = safeUrl(d['heroVideo'], '');
      const heroVideoWebm = safeUrl(d['heroVideoWebm'], '');
      const videoBox = heroVideo || heroVideoWebm ? `
      <div class="lhp-hero-media" data-lhp-hero-video${heroVideo ? ` data-src="${escapeHtml(heroVideo)}"` : ''}${heroVideoWebm ? ` data-src-webm="${escapeHtml(heroVideoWebm)}"` : ''}>
        <button type="button" class="lhp-hero-vbtn" data-lhp-vtoggle aria-label="背景の動きを止める" hidden>停止</button>
      </div>` : '';
      /* 見た目の案を採用した作品で、写真に文字を重ねる組み方のとき、写真が見本のまま
         （または写真が無い）なら、文字と写真の場所を上下に分ける。見本画像には
         「写真を入れる場所」と文字が入っているので、重ねると見出し・ボタンとぶつかる。
         保存されている組み方・写真・見本の印は変えない。描画のときだけ分ける。 */
      const safeStage = !!ctx?.styleDirection && isDirection(d.compositionStyle) && layout !== 'split'
        && (!raw('bgImage') || isStarterSamplePhoto(d));
      /* 写真の上に文字を置く組み方（2026-12-22）：どんな写真でも読めるように、文字の下に膜をかぶせる。
         文字の色が決まっていない・サイト全体の文字の色のまま（左右に分ける組み方で作り、あとで
         「中央に文字」へ替えたとき）は、白にする。自分で暗い色を選んでいれば、その色のまま、膜を明るくする。 */
      const over = layout !== 'split' && !!raw('bgImage') && !safeStage;
      const picked = raw('textColor').trim();
      const heroInk = over && (!picked || picked === 'var(--lhp-d-ink)' || picked.toLowerCase() === ctx?.theme?.ink.toLowerCase() || BUILT_IN_INKS.has(picked.toLowerCase())) ? LIGHT : picked;
      const overClass = !over ? '' : ` lhp-hero-over${inkOn(heroInk) === LIGHT ? ' lhp-hero-over-pale' : ''}${/\/studio\/placeholders\//.test(raw('bgImage')) ? ' lhp-hero-over-sample' : ''}`;
      // 明るさの分かる写真なら、膜は文字が読めるいちばん薄いものにする（写真がくすまないように）。動画を重ねるときは、明るさが変わるので、いつもの膜
      const tone = over && !videoBox && inkOn(heroInk) !== LIGHT ? photoTone(raw('bgImage')) : null;
      const imgCol = (layout === 'split' && raw('bgImage'))
        ? `<div class="lhp-hero-split-img">${heroPicture}${videoBox}</div>`
        : layout === 'split'
          ? `<div class="lhp-hero-split-img" style="background:rgba(255,255,255,0.12)"></div>`
          : '';
      // 地に敷く写真も、スマホでは小さい版にする（下の CSS の --lhp-bg-sp）
      const bgSmall = photoFor(String(d['bgImage'] ?? ''), 1200);
      const bgSp = bgSmall && bgSmall !== String(d['bgImage'] ?? '') ? `--lhp-bg-sp:url(${escapeHtml(bgSmall)});` : '';
      const bgStyle = layout === 'split'
        ? `background-color:${raw('bgColor') || '#1e293b'}`
        : `background-color:${raw('bgColor')};${raw('bgImage') && !safeStage ? `background-image:url(${raw('bgImage')});${bgSp}background-size:cover;background-position:center;` : ''}`;
      // 写真の見せ場を、ブロックごとのCSS変数で渡す（PCとスマホで別）
      const spot = (heroPos ? `--lhp-hero-pos:${heroPos};` : '') + (heroPosSp ? `--lhp-hero-pos-sp:${heroPosSp};` : '');
      // 記事を主役にするサイトの、題の見せ方（lib/hero-looks.ts）。写真に文字を重ねないので、上の「重ねる」形の工夫は要らない
      const dress = heroLook(d['look']);
      if (dress) return heroHtml({
        look: dress, heading: headingText, headingHtml, sub: str('subheading'), siteName: ctx?.siteName ?? '', attrs: abAttr, center: d['heroLayout'] === 'center',
        button: raw('ctaText').trim() ? `<a href="${url('ctaLink')}" class="lhp-btn-primary">${str('ctaText')}</a>` : '', photo: raw('bgImage') ? `${heroPicture}${videoBox}` : '',
        style: `${spot}${raw('bgColor') ? `background-color:${raw('bgColor')};` : ''}color:${inkFor(raw('bgColor'), picked) || 'inherit'}`,
      });
      const posVars = spot + (tone === null ? '' : `--lhp-veil:${veilFor(tone)};`);
      return `
<section data-lhp-anim class="lhp-hero lhp-hero-${layout}${d.heroLayout && layout !== 'split' ? ' lhp-hero-crafted' : ''}${safeStage ? ' lhp-hero-separated' : ''}${overClass}${tone === null ? '' : ' lhp-hero-toned'}${!raw('bgImage') && layout !== 'split' && inkOn(real(raw('bgColor'))) === DARK ? ' lhp-pale' : ''}"${abAttr} style="${posVars}${bgStyle};color:${over || safeStage ? heroInk : inkFor(raw('bgColor'), raw('textColor'))}">
  <div class="lhp-hero-inner" style="${heroInnerStyle}">
    <div class="lhp-hero-content">
      <h1>${headingHtml}</h1>
      <p class="lhp-hero-sub">${str('subheading')}</p>
      ${raw('ctaText').trim() ? `<a href="${url('ctaLink')}" class="lhp-btn-primary">${str('ctaText')}</a>` : ''}
    </div>
    ${imgCol}
    ${isDirection(d.compositionStyle) && layout !== 'split' && d.mobilePhotoFit === 'contain' && raw('bgImage') && !safeStage ? `<img class="lhp-adaptive-mobile-photo" src="${url('bgImage', '')}" alt="${heroAlt}"${sized(d['bgImage'], '100vw')}${heroLoad}>` : ''}
    ${safeStage && raw('bgImage') ? `<div class="lhp-hero-stage">${heroPicture}</div>` : ''}
  </div>
  ${isDirection(d.compositionStyle) && layout !== 'split' && !safeStage ? videoBox : ''}
</section>`;
    }

    case 'heading': {
      if (!rawValue('text').trim() && !rawValue('subtext').trim()) return '';
      const hFsMap: Record<string, string> = { sm: '0.875rem', base: '1rem', xl: '1.25rem', '2xl': '1.5rem', '3xl': '1.875rem', '4xl': '2.25rem' };
      const hFwMap: Record<string, string> = { normal: '400', semibold: '600', bold: '700', extrabold: '800', black: '900' };
      const hStyle = `color:${raw('color') ? inkFor('', raw('color')) : 'var(--lhp-text,#111827)'};font-size:${hFsMap[raw('fontSize')] || '1.875rem'};font-weight:${hFwMap[raw('fontWeight')] || '700'}`;
      // サイト全体の設定がある作品で、大きさ・太さを選んでいない見出しは、ほかの節の見出しと同じ見た目に（この節だけ大きくなっていた。2026-12-22）
      const plain = !!theme && !raw('fontSize') && !raw('fontWeight');
      const h2 = plain ? `<h2 class="lhp-section-title" style="text-align:${raw('align') || 'left'}${raw('color') ? `;color:${inkFor('', raw('color'))}` : ''}">` : `<h2 style="${hStyle}">`;
      return `
<section data-lhp-anim class="lhp-section" style="text-align:${raw('align') || 'left'}">
  ${h2}${str('text')}</h2>
  ${d['subtext'] ? `<p class="lhp-section-sub">${str('subtext')}</p>` : ''}
</section>`;
    }

    case 'paragraph': {
      if (!rawValue('text').trim()) return '';
      const pFsMap: Record<string, string> = { sm: '0.875rem', base: '1rem', lg: '1.125rem', xl: '1.25rem' };
      const pStyle = `color:${raw('color') ? inkFor('', raw('color')) : 'var(--lhp-text,#374151)'};font-size:${pFsMap[raw('fontSize')] || '1rem'}`;
      return `
<section data-lhp-anim class="lhp-section lhp-text-block" style="text-align:${raw('align') || 'left'}">
  <p style="${pStyle}">${str('text')}</p>
</section>`;
    }

    case 'image':
      return d['src'] ? `
<section data-lhp-anim class="lhp-section">
  <img src="${url('src', '')}" alt="${str('alt') || '画像'}"${sized(d['src'], '(max-width:1100px) 100vw, 1100px')} class="lhp-img" style="height:${css('height', 'auto')}px;object-fit:${css('objectFit', 'cover')}" loading="lazy" />
  ${d['caption'] ? `<p class="lhp-img-caption">${str('caption')}</p>` : ''}
</section>` : '';

    case 'two-col': {
      const cols = [1, 2].filter(n => rawValue(`col${n}Title`).trim() || rawValue(`col${n}Text`).trim());
      if (!cols.length) return '';
      return `
<section data-lhp-anim class="lhp-section">
  <div class="lhp-two-col"${cols.length < 2 ? ' style="grid-template-columns:1fr"' : ''}>
    ${cols.map(n => `<div class="lhp-col"><h3>${str(`col${n}Title`)}</h3><p>${str(`col${n}Text`)}</p></div>`).join('\n    ')}
  </div>
</section>`;
    }

    case 'three-col': {
      const cols = [1, 2, 3].filter(n => rawValue(`col${n}Title`).trim() || rawValue(`col${n}Text`).trim());
      if (!cols.length) return '';
      return `
<section data-lhp-anim class="lhp-section">
  <div class="${cols.length === 2 ? 'lhp-two-col' : 'lhp-three-col'}"${cols.length === 1 ? ' style="grid-template-columns:1fr"' : ''}>
    ${cols.map(n => `<div class="lhp-col lhp-col-card"><div class="lhp-col-icon">${renderEditorialMark(d[`col${n}Icon`], n)}</div><h3>${str(`col${n}Title`)}</h3><p>${str(`col${n}Text`)}</p></div>`).join('')}
  </div>
</section>`;
    }

    case 'divider': {
      const label = raw('label');
      return label
        ? `<div class="lhp-divider lhp-divider-label"><span>${escapeHtml(label)}</span></div>`
        : `<div class="lhp-divider"><hr style="border-color:${raw('color')};border-top-width:${raw('thickness')}px;border-style:${raw('style')};margin:${raw('margin')}rem 0" /></div>`;
    }

    case 'cta':
      if (!raw('heading').trim() && !raw('subtext').trim() && !raw('buttonText').trim()) return '';   // まだ何も入れていない
      return `
<section data-lhp-anim class="lhp-cta${inkOn(real(raw('bgColor'))) === DARK ? ' lhp-pale' : ''}" style="background-color:${raw('bgColor')};color:${inkFor(raw('bgColor'), raw('textColor'))}">
  <h2>${str('heading')}</h2>
  <p>${str('subtext')}</p>
  <a href="${url('buttonLink')}" class="lhp-btn-cta">${str('buttonText')}</a>
</section>`;

    case 'services': {
      const items = filled<{icon:string;title:string;description:string;price:string}>('items', ['title', 'description', 'price']);
      if (!items.length) return '';
      const cols = d['columns'] === '2' ? 2 : 3;
      return `
<section data-lhp-anim class="lhp-section">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  ${d['subtext'] ? `<p class="lhp-section-sub" style="text-align:center">${str('subtext')}</p>` : ''}
  <div class="lhp-grid lhp-grid-${cols}">
    ${items.map((item, index) => `
    <div class="lhp-card">
      <div class="lhp-card-icon">${renderEditorialMark(item.icon, index + 1)}</div>
      <h3>${escapeHtml(item.title)}</h3>
      <p>${escapeHtml(item.description)}</p>
      ${item.price ? `<span class="lhp-price">${escapeHtml(item.price)}</span>` : ''}
    </div>`).join('')}
  </div>
</section>`;
    }

    case 'testimonials': {
      const items = filled<{name:string;age:string;rating:number;text:string}>('items', ['text', 'name']);
      if (!items.length) return '';
      const stars = (n: unknown) => Math.min(5, Math.max(0, Math.round(Number(n) || 0)));
      return `
<section data-lhp-anim class="lhp-section lhp-testimonials-bg">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <div class="lhp-grid lhp-grid-3">
    ${items.map(t => `
    <div class="lhp-testimonial">
      ${stars(t.rating) ? `<div class="lhp-stars" role="img" aria-label="5 段階中 ${stars(t.rating)}">${'★'.repeat(stars(t.rating))}</div>` : ''}
      <p>${escapeHtml(t.text)}</p>
      ${t.name || t.age ? `<div class="lhp-testimonial-name">${escapeHtml(t.name)}${t.age ? ` <span>(${escapeHtml(t.age)})</span>` : ''}</div>` : ''}
    </div>`).join('')}
  </div>
</section>`;
    }

    case 'faq': {
      // LARUbot の Q&A から出す：置き場だけを入れて、配信のときに書き込む（lib/site-faq.ts）
      if (rawValue('source') === FAQ_FROM_LARU) return `
<section data-lhp-anim class="lhp-section" data-lhp-faqs>
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  ${faqBox()}
</section>`;
      const items = filled<{q:string;a:string}>('items', ['q', 'a']);
      if (!items.length) return '';
      return `
<section data-lhp-anim class="lhp-section">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <div class="lhp-faq">
    ${faqRows(items)}
  </div>
</section>`;
    }

    case 'before-after': {
      const beforeImage = rawValue('beforeImage');
      const afterImage = rawValue('afterImage');
      if (!beforeImage || !afterImage) return '';   // 片方だけでは見比べられない（写真を入れるまで、公開ページには出さない）
      const beforeLabel = str('beforeLabel') || 'ビフォー', afterLabel = str('afterLabel') || 'アフター';
      return `
<section data-lhp-anim class="lhp-section">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <div style="position:relative;max-width:640px;margin:0 auto;border-radius:var(--lhp-img-r);overflow:hidden;background:#eee;min-height:200px;user-select:none">
    <img src="${escapeHtml(afterImage)}" alt="${afterLabel}"${sized(afterImage, '(max-width:680px) 100vw, 640px')} style="display:block;width:100%;height:auto" />
    <img src="${escapeHtml(beforeImage)}" alt="${beforeLabel}"${sized(beforeImage, '(max-width:680px) 100vw, 640px')} data-ba style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;clip-path:inset(0 50% 0 0)" />
    <span style="position:absolute;top:10px;left:10px;background:rgba(0,0,0,.6);color:#fff;font-size:12px;font-weight:bold;padding:4px 8px;border-radius:6px">${beforeLabel}</span>
    <span style="position:absolute;top:10px;right:10px;background:rgba(0,0,0,.6);color:#fff;font-size:12px;font-weight:bold;padding:4px 8px;border-radius:6px">${afterLabel}</span>
    <input type="range" min="0" max="100" value="50" aria-label="${beforeLabel}と${afterLabel}を見比べる"
      oninput="this.parentNode.querySelector('[data-ba]').style.clipPath='inset(0 '+(100-this.value)+'% 0 0)'"
      style="position:absolute;bottom:12px;left:5%;width:90%;cursor:ew-resize;accent-color:var(--lhp-accent,#2563eb)" />
  </div>
</section>`;
    }

    case 'tabs': {
      const items = filled<{ label: string; body: string }>('items', ['label', 'body']);
      if (!items.length) return '';
      const heading = str('heading');
      return `
<section data-lhp-anim class="lhp-section">
  ${heading ? `<h2 class="lhp-section-title" style="text-align:center">${heading}</h2>` : ''}
  <div class="lhp-tabs" style="max-width:720px;margin:0 auto">
    <div role="tablist" style="display:flex;gap:8px;border-bottom:1px solid var(--lhp-rule,#e5e7eb);flex-wrap:wrap">
      ${items.map((it, i) => `<button type="button" role="tab" aria-selected="${i === 0}" data-tab-btn
        onclick="var w=this.closest('.lhp-tabs');w.querySelectorAll('[data-tab-btn]').forEach(function(b,j){b.setAttribute('aria-selected',j===${i});b.style.borderBottomColor=j===${i}?'var(--lhp-accent,#2563eb)':'transparent';b.style.color=j===${i}?'var(--lhp-accent-ink,#2563eb)':'var(--lhp-mute,#6b7280)'});w.querySelectorAll('[data-tab-panel]').forEach(function(p,j){p.style.display=j===${i}?'block':'none'})"
        style="padding:10px 16px;font-weight:bold;font-size:14px;border:none;background:none;cursor:pointer;border-bottom:2px solid ${i === 0 ? 'var(--lhp-accent,#2563eb)' : 'transparent'};color:${i === 0 ? 'var(--lhp-accent-ink,#2563eb)' : 'var(--lhp-mute,#6b7280)'}">${escapeHtml(it.label)}</button>`).join('')}
    </div>
    ${items.map((it, i) => `<div role="tabpanel" data-tab-panel style="display:${i === 0 ? 'block' : 'none'};padding:20px 4px;white-space:pre-wrap;color:var(--lhp-text,#374151);line-height:1.7">${escapeHtml(it.body)}</div>`).join('')}
  </div>
</section>`;
    }

    case 'team': {
      const items = filled<{ photo: string; name: string; role: string; bio: string }>('items', ['name', 'role', 'bio', 'photo']);
      if (!items.length) return '';
      return `
<section data-lhp-anim class="lhp-section">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <div class="lhp-team-grid">
    ${items.map(m => `
    <div class="lhp-team-member">
      ${m.photo ? `<div class="lhp-team-photo"><img src="${escapeHtml(photoFor(m.photo, 300))}" alt="${escapeHtml(m.name)}" /></div>`
        : m.name ? `<div class="lhp-team-photo lhp-team-initial" aria-hidden="true">${escapeHtml(Array.from(String(m.name).replace(/^【例】/, '').trim())[0] ?? '')}</div>` : ''}
      ${m.name ? `<p class="lhp-team-name">${escapeHtml(m.name)}</p>` : ''}
      ${m.role ? `<p class="lhp-team-role">${escapeHtml(m.role)}</p>` : ''}
      ${m.bio ? `<p class="lhp-team-bio">${escapeHtml(m.bio)}</p>` : ''}
    </div>`).join('')}
  </div>
</section>`;
    }

    case 'free': {
      type El = { id: string; type: 'text' | 'image' | 'button'; x: number; y: number; w: number; text?: string; size?: number; color?: string; weight?: string; align?: string; src?: string; radius?: number; link?: string; bg?: string };
      const els = (d['elements'] as El[]) || [];
      const height = Number(d['height']) || 600;
      const renderEl = (el: El): string => {
        const base = `position:absolute;left:${el.x}%;top:${el.y}%`;
        if (el.type === 'text') {
          return `<div style="${base};width:${el.w}%;font-size:${(el.size || 16) / 10}cqw;color:${el.color || '#111'};font-weight:${el.weight || 400};text-align:${el.align || 'left'};line-height:1.4">${escapeHtml(el.text || '')}</div>`;
        }
        if (el.type === 'image') {
          return el.src ? `<img src="${escapeHtml(el.src)}" alt=""${sized(el.src, `${Math.max(1, Math.min(100, Number(el.w) || 100))}vw`)} style="${base};width:${el.w}%;height:auto;border-radius:${el.radius || 0}px;object-fit:cover" />` : '';
        }
        const href = /^(https?:\/\/|\/|#|mailto:)/i.test(el.link || '') ? (el.link as string) : '#';
        return `<a href="${escapeHtml(href)}" style="${base};display:inline-block;background:${el.bg || 'var(--lhp-accent,#2563eb)'};color:${el.color || 'var(--lhp-on-accent,#fff)'};font-size:${(el.size || 16) / 10}cqw;font-weight:700;padding:.6em 1.2em;border-radius:.6em;text-decoration:none;text-align:center">${escapeHtml(el.text || '')}</a>`;
      };
      return `
<section class="lhp-section" style="padding:0">
  <div style="position:relative;width:100%;background:${raw('bg') || '#f8fafc'};aspect-ratio:1000 / ${height};container-type:inline-size;overflow:hidden">
    ${els.map(renderEl).join('')}
  </div>
</section>`;
    }

    case 'shop-grid': {
      const bid = block.id;
      return `
<section data-lhp-anim class="lhp-section lhp-wide${ground(raw('bgColor'))}" id="lhp-shop-${bid}"${d['bgColor'] ? ` style="background:${css('bgColor')}"` : ''}>
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  ${raw('subtext') ? `<p class="lhp-section-sub" style="text-align:center">${str('subtext')}</p>` : ''}
  <div id="lhp-shop-list-${bid}" style="max-width:960px;margin:0 auto;display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:20px">
    <noscript><p class="lhp-empty" style="grid-column:1/-1">公開したページでは、ここにショップの商品が並びます。</p></noscript>
  </div>
</section>
<script>
(function(){
  var sid=window.__LHPSID, root=document.getElementById('lhp-shop-list-${bid}'); if(!root)return;
  /* 編集画面のプレビュー（about:srcdoc）では、商品を読めない。何が出る所かだけを書く */
  if(!sid||location.protocol==='about:'){root.innerHTML='<p class="lhp-empty" style="grid-column:1/-1">公開したページでは、ここにショップの商品が並びます。</p>';return;}
  root.innerHTML='<p class="lhp-empty" style="grid-column:1/-1">商品を読み込んでいます…</p>';
  // 公開したときの値は初めの形だけ。商品を読んだときの答え（payments：今オンラインで買えるか）で決め直す（2026-12-17）
  var PAYOFF=${js(process.env.HP_SHOP_PAYMENTS_ENABLED !== '1')};
  ${PHOTO_FOR_JS}
  ${SAY_FOR_JS}
  var KEY='laru_cart_'+sid, QB='width:36px;height:36px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;font-size:18px;font-weight:700;cursor:pointer;color:var(--lhp-d-ink,#0f172a)';
  var products=[], chosen={}, cart={};
  try{cart=JSON.parse(localStorage.getItem(KEY)||'{}')}catch(e){}
  function save(){try{localStorage.setItem(KEY,JSON.stringify(cart))}catch(e){}}
  function keyOf(p,v){return v?p+'::'+v:p;}
  function findP(id){for(var i=0;i<products.length;i++)if(products[i].id===id)return products[i];return null;}
  function variant(p,vid){if(!p.variants)return null;for(var i=0;i<p.variants.length;i++)if(p.variants[i].id===vid)return p.variants[i];return null;}
  function price(p,v){return p.price+((v&&v.priceDelta)||0);}
  function stock(p,v){var s=v?v.stock:p.stock;return (s===null||s===undefined)?Infinity:s;}
  function yen(n){return '¥'+n.toLocaleString();}
  function esc(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
  fetch('/api/hp/shop/products?siteId='+encodeURIComponent(sid)).then(function(r){return r.json()}).then(function(d){
    if(typeof d.payments==='boolean')PAYOFF=!d.payments;
    products=d.products||[];
    products.forEach(function(p){if(p.variants&&p.variants.length)chosen[p.id]=p.variants[0].id;});
    render();
  }).catch(function(){root.innerHTML='<p class="lhp-empty" style="grid-column:1/-1">商品を読み込めませんでした</p>';});
  function render(){
    if(!products.length){root.innerHTML='<p class="lhp-empty" style="grid-column:1/-1">現在販売中の商品はありません</p>';renderBar();return;}
    root.innerHTML=products.map(function(p){
      var hv=p.variants&&p.variants.length, vid=hv?chosen[p.id]:null, v=variant(p,vid);
      var pr=price(p,v), st=stock(p,v), inc=cart[keyOf(p.id,vid)]||0, sold=st<=0;
      var vhtml=hv?'<div style="display:flex;flex-wrap:wrap;gap:6px;margin-bottom:10px">'+p.variants.map(function(o){var os=(o.stock!==null&&o.stock!==undefined&&o.stock<=0),sel=vid===o.id;return '<button data-v="'+p.id+'|'+o.id+'" '+(os?'disabled':'')+' style="font-size:12px;font-weight:700;padding:5px 10px;border-radius:8px;cursor:'+(os?'not-allowed':'pointer')+';border:'+(sel?'2px solid var(--lhp-d-accent,#0369a1)':'1px solid #cbd5e1')+';background:'+(os?'#f1f5f9':sel?'color-mix(in srgb,var(--lhp-d-accent,#0369a1) 8%,#fff)':'#fff')+';color:'+(os?'#cbd5e1':sel?'var(--lhp-accent-ink,#0369a1)':'#334155')+'">'+esc(o.name)+(o.priceDelta?'（'+(o.priceDelta>0?'+':'')+yen(o.priceDelta)+'）':'')+'</button>';}).join('')+'</div>':'';
      var img=(p.images&&p.images[0])?'<img src="'+esc(lhpPhoto(p.images[0],1000))+'" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover"/>':'<svg role="img" aria-label="商品画像" viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="#94a3b8" stroke-width="1.4"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M21 16l-5-5-8 8"/></svg>';
      var ctrl=sold?'<button disabled style="width:100%;background:#e2e8f0;color:#475569;border:none;border-radius:var(--lhp-btn-r);padding:12px;font-weight:700">売り切れ</button>':inc>0?'<div style="display:flex;align-items:center;justify-content:center;gap:14px"><button data-m="'+p.id+'" style="'+QB+'">−</button><span style="font-weight:800;font-size:18px;min-width:22px;text-align:center">'+inc+'</span><button data-p="'+p.id+'" style="'+QB+'">＋</button></div>':'<button data-add="'+p.id+'" style="width:100%;background:var(--lhp-d-accent,#0369a1);color:var(--lhp-d-on-accent,#fff);border:none;border-radius:var(--lhp-btn-r);padding:12px;font-weight:700;cursor:pointer">カートに追加</button>';
      return '<div class="lhp-shop-card" style="border:1px solid var(--lhp-d-line,#e2e8f0);border-radius:var(--lhp-r);overflow:hidden;display:flex;flex-direction:column"><div style="height:150px;background:var(--lhp-d-surface,#f1f5f9);display:flex;align-items:center;justify-content:center;font-size:44px;overflow:hidden">'+img+'</div><div style="padding:16px;flex:1;display:flex;flex-direction:column">'+(p.category&&p.category!=='その他'?'<span style="font-size:11px;background:var(--lhp-d-surface,#f1f5f9);color:var(--lhp-d-ink,#0f172a);padding:2px 9px;border-radius:100px;font-weight:700;align-self:flex-start;margin-bottom:8px">'+esc(p.category)+'</span>':'')+'<h3 style="font-size:15px;font-weight:700;color:var(--lhp-d-ink,#0f172a);margin:0 0 6px">'+esc(p.name)+'</h3>'+(p.description?'<p style="font-size:12px;color:#475569;margin:0 0 12px;flex:1">'+esc(p.description)+'</p>':'<div style="flex:1"></div>')+vhtml+'<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:12px"><span style="font-size:20px;font-weight:800;color:var(--lhp-d-ink,#0f172a)">'+yen(pr)+'</span>'+(st!==Infinity&&!sold?'<span style="font-size:12px;color:'+(st<=5?'#dc2626':'#64748b')+';font-weight:600">残り'+st+'件</span>':'')+'</div>'+ctrl+'</div></div>';
    }).join('');
    root.querySelectorAll('[data-v]').forEach(function(b){b.onclick=function(){var a=b.getAttribute('data-v').split('|');chosen[a[0]]=a[1];render();};});
    root.querySelectorAll('[data-add]').forEach(function(b){b.onclick=function(){addP(b.getAttribute('data-add'),1);};});
    root.querySelectorAll('[data-p]').forEach(function(b){b.onclick=function(){addP(b.getAttribute('data-p'),1);};});
    root.querySelectorAll('[data-m]').forEach(function(b){b.onclick=function(){addP(b.getAttribute('data-m'),-1);};});
    renderBar();
  }
  function addP(id,delta){var p=findP(id);if(!p)return;var vid=(p.variants&&p.variants.length)?chosen[id]:null;var v=variant(p,vid);var k=keyOf(id,vid);var n=(cart[k]||0)+delta;var mx=stock(p,v);if(n>mx)n=mx;if(n<=0)delete cart[k];else cart[k]=n;save();render();}
  function items(){var a=[];Object.keys(cart).forEach(function(k){var pp=k.split('::'),p=findP(pp[0]);if(!p)return;var v=variant(p,pp[1]);a.push({k:k,p:p,v:v,q:cart[k],unit:price(p,v)});});return a;}
  function renderBar(){
    var it=items(),bar=document.getElementById('lhp-shopbar-${bid}');
    var tq=it.reduce(function(s,x){return s+x.q},0),tp=it.reduce(function(s,x){return s+x.unit*x.q},0);
    if(!bar){bar=document.createElement('div');bar.id='lhp-shopbar-${bid}';bar.className='lhp-shop-card';bar.style.cssText='position:fixed;left:0;right:0;bottom:var(--lhp-cookie-h,0px);border-top:1px solid #e2e8f0;box-shadow:0 -2px 12px rgba(0,0,0,.08);padding:12px 24px;z-index:60;display:none';document.body.appendChild(bar);}
    /* 帯の下に、ページのいちばん下（お問い合わせの「送信」など）が隠れないように、その分だけ下を空ける */
    if(tq<=0){bar.style.display='none';document.body.style.paddingBottom='';return;}
    bar.style.display='block';
    bar.innerHTML='<div style="max-width:960px;margin:0 auto;display:flex;align-items:center;gap:16px;flex-wrap:wrap"><span style="font-weight:700;color:var(--lhp-d-ink,#0f172a)">カート '+tq+'点</span><span style="font-size:20px;font-weight:800;color:var(--lhp-d-ink,#0f172a);margin-left:auto">'+yen(tp)+'</span>'+(PAYOFF?'<span style="font-size:13px;color:#b45309">ただいまオンラインでのお支払いを停止しています。ご注文はお問い合わせください。</span>':'<button id="lhp-co-${bid}" style="background:var(--lhp-d-accent,#0369a1);color:var(--lhp-d-on-accent,#fff);border:none;border-radius:var(--lhp-btn-r);padding:12px 28px;font-weight:700;cursor:pointer">レジに進む</button>')+'</div>';
    document.body.style.paddingBottom=bar.offsetHeight+'px';
    if(!PAYOFF)document.getElementById('lhp-co-${bid}').onclick=function(){var btn=this;btn.disabled=true;btn.textContent='処理中...';fetch('/api/shop/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({siteId:sid,items:it.map(function(x){return{productId:x.p.id,variantId:x.v?x.v.id:undefined,quantity:x.q}}),successUrl:location.href.split('?')[0]+'?payment=success',cancelUrl:location.href.split('?')[0]})}).then(function(r){return r.json()}).then(function(d){if(d.url){try{localStorage.removeItem(KEY)}catch(e){}location.href=d.url;}else{btn.disabled=false;btn.textContent='レジに進む';lhpSay(bar.firstElementChild,d.error||'お支払いの画面を開けませんでした。時間をおいて、もう一度お試しください。');}}).catch(function(){btn.disabled=false;btn.textContent='レジに進む';lhpSay(bar.firstElementChild,'通信できませんでした。もう一度お試しください。');});};
  }
})();
</script>`;
    }

    case 'shop-item': {
      const bid = block.id;
      const pid = raw('productId');
      /*
        商品をまだ選んでいない商品ブロックは、**公開ページには出さない。**

        以前は「（商品が選択されていません）」という編集者向けの文言が、
        そのままお店のページに節として出ていた。編集画面のプレビューでは
        自分への注意書きに見えるので、公開側にも同じ文が出ているとは思わない。
        見に来た人には、ただ壊れている店に見える。
      */
      if (!pid) return '';
      return `
<section data-lhp-anim class="lhp-section${ground(raw('bgColor'))}" id="lhp-item-${bid}"${raw('bgColor') ? ` style="background:${raw('bgColor')}"` : ''}>
  <div id="lhp-item-box-${bid}" style="max-width:480px;margin:0 auto"><p style="text-align:center;color:var(--lhp-mute,#64748b)">読み込み中...</p></div>
</section>
<script>
(function(){
  var sid=window.__LHPSID; if(!sid)return;
  var box=document.getElementById('lhp-item-box-${bid}'); if(!box)return;
  var PAYOFF=${js(process.env.HP_SHOP_PAYMENTS_ENABLED !== '1')};
  ${PHOTO_FOR_JS}
  ${SAY_FOR_JS}
  var PID=${js(pid)}, BUY=${js(rawValue('buyText') || '購入する')}, QB='width:40px;height:40px;border-radius:10px;border:1px solid #cbd5e1;background:#fff;font-size:20px;font-weight:700;cursor:pointer;color:var(--lhp-d-ink,#0f172a)';
  var p=null,vid=null,qty=1;
  function yen(n){return '¥'+n.toLocaleString();}
  function esc(s){return String(s||'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');}
  function variant(){if(!p.variants)return null;for(var i=0;i<p.variants.length;i++)if(p.variants[i].id===vid)return p.variants[i];return null;}
  function price(){var v=variant();return p.price+((v&&v.priceDelta)||0);}
  function stock(){var v=variant();var s=v?v.stock:p.stock;return (s===null||s===undefined)?Infinity:s;}
  fetch('/api/hp/shop/products?siteId='+encodeURIComponent(sid)).then(function(r){return r.json()}).then(function(d){
    if(typeof d.payments==='boolean')PAYOFF=!d.payments;
    var list=d.products||[];for(var i=0;i<list.length;i++)if(list[i].id===PID)p=list[i];
    if(!p){box.innerHTML='<p style="text-align:center;color:var(--lhp-mute,#64748b)">商品が見つかりません</p>';return;}
    if(p.variants&&p.variants.length)vid=p.variants[0].id;
    render();
  }).catch(function(){box.innerHTML='<p style="text-align:center;color:var(--lhp-mute,#64748b)">読み込めませんでした</p>';});
  function render(){
    var v=variant(),pr=price(),st=stock(),sold=st<=0,hv=p.variants&&p.variants.length;
    var vhtml=hv?'<div style="display:flex;flex-wrap:wrap;gap:6px;margin:0 0 14px">'+p.variants.map(function(o){var os=(o.stock!==null&&o.stock!==undefined&&o.stock<=0),sel=vid===o.id;return '<button data-v="'+o.id+'" '+(os?'disabled':'')+' style="font-size:13px;font-weight:700;padding:6px 12px;border-radius:8px;cursor:'+(os?'not-allowed':'pointer')+';border:'+(sel?'2px solid var(--lhp-d-accent,#0369a1)':'1px solid #cbd5e1')+';background:'+(os?'#f1f5f9':sel?'color-mix(in srgb,var(--lhp-d-accent,#0369a1) 8%,#fff)':'#fff')+';color:'+(os?'#cbd5e1':sel?'var(--lhp-accent-ink,#0369a1)':'#334155')+'">'+esc(o.name)+(o.priceDelta?'（'+(o.priceDelta>0?'+':'')+yen(o.priceDelta)+'）':'')+'</button>';}).join('')+'</div>':'';
    var img=(p.images&&p.images[0])?'<img src="'+esc(lhpPhoto(p.images[0],1000))+'" alt="" loading="lazy" style="width:100%;height:100%;object-fit:cover"/>':'<svg role="img" aria-label="商品画像" viewBox="0 0 24 24" width="34" height="34" fill="none" stroke="#94a3b8" stroke-width="1.4"><rect x="3" y="5" width="18" height="14" rx="2"/><circle cx="8.5" cy="10" r="1.5"/><path d="M21 16l-5-5-8 8"/></svg>';
    box.innerHTML='<div class="lhp-shop-card" style="border:1px solid var(--lhp-d-line,#e2e8f0);border-radius:var(--lhp-r);overflow:hidden"><div style="height:200px;background:var(--lhp-d-surface,#f1f5f9);display:flex;align-items:center;justify-content:center;font-size:56px;overflow:hidden">'+img+'</div><div style="padding:24px"><h3 style="font-size:20px;font-weight:800;color:var(--lhp-d-ink,#0f172a);margin:0 0 8px">'+esc(p.name)+'</h3>'+(p.description?'<p style="font-size:14px;color:#475569;margin:0 0 16px;line-height:1.6">'+esc(p.description)+'</p>':'')+vhtml+'<div style="font-size:28px;font-weight:800;color:var(--lhp-d-ink,#0f172a);margin-bottom:8px">'+yen(pr)+'</div>'+(st!==Infinity&&!sold?'<p style="font-size:13px;color:'+(st<=5?'#dc2626':'#64748b')+';margin:0 0 16px">残り'+st+'件</p>':'<div style="height:8px"></div>')+(sold?'<button disabled style="width:100%;background:#e2e8f0;color:#475569;border:none;border-radius:var(--lhp-btn-r);padding:14px;font-weight:700">売り切れ</button>':PAYOFF?'<p style="margin:0;padding:12px;border-radius:12px;background:#fffbeb;color:#b45309;font-size:13px;text-align:center">ただいまオンラインでのお支払いを停止しています。ご注文はお問い合わせください。</p>':'<div style="display:flex;gap:12px;align-items:center;margin-bottom:12px"><button id="qm-${bid}" style="'+QB+'">−</button><span style="font-weight:800;font-size:18px;min-width:24px;text-align:center">'+qty+'</span><button id="qp-${bid}" style="'+QB+'">＋</button></div><button id="buy-${bid}" style="width:100%;background:var(--lhp-d-accent,#0369a1);color:var(--lhp-d-on-accent,#fff);border:none;border-radius:var(--lhp-btn-r);padding:14px;font-weight:700;cursor:pointer">'+esc(BUY)+'</button>')+'</div></div>';
    box.querySelectorAll('[data-v]').forEach(function(b){b.onclick=function(){vid=b.getAttribute('data-v');qty=1;render();};});
    var qm=document.getElementById('qm-${bid}'),qp=document.getElementById('qp-${bid}'),buy=document.getElementById('buy-${bid}');
    if(qm)qm.onclick=function(){if(qty>1){qty--;render();}};
    if(qp)qp.onclick=function(){if(qty<stock()){qty++;render();}};
    if(buy)buy.onclick=function(){buy.disabled=true;buy.textContent='処理中...';fetch('/api/shop/checkout',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({siteId:sid,items:[{productId:p.id,variantId:vid||undefined,quantity:qty}],successUrl:location.href.split('?')[0]+'?payment=success',cancelUrl:location.href.split('?')[0]})}).then(function(r){return r.json()}).then(function(d){if(d.url){location.href=d.url;}else{buy.disabled=false;buy.textContent=BUY;lhpSay(buy,d.error||'お支払いの画面を開けませんでした。時間をおいて、もう一度お試しください。');}}).catch(function(){buy.disabled=false;buy.textContent=BUY;lhpSay(buy,'通信できませんでした。もう一度お試しください。');});};
  }
})();
</script>`;
    }

    case 'member-gate': {
      const bid = block.id;
      const requirePaid = d['requirePaid'] ? '1' : '';
      const priceId = raw('priceId');
      const button = css('buttonColor', 'var(--lhp-d-accent,#0369a1)');
      return `
<section data-lhp-anim class="lhp-section lhp-wide lhp-mg${ground(raw('bgColor'))}" id="lhp-mg-${bid}" style="background:${css('bgColor') || 'var(--lhp-d-surface,#f8fafc)'};--lhp-mg:${button};--lhp-mg-ink:${labelOn(raw('buttonColor')) ?? 'var(--lhp-d-on-accent,#fff)'}">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <div class="lhp-mg-box">
    <!-- 本文（会員のみJSが取得して差し込む。ソースには出力しない） -->
    <div id="lhp-mg-content-${bid}" hidden></div>
    <!-- 認証UI（非会員） -->
    <div id="lhp-mg-auth-${bid}" class="lhp-mg-card">
      <p class="lhp-mg-kicker">会員限定</p>
      ${d['teaser'] ? `<p class="lhp-mg-teaser lhp-lines">${str('teaser')}</p>` : ''}
      <div class="lhp-mg-tabs" role="group" aria-label="ログインか、登録か">
        <button type="button" id="lhp-mg-tab-login-${bid}" aria-pressed="true">ログイン</button>
        <button type="button" id="lhp-mg-tab-signup-${bid}" aria-pressed="false">無料登録</button>
      </div>
      <form id="lhp-mg-form-${bid}" class="lhp-mg-form" novalidate>
        <input id="lhp-mg-name-${bid}" type="text" name="name" autocomplete="name" aria-label="お名前" placeholder="お名前" hidden />
        <input id="lhp-mg-email-${bid}" type="email" name="email" inputmode="email" autocomplete="email" aria-label="メールアドレス" placeholder="メールアドレス" />
        <input id="lhp-mg-pw-${bid}" type="password" name="password" autocomplete="current-password" aria-label="パスワード" placeholder="パスワード" />
        <input id="lhp-mg-hp-${bid}" type="text" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;opacity:0" aria-hidden="true" />
        <button type="submit" id="lhp-mg-submit-${bid}">ログイン</button>
        <p id="lhp-mg-note-${bid}" class="lhp-mg-note" role="status"></p>
        <button type="button" id="lhp-mg-forgot-${bid}" class="lhp-mg-link">パスワードをお忘れですか？</button>
      </form>
    </div>
  </div>
</section>
<script>
(function(){
  var sid=window.__LHPSID; if(!sid)return;
  var bid='${bid}', KEY='laru_member_'+sid, mode='login', REQUIRE_PAID='${requirePaid}', PRICE='${priceId}';
  var $=function(id){return document.getElementById(id+'-'+bid);};
  var auth=$('lhp-mg-auth'), content=$('lhp-mg-content'), note=$('lhp-mg-note');
  function token(){try{return localStorage.getItem(KEY)||''}catch(e){return ''}}
  function say(t,ng){note.textContent=t||'';note.classList.toggle('ng',!!ng);}
  function post(path,body){return fetch('/api/hp/members/'+path,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}).then(function(r){return r.json().then(function(d){return{s:r.status,d:d}})});}
  function gate(on){auth.hidden=!on;content.hidden=on;}
  ${SAY_FOR_JS}
  function setMode(m){
    mode=m;var up=m==='signup';
    $('lhp-mg-name').hidden=!up;
    $('lhp-mg-pw').setAttribute('autocomplete',up?'new-password':'current-password');
    $('lhp-mg-submit').textContent=up?'登録する':'ログイン';
    $('lhp-mg-tab-login').setAttribute('aria-pressed',String(!up));
    $('lhp-mg-tab-signup').setAttribute('aria-pressed',String(up));
    $('lhp-mg-forgot').hidden=up;say('');
  }
  $('lhp-mg-tab-login').onclick=function(){setMode('login');};
  $('lhp-mg-tab-signup').onclick=function(){setMode('signup');};
  $('lhp-mg-forgot').onclick=function(){
    var em=$('lhp-mg-email').value.trim();if(!em){say('上の欄にメールアドレスを入れてから、もう一度押してください。',true);$('lhp-mg-email').focus();return;}
    post('request-reset',{siteId:sid,email:em}).then(function(){say('パスワードを決め直すためのメールを送りました（登録のある方だけに届きます）。');}).catch(function(){say('通信できませんでした。もう一度お試しください。',true);});
  };
  function showContent(html,plan){gate(false);
    content.innerHTML='<div class="lhp-mg-card lhp-mg-body">'+html+'<div class="lhp-mg-foot">'+(plan==='paid'?'<button type="button" class="lhp-mg-link" id="lhp-mg-portal-'+bid+'">お支払い・解約</button>':'<span></span>')+'<button type="button" class="lhp-mg-link" id="lhp-mg-logout-'+bid+'">ログアウト</button></div></div>';
    var lo=$('lhp-mg-logout');if(lo)lo.onclick=function(){try{localStorage.removeItem(KEY)}catch(x){}gate(true);};
    var po=$('lhp-mg-portal');if(po)po.onclick=function(){post('portal',{siteId:sid,token:token(),returnUrl:location.href}).then(function(x){if(x.d.url)location.href=x.d.url;else lhpSay(po.parentNode,x.d.error||'開けませんでした。時間をおいて、もう一度お試しください。')}).catch(function(){lhpSay(po.parentNode,'通信できませんでした。もう一度お試しください。')});};
  }
  function showUpgrade(){gate(false);content.innerHTML='<div class="lhp-mg-card"><p class="lhp-mg-teaser">このコンテンツは<b>有料会員限定</b>です。</p>'+(PRICE?'<button type="button" class="lhp-mg-main" id="lhp-mg-up-'+bid+'">有料会員になる</button>':'<p class="lhp-mg-note">準備中です</p>')+'</div>';var up=$('lhp-mg-up');if(up)up.onclick=function(){up.disabled=true;up.textContent='処理中...';var ng=function(m){up.disabled=false;up.textContent='有料会員になる';lhpSay(up,m);};post('subscribe',{siteId:sid,token:token(),priceId:PRICE,returnUrl:location.href}).then(function(x){if(x.d.url)location.href=x.d.url;else ng(x.d.error||'開始できませんでした');}).catch(function(){ng('通信できませんでした。もう一度お試しください。');});};}
  function loadContent(){
    var t=token(); if(!t){gate(true);return;}
    post('content',{siteId:sid,blockId:bid,token:t}).then(function(x){
      if(x.s===200&&x.d.html){showContent(x.d.html,x.d.plan);}
      else if(x.s===403){showUpgrade();}
      else {if(x.s===401){try{localStorage.removeItem(KEY)}catch(e){}}gate(true);}
    }).catch(function(){gate(true);});
  }
  $('lhp-mg-form').onsubmit=function(e){
    e.preventDefault();
    if($('lhp-mg-hp').value)return;
    var email=$('lhp-mg-email').value.trim(), pw=$('lhp-mg-pw').value, nm=$('lhp-mg-name').value.trim();
    if(!email||!pw){say('メールアドレスとパスワードを入れてください。',true);return;}
    var btn=$('lhp-mg-submit');btn.disabled=true;var orig=btn.textContent;btn.textContent='送信中...';say('');
    var back=function(m){btn.disabled=false;btn.textContent=orig;if(m)say(m,true);};
    post(mode,mode==='signup'?{siteId:sid,email:email,password:pw,name:nm}:{siteId:sid,email:email,password:pw}).then(function(x){
      if(x.d.token){try{localStorage.setItem(KEY,x.d.token)}catch(e){}back('');loadContent();}
      else back(x.d.error||'うまくいきませんでした。もう一度お試しください。');
    }).catch(function(){back('通信できませんでした。もう一度お試しください。');});
  };
  setMode('login');
  if(token())loadContent();
})();
</script>`;
    }

    case 'contact': {
      const extraFields = (d['extraFields'] as string[]) || [];
      const typeOptions = (d['typeOptions'] as string[])?.filter(Boolean) || [];
      const conditionalMap: Record<string, string[]> = (d['conditionalFields'] as Record<string, string[]>) || {};
      const typeSelectHtml = typeOptions.length > 0 ? `
    <select name="inquiry_type" id="lhp-inquiry-type" data-lhp-label="お問い合わせ種別" onchange="lhpTypeChange(this.value)">
      <option value="">お問い合わせ種別を選択</option>
      ${typeOptions.map(o => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join('')}
    </select>` : '';
      /*
        追加項目には、送るときの名前（半角）と、人が読む名前を両方持たせる。

        受け口（lib/contact-contract.ts）は鍵に [a-zA-Z0-9_-] しか許さない。
        以前は `cond_${f}` としていたので、f が日本語だと**鍵にできない名前**が
        出来ていた。送るようにした途端に400で全部弾かれる。
        だから送る名前は必ず半角にし、日本語は data-lhp-label に置く。
      */
      let condSeq = 0;
      const conditionalHtml = typeOptions.length > 0 ? Object.entries(conditionalMap).map(([val, fields]) =>
        `<div id="lhp-cond-${escapeHtml(val)}" style="display:none">${fields.map(f => {
          if (f === 'date') return `<input type="datetime-local" name="cond_date" data-lhp-label="希望日時" placeholder="希望日時" />`;
          if (f === 'budget') return `<select name="cond_budget" data-lhp-label="ご予算"><option value="">ご予算</option><option>〜5万円</option><option>5〜10万円</option><option>10〜30万円</option><option>30万円以上</option></select>`;
          if (f === 'company') return `<input type="text" name="cond_company" data-lhp-label="会社名・屋号" placeholder="会社名・屋号" />`;
          const safe = f.replace(/[^a-zA-Z0-9_-]/g, '') || `x${++condSeq}`;
          return `<input type="text" name="cond_${escapeHtml(safe)}" data-lhp-label="${escapeHtml(f)}" placeholder="${escapeHtml(f)}" />`;
        }).join('')}</div>`
      ).join('') : '';
      const conditionalScript = typeOptions.length > 0 ? `window.lhpTypeChange=function(v){${typeOptions.map(o => `document.getElementById('lhp-cond-${escapeHtml(o)}')&&(document.getElementById('lhp-cond-${escapeHtml(o)}').style.display=v===${js(o)}?'block':'none');`).join('')}};` : '';
      const extraFieldsHtml = extraFields.map(f => {
        if (f === 'company') return `<input type="text" name="company" data-lhp-label="会社名" placeholder="会社名" />`;
        if (f === 'date') return `<input type="datetime-local" name="date" data-lhp-label="希望日時" />`;
        if (f === 'budget') return `<select name="budget" data-lhp-label="ご予算"><option value="">ご予算を選択</option><option>〜5万円</option><option>5〜10万円</option><option>10〜30万円</option><option>30万円以上</option></select>`;
        if (f === 'prefer_contact') return `<select name="prefer_contact" data-lhp-label="ご連絡方法"><option value="">ご連絡方法</option><option value="email">メール</option><option value="phone">電話</option></select>`;
        return '';
      }).join('\n    ');
      const btnColor = raw('buttonColor') || '#1e3a8a';
      const btnText = str('buttonText') || '送信する';
      // 届け方（lib/contact-items.ts）：「LARUbot とつなぐ」の欄には印（節の番号）を付ける。配信のときに、LARUbot の Web フォームで包む（lib/site-form.ts）
      const viaMark = formVia(d) === 'larubot' ? laruMark(block.id, d) : '';
      // 入れてもらう項目を、自分で決めた欄（決めていなければ、下の、いままでの欄）
      if (hasOwnItems(d)) {
        return `
<section data-lhp-anim class="lhp-contact${ground(raw('bgColor'))}" id="contact" style="background-color:${raw('bgColor')}">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <p class="lhp-section-sub" style="text-align:center">${str('subtext')}</p>
  ${contactFormHtml({ items: contactItems(d), uid: String(block.id ?? ''), button: btnText, buttonStyle: `background-color:${btnColor}${btnInk(btnColor)}`, mark: viaMark, thanks: rawValue('thankYouMessage'), redirect: rawValue('redirectUrl') ? safeUrl(rawValue('redirectUrl'), '/') : '' })}`;
      }

      if (d['multiStep'] && !viaMark) {
        return `
<section data-lhp-anim class="lhp-contact${ground(raw('bgColor'))}" id="contact" style="background-color:${raw('bgColor')}">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <p class="lhp-section-sub" style="text-align:center">${str('subtext')}</p>
  <div class="lhp-mform" id="lhp-mform">
    <div class="lhp-mform-steps" role="progressbar" aria-label="フォームステップ">
      <div class="lhp-mform-dot active" id="lhp-mdot-1" aria-label="ステップ1">1</div>
      <div class="lhp-mform-line" id="lhp-mline-1"></div>
      <div class="lhp-mform-dot" id="lhp-mdot-2" aria-label="ステップ2">2</div>
      <div class="lhp-mform-line" id="lhp-mline-2"></div>
      <div class="lhp-mform-dot" id="lhp-mdot-3" aria-label="確認">確認</div>
    </div>
    <div id="lhp-mstep-1" class="lhp-mstep">
      <p class="lhp-mstep-label">STEP 1 — お客様情報</p>
      <div class="lhp-form">
        <div class="lhp-form-row">
          <input type="text" id="lhp-mf-name" placeholder="お名前 *" aria-label="お名前" required />
          <input type="email" id="lhp-mf-email" placeholder="メールアドレス *" aria-label="メールアドレス" required />
        </div>
        <button type="button" onclick="lhpMNext(1)" style="background:${btnColor}${btnInk(btnColor)}" class="lhp-mform-btn">次へ →</button>
      </div>
    </div>
    <div id="lhp-mstep-2" class="lhp-mstep" style="display:none">
      <p class="lhp-mstep-label">STEP 2 — お問い合わせ内容</p>
      <div class="lhp-form">
        <input type="tel" id="lhp-mf-phone" placeholder="電話番号" aria-label="電話番号" />
        ${extraFieldsHtml.replace(/name="([^"]*)"/g, 'id="lhp-mf-$1" name="$1"')}
        <textarea id="lhp-mf-message" placeholder="メッセージ *" aria-label="メッセージ" rows="4" required></textarea>
        <div class="lhp-form-row">
          <button type="button" onclick="lhpMBack(2)" class="lhp-mform-btn lhp-mform-btn-back">← 戻る</button>
          <button type="button" onclick="lhpMNext(2)" style="background:${btnColor}${btnInk(btnColor)}" class="lhp-mform-btn">確認画面へ →</button>
        </div>
      </div>
    </div>
    <div id="lhp-mstep-3" class="lhp-mstep" style="display:none">
      <p class="lhp-mstep-label">STEP 3 — 送信確認</p>
      <div class="lhp-mform-confirm" id="lhp-mconfirm"></div>
      <div class="lhp-form">
        <div class="lhp-form-row">
          <button type="button" onclick="lhpMBack(3)" class="lhp-mform-btn lhp-mform-btn-back">← 戻る</button>
          <button type="button" onclick="lhpMSubmit()" id="lhp-mbtn-submit" style="background:${btnColor}${btnInk(btnColor)}" class="lhp-mform-btn">${btnText}</button>
        </div>
        <p class="lhp-form-note" id="lhp-mnote"></p>
      </div>
    </div>
  </div>
</section>
<script>
(function(){
  ${SAY_FOR_JS}
  function v(id){return (document.getElementById(id)||{}).value||'';}
  function show(step){[1,2,3].forEach(function(s){var el=document.getElementById('lhp-mstep-'+s);if(el)el.style.display=s===step?'block':'none';document.getElementById('lhp-mdot-'+s)?.classList.toggle('active',s<=step);document.getElementById('lhp-mline-'+s)?.classList.toggle('active',s<step);});}
  window.lhpMNext=function(step){
    var at=document.querySelector('#lhp-mstep-'+step+' .lhp-form'),ng=function(m){lhpSay(at,m);};
    if(step===1){
      if(!v('lhp-mf-name').trim()||!v('lhp-mf-email').trim())return ng('お名前とメールアドレスを入力してください');
      if(!/^[^\\s@]+@[^\\s@]+\\.[^\\s@]+$/.test(v('lhp-mf-email').trim()))return ng('メールアドレスの形を確かめてください');
      ng('');show(2);}
    if(step===2){
      if(!v('lhp-mf-message').trim())return ng('メッセージを入力してください');
      ng('');
      /* 入れた文字は、そのまま文字として出す（足した項目も、送る前に見てもらう） */
      var esc=function(t){return String(t).replace(/[&<>"]/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]});};
      var more=[].slice.call(document.querySelectorAll('#lhp-mform [data-lhp-label]')).map(function(el){return[el.getAttribute('data-lhp-label'),el.selectedOptions&&el.value?el.selectedOptions[0].textContent:el.value];});
      var html='<table class="lhp-mconfirm-table"><tbody>';
      [['お名前',v('lhp-mf-name')],['メール',v('lhp-mf-email')],['電話',v('lhp-mf-phone')]].concat(more,[['メッセージ',v('lhp-mf-message')]]).forEach(function(r){if(r[1])html+='<tr><th>'+esc(r[0])+'</th><td>'+esc(r[1])+'</td></tr>';});
      html+='</tbody></table>';
      document.getElementById('lhp-mconfirm').innerHTML=html;
      show(3);}
  };
    /*
      お客様が書いた追加項目を、拾って送る。

      これまで送っていたのは name / email / phone / message の4つだけ。
      お店の人が「会社名」「ご希望日時」「ご予算」「連絡方法」「種別」を
      足しても、**書かれた内容はどこにも届かなかった。** 欄は画面に出て、
      送信も「完了しました」と成功するので、届いたメールに無いのを
      「お客様が書かなかった」と読んでしまう。

      受け口（/api/contact）は extraFields を受け取り、メールに行を足す
      仕掛けを**もとから持っている。** 公開ページだけが送っていなかった。

      鍵は半角のみ・20件まで・1件1000文字まで（lib/contact-contract.ts）。
      ここで越えないように切る。越えると400で全部弾かれ、
      **本文まで含めて何も届かなくなる。** それがいちばん困る。
    */
    function lhpExtra(scope){
      var out={},n=0;
      var nodes=scope.querySelectorAll('[data-lhp-label]');
      for(var i=0;i<nodes.length;i++){
        var el=nodes[i];
        var key=(el.getAttribute('name')||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,64);
        var val=(el.value||'').trim();
        if(!key||!val||n>=20) continue;
        var label=el.getAttribute('data-lhp-label')||'';
        /* 鍵は半角しか使えない。日本語の項目名は、値の頭に付けて残す */
        out[key]=(label&&label!==key?label+': ':'')+val;
        if(out[key].length>1000) out[key]=out[key].slice(0,1000);
        n++;
      }
      return out;
    }
  window.lhpMBack=function(step){show(step-1);};
  window.lhpMSubmit=async function(){
    var btn=document.getElementById('lhp-mbtn-submit');
    var note=document.getElementById('lhp-mnote');
    btn.textContent='送信中...';btn.disabled=true;
    try{
      var r=await fetch('/api/contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({siteId:window.__LHPSID||'',abVariant:(function(){try{return sessionStorage.getItem('laru_ab_'+(window.__LHPSID||'x'))}catch(e){return null}})(),name:v('lhp-mf-name'),email:v('lhp-mf-email'),phone:v('lhp-mf-phone'),message:v('lhp-mf-message'),extraFields:lhpExtra(document.getElementById('lhp-mform'))})});
      var res=await r.json();
      if(res.ok){document.getElementById('lhp-mform').innerHTML=${thanksJs(rawValue('thankYouMessage'))};${rawValue('redirectUrl') ? `setTimeout(function(){window.location.href=${js(safeUrl(rawValue('redirectUrl'), '/'))};},1500);` : ''}}
      else{btn.textContent='${btnText}';btn.disabled=false;note.textContent='送信に失敗しました。';}
    }catch(e){btn.textContent='${btnText}';btn.disabled=false;note.textContent='送信に失敗しました。';}
  };
})();
</script>`;
      }

      return `
<section data-lhp-anim class="lhp-contact${ground(raw('bgColor'))}" id="contact" style="background-color:${raw('bgColor')}">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <p class="lhp-section-sub" style="text-align:center">${str('subtext')}</p>
  <form class="lhp-form" id="lhp-form-contact"${viaMark} novalidate>
    <p class="lhp-form-hint">「必須」の欄はご入力をお願いします。ご返信は、いただいたメールアドレスへお送りします。</p>
    <div class="lhp-form-row">
      <div>
        <label class="lhp-form-label" for="lhp-ctf-name">お名前<span class="lhp-req">必須</span></label>
        <input id="lhp-ctf-name" type="text" name="name" data-ct="name" placeholder="山田 花子" autocomplete="name" required aria-required="true" />
      </div>
      <div>
        <label class="lhp-form-label" for="lhp-ctf-email">メールアドレス<span class="lhp-req">必須</span></label>
        <input id="lhp-ctf-email" type="email" name="email" data-ct="email" placeholder="example@example.com" autocomplete="email" inputmode="email" required aria-required="true" />
      </div>
    </div>
    <label class="lhp-form-label" for="lhp-ctf-phone">電話番号<span class="lhp-opt">任意</span></label>
    <input id="lhp-ctf-phone" type="tel" name="phone" data-ct="phone" placeholder="090-0000-0000" autocomplete="tel" />
    ${typeSelectHtml}
    ${conditionalHtml}
    ${extraFieldsHtml}
    <label class="lhp-form-label" for="lhp-ctf-message">お問い合わせ内容<span class="lhp-req">必須</span></label>
    <textarea id="lhp-ctf-message" name="message" data-ct="message" placeholder="ご相談の内容をお書きください" rows="5" required aria-required="true"></textarea>
    <input type="text" name="_hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0" aria-hidden="true" />
    <button type="submit" id="lhp-btn-contact" style="background-color:${btnColor}${btnInk(btnColor)}">${btnText}</button>
    <p class="lhp-form-note" id="lhp-note-contact"></p>
  </form>
</section>
<script>
(function(){
    /*
      お客様が書いた追加項目を、拾って送る。

      これまで送っていたのは name / email / phone / message の4つだけ。
      お店の人が「会社名」「ご希望日時」「ご予算」「連絡方法」「種別」を
      足しても、**書かれた内容はどこにも届かなかった。** 欄は画面に出て、
      送信も「完了しました」と成功するので、届いたメールに無いのを
      「お客様が書かなかった」と読んでしまう。

      受け口（/api/contact）は extraFields を受け取り、メールに行を足す
      仕掛けを**もとから持っている。** 公開ページだけが送っていなかった。

      鍵は半角のみ・20件まで・1件1000文字まで（lib/contact-contract.ts）。
      ここで越えないように切る。越えると400で全部弾かれ、
      **本文まで含めて何も届かなくなる。** それがいちばん困る。
    */
    function lhpExtra(scope){
      var out={},n=0;
      var nodes=scope.querySelectorAll('[data-lhp-label]');
      for(var i=0;i<nodes.length;i++){
        var el=nodes[i];
        var key=(el.getAttribute('name')||'').replace(/[^a-zA-Z0-9_-]/g,'').slice(0,64);
        var val=(el.value||'').trim();
        if(!key||!val||n>=20) continue;
        var label=el.getAttribute('data-lhp-label')||'';
        /* 鍵は半角しか使えない。日本語の項目名は、値の頭に付けて残す */
        out[key]=(label&&label!==key?label+': ':'')+val;
        if(out[key].length>1000) out[key]=out[key].slice(0,1000);
        n++;
      }
      return out;
    }

  ${conditionalScript}
  ${OWN_FORM_JS}
  if(!f)return;
  /* 値は data-ct で名指しして取る。
     f.name は「フォーム自身の name 属性」を返すので、入力欄は取れない。
     予約フォームと同じ取り違えがここにも残っていた（name が undefined のまま
     送られ、/api/contact が 400「Missing required fields」を返していた）。 */
  function cv(k){var el=f.querySelector('[data-ct="'+k+'"]');return el?el.value:'';}
  f.addEventListener('submit',async function(e){
    e.preventDefault();
    var hp=f.querySelector('[name="_hp"]');
    if(hp&&hp.value)return;
    var btn=f.querySelector('button[type="submit"]');
    var note=f.querySelector('.lhp-form-note');
    /* このフォームは novalidate なので、必須の確認はここで行う */
    var nm=cv('name'),em=cv('email'),ms=cv('message');
    if(!nm||!em||!ms){
      note.textContent='お名前・メールアドレス・お問い合わせ内容をご入力ください。';
      var miss=f.querySelector(!nm?'[data-ct="name"]':!em?'[data-ct="email"]':'[data-ct="message"]');
      if(miss){try{miss.focus();}catch(err){}}
      return;
    }
    btn.textContent='送信中...';btn.disabled=true;note.textContent='';
    try{
      var r=await fetch('/api/contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({siteId:window.__LHPSID||'',abVariant:(function(){try{return sessionStorage.getItem('laru_ab_'+(window.__LHPSID||'x'))}catch(e){return null}})(),name:nm,email:em,phone:cv('phone'),message:ms,extraFields:lhpExtra(f)})});
      var d=await r.json();
      if(d.ok){
        f.innerHTML=${thanksJs(rawValue('thankYouMessage'))};
        ${rawValue('redirectUrl') ? `setTimeout(function(){window.location.href=${js(safeUrl(rawValue('redirectUrl'), '/'))};},1500);` : ''}
      }
      else{btn.textContent='${btnText}';btn.disabled=false;note.textContent='送信に失敗しました。再度お試しください。';}
    }catch(err){btn.textContent='${btnText}';btn.disabled=false;note.textContent='送信に失敗しました。';}
  });
})();
</script>`;
    }

    case 'hours': {
      const schedule = filled<{day:string;hours:string;closed:boolean}>('schedule', ['hours', 'closed']);
      if (!schedule.length && !rawValue('note').trim()) return '';
      return `
<section data-lhp-anim class="lhp-section">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  ${schedule.length ? `<table class="lhp-hours">
    <tbody>
      ${schedule.map(row => `
      <tr class="${row.closed ? 'lhp-closed' : ''}">
        <th>${escapeHtml(row.day)}</th>
        <td>${row.closed ? '<span class="lhp-holiday">定休日</span>' : escapeHtml(row.hours)}</td>
      </tr>`).join('')}
    </tbody>
  </table>` : ''}
  ${d['note'] ? `<p class="lhp-hours-note">${str('note')}</p>` : ''}
</section>`;
    }

    case 'gallery': {
      const images = (d['images'] as string[]) ?? [];
      const cols = d['columns'] === '3' ? 3 : 2;
      const validImages = images.filter(Boolean);
      if (!validImages.length) return '';
      const blockId = `gal-${block.id.replace(/[^a-z0-9]/gi, '')}`;
      return `
<section data-lhp-anim class="lhp-section">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <div class="lhp-gallery lhp-gallery-${cols}${d.galleryLayout === 'stack' ? ' lhp-gallery-stack' : ''}" id="${blockId}">
    ${validImages.map((rawSrc, i) => { const src = escapeHtml(safeUrl(rawSrc, '')); return `<img src="${src}" alt="ギャラリー画像 ${i + 1}"${sized(rawSrc, d.galleryLayout === 'stack' ? '(max-width:800px) 100vw, 760px' : cols === 3 ? '(max-width:600px) 50vw, 370px' : '(max-width:600px) 50vw, 560px')} class="lhp-gallery-img lhp-lb-trigger" data-lhp-lb-src="${src}" data-lhp-lb-group="${blockId}" data-lhp-lb-idx="${i}" loading="lazy" style="cursor:zoom-in" />`; }).join('')}
  </div>
</section>`;
    }

    // スライド・写真つきカード・ご利用の流れ・会社概要の表（lib/html-parts.ts。2026-12-23）
    case 'slides': return renderSlides(block.id, d, ctx?.pageTitle === true);
    case 'cards': return renderCards(d);
    case 'steps': return renderSteps(d);
    case 'info-table': return renderInfoTable(d);

    // アフィリエイトの商品カード・比べる表（lib/affiliate/page.ts）。中身は、配信のときに、いまの商品で作り直す
    case 'aff-cards':
    case 'aff-table': {
      const made = block.type === 'aff-cards' ? affCardsBox(ctx?.ads ?? null, d['items'], d['all'] === true) : affTableBox(ctx?.ads ?? null, d['table']);
      // 「全部ならべる」は、いまは空でも置き場を残す（商品を登録したら、公開し直さなくても出るように）
      if (made.empty && !(block.type === 'aff-cards' && d['all'] === true)) return '';
      return `<!--lhp-aff-sec-->
<section data-lhp-anim class="lhp-section"${made.empty ? ' hidden' : ''}>
  ${d['heading'] ? `<h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>` : ''}
  ${d['subtext'] ? `<p class="lhp-section-sub" style="text-align:center">${str('subtext')}</p>` : ''}
  <div class="aff-cards">${made.html}</div>
</section><!--/lhp-aff-sec-->`;
    }

    // 打ち合わせの予約（LARUbot の日程調整。lib/meetings.ts）：リンクを選ぶまでは、サイトに出さない
    case 'meeting': {
      const box = meetingBox(d);
      return box && `
<section data-lhp-anim class="lhp-section" id="meeting">
  ${d['heading'] ? `<h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>` : ''}
  ${d['subtext'] ? `<p class="lhp-section-sub" style="text-align:center">${str('subtext')}</p>` : ''}
  ${box}
</section>`;
    }

    case 'larubot':
      // チャットの窓は、公開ページ（app/hp/[slug]/page.tsx）が契約と設定を見て付ける。ここでは何も出さない
      // （以前は、押しても何も起きない「相談」の丸いボタンを出していた。2026-12-22）
      return '';

    case 'video': {
      const video = videoSource(rawValue('url'));
      if (!video) return '';
      const ratio = ['16/9', '4/3', '1/1', '9/16'].includes(rawValue('aspectRatio')) ? rawValue('aspectRatio') : '16/9';
      return `
<section data-lhp-anim class="lhp-section">
  ${d['heading'] ? `<h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>` : ''}
  <div class="lhp-video-wrap${ratio === '9/16' ? ' lhp-video-tall' : ''}" style="aspect-ratio:${ratio}">
    ${video.kind === 'file'
      ? `<video src="${escapeHtml(video.src)}" controls playsinline preload="metadata" aria-label="${str('heading') || '動画'}"></video>`
      : `<iframe src="${escapeHtml(video.src)}" allow="accelerometer;autoplay;clipboard-write;encrypted-media;gyroscope;picture-in-picture" allowfullscreen loading="lazy" title="${str('heading') || '動画'}"></iframe>`}
  </div>
</section>`;
    }

    case 'map':
      if (!d['embedUrl']) return '';
      return `
<section data-lhp-anim class="lhp-section">
  ${d['heading'] ? `<h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>` : ''}
  <iframe src="${url('embedUrl', 'about:blank')}" class="lhp-map" style="height:${css('height', '400')}px" loading="lazy" allowfullscreen referrerpolicy="no-referrer-when-downgrade" title="${str('heading') || '地図'}"></iframe>
</section>`;

    case 'countdown': {
      /*
        名前をブロックごとに分ける。

        以前は cd-d / cd-h / cd-m / cd-s という決め打ちの名前だった。
        カウントダウンを2つ置くと、**どちらの仕掛けも同じ名前を書き換える。**
        2つ目は 00 のまま止まり、1つ目には2つ目の日付が出る。

        1つだけ置いて確かめている間は正しく動く。壊れるのは2つ目を足した
        ときで、しかも**壊れて見えるのは先に置いたほう。**
        だから原因と結びつかない。
      */
      const cdId = block.id.replace(/[^a-zA-Z0-9_-]/g, '') || 'cd';
      return `
<section data-lhp-anim class="lhp-countdown" style="background-color:${raw('bgColor')};color:${raw('textColor')}">
  <h2>${str('heading')}</h2>
  <p>${str('subtext')}</p>
  <div class="lhp-countdown-timer" data-target="${str('targetDate')}">
    <div class="lhp-cdt-box"><span class="lhp-cdt-n" id="cd-d-${cdId}">00</span><span class="lhp-cdt-l">日</span></div>
    <div class="lhp-cdt-box"><span class="lhp-cdt-n" id="cd-h-${cdId}">00</span><span class="lhp-cdt-l">時間</span></div>
    <div class="lhp-cdt-box"><span class="lhp-cdt-n" id="cd-m-${cdId}">00</span><span class="lhp-cdt-l">分</span></div>
    <div class="lhp-cdt-box"><span class="lhp-cdt-n" id="cd-s-${cdId}">00</span><span class="lhp-cdt-l">秒</span></div>
  </div>
</section>
<script>
(function(){
  var t=new Date(${js(rawValue('targetDate'))}).getTime();
  function tick(){
    var d=t-Date.now();
    if(d<0)d=0;
    var el;
    el=document.getElementById('cd-d-${cdId}');if(el)el.textContent=String(Math.floor(d/86400000)).padStart(2,'0');
    el=document.getElementById('cd-h-${cdId}');if(el)el.textContent=String(Math.floor(d%86400000/3600000)).padStart(2,'0');
    el=document.getElementById('cd-m-${cdId}');if(el)el.textContent=String(Math.floor(d%3600000/60000)).padStart(2,'0');
    el=document.getElementById('cd-s-${cdId}');if(el)el.textContent=String(Math.floor(d%60000/1000)).padStart(2,'0');
  }
  tick(); setInterval(tick,1000);
})();
</script>`;
    }

    case 'price-table': {
      type PricePlan = { name:string; price:string; period:string; description:string; features:string[]; highlighted:boolean; buttonText:string; buttonLink:string };
      const plans = filled<PricePlan>('plans', ['name', 'price', 'description', 'features']);
      if (!plans.length) return '';
      return `
<section data-lhp-anim class="lhp-section">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  ${d['subtext'] ? `<p class="lhp-section-sub" style="text-align:center">${str('subtext')}</p>` : ''}
  <div class="lhp-price-grid lhp-price-n${plans.length}">
    ${plans.map(p => `
    <div class="lhp-price-card${p.highlighted ? ' lhp-price-featured' : ''}">
      ${p.highlighted ? '<div class="lhp-price-badge">おすすめ</div>' : ''}
      <div class="lhp-price-name">${escapeHtml(p.name)}</div>
      <div class="lhp-price-amount">${escapeHtml(p.price)}<span class="lhp-price-period">${escapeHtml(p.period)}</span></div>
      ${p.description ? `<div class="lhp-price-desc">${escapeHtml(p.description)}</div>` : ''}
      ${(p.features||[]).some(f => String(f ?? '').trim()) ? `<ul class="lhp-price-features">
        ${p.features.filter(f => String(f ?? '').trim()).map(f => `<li>✓ ${escapeHtml(f)}</li>`).join('')}
      </ul>` : ''}
      ${String(p.buttonText ?? '').trim() ? `<a href="${escapeHtml(p.buttonLink)}" class="lhp-price-btn" data-lhp-menu="${escapeHtml(p.name)}">${escapeHtml(p.buttonText)}</a>` : ''}
    </div>`).join('')}
  </div>
</section>`;
    }

    case 'booking': {
      const sendText = str('buttonText') || 'この内容で予約を申し込む';
      if (raw('mode') === 'schedule') {
        return `<section data-lhp-anim class="lhp-contact${ground(raw('bgColor'))}" id="booking" style="background-color:${raw('bgColor')}">
          <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
          <p class="lhp-section-sub" style="text-align:center">メニュー・担当者・空き時間を選んで予約できます。</p>
          <div style="text-align:center"><a href="${escapeHtml(ctx?.bookingUrl || '#booking')}" class="lhp-sticky-cta-btn" style="display:inline-flex;min-height:48px;padding:14px 28px;border-radius:10px;background:${raw('buttonColor')};color:${labelOn(raw('buttonColor')) ?? 'var(--lhp-d-on-accent,#fff)'};text-decoration:none">空き時間を見て予約する</a></div>
        </section>`;
      }
      if ((raw('mode') || 'simple') === 'calendar') {
        // 同一ページに複数の予約ブロックがあっても衝突しないよう、IDはブロックごとに一意にする
        const bkid = block.id.replace(/[^a-zA-Z0-9_-]/g, '');
        return `
<section data-lhp-anim class="lhp-contact${ground(raw('bgColor'))}" id="booking" style="background-color:${raw('bgColor')}">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <p class="lhp-section-sub" style="text-align:center">${str('subtext')}</p>
  <div id="lhp-bk-${bkid}" style="max-width:560px;margin:0 auto">
    <div id="lhp-bk-loading-${bkid}" style="text-align:center;color:var(--lhp-mute,#5b6472);padding:24px">空き状況を読み込み中...</div>
    <div id="lhp-bk-main-${bkid}" style="display:none">
      <div style="margin-bottom:16px">
        <label style="font-weight:700;font-size:.9rem;display:block;margin-bottom:8px">日付を選択</label>
        <div id="lhp-bk-dates-${bkid}" style="display:flex;gap:8px;flex-wrap:wrap"></div>
      </div>
      <div id="lhp-bk-times-wrap-${bkid}" style="margin-bottom:16px;display:none">
        <label style="font-weight:700;font-size:.9rem;display:block;margin-bottom:8px">時間を選択</label>
        <div id="lhp-bk-times-${bkid}" style="display:grid;grid-template-columns:repeat(auto-fill,minmax(90px,1fr));gap:8px"></div>
      </div>
      <div id="lhp-bk-form-${bkid}" style="display:none">
        <p id="lhp-bk-confirm-${bkid}" style="background:#eff6ff;border:1px solid #bfdbfe;border-radius:10px;padding:10px 14px;font-size:.9rem;font-weight:700;color:#1d4ed8;margin:0 0 12px"></p>
        <div class="lhp-form-row">
          <input id="lhp-bk-name-${bkid}" type="text" placeholder="お名前" required />
          <input id="lhp-bk-phone-${bkid}" type="tel" placeholder="電話番号" />
        </div>
        <input id="lhp-bk-email-${bkid}" type="email" placeholder="メールアドレス" required style="width:100%;margin-bottom:8px" />
        <input id="lhp-bk-hp-${bkid}" type="text" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0" aria-hidden="true" />
        <p id="lhp-bk-prepay-${bkid}" style="font-size:.85rem;color:#7c3aed;margin:4px 0"></p>
        <button id="lhp-bk-submit-${bkid}" type="button" style="background-color:${raw('buttonColor')}${btnInk(raw('buttonColor'))};width:100%">${sendText}</button>
        <p class="lhp-form-note" id="lhp-bk-note-${bkid}"></p>
      </div>
    </div>
    <div id="lhp-bk-empty-${bkid}" style="display:none;text-align:center;color:var(--lhp-mute,#5b6472);padding:24px">現在予約可能な枠がありません</div>
    <div id="lhp-bk-success-${bkid}" style="display:none" class="lhp-form-success">ご予約を受け付けました。確認メールをお送りします。<br><a id="lhp-bk-gcal-${bkid}" href="#" target="_blank" rel="noopener" style="display:inline-block;margin-top:10px;font-size:.875rem;color:#1d4ed8;font-weight:700;text-decoration:underline">Googleカレンダーに追加</a></div>
  </div>
</section>
<script>
(function(){
  var sid=window.__LHPSID; if(!sid)return;
  var B='-${bkid}';
  function $id(s){return document.getElementById(s+B);}
  var root=$id('lhp-bk'); if(!root)return;
  var state={slots:[],byDate:{},sel:null,prepay:false,prepayAmount:0};
  function pad(n){return (''+n).length<2?'0'+n:''+n;}
  function jst(iso){var d=new Date(iso);return new Date(d.getTime()+9*3600*1000);}
  function dateKey(iso){var d=jst(iso);return d.getUTCFullYear()+'-'+pad(d.getUTCMonth()+1)+'-'+pad(d.getUTCDate());}
  function dateLabel(key){var p=key.split('-');var d=new Date(Date.UTC(+p[0],+p[1]-1,+p[2]));var days=['日','月','火','水','木','金','土'];return (+p[1])+'/'+(+p[2])+'('+days[d.getUTCDay()]+')';}
  function timeLabel(iso){var d=jst(iso);return pad(d.getUTCHours())+':'+pad(d.getUTCMinutes());}
  function show(id,v){var e=$id(id);if(e)e.style.display=v?'':'none';}
  fetch('/api/hp/booking/availability?siteId='+encodeURIComponent(sid)).then(function(r){return r.json();}).then(function(data){
    show('lhp-bk-loading',false);
    if(data.scheduleUrl){var link=document.createElement('a');link.href='/api/hp/scheduling/link?siteId='+encodeURIComponent(sid);link.textContent='空き時間を見て予約する';link.style.cssText='display:inline-block;padding:16px;border:1px solid currentColor;border-radius:10px';document.getElementById('lhp-bk-${bkid}').appendChild(link);return;}
    if(data.error){var note=$id('lhp-bk-empty');note.textContent=data.error;show('lhp-bk-empty',true);return;}
    state.slots=data.slots||[];state.prepay=!!data.prepay;state.prepayAmount=data.prepayAmount||0;
    if(!state.slots.length){show('lhp-bk-empty',true);return;}
    show('lhp-bk-main',true);
    state.byDate={};state.slots.forEach(function(s){var k=dateKey(s.datetime);(state.byDate[k]=state.byDate[k]||[]).push(s);});
    var dc=$id('lhp-bk-dates');dc.innerHTML='';
    Object.keys(state.byDate).sort().forEach(function(k){
      var b=document.createElement('button');b.type='button';
      var n=state.byDate[k].length;
      b.textContent=dateLabel(k);
      var badge=document.createElement('span');
      badge.textContent='残'+n;
      badge.style.cssText='margin-left:6px;font-size:.7rem;font-weight:700;padding:1px 6px;border-radius:100px;background:'+(n<=2?'#fef2f2':'#f0f9ff')+';color:'+(n<=2?'#dc2626':'#0369a1');
      b.appendChild(badge);
      b.className='lhp-bk-btn';
      b.style.cssText='padding:8px 14px;border-radius:10px;cursor:pointer;font-size:.9rem';
      b.onclick=function(){selDate(k,b);};dc.appendChild(b);
    });
    if(state.prepay&&state.prepayAmount>0){var p=$id('lhp-bk-prepay');p.textContent='※ ご予約時に予約金 ¥'+state.prepayAmount.toLocaleString()+' のお支払いが必要です';}
  }).catch(function(){show('lhp-bk-loading',false);show('lhp-bk-empty',true);});
  function selDate(k,btn){
    Array.prototype.forEach.call($id('lhp-bk-dates').querySelectorAll('button'),function(b){b.classList.remove('lhp-bk-sel');});
    btn.classList.add('lhp-bk-sel');
    state.sel=null;show('lhp-bk-form',false);
    var tw=$id('lhp-bk-times');tw.innerHTML='';
    state.byDate[k].sort(function(a,b){return a.datetime.localeCompare(b.datetime);}).forEach(function(s){
      var b=document.createElement('button');b.type='button';b.textContent=timeLabel(s.datetime);
      b.className='lhp-bk-btn';
      b.style.cssText='padding:8px;border-radius:10px;cursor:pointer;font-size:.9rem';
      b.onclick=function(){selTime(s,b);};tw.appendChild(b);
    });
    show('lhp-bk-times-wrap',true);
  }
  function selTime(s,btn){
    Array.prototype.forEach.call($id('lhp-bk-times').querySelectorAll('button'),function(b){b.classList.remove('lhp-bk-sel');});
    btn.classList.add('lhp-bk-sel');
    state.sel=s;
    var cf=$id('lhp-bk-confirm');
    if(cf)cf.textContent=dateLabel(dateKey(s.datetime))+' '+timeLabel(s.datetime)+(s.label?' — '+s.label:'')+' で予約します';
    show('lhp-bk-form',true);
  }
  $id('lhp-bk-submit').addEventListener('click',function(){
    if($id('lhp-bk-hp').value)return;
    if(!state.sel)return;
    var name=$id('lhp-bk-name').value.trim();
    var email=$id('lhp-bk-email').value.trim();
    var phone=$id('lhp-bk-phone').value.trim();
    var note=$id('lhp-bk-note');
    if(!name||!email){note.textContent='お名前とメールアドレスを入力してください';return;}
    var btn=this;btn.disabled=true;btn.textContent='送信中...';note.textContent='';
    fetch('/api/hp/booking/reserve',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({siteId:sid,slotId:state.sel.id,name:name,email:email,phone:phone,service:state.sel.label})}).then(function(r){return r.json();}).then(function(d){
      if(d.url){location.href=d.url;return;}
      if(d.ok){
        var g=$id('lhp-bk-gcal');
        if(g&&state.sel){
          var z=function(x){return x.toISOString().replace(/[-:]|\\.\\d{3}/g,'');};
          var st=new Date(state.sel.datetime);var en=new Date(st.getTime()+3600000);
          g.href='https://calendar.google.com/calendar/render?action=TEMPLATE&text='+encodeURIComponent('ご予約'+(state.sel.label?'：'+state.sel.label:''))+'&dates='+z(st)+'/'+z(en);
        }
        show('lhp-bk-main',false);show('lhp-bk-success',true);return;
      }
      note.textContent=d.error||'予約に失敗しました';btn.disabled=false;btn.textContent='${sendText}';
    }).catch(function(){note.textContent='予約に失敗しました';btn.disabled=false;btn.textContent='${sendText}';});
  });
})();
</script>`;
      }
      // 選べるメニューが無いときは、空の選ぶ欄を出さない。選べる時間が無いときは、希望の時間を書いてもらう。
      // どちらも初めは「選んでください」：前は 1 つ目が選ばれたままで、選んでいない人の予約にも「10:00」と付いていた（2026-12-22）
      const words = (v: unknown) => (Array.isArray(v) ? v : []).filter((x): x is string => typeof x === 'string' && !!x.trim());
      const services = words(d['serviceTypes']), slots = words(d['timeSlots']);
      return `
<section data-lhp-anim class="lhp-contact${ground(raw('bgColor'))}" id="booking" style="background-color:${raw('bgColor')}">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <p class="lhp-section-sub" style="text-align:center">${str('subtext')}</p>
  <form class="lhp-form" id="lhp-form-booking">
    ${/* 受付に必要なのは、お名前とメールアドレス。/api/contact が siteId・name・email の3つを必須にしているので、画面の表示と input の required をそれに合わせている */ ''}
    <p class="lhp-form-hint">「必須」の欄はご入力をお願いします。空き状況のご連絡は、いただいたメールアドレスへお送りします。</p>
    ${services.length ? `<div style="margin-bottom:16px">
      <label class="lhp-form-label" for="lhp-bkf-service">サービスを選択<span class="lhp-opt">任意</span></label>
      <select id="lhp-bkf-service" name="service" data-bk="service">
        <option value="">選んでください</option>
        ${services.map(s => `<option>${escapeHtml(s)}</option>`).join('')}
      </select>
    </div>` : ''}
    <div class="lhp-form-row">
      <div>
        <label class="lhp-form-label" for="lhp-bkf-date">ご希望の日程<span class="lhp-opt">任意</span></label>
        <input id="lhp-bkf-date" name="date" data-bk="date" type="date" />
      </div>
      <div>
        <label class="lhp-form-label" for="lhp-bkf-time">ご希望の時間<span class="lhp-opt">任意</span></label>
        ${slots.length ? `<select id="lhp-bkf-time" name="time" data-bk="time">
          <option value="">選んでください</option>
          ${slots.map(t => `<option>${escapeHtml(t)}</option>`).join('')}
        </select>` : `<input id="lhp-bkf-time" name="time" data-bk="time" type="text" maxlength="40" placeholder="例：14時ごろ" />`}
      </div>
    </div>
    <div class="lhp-form-row">
      <div>
        <label class="lhp-form-label" for="lhp-bkf-name">お名前<span class="lhp-req">必須</span></label>
        <input id="lhp-bkf-name" name="customerName" data-bk="name" type="text" placeholder="山田 花子" autocomplete="name" required aria-required="true" />
      </div>
      <div>
        <label class="lhp-form-label" for="lhp-bkf-phone">電話番号<span class="lhp-opt">任意</span></label>
        <input id="lhp-bkf-phone" name="phone" data-bk="phone" type="tel" placeholder="090-0000-0000" autocomplete="tel" />
      </div>
    </div>
    <div>
      <label class="lhp-form-label" for="lhp-bkf-email">メールアドレス<span class="lhp-req">必須</span></label>
      <input id="lhp-bkf-email" name="email" data-bk="email" type="email" placeholder="example@example.com" autocomplete="email" inputmode="email" required aria-required="true" />
    </div>
    <input type="text" name="_hp" tabindex="-1" autocomplete="off" style="position:absolute;left:-9999px;width:1px;height:1px;opacity:0" aria-hidden="true" />
    <button type="submit" id="lhp-btn-booking" style="background-color:${raw('buttonColor')}${btnInk(raw('buttonColor'))}">${sendText}</button>
    <p class="lhp-form-note" id="lhp-note-booking"></p>
  </form>
</section>
${d['stickyCta'] && !ctx?.quickBar ? `
<!-- スマホで画面下に出しておく予約ボタン。ブロックの設定（stickyCta）で出し入れする（サイト全体の「スマホの下に出すボタン」を出しているサイトでは、そちらだけ）。
     CSSだけの飾りではなく、実際に #booking へ入るリンク。 -->
<div class="lhp-sticky-cta" role="complementary" aria-label="予約への近道">
  <a href="#booking" class="lhp-sticky-cta-btn" style="background-color:${raw('buttonColor')}${btnInk(raw('buttonColor'))}">${escapeHtml(String(d['stickyCtaText'] || d['buttonText'] || 'ご予約へ'))}</a>
</div>` : ''}
<script>
(function(){
  var f=document.getElementById('lhp-form-booking');
  if(!f)return;
  /* 値は data-bk で名指しして取る。
     f.name は「フォーム自身の name 属性」を返すので、入力欄は取れない
     （f.email / f.phone も同様に取れず、送信前に落ちていた）。 */
  function val(k){var el=f.querySelector('[data-bk="'+k+'"]');return el?el.value:'';}

  /* 過ぎた日は選べないようにする */
  var day=f.querySelector('[data-bk="date"]');
  if(day){var now=new Date();day.min=now.getFullYear()+'-'+('0'+(now.getMonth()+1)).slice(-2)+'-'+('0'+now.getDate()).slice(-2);}

  /* 予約欄が画面に入っている間は、下の固定ボタンを隠す。
     同じ場所へ行くボタンが送信ボタンに重なると、押し間違えのもとになる。 */
  var sticky=document.querySelector('.lhp-sticky-cta');
  var sec=document.getElementById('booking');
  if(sticky&&sec&&typeof IntersectionObserver==='function'){
    new IntersectionObserver(function(es){
      sticky.classList.toggle('lhp-sticky-cta-off',es[0].isIntersecting);
    },{threshold:0.12}).observe(sec);
  }

  /* 料金表などから選ばれたメニューを引き継ぐ */
  function pickService(label){
    var sel=f.querySelector('[data-bk="service"]');
    if(!sel||!label)return false;
    for(var i=0;i<sel.options.length;i++){
      if(sel.options[i].text===label){sel.selectedIndex=i;return true;}
    }
    return false;
  }
  document.addEventListener('click',function(e){
    var t=e.target&&e.target.closest?e.target.closest('[data-lhp-menu]'):null;
    if(!t)return;
    if(pickService(t.getAttribute('data-lhp-menu'))){
      var sel=f.querySelector('[data-bk="service"]');
      /* 引き継いだことが分かるように、その欄へ寄せて印を出す */
      setTimeout(function(){
        try{sel.focus({preventScroll:true});}catch(err){sel.focus();}
        sel.style.transition='box-shadow .6s';
        sel.style.boxShadow='0 0 0 3px rgba(0,0,0,.12)';
        setTimeout(function(){sel.style.boxShadow='';},1200);
      },420);
    }
  });

  f.addEventListener('submit',async function(e){
    e.preventDefault();
    var hp=f.querySelector('[name="_hp"]');
    if(hp&&hp.value)return;
    var btn=document.getElementById('lhp-btn-booking');
    var note=document.getElementById('lhp-note-booking');
    var label=btn.textContent;
    /* 送る前に、実APIの必須項目（siteId・name・email）を満たしているか見る。
       ここを通さずに送ると 400「Missing required fields」で戻ってくる。 */
    var nm=val('name'),em=val('email');
    if(!nm||!em){
      note.textContent='お名前とメールアドレスをご入力ください。';
      var miss=f.querySelector(nm?'[data-bk="email"]':'[data-bk="name"]');
      if(miss){try{miss.focus();}catch(err){}}
      return;
    }
    btn.textContent='送信中...';btn.disabled=true;note.textContent='';
    try{
      var r=await fetch('/api/contact',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({
        siteId:window.__LHPSID||'',type:'booking',abVariant:(function(){try{return sessionStorage.getItem('laru_ab_'+(window.__LHPSID||'x'))}catch(e){return null}})(),
        name:nm,email:em,phone:val('phone'),
        message:[['メニュー',val('service')],['希望日',val('date')],['希望の時間',val('time')]].filter(function(x){return x[1];}).map(function(x){return x[0]+'：'+x[1];}).join('\\n')
      })});
      var d=await r.json();
      if(r.ok&&d.ok){f.innerHTML='<div class="lhp-form-success">予約リクエストを受け付けました。折り返しご連絡します。</div>';}
      else{btn.textContent=label;btn.disabled=false;note.textContent=(d&&d.error)?d.error:'送信に失敗しました。時間をおいて、もう一度お試しください。';}
    }catch(err){btn.textContent=label;btn.disabled=false;note.textContent='送信に失敗しました。通信状況をご確認のうえ、もう一度お試しください。';}
  });
})();
</script>`;
    }

    case 'news': {
      const blockId = block.id;
      const limit = Math.min(20, Math.max(0, Number(d['limit']) || 0));
      const look = newsLook(d['look']), category = String(d['category'] ?? '').trim().slice(0, 80), soon = NEWS_SOON[look === 'rank' ? 'rank' : 'new'], card = look !== 'list' && look !== 'diary' && look !== 'paper';
      return `
<section data-lhp-anim class="lhp-section${newsSection(look)}" id="lhp-news-${blockId}">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  <div class="${newsClass(look)}" id="lhp-news-list-${blockId}" data-lhp-news="${look}" data-limit="${limit}" data-category="${escapeHtml(category)}"><noscript><p class="lhp-empty">${soon}</p></noscript></div>
</section>
<script>
(function(){
  var sid=window.__LHPSID,list=document.getElementById('lhp-news-list-${blockId}');
  if(!list||list.getAttribute('data-ready'))return;   /* 公開のページでは、サーバーが書き込んである（lib/news-list.ts） */
  /* 編集画面のプレビュー（about:srcdoc）では、記事を読めない。何が出る所かだけを書く */
  if(!sid||location.protocol==='about:'${look === 'rank' ? '||1' : ''}){list.innerHTML='<p class="lhp-empty">${soon}</p>';return;}
  list.innerHTML='<p class="lhp-empty">読み込んでいます…</p>';
  fetch('/api/sites/'+sid+'/posts${category ? `?category=${encodeURIComponent(category)}` : ''}').then(function(r){return r.json();}).then(function(data){
    var posts=(data.posts||[])${limit ? `.slice(0,${limit})` : ''};
    if(!posts.length){list.innerHTML='<p class="lhp-empty">お知らせは、まだありません。</p>';return;}
    /* 記事のタイトルと分類は、お店の人が打った文字。逃がさずに innerHTML へ
       つなぐと、小なり記号を含むタイトルで一覧の表示が崩れる。
       ショップ側には同じ役の esc() があるのに、ここだけ無かった。 */
    function esc(t){return String(t==null?'':t).replace(/[&<>"']/g,function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
    list.innerHTML=posts.map(function(p){
      var d=new Date(p.published_at);
      var ds=d.getFullYear()+'.'+(d.getMonth()+1).toString().padStart(2,'0')+'.'+d.getDate().toString().padStart(2,'0');
      ${card ? `return '<a class="lhp-news-card" href="/hp/post/'+encodeURIComponent(p.id)+'"><span class="lhp-news-photo">'+(p.image_url?'<img src="'+esc(p.image_url)+'" alt="" loading="lazy">':'<span class="lhp-news-nophoto">'+esc(p.category||'')+'</span>')+'</span><span class="lhp-news-meta"><span class="lhp-news-date">'+esc(ds)+'</span>'+(p.category?'<span class="lhp-news-tag">'+esc(p.category)+'</span>':'')+'</span><span class="lhp-news-title">'+esc(p.title)+'</span></a>';` : ''}
      return '<a class="lhp-news-item" href="/hp/post/'+encodeURIComponent(p.id)+'"><span class="lhp-news-date">'+esc(ds)+'</span>'+(p.category?'<span class="lhp-news-tag">'+esc(p.category)+'</span>':'')+'<span class="lhp-news-title">'+esc(p.title)+'</span></a>';
    }).join('');
  }).catch(function(){list.innerHTML='<p class="lhp-empty">お知らせを読み込めませんでした。</p>';});
})();
</script>`;
    }

    case 'popup': {
      /*
        名前と、出したかの記録を、ブロックごとに分ける。

        以前は lhp-popup-overlay という決め打ちの名前で、出したかの記録も
        lhp-popup-shown ひとつだった。ポップアップを2つ置くと、
        **2つ目は永久に出ない。** 1つ目が記録を立てるので、
        2つ目は「もう出した」と判断する。
        しかも閉じるボタンは、どちらを押しても1つ目を閉じにいく。
      */
      const popId = block.id.replace(/[^a-zA-Z0-9_-]/g, '') || 'popup';
      const trigger = raw('trigger') || 'delay';
      const delay = raw('delay') || '3';
      const scrollPct = Number(raw('scrollPercent') || '50') / 100;
      const triggerJs = trigger === 'scroll'
        ? `window.addEventListener('scroll',function h(){if((window.scrollY+window.innerHeight)/(document.body.scrollHeight||1)>=${scrollPct}){show();window.removeEventListener('scroll',h);}});`
        : trigger === 'exit'
        ? `document.addEventListener('mouseleave',function h(e){if(e.clientY<0){show();document.removeEventListener('mouseleave',h);}});`
        : trigger === 'click'
        ? `document.addEventListener('click',function h(){show();document.removeEventListener('click',h);});`
        : `setTimeout(show,${Number(delay)*1000});`;
      return `
<div id="lhp-popup-${popId}" style="display:none;position:fixed;inset:0;background:${raw('overlayColor')||'rgba(0,0,0,0.6)'};z-index:9990;align-items:center;justify-content:center;">
  <div style="background:${raw('bgColor') || '#ffffff'};color:${inkFor(raw('bgColor') || '#ffffff', raw('textColor'))};max-width:480px;width:90%;border-radius:20px;padding:40px 32px;position:relative;text-align:center;box-shadow:0 20px 60px rgba(0,0,0,.4)">
    <button onclick="document.getElementById('lhp-popup-${popId}').style.display='none'" style="position:absolute;top:16px;right:16px;background:none;border:none;color:inherit;font-size:1.25rem;cursor:pointer;opacity:.8" aria-label="閉じる">✕</button>
    <h2 style="font-size:1.4rem;font-weight:900;margin-bottom:12px">${str('heading')}</h2>
    <p style="opacity:.85;margin-bottom:28px;line-height:1.6">${str('text')}</p>
    <a href="${url('buttonLink')}" style="display:inline-block;background:${css('buttonColor', '#fff')};color:${inkFor(css('buttonColor', '#fff'), css('buttonTextColor', '#111'))};padding:14px 40px;border-radius:9999px;font-weight:700;text-decoration:none;font-size:1rem">${str('buttonText')}</a>
  </div>
</div>
<script>
(function(){
  var key='lhp-popup-shown-${popId}';
  function show(){var o=document.getElementById('lhp-popup-${popId}');if(o&&!sessionStorage.getItem(key)){o.style.display='flex';sessionStorage.setItem(key,'1');}}
  ${triggerJs}
  var ov=document.getElementById('lhp-popup-${popId}');
  if(ov)ov.addEventListener('click',function(e){if(e.target===this)this.style.display='none';});
})();
</script>`;
    }

    case 'newsletter': {
      const bid = block.id.replace(/[^a-zA-Z0-9_-]/g, '') || 'nl';
      const label = str('buttonText') || '登録する';
      return `
<section data-lhp-anim class="lhp-section lhp-wide lhp-newsletter${ground(raw('bgColor'))}" style="${d['bgColor'] ? `background:${css('bgColor')};` : ''}text-align:center">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  ${d['subtext'] ? `<p class="lhp-section-sub lhp-lines">${str('subtext')}</p>` : ''}
  <form class="lhp-nl-form" id="lhp-nl-${bid}">
    <input type="email" name="email" inputmode="email" autocomplete="email" aria-label="メールアドレス" placeholder="${str('placeholder') || 'メールアドレス'}" required />
    <button type="submit"${d['buttonColor'] ? ` style="background-color:${css('buttonColor')}${btnInk(raw('buttonColor'))}"` : ''}>${label}</button>
  </form>
  <p class="lhp-form-note" id="lhp-nl-note-${bid}" role="status">届いたメールの中のリンクから、いつでも止められます。</p>
</section>
<script>
(function(){
  var f=document.getElementById('lhp-nl-${bid}'),note=document.getElementById('lhp-nl-note-${bid}');if(!f||!note)return;
  var LABEL=${js(rawValue('buttonText') || '登録する')};
  f.addEventListener('submit',function(e){
    e.preventDefault();
    var btn=f.querySelector('button');btn.textContent='送信中...';btn.disabled=true;note.classList.remove('lhp-form-error');
    var ng=function(m){btn.textContent=LABEL;btn.disabled=false;note.textContent=m;note.classList.add('lhp-form-error');};
    fetch('/api/newsletter/subscribe',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({siteId:window.__LHPSID||'',email:f.email.value})})
      .then(function(r){return r.json();}).then(function(d){
        if(!d.ok)return ng(d.error||'登録できませんでした。時間をおいて、もう一度お試しください。');
        f.outerHTML='<div class="lhp-form-success" role="status">登録しました。ありがとうございます。</div>';
      }).catch(function(){ng('通信できませんでした。もう一度お試しください。');});
  });
})();
</script>`;
    }

    case 'share': {
      const pageUrl = 'window.location.href';
      const pageTitle = 'document.title';
      const buttons: string[] = [];
      if (d['showLine'] !== false) buttons.push(`<a href="#" onclick="window.open('https://social-plugins.line.me/lineit/share?url='+encodeURIComponent(${pageUrl}),'_blank');return false;" class="lhp-share-btn lhp-share-line">LINE</a>`);
      if (d['showTwitter'] !== false) buttons.push(`<a href="#" onclick="window.open('https://twitter.com/intent/tweet?url='+encodeURIComponent(${pageUrl})+'&text='+encodeURIComponent(${pageTitle}),'_blank');return false;" class="lhp-share-btn lhp-share-tw">X (Twitter)</a>`);
      if (d['showFacebook'] !== false) buttons.push(`<a href="#" onclick="window.open('https://www.facebook.com/sharer/sharer.php?u='+encodeURIComponent(${pageUrl}),'_blank');return false;" class="lhp-share-btn lhp-share-fb">Facebook</a>`);
      return `
<section data-lhp-anim class="lhp-section${ground(raw('bgColor'))}"${raw('bgColor') ? ` style="background:${raw('bgColor')}"` : ''}>
  ${d['heading'] ? `<h3 class="lhp-section-title" style="margin-bottom:1.5rem">${str('heading')}</h3>` : ''}
  <div class="lhp-share-row">${buttons.join('')}</div>
</section>`;
    }

    case 'stripe-buy':
      // priceId が正しい形式（price_xxx）でなければ公開HPには出さない（未設定のまま公開して500になるのを防ぐ）
      return /^price_[A-Za-z0-9]+$/.test(raw('priceId').trim()) ? `
<section data-lhp-anim class="lhp-section" style="text-align:center">
  <div class="lhp-buy-card">
    ${d['label'] ? `<h3 class="lhp-buy-label">${str('label')}</h3>` : ''}
    ${d['description'] ? `<p class="lhp-buy-desc">${str('description')}</p>` : ''}
    <button id="lhp-buy-${str('priceId')}" class="lhp-btn-primary" style="background:${raw('buttonColor') || '#1e3a8a'}${btnInk(raw('buttonColor') || '#1e3a8a')}" onclick="lhpBuy(this,'${str('priceId')}')">${str('buttonText') || '今すぐ購入'}</button>
  </div>
</section>
<script>
function lhpBuyErr(btn,msg){
  var p=btn.nextElementSibling;
  if(!p||p.className!=='lhp-buy-err'){p=document.createElement('p');p.className='lhp-buy-err';p.style.cssText='color:#dc2626;font-size:.85rem;margin:10px 0 0';btn.insertAdjacentElement('afterend',p);}
  p.textContent=msg;
}
async function lhpBuy(btn, priceId) {
  btn.disabled=true; btn.textContent='処理中...'; lhpBuyErr(btn,'');
  try {
    var r=await fetch('/api/stripe/buy',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({priceId:priceId,siteUrl:window.location.href})});
    var d=await r.json();
    if(d.url) window.location.href=d.url;
    else { btn.disabled=false; btn.textContent='${str('buttonText') || '今すぐ購入'}'; lhpBuyErr(btn,d.error||'エラーが発生しました'); }
  } catch(e) { btn.disabled=false; btn.textContent='${str('buttonText') || '今すぐ購入'}'; lhpBuyErr(btn,'通信エラーが発生しました'); }
}
</script>` : '';

    case 'google-reviews': {
      type Review = { author_name: string; rating: number; text: string; relative_time_description: string };
      const reviews = ((d['reviews'] as Review[]) || []).slice(0, Number(d['maxReviews']) || 3);
      const rating = Number(d['rating'] || 0).toFixed(1);
      const totalRatings = d['totalRatings'] ? `（${d['totalRatings']}件）` : '';
      const stars = (r: number) => '★'.repeat(Math.round(r)) + '☆'.repeat(5 - Math.round(r));
      return `
<section data-lhp-anim class="lhp-section lhp-reviews">
  <h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>
  ${d['rating'] ? `<div class="lhp-reviews-summary"><span class="lhp-reviews-score">${rating}</span><span class="lhp-reviews-stars">${stars(Number(d['rating']))}</span><span class="lhp-reviews-count">${totalRatings}</span></div>` : ''}
  <div class="lhp-reviews-grid">
    ${reviews.map(r => `
    <div class="lhp-review-card">
      <div class="lhp-review-stars">${stars(r.rating)}</div>
      <p class="lhp-review-text">${escapeHtml(r.text)}</p>
      <div class="lhp-review-author">${escapeHtml(r.author_name)} <span>${escapeHtml(r.relative_time_description)}</span></div>
    </div>`).join('')}
  </div>
</section>`;
    }

    case 'announcement-bar': {
      const closed = `document.getElementById('lhp-anbar-${block.id}').style.display='none';sessionStorage.setItem('lhp-anbar-${block.id}','1')`;
      const link = raw('link');
      const inner = link
        ? `<a href="${link}" style="color:inherit;text-decoration:underline;font-weight:700">${str('text')}</a>`
        : `<span>${str('text')}</span>`;
      return `<div id="lhp-anbar-${block.id}" style="background:${raw('bgColor')||'#1e40af'};color:${inkFor(raw('bgColor') || '#1e40af', raw('textColor') || '#fff')};text-align:center;padding:10px 48px 10px 16px;font-size:.875rem;position:relative;z-index:100" data-lhp-anbar>
  ${inner}
  ${(raw('closeable')||'true') !== 'false' ? `<button onclick="${closed}" style="position:absolute;right:12px;top:50%;transform:translateY(-50%);background:none;border:none;color:inherit;font-size:1.25rem;cursor:pointer;opacity:.8;line-height:1" aria-label="閉じる">✕</button>` : ''}
</div>
<script>(function(){if(sessionStorage.getItem('lhp-anbar-${block.id}'))document.getElementById('lhp-anbar-${block.id}').style.display='none';})();</script>`;
    }

    case 'instagram': {
      // 写真を選んであればそれを、無ければ連携した Instagram の最新の投稿を出す（/api/hp/instagram・lib/instagram-feed.ts）
      const username = rawValue('username').trim().replace(/^@/, '').replace(/[^A-Za-z0-9._]/g, '').slice(0, 60);
      const photos = ((d['photos'] as string[] | undefined) ?? []).filter(Boolean);
      const four = d['columns'] === '4';
      const bid = block.id.replace(/[^a-zA-Z0-9_-]/g, '') || 'ig';
      const profile = `https://www.instagram.com/${username}/`;
      const follow = (hidden: boolean) => `<p class="lhp-ig-more"${hidden ? ' hidden' : ''}><a class="lhp-ig-follow" href="${username ? profile : '#'}" target="_blank" rel="noopener noreferrer"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true"><rect x="3.5" y="3.5" width="17" height="17" rx="5"/><circle cx="12" cy="12" r="3.9"/><circle cx="17" cy="7" r=".9" fill="currentColor"/></svg><span>${username ? `@${username} をフォロー` : ''}</span></a></p>`;
      const grid = `lhp-ig-grid${four ? ' lhp-ig-4' : ''}`;
      const head = d['heading'] ? `<h2 class="lhp-section-title" style="text-align:center">${str('heading')}</h2>` : '';
      if (photos.length) return `
<section data-lhp-anim class="lhp-section lhp-ig">
  ${head}
  <div class="${grid}">
    ${photos.map((v, i) => { const src = escapeHtml(safeUrl(v, '')); return username
      ? `<a href="${profile}" target="_blank" rel="noopener noreferrer"><img src="${src}" alt="Instagram の写真 ${i + 1}" loading="lazy" /></a>`
      : `<img src="${src}" alt="Instagram の写真 ${i + 1}" loading="lazy" />`; }).join('')}
  </div>
  ${username ? follow(false) : ''}
</section>`;
      return `
<section data-lhp-anim class="lhp-section lhp-ig" id="lhp-ig-${bid}">
  ${head}
  <div class="${grid}"><noscript><p class="lhp-empty">公開したページでは、ここに Instagram の新しい投稿がならびます。</p></noscript></div>
  ${follow(!username)}
</section>
<script>
(function(){
  var sid=window.__LHPSID,box=document.getElementById('lhp-ig-${bid}');if(!box)return;
  var list=box.querySelector('.lhp-ig-grid'),more=box.querySelector('.lhp-ig-more'),U=${js(username)};
  /* 編集画面のプレビュー（about:srcdoc）では、投稿を読めない。何が出る所かだけを書く */
  if(!sid||location.protocol==='about:'){list.innerHTML='<p class="lhp-empty">公開したページでは、ここに Instagram の新しい投稿がならびます。</p>';return;}
  function esc(s){return String(s||'').replace(/[&<>"']/g,function(c){return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];});}
  /* 投稿を出せないとき：フォローのボタンだけにする。それも無ければ、節ごと出さない */
  function none(){list.remove();if(more.hidden)box.remove();}
  fetch('/api/hp/instagram?siteId='+encodeURIComponent(sid)+(U?'&u='+encodeURIComponent(U):'')).then(function(r){return r.json();}).then(function(d){
    if(!U&&d.username){var a=more.querySelector('a');a.href='https://www.instagram.com/'+encodeURIComponent(d.username)+'/';a.querySelector('span').textContent='@'+d.username+' をフォロー';more.hidden=false;}
    var posts=(d.posts||[]).slice(0,${four ? 8 : 9});
    if(!posts.length)return none();
    list.innerHTML=posts.map(function(p){
      var t=p.at?new Date(p.at):null,day=t&&!isNaN(t)?(t.getMonth()+1)+'月'+t.getDate()+'日の':'';
      return '<a href="'+esc(p.link)+'" target="_blank" rel="noopener noreferrer"><img src="'+esc(p.image)+'" alt="'+day+'Instagram の投稿" loading="lazy" />'+(p.video?'<span class="lhp-ig-play" aria-hidden="true"></span>':'')+'</a>';
    }).join('');
  }).catch(none);
})();
</script>`;
    }

    default:
      return '';
  }
}

/**
 * まだ入れていない見出し・説明・ボタンは、公開のページに出さない（空の見出しの線や、文字の無いボタンが残っていた）。2026-12-22
 * 名前（id）の付いたもの＝あとから文字が入る所と、スクリプトの中には触らない
 */
function withoutBlanks(html: string): string {
  return html.split(/(<script[\s\S]*?<\/script>)/).map((part) => (part.startsWith('<script') ? part : part
    .replace(/<(h[1-4])(?![^>]*\sid=)[^>]*>\s*<\/\1>\s*/g, '')
    .replace(/<p(?:\s+class="lhp-(?:section-sub|hero-sub)[^"]*"(?:\s+style="[^"]*")?)?>\s*<\/p>\s*/g, '')
    .replace(/<a\s(?![^>]*\sid=)[^>]*class="lhp-(?:btn-primary|btn-cta|price-btn)"[^>]*>\s*<\/a>\s*/g, ''))).join('');
}

/*
  ページの題（h1）。2026-12-23
  h1 を出すのは「最初の画面」の節だけだったので、その節の無いページ（会社案内・メニューなど、あとから足したページ）には題が無かった。
  公開のサイトは、ページごとに本物の URL を持つ（lib/page-switch.ts）。検索では、ページごとに題が 1 つあるのがよい。
  題の無いページでは、最初に出てくる節の見出し（h2）を h1 にする。見た目は変えない：節の見出しの見た目は、class（lhp-section-title）と
  style で決めていて、札（h1・h2）では決めていない。札で見た目を決めている見出し（ひと押し・カウントダウンなど）は、そのままにする。
*/
const TITLE_H2 = /^<h2( class="lhp-section-title"[^>]*| style="color:[^";]+;font-size:[^";]+;font-weight:[^";]+")>([\s\S]*?)<\/h2>/;
export function withPageTitle(html: string): string {
  if (/<h1[\s>]/.test(html)) return html;
  const at = html.indexOf('<h2');
  if (at < 0) return html;
  const m = TITLE_H2.exec(html.slice(at));
  if (!m) return html;
  return `${html.slice(0, at)}<h1${m[1]}>${m[2]}</h1>${html.slice(at + m[0].length)}`;
}

function renderBlock(block: Block, ctx?: { heroLayout: string; accentColor: string; bookingUrl?: string; imagePriority?: boolean; abVariantFor?: (block: Block) => 'a' | 'b' | null; styleDirection?: string; theme?: ReadableTheme; pageTitle?: boolean; ads?: Affiliate | null; quickBar?: boolean; siteName?: string }): string {
  // 色の役割（lib/theme-roles.ts）は、テーマの CSS 変数がある作品でだけ使う
  const html = withoutBlanks(renderBlockInner(ctx?.theme ? resolveColorRoles(block) : block, ctx));
  if (!html) return '';
  const d = block.data;

  const padMap: Record<string, string> = { none: '0', sm: '24px', md: '48px', lg: '72px', xl: '96px' };
  const pt = d['paddingTop'] as string;
  const pb = d['paddingBottom'] as string;
  const anim = (d['animation'] as string) || 'fade';
  const dur = (d['animationDuration'] as string) || '600';

  // Replace boolean data-lhp-anim with value + duration attributes (or remove if none)
  let inner: string;
  if (anim === 'none') {
    inner = html.replace(' data-lhp-anim', '');
  } else {
    inner = html.replace(' data-lhp-anim', ` data-lhp-anim="${anim}" data-lhp-dur="${dur}"`);
  }

  if (isDirection(d.compositionStyle)) {
    const dense = Array.from(String(d.heading || '').replace(/\s/g, '')).length > 28;
    inner = inner.replace(/<[a-z][a-z0-9-]*/i, m => `${m} data-composition="${d.compositionStyle}"${block.type === 'hero' ? ` data-heading-density="${dense ? 'long' : 'normal'}" data-photo-fit="${d.mobilePhotoFit === 'contain' ? 'contain' : 'cover'}"` : ''}`);
  }

  // Wrap in padding div only when non-default values are set
  const wrapStyles: string[] = [];
  if (pt && pt !== 'md') wrapStyles.push(`padding-top:${padMap[pt] || '48px'}`);
  if (pb && pb !== 'md') wrapStyles.push(`padding-bottom:${padMap[pb] || '48px'}`);
  if (wrapStyles.length) inner = `<div style="${wrapStyles.join(';')}">${inner}</div>`;

  const classes = [
    d['hideOnMobile'] ? 'lhp-hide-mobile' : '',
    d['hideOnDesktop'] ? 'lhp-hide-desktop' : '',
  ].filter(Boolean).join(' ');

  if (classes) inner = `<div class="${classes}">${inner}</div>`;

  // 新規スタジオが作る商品・アクセスの行き先。未設定の既存サイトには足さない。
  if (typeof d['anchorId'] === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(d['anchorId'])) {
    inner = `<div id="${escapeHtml(d['anchorId'])}">${inner}</div>`;
  }

  // どこがどのブロックかを、出来上がったHTMLの側にも残す。
  // 編集画面のプレビューは、この公開用HTMLをそのまま表示して、押された場所から
  // ブロックを引き当てる。プレビュー専用の描画を別に持つと、編集画面と公開後で
  // 見え方がずれる。見た目には影響しない目印だけを足す。
  return inner.replace(/<[a-z][a-z0-9-]*/i, m => `${m} data-lhp-block="${escapeHtml(block.id)}"`);
}

const DESIGN_STYLES: Record<string, string> = {
  // modern: 丸みのあるカード・ピル型ボタン・中央寄せ。万能スタンダード
  modern:   '--lhp-r:16px;--lhp-btn-r:9999px;--lhp-img-r:12px;--lhp-hero-h:420px;--lhp-hero-pd:80px 24px;--lhp-hero-ta:center;--lhp-h1-w:700;--lhp-h1-lh:1.2;--lhp-sec-pd:64px 24px;--lhp-ttl-w:700;--lhp-ttl-ls:0em;--lhp-ttl-tt:none;--lhp-ttl-dec:none;--lhp-card-bd:1px solid #e5e7eb;--lhp-card-sh:0 4px 24px rgba(0,0,0,.08);--lhp-card-pd:24px;--lhp-card-bg:#fff;--lhp-testimonial-sh:0 2px 8px rgba(0,0,0,.06);--lhp-cta-pd:80px 24px',
  // minimal: フラット・左寄せ・テキスト重視。士業・コンサルに
  minimal:  '--lhp-r:6px;--lhp-btn-r:6px;--lhp-img-r:4px;--lhp-hero-h:360px;--lhp-hero-pd:56px 24px;--lhp-hero-ta:left;--lhp-h1-w:500;--lhp-h1-lh:1.3;--lhp-sec-pd:48px 24px;--lhp-ttl-w:500;--lhp-ttl-ls:0.02em;--lhp-ttl-tt:none;--lhp-ttl-dec:2px solid #111;--lhp-card-bd:1px solid #e5e7eb;--lhp-card-sh:none;--lhp-card-pd:20px;--lhp-card-bg:#f9fafb;--lhp-testimonial-sh:none;--lhp-cta-pd:56px 24px',
  // bold: 背丈のあるヒーロー・極太文字・力強い影。建設・製造・スポーツに
  bold:     '--lhp-r:8px;--lhp-btn-r:6px;--lhp-img-r:8px;--lhp-hero-h:600px;--lhp-hero-pd:96px 24px;--lhp-hero-ta:center;--lhp-h1-w:800;--lhp-h1-lh:1.0;--lhp-sec-pd:80px 24px;--lhp-ttl-w:800;--lhp-ttl-ls:-0.02em;--lhp-ttl-tt:none;--lhp-ttl-dec:4px solid currentColor;--lhp-card-bd:none;--lhp-card-sh:0 8px 40px rgba(0,0,0,.14);--lhp-card-pd:32px;--lhp-card-bg:#fff;--lhp-testimonial-sh:0 4px 16px rgba(0,0,0,.1);--lhp-cta-pd:96px 24px',
  // elegant: 細みフォント・広い余白・シャープな枠線。美容・ブライダル・高級サービスに
  elegant:  '--lhp-r:2px;--lhp-btn-r:2px;--lhp-img-r:0px;--lhp-hero-h:520px;--lhp-hero-pd:120px 24px;--lhp-hero-ta:center;--lhp-h1-w:300;--lhp-h1-lh:1.4;--lhp-sec-pd:96px 24px;--lhp-ttl-w:300;--lhp-ttl-ls:0.14em;--lhp-ttl-tt:none;--lhp-ttl-dec:1px solid #ccc;--lhp-card-bd:1px solid #e5e7eb;--lhp-card-sh:none;--lhp-card-pd:32px;--lhp-card-bg:#fff;--lhp-testimonial-sh:none;--lhp-cta-pd:96px 24px',
  // rounded: 大きな丸み・ポップな影・ふんわりカード。飲食・子ども・福祉に
  rounded:  '--lhp-r:28px;--lhp-btn-r:9999px;--lhp-img-r:24px;--lhp-hero-h:460px;--lhp-hero-pd:88px 24px;--lhp-hero-ta:center;--lhp-h1-w:700;--lhp-h1-lh:1.2;--lhp-sec-pd:72px 24px;--lhp-ttl-w:700;--lhp-ttl-ls:0em;--lhp-ttl-tt:none;--lhp-ttl-dec:none;--lhp-card-bd:none;--lhp-card-sh:0 12px 48px rgba(0,0,0,.1);--lhp-card-pd:32px;--lhp-card-bg:#fff;--lhp-testimonial-sh:0 6px 24px rgba(0,0,0,.08);--lhp-cta-pd:80px 24px',
  // sharp: 完全な角型・左寄せ・大文字。IT・不動産・エディトリアルに
  sharp:    '--lhp-r:0px;--lhp-btn-r:0px;--lhp-img-r:0px;--lhp-hero-h:540px;--lhp-hero-pd:88px 24px;--lhp-hero-ta:left;--lhp-h1-w:800;--lhp-h1-lh:1.05;--lhp-sec-pd:72px 24px;--lhp-ttl-w:700;--lhp-ttl-ls:0.06em;--lhp-ttl-tt:uppercase;--lhp-ttl-dec:4px solid #111;--lhp-card-bd:2px solid #111;--lhp-card-sh:none;--lhp-card-pd:24px;--lhp-card-bg:#fff;--lhp-testimonial-sh:none;--lhp-cta-pd:80px 24px',
};

/* ─── Per-style visual extras ───────────────────────────────────────────── */
const STYLE_EXTRAS: Record<string, string> = {
  modern: `
/* modern: smooth hover lift + pulse CTA */
.lhp-card{transition:transform .35s cubic-bezier(.34,1.56,.64,1),box-shadow .35s ease}
.lhp-card:hover{transform:translateY(-10px);box-shadow:0 32px 72px rgba(0,0,0,.14)!important}
@keyframes lhpPulse{0%,100%{box-shadow:0 0 0 0 rgba(255,255,255,.5)}70%{box-shadow:0 0 0 14px rgba(255,255,255,0)}}
.lhp-btn-primary{animation:lhpPulse 2.8s ease-in-out 3}
.lhp-btn-primary:hover{animation:lhpPulse 2.8s ease-in-out infinite}
/* subtle gradient overlay on hero */
.lhp-hero{position:relative;overflow:hidden}
.lhp-hero:not(.lhp-hero-split):not(.lhp-pale)::before{content:'';position:absolute;inset:0;background:linear-gradient(135deg,rgba(0,0,0,.25) 0%,transparent 55%);pointer-events:none;z-index:0}
.lhp-hero-inner,.lhp-hero>*:not(.lhp-hero::before){position:relative;z-index:1}
/* stagger sections */
[data-lhp-anim]:nth-child(2){transition-delay:.08s}
[data-lhp-anim]:nth-child(3){transition-delay:.16s}
[data-lhp-anim]:nth-child(4){transition-delay:.24s}
[data-lhp-anim]:nth-child(5){transition-delay:.32s}`,

  minimal: `
/* minimal: underline expand on title, left-accent card hover */
.lhp-section-title{display:inline-block;position:relative}
/* 中央寄せを指定した見出し（問い合わせ・予約など）。inline-block のままだと中央に寄らず左端に付く */
.lhp-contact>.lhp-section-title,.lhp-section>.lhp-section-title[style*="text-align:center"]{display:table;margin-left:auto;margin-right:auto}
.lhp-section-title::after{content:'';position:absolute;bottom:-6px;left:0;width:0;height:2px;background:currentColor;transition:width .5s cubic-bezier(.4,0,.2,1)}
.lhp-visible .lhp-section-title::after{width:56px}
.lhp-card{position:relative;overflow:hidden;transition:transform .2s ease,border-color .2s}
.lhp-card::before{content:'';position:absolute;left:0;top:0;bottom:0;width:3px;background:#111;transform:scaleY(0);transform-origin:top;transition:transform .3s cubic-bezier(.4,0,.2,1)}
.lhp-card:hover{transform:translateX(5px)}
.lhp-card:hover::before{transform:scaleY(1)}`,

  bold: `
/* bold: diagonal hero, animated gradient, 3D cards, glow CTA */
.lhp-hero{clip-path:polygon(0 0,100% 0,100% 87%,0 100%);padding-bottom:130px!important;margin-bottom:-65px;position:relative;z-index:2;overflow:hidden}
.lhp-hero:not(.lhp-hero-split):not(.lhp-pale)::before{content:'';position:absolute;inset:0;background:linear-gradient(135deg,rgba(0,0,0,.45) 0%,rgba(0,0,0,.1) 40%,rgba(255,255,255,.08) 100%);pointer-events:none;z-index:0;animation:lhpHeroShimmer 6s ease-in-out infinite}
.lhp-hero-inner{position:relative;z-index:1}
@keyframes lhpHeroShimmer{0%,100%{opacity:1}50%{opacity:.75}}
.lhp-card{transition:transform .3s cubic-bezier(.25,.8,.25,1),box-shadow .3s ease;transform-style:preserve-3d;will-change:transform}
.lhp-card:hover{transform:translateY(-18px) perspective(700px) rotateX(5deg) rotateY(-3deg);box-shadow:0 40px 80px rgba(0,0,0,.28)!important}
@keyframes lhpGlow{0%,100%{box-shadow:0 0 12px rgba(255,255,255,.2),0 6px 24px rgba(0,0,0,.2)}50%{box-shadow:0 0 36px rgba(255,255,255,.55),0 6px 24px rgba(0,0,0,.2)}}
.lhp-btn-primary{animation:lhpGlow 2.2s ease-in-out 3;font-size:1.05rem;padding:16px 48px}
.lhp-btn-primary:hover{animation:lhpGlow 2.2s ease-in-out infinite}
.lhp-cta{clip-path:polygon(0 7%,100% 0,100% 93%,0 100%);padding:100px 24px!important;margin:-35px 0!important;position:relative;z-index:1}`,

  elegant: `
/* elegant: glassmorphism cards, slow refined animations, hero vertical line */
.lhp-hero{position:relative;overflow:hidden}
/* 文字を写真の上に重ねるヒーローだけ、読みやすさのために暗く落とす。
   左右に分けるヒーローは写真が別の列にあり、文字は地色の上に乗るので、
   ここで暗くすると地色（明るい色を選んでいても）が灰色に濁る。 */
.lhp-hero:not(.lhp-hero-split):not(.lhp-pale)::before{content:'';position:absolute;inset:0;background:linear-gradient(180deg,rgba(0,0,0,.3) 0%,rgba(0,0,0,.05) 100%);pointer-events:none;z-index:0}
.lhp-hero-inner{position:relative;z-index:1}
/* 見出しの上の細い線は、文字を中央に置く組み方だけ（左に置く・左右に分ける組み方では、文字と離れた所に 1 本だけ浮いていた）。写真に重ねるときは白 */
.lhp-hero-center .lhp-hero-inner::before{content:'';display:block;width:1px;height:48px;background:color-mix(in srgb, var(--lhp-d-ink, #fff) 45%, transparent);margin:0 auto 28px}
.lhp-hero-center.lhp-hero-over:not(.lhp-hero-over-pale) .lhp-hero-inner::before{background:rgba(255,255,255,.6)}
.lhp-card{background:rgba(255,255,255,.65)!important;backdrop-filter:blur(20px);-webkit-backdrop-filter:blur(20px);border:1px solid rgba(255,255,255,.45)!important;transition:transform .5s cubic-bezier(.16,1,.3,1),box-shadow .5s,background .4s}
.lhp-card:hover{transform:translateY(-6px);background:rgba(255,255,255,.9)!important;box-shadow:0 20px 56px rgba(0,0,0,.09)!important}
[data-lhp-anim]{transition-duration:1s!important;transition-timing-function:cubic-bezier(.16,1,.3,1)!important}
.lhp-section-title{letter-spacing:.14em;transition:letter-spacing .6s cubic-bezier(.16,1,.3,1)}
/* testimonial glassmorphism */
.lhp-testimonial{background:rgba(255,255,255,.5)!important;backdrop-filter:blur(12px);border:1px solid rgba(255,255,255,.3)!important}`,

  rounded: `
/* rounded: bouncy cards, wave hero, CSS blobs, bouncing button */
.lhp-hero{padding-bottom:100px!important;margin-bottom:-50px;position:relative;z-index:2;overflow:hidden}
.lhp-hero::after{content:'';position:absolute;bottom:0;left:-2px;right:-2px;height:80px;background:var(--lhp-d-bg,#ffffff);clip-path:ellipse(52% 100% at 50% 100%)}
body::before{content:'';position:fixed;top:-25vh;left:-15vw;width:60vw;height:60vw;border-radius:50%;background:radial-gradient(circle,rgba(139,92,246,.07) 0%,transparent 65%);pointer-events:none;z-index:0;animation:lhpBlob 9s ease-in-out infinite;will-change:transform}
body::after{content:'';position:fixed;bottom:-15vh;right:-15vw;width:50vw;height:50vw;border-radius:50%;background:radial-gradient(circle,rgba(236,72,153,.05) 0%,transparent 65%);pointer-events:none;z-index:0;animation:lhpBlob 11s ease-in-out infinite reverse;will-change:transform}
@keyframes lhpBlob{0%,100%{transform:translate(0,0) scale(1)}33%{transform:translate(24px,-18px) scale(1.06)}66%{transform:translate(-16px,12px) scale(.94)}}
.lhp-card{transition:transform .45s cubic-bezier(.34,1.56,.64,1),box-shadow .35s ease}
.lhp-card:hover{transform:translateY(-14px) scale(1.025);box-shadow:0 28px 64px rgba(0,0,0,.13)!important}
@keyframes lhpBounce{0%,100%{transform:translateY(0)}45%{transform:translateY(-5px)}55%{transform:translateY(-4px)}}
.lhp-btn-primary{animation:lhpBounce 2.4s ease-in-out 3}
.lhp-btn-primary:hover{animation:lhpBounce 2.4s ease-in-out infinite}
.lhp-section-title{background:linear-gradient(90deg,currentColor 0%,currentColor 100%);-webkit-background-clip:text;background-clip:text}`,

  sharp: `
/* sharp: hard diagonal cuts, offset-shadow 3D, scan line, glitch CTA */
.lhp-hero{clip-path:polygon(0 0,100% 0,100% 84%,0 100%);padding-bottom:110px!important;margin-bottom:-55px;position:relative;z-index:2;overflow:hidden}
.lhp-hero::before{content:'';position:absolute;top:0;left:0;right:0;height:2px;background:rgba(255,255,255,.22);animation:lhpScan 5.5s linear infinite;pointer-events:none;z-index:3}
@keyframes lhpScan{0%{transform:translateY(0)}100%{transform:translateY(100vh)}}
.lhp-card{transition:transform .18s ease,box-shadow .18s ease;border:2px solid #111!important}
.lhp-card:hover{transform:translate(6px,-6px);box-shadow:8px 14px 0 #111!important}
.lhp-cta{clip-path:polygon(0 10%,100% 0,100% 90%,0 100%);padding:100px 24px!important;margin:-40px 0!important;position:relative;z-index:1}
@keyframes lhpGlitch{0%,88%,100%{transform:none;clip-path:none}90%{transform:translateX(3px);clip-path:polygon(0 20%,100% 20%,100% 40%,0 40%)}92%{transform:translateX(-3px);clip-path:polygon(0 60%,100% 60%,100% 80%,0 80%)}94%{transform:none;clip-path:none}}
.lhp-btn-primary{animation:lhpGlitch 4.5s ease-in-out 2;font-family:monospace!important;letter-spacing:.12em!important;text-transform:uppercase!important;font-size:.9rem}
.lhp-section-title{position:relative}
.lhp-section-title::before{content:'//';margin-right:8px;opacity:.35;font-weight:400}`,
};

/** 料金表のボタンで選んだものを覚える（問い合わせの欄が、ほかのページにあるとき。使うのは lib/contact-form-html.ts） */
const MENU_PICK_JS = `document.addEventListener('click',function(e){var t=e.target&&e.target.closest?e.target.closest('[data-lhp-menu]'):null;if(t)try{sessionStorage.setItem('lhp-pick',t.getAttribute('data-lhp-menu'))}catch(x){}});`;

const CSS = `
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Noto Sans JP',-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;color:#111;line-height:1.75}
img{max-width:100%;display:block}
a{color:inherit;text-decoration:none}
.lhp-navbar{position:sticky;top:0;z-index:100;background:rgba(255,255,255,.92);backdrop-filter:blur(12px);border-bottom:1px solid #e5e7eb;box-shadow:0 1px 4px rgba(0,0,0,.06)}
.lhp-navbar-inner{max-width:1100px;margin:0 auto;padding:0 24px;height:56px;display:flex;align-items:center;gap:24px}
.lhp-navbar-brand{font-weight:700;font-size:.9375rem;background:none;border:none;cursor:pointer;padding:0;font-family:inherit;color:#111;text-decoration:none}
.lhp-nav-menu{list-style:none;display:flex;gap:4px;margin-left:auto}
.lhp-nav-link{background:none;border:none;cursor:pointer;font-family:inherit;font-size:.875rem;padding:6px 14px;border-radius:9999px;color:#555;transition:all .2s;font-weight:500;text-decoration:none}
.lhp-nav-menu .lhp-nav-link{display:flex;align-items:center;box-sizing:border-box}
.lhp-nav-link:hover{background:#f3f4f6;color:#111}
.lhp-nav-active{background:#111!important;color:#fff!important}
.lhp-nav-toggle{display:none;background:none;border:none;cursor:pointer;font-size:1.3rem;padding:4px 8px;margin-left:auto;color:#111}
@media(max-width:600px){
  .lhp-nav-toggle{display:block}
  .lhp-nav-menu{display:none;position:absolute;top:56px;left:0;right:0;background:#fff;flex-direction:column;padding:12px 16px;gap:4px;border-bottom:1px solid #e5e7eb;box-shadow:0 4px 12px rgba(0,0,0,.08)}
  .lhp-nav-menu.lhp-nav-open{display:flex}
  .lhp-nav-link{text-align:left;width:100%}
}
.lhp-nav{border-bottom:1px solid rgba(0,0,0,.08);position:relative;z-index:100}
.lhp-nav-sticky{position:sticky;top:0;backdrop-filter:blur(12px);-webkit-backdrop-filter:blur(12px)}
.lhp-nav-inner{max-width:1100px;margin:0 auto;padding:0 24px;height:60px;display:flex;align-items:center;gap:32px}
.lhp-nav-logo{font-weight:700;font-size:1rem;letter-spacing:-.01em;flex-shrink:0}
.lhp-nav-links{display:flex;align-items:center;gap:4px;margin-left:auto;flex-wrap:wrap}
.lhp-nav-links .lhp-nav-link{text-decoration:none;font-size:.875rem;padding:6px 12px;border-radius:6px;opacity:.75;transition:opacity .2s,background .2s;background:none;border:none;cursor:pointer;font-family:inherit;color:inherit;font-weight:500}
.lhp-nav-links .lhp-nav-link:hover{opacity:1;background:rgba(0,0,0,.05)}
.lhp-nav-cta{display:inline-flex;align-items:center;text-decoration:none;font-size:.8125rem;font-weight:700;padding:7px 18px;border-radius:var(--lhp-btn-r);background:var(--lhp-accent,#2563eb);color:var(--lhp-on-accent,#fff);margin-left:8px;transition:opacity .2s}
.lhp-nav-cta:hover{opacity:.88}
.lhp-nav-toggle{display:none;background:none;border:none;cursor:pointer;font-size:1.4rem;padding:4px 8px;margin-left:auto;color:inherit;line-height:1}
@media(max-width:640px){
  .lhp-nav-toggle{display:block}
  .lhp-nav-links{display:none;position:absolute;top:60px;left:0;right:0;flex-direction:column;align-items:stretch;padding:12px 16px;gap:4px;border-bottom:1px solid rgba(0,0,0,.08);background:inherit;box-shadow:0 4px 12px rgba(0,0,0,.08);z-index:99}
  .lhp-nav-links.lhp-nav-open{display:flex}
  .lhp-nav-links .lhp-nav-link{text-align:left;width:100%;border-radius:8px;opacity:1}
  .lhp-nav-cta{margin:4px 0;text-align:center}
}
@media(max-width:767px){.lhp-hero[style*="--lhp-bg-sp"]{background-image:var(--lhp-bg-sp)!important}}
.lhp-hero{min-height:var(--lhp-hero-h);display:flex;align-items:center;justify-content:var(--lhp-hero-jc,center);text-align:var(--lhp-hero-ta,center);padding:var(--lhp-hero-pd);position:relative;background-size:cover;background-position:center}
.lhp-hero-inner{position:relative;z-index:1;max-width:720px;margin:0 auto;text-align:var(--lhp-hero-ta,center);width:100%}
/* 写真の見せ場。パソコンとスマホで別に決められる */
.lhp-hero-img{object-position:var(--lhp-hero-pos,center)}
@media(max-width:768px){.lhp-hero-img{object-position:var(--lhp-hero-pos-sp,var(--lhp-hero-pos,center))}}
.lhp-hero-crafted{background-position:var(--lhp-hero-pos,center)!important;isolation:isolate}
.lhp-hero-crafted:not(.lhp-pale)::before{content:'';position:absolute;inset:0;height:auto;background:linear-gradient(100deg,rgba(var(--lhp-veil-c,9,20,32),.72),rgba(var(--lhp-veil-c,9,20,32),.42))!important;animation:none!important;z-index:1;pointer-events:none}
.lhp-hero-crafted>.lhp-hero-media{z-index:0}
.lhp-hero-crafted>.lhp-hero-inner{z-index:2}
.lhp-hero-crafted::after{z-index:1;background:var(--lhp-d-bg,#fff);pointer-events:none}
@media(max-width:768px){.lhp-hero-crafted{background-position:var(--lhp-hero-pos-sp,var(--lhp-hero-pos,center))!important}}
/* 写真の上に文字：文字の下の膜（白い写真の上でも、文字との明るさの比が 4.5 以上） */
.lhp-hero-over{background-position:var(--lhp-hero-pos,center)!important;isolation:isolate}
@media(max-width:768px){.lhp-hero-over{background-position:var(--lhp-hero-pos-sp,var(--lhp-hero-pos,center))!important}}
.lhp-hero-over::before{content:'';position:absolute;inset:0;height:auto;z-index:1;pointer-events:none;animation:none!important;background:radial-gradient(ellipse 78% 92% at 50% 50%,rgba(var(--lhp-veil-c,9,20,32),.66) 0%,rgba(var(--lhp-veil-c,9,20,32),.6) 55%,rgba(var(--lhp-veil-c,9,20,32),.34) 100%)!important}
.lhp-hero-over.lhp-hero-left::before{background:linear-gradient(90deg,rgba(var(--lhp-veil-c,9,20,32),.7) 0%,rgba(var(--lhp-veil-c,9,20,32),.62) 52%,rgba(var(--lhp-veil-c,9,20,32),.2) 100%)!important}
.lhp-hero-over.lhp-hero-over-pale::before{background:radial-gradient(ellipse 78% 92% at 50% 50%,rgba(255,255,255,.84) 0%,rgba(255,255,255,.78) 55%,rgba(255,255,255,.4) 100%)!important}
.lhp-hero-over.lhp-hero-over-pale.lhp-hero-left::before{background:linear-gradient(90deg,rgba(255,255,255,.86) 0%,rgba(255,255,255,.8) 52%,rgba(255,255,255,.2) 100%)!important}
.lhp-hero-over.lhp-hero-over-sample::before{background:rgba(var(--lhp-veil-c,9,20,32),.93)!important}
.lhp-hero-over.lhp-hero-over-sample.lhp-hero-over-pale::before{background:rgba(255,255,255,.94)!important}
@media(max-width:768px){
  .lhp-hero-over::before,.lhp-hero-over.lhp-hero-left::before{background:linear-gradient(180deg,rgba(var(--lhp-veil-c,9,20,32),.6),rgba(var(--lhp-veil-c,9,20,32),.66))!important}
  .lhp-hero-over.lhp-hero-over-pale::before,.lhp-hero-over.lhp-hero-over-pale.lhp-hero-left::before{background:rgba(255,255,255,.8)!important}
}
/* 明るさの分かる写真（lib/photo-tone.ts）：膜を、文字が読めるいちばん薄いものに */
.lhp-hero-over.lhp-hero-toned::before{background:radial-gradient(ellipse 84% 96% at 50% 50%,rgba(var(--lhp-veil-c,9,20,32),var(--lhp-veil)) 0%,rgba(var(--lhp-veil-c,9,20,32),var(--lhp-veil)) 62%,rgba(var(--lhp-veil-c,9,20,32),calc(var(--lhp-veil)*.5)) 100%)!important}
.lhp-hero-over.lhp-hero-toned.lhp-hero-left::before{background:linear-gradient(90deg,rgba(var(--lhp-veil-c,9,20,32),var(--lhp-veil)) 0%,rgba(var(--lhp-veil-c,9,20,32),var(--lhp-veil)) 52%,rgba(var(--lhp-veil-c,9,20,32),calc(var(--lhp-veil)*.3)) 100%)!important}
@media(max-width:768px){.lhp-hero-over.lhp-hero-toned::before,.lhp-hero-over.lhp-hero-toned.lhp-hero-left::before{background:rgba(var(--lhp-veil-c,9,20,32),var(--lhp-veil))!important}}
.lhp-hero-over>.lhp-hero-inner{z-index:2}
.lhp-hero-over::after{z-index:1}
.lhp-hero-over .lhp-hero-sub{opacity:1}
.lhp-hero-over:not(.lhp-hero-over-pale):not([data-photo-fit="contain"]) :is(h1,.lhp-hero-sub){text-shadow:0 1px 16px rgba(var(--lhp-veil-c,9,20,32),.42)}
/* 動きのあるヒーロー。写真が先、動画はあとから重なる */
.lhp-hero-split-img{position:relative}
.lhp-hero-media{position:absolute;inset:0;opacity:0;transition:opacity .9s ease;pointer-events:none}
.lhp-hero-media.lhp-on{opacity:1;pointer-events:auto}
.lhp-hero-media video{width:100%;height:100%;object-fit:cover;object-position:var(--lhp-hero-pos,center);display:block}
@media(max-width:768px){.lhp-hero-media video{object-position:var(--lhp-hero-pos-sp,var(--lhp-hero-pos,center))}}
.lhp-hero-vbtn{position:absolute;right:10px;bottom:10px;z-index:2;min-height:32px;padding:4px 12px;border:0;border-radius:999px;background:rgba(0,0,0,.55);color:#fff;font-size:12px;font-family:inherit;cursor:pointer}
.lhp-hero-vbtn:hover{background:rgba(0,0,0,.75)}
[style*="--lhp-hero-ta:left"] .lhp-hero-inner,[style*="--lhp-hero-ta: left"] .lhp-hero-inner{margin:0}
.lhp-hero h1{font-size:clamp(1.75rem,4vw,3.25rem);font-weight:var(--lhp-h1-w);margin-bottom:16px;line-height:var(--lhp-h1-lh)}
.lhp-hero-sub{font-size:1.05rem;opacity:.88;margin-bottom:32px;line-height:1.7}
.lhp-btn-primary{display:inline-block;background:#fff;color:#111;padding:13px 36px;border-radius:var(--lhp-btn-r);font-weight:600;font-size:.9375rem;transition:opacity .2s}
.lhp-btn-primary:hover{opacity:.85}
.lhp-section{padding:var(--lhp-sec-pd);max-width:1100px;margin:0 auto}
/* 地の色を付ける節：色は画面の幅いっぱいに */
.lhp-section.lhp-wide{max-width:none}
.lhp-section-title{font-size:clamp(1.25rem,2.5vw,2rem);font-weight:var(--lhp-ttl-w);letter-spacing:var(--lhp-ttl-ls);text-transform:var(--lhp-ttl-tt);margin-bottom:12px;padding-bottom:12px;border-bottom:var(--lhp-ttl-dec,none)}
.lhp-section-sub{color:var(--lhp-mute,#666);font-size:1rem;margin-bottom:40px}
.lhp-text-block p{max-width:720px;margin:0 auto;color:var(--lhp-text,#444);line-height:1.8;font-size:1rem}
/* 中央にそろえた見出しの下の、1 行だけの文章は中央に（長い文章は、読み幅の中で左にそろう） */
.lhp-section:is([style*="text-align:center"],[style*="text-align: center"])+.lhp-text-block p{width:fit-content}
.lhp-img{width:100%;border-radius:var(--lhp-img-r);object-fit:cover}
.lhp-img-caption{text-align:center;color:var(--lhp-mute,#6b7280);font-size:.85rem;margin-top:8px}
.lhp-two-col,.lhp-three-col{display:grid;gap:24px}
.lhp-two-col{grid-template-columns:repeat(2,1fr)}
.lhp-three-col{grid-template-columns:repeat(3,1fr)}
@media(max-width:768px){.lhp-two-col,.lhp-three-col{grid-template-columns:1fr}}
.lhp-col{background:#f9fafb;border-radius:var(--lhp-r);padding:24px}
.lhp-col h3{font-size:1.1rem;font-weight:700;margin-bottom:8px}
.lhp-col p{color:var(--lhp-mute,#555);font-size:.9rem;white-space:pre-line}
.lhp-col-card{text-align:center}
.lhp-col-icon{margin-bottom:18px}
.lhp-divider{padding:16px 24px;max-width:1100px;margin:0 auto}
.lhp-divider-label{display:flex;align-items:center;gap:16px;color:var(--lhp-mute,#6b7280);font-size:.85rem}
.lhp-divider-label::before,.lhp-divider-label::after{content:'';flex:1;height:1px;background:var(--lhp-rule,#e5e7eb)}
.lhp-cta{padding:var(--lhp-cta-pd);text-align:center}
.lhp-cta h2{font-size:clamp(1.25rem,2.5vw,2rem);font-weight:var(--lhp-ttl-w);letter-spacing:var(--lhp-ttl-ls);margin-bottom:12px}
.lhp-cta p{opacity:.9;margin-bottom:32px;font-size:1rem}
.lhp-btn-cta{display:inline-block;background:#fff;color:#111;padding:14px 48px;border-radius:var(--lhp-btn-r);font-weight:700;font-size:1rem}
:where(.lhp-pale) :is(.lhp-btn-primary,.lhp-btn-cta){background:#111827;color:#fff}
.lhp-grid{display:grid;gap:20px;margin-top:40px}
.lhp-grid-2{grid-template-columns:repeat(2,1fr)}
.lhp-grid-3{grid-template-columns:repeat(3,1fr)}
@media(max-width:768px){.lhp-grid-2,.lhp-grid-3{grid-template-columns:1fr}}
.lhp-card{border:var(--lhp-card-bd);border-radius:var(--lhp-r);padding:var(--lhp-card-pd);text-align:center;transition:box-shadow .2s;background:var(--lhp-card-bg,#fff)}
.lhp-card:hover{box-shadow:var(--lhp-card-sh)}
.lhp-card-icon{margin-bottom:18px}
.lhp-editorial-mark{display:inline-flex;align-items:center;justify-content:center;min-width:38px;height:24px;padding:0 8px;border:1px solid color-mix(in srgb,var(--lhp-accent,#2563eb) 38%,transparent);border-radius:999px;color:var(--lhp-accent-ink,#2563eb);font-size:.68rem;font-weight:800;letter-spacing:.12em;line-height:1}
.lhp-editorial-mark-text{letter-spacing:.04em}
.lhp-card h3{font-size:1.1rem;font-weight:700;margin-bottom:8px}
.lhp-card p{color:var(--lhp-mute,#555);font-size:.875rem;margin-bottom:12px}
.lhp-price{background:#eff6ff;color:#1d4ed8;padding:4px 12px;border-radius:9999px;font-size:.875rem;font-weight:700}
.lhp-testimonials-bg{background:#f9fafb;padding:var(--lhp-sec-pd)}
.lhp-testimonials-bg .lhp-section-title{text-align:center}
.lhp-testimonial{background:#fff;border-radius:var(--lhp-r);padding:24px;box-shadow:var(--lhp-testimonial-sh)}
.lhp-stars{color:#f59e0b;font-size:1.1rem;margin-bottom:12px}
.lhp-testimonial p{color:var(--lhp-text,#444);font-size:.9rem;line-height:1.7;margin-bottom:12px}
.lhp-testimonial-name{font-weight:700;font-size:.875rem;color:var(--lhp-text,#111)}
.lhp-testimonial-name span{color:var(--lhp-mute,#6b7280);font-weight:400}
.lhp-faq{max-width:720px;margin:32px auto 0}
/* スタッフ紹介の丸写真。既定は96px（互換のため）。設定を持つサイトは
   designCss() 側で少し大きくする */
.lhp-team-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:24px;max-width:880px;margin:0 auto}
.lhp-team-member{text-align:center}
.lhp-team-photo{width:96px;height:96px;margin:0 auto 12px;border-radius:50%;overflow:hidden;background:var(--lhp-soft,#f3f4f6)}
.lhp-team-photo img{width:100%;height:100%;object-fit:cover;object-position:center;display:block}
/* 写真の無い人は、名前の 1 文字目（空の丸を出さない） */
.lhp-team-initial{display:flex;align-items:center;justify-content:center;background:color-mix(in srgb,var(--lhp-accent-ink,#2563eb) 12%,var(--lhp-card,#fff));color:var(--lhp-accent-ink,#2563eb);font-size:2rem;font-weight:700}
.lhp-team-name{font-weight:bold;color:var(--lhp-text,#1f2937);margin:0}
.lhp-team-role{color:var(--lhp-accent-ink,#2563eb);font-size:12px;margin:2px 0}
.lhp-team-bio{color:var(--lhp-mute,#6b7280);font-size:12px;margin:0}
/* 予約ブロックの日付・時間ボタン。選択状態は inline style ではなくクラスで
   決める（customCss から上書きしやすくするため） */
.lhp-bk-btn{background:#fff;color:#111;border:1px solid #d1d5db}
.lhp-bk-btn.lhp-bk-sel{background:var(--lhp-accent,#2563eb);color:var(--lhp-on-accent,#fff);border-color:var(--lhp-accent,#2563eb)}
.lhp-faq-item{border:1px solid var(--lhp-rule,#e5e7eb);border-radius:var(--lhp-r);margin-bottom:8px;overflow:hidden}
.lhp-faq-q{padding:16px 20px;font-weight:700;cursor:pointer;list-style:none;display:flex;justify-content:space-between;align-items:center}
.lhp-faq-q::after{content:'+';font-size:1.25rem;color:var(--lhp-mute,#888)}
details[open] .lhp-faq-q::after{content:'−'}
.lhp-faq-a{padding:16px 20px;background:var(--lhp-soft,#f9fafb);color:var(--lhp-text,#444);font-size:.9rem;border-top:1px solid var(--lhp-rule,#e5e7eb)}
.lhp-contact{padding:var(--lhp-cta-pd)}
.lhp-form{max-width:560px;margin:40px auto 0}
.lhp-form-row{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px}
@media(max-width:600px){.lhp-form-row{grid-template-columns:1fr}}
.lhp-form input,.lhp-form select,.lhp-form textarea{width:100%;padding:12px 16px;border:1px solid #d1d5db;border-radius:var(--lhp-r);font-size:16px;font-family:inherit;margin-bottom:12px;outline:none;transition:border-color .2s;background:#fff;color:#111;appearance:auto}
.lhp-form input:focus,.lhp-form select:focus,.lhp-form textarea:focus{border-color:#3b82f6}
.lhp-form textarea{resize:vertical}
.lhp-form button{width:100%;padding:14px;border:none;border-radius:var(--lhp-btn-r);color:#fff;font-size:1rem;font-weight:700;cursor:pointer;font-family:inherit;transition:opacity .2s}
.lhp-form button:hover{opacity:.85}
.lhp-form-note{font-size:.75rem;color:var(--lhp-mute,#5b6472);text-align:center;margin-top:8px}
.lhp-form-label{display:block;font-weight:700;font-size:.9rem;margin-bottom:8px}
.lhp-req,.lhp-opt{display:inline-block;margin-left:8px;padding:1px 7px;border-radius:3px;font-size:.7rem;font-weight:700;letter-spacing:.04em;vertical-align:middle;line-height:1.6}
.lhp-req{background:#fdecec;color:#b02a2a}
.lhp-opt{background:#f1f0ee;color:#6b645c}
.lhp-form-hint{font-size:.82rem;line-height:1.8;color:var(--lhp-mute,#6b645c);margin:0 0 18px}
.lhp-hours{width:100%;max-width:400px;margin:24px auto 0;border-collapse:collapse}
.lhp-hours th,.lhp-hours td{padding:10px 16px;border-bottom:1px solid var(--lhp-rule,#f3f4f6);text-align:left;font-size:.9rem}
.lhp-hours th{width:34%;min-width:5rem;font-weight:700;color:var(--lhp-text,#374151)}
/* スマホ：「月・火・木・金」のような長めの曜日が、1 行に入る幅にする（幅は、中身の長さで分ける） */
@media(max-width:520px){.lhp-hours th{width:auto;padding-right:8px}}
.lhp-closed th,.lhp-closed td{color:var(--lhp-mute,#6b7280);background:var(--lhp-soft-row,#fafafa)}
.lhp-holiday{color:var(--lhp-warn,#dc2626);font-weight:600}
.lhp-hours-note{text-align:center;color:var(--lhp-mute,#5b6472);font-size:.8rem;margin-top:8px}
/* スマホで画面下に出しておく予約ボタン。
   指で押せる高さを確保し、iPhoneのホームバーぶんを避ける。
   PCでは出さない（本文のCTAで足りるため）。 */
.lhp-sticky-cta{display:none}
@media(max-width:640px){
  .lhp-sticky-cta{display:block;position:fixed;left:0;right:0;bottom:var(--lhp-cookie-h,0px);z-index:60;transition:bottom .2s,transform .25s,opacity .25s;padding:10px 12px calc(10px + env(safe-area-inset-bottom));background:rgba(255,255,255,.94);backdrop-filter:blur(8px);border-top:1px solid rgba(0,0,0,.08)}
  /* 予約欄そのものを見ている間は引っ込める。同じ場所へ行くボタンが、
     送信ボタンに重なって押し間違えのもとになる。 */
  .lhp-sticky-cta-off{transform:translateY(130%);opacity:0;pointer-events:none}
  .lhp-sticky-cta-btn{display:flex;align-items:center;justify-content:center;min-height:52px;width:100%;color:var(--lhp-on-accent,#fff);font-weight:700;text-decoration:none;border-radius:10px;letter-spacing:.04em}
  body:has(.lhp-sticky-cta){padding-bottom:78px}
  /* 最後のセクション自身の下余白（既定48px/56px）と、上のbodyの78pxが
     単純に足し算されると、最後だけ極端に空いてしまう。固定ボタンの分は
     bodyの78pxで足りているので、最後のセクションぶんは軽くする。 */
  body:has(.lhp-sticky-cta) .lhp-section:last-of-type,
  body:has(.lhp-sticky-cta) .lhp-contact:last-of-type{padding-bottom:24px}
}
@media(max-width:640px) and (prefers-reduced-motion:reduce){ .lhp-sticky-cta{backdrop-filter:none} }
.lhp-gallery{display:grid;gap:8px;margin-top:24px}
.lhp-gallery-2{grid-template-columns:repeat(2,1fr)}
.lhp-gallery-3{grid-template-columns:repeat(3,1fr)}
.lhp-gallery-img{width:100%;aspect-ratio:1;object-fit:cover;border-radius:var(--lhp-img-r)}
@media(max-width:600px){.lhp-gallery-2,.lhp-gallery-3{grid-template-columns:1fr 1fr}}
${PARTS_CSS}
#lhp-lb{display:none;position:fixed;inset:0;background:rgba(0,0,0,.92);z-index:9999;align-items:center;justify-content:center}
#lhp-lb.lhp-lb-open{display:flex}
#lhp-lb-img{max-width:90vw;max-height:85vh;object-fit:contain;border-radius:8px;box-shadow:0 8px 40px rgba(0,0,0,.5)}
#lhp-lb-close{position:fixed;top:16px;right:20px;color:#fff;font-size:2rem;cursor:pointer;line-height:1;opacity:.8}
#lhp-lb-close:hover{opacity:1}
.lhp-lb-arrow{position:fixed;top:50%;transform:translateY(-50%);color:#fff;font-size:2.5rem;cursor:pointer;opacity:.7;padding:16px;user-select:none;line-height:1}
.lhp-lb-arrow:hover{opacity:1}
#lhp-lb-prev{left:4px}
#lhp-lb-next{right:4px}
#lhp-lb-counter{position:fixed;bottom:16px;left:50%;transform:translateX(-50%);color:rgba(255,255,255,.6);font-size:.75rem}
.lhp-video-wrap{width:100%;border-radius:var(--lhp-r);overflow:hidden}
.lhp-video-wrap iframe,.lhp-video-wrap video{width:100%;height:100%;border:none;display:block;background:#000}
.lhp-video-tall{max-width:360px;margin-inline:auto}
.lhp-map{width:100%;border:none;border-radius:var(--lhp-r);display:block}
.lhp-countdown{padding:80px 24px;text-align:center}
.lhp-countdown h2{font-size:clamp(1.5rem,3vw,2.5rem);font-weight:900;margin-bottom:8px}
.lhp-countdown p{opacity:.8;margin-bottom:40px}
.lhp-countdown-timer{display:flex;justify-content:center;gap:32px}
.lhp-cdt-box{text-align:center}
.lhp-cdt-n{font-size:clamp(3rem,8vw,5rem);font-weight:900;line-height:1;display:block;font-variant-numeric:tabular-nums}
.lhp-cdt-l{font-size:.9rem;opacity:.7;margin-top:4px;display:block}
@media(max-width:480px){.lhp-countdown-timer{gap:16px}.lhp-cdt-n{font-size:2.5rem}}
.lhp-price-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:20px;margin-top:40px;max-width:900px;margin-left:auto;margin-right:auto;align-items:start}
/* 札の数に合わせて並べる（2 つなら、まん中に 2 つ。前は、右に 1 つ分の空きができていた）。高さとボタンの位置は、横の札とそろえる（2026-12-28） */
@media(min-width:769px){
  .lhp-price-grid{align-items:stretch}
  .lhp-price-grid .lhp-price-btn{margin-top:auto}
  .lhp-price-n1{grid-template-columns:minmax(0,360px);justify-content:center}
  .lhp-price-n2,.lhp-price-n4{grid-template-columns:repeat(2,minmax(0,1fr));max-width:640px}
}
@media(max-width:768px){.lhp-price-grid{grid-template-columns:1fr}}
.lhp-price-card{background:#fff;border:1px solid #e5e7eb;border-radius:var(--lhp-r);padding:28px;display:flex;flex-direction:column;position:relative}
.lhp-price-featured{background:var(--lhp-accent,#2563eb);color:var(--lhp-on-accent,#fff);border-color:var(--lhp-accent,#2563eb);transform:scale(1.04);box-shadow:0 8px 40px rgba(0,0,0,.3)}
.lhp-price-badge{font-size:.7rem;font-weight:900;letter-spacing:.15em;text-transform:uppercase;color:inherit;margin-bottom:8px}
.lhp-price-name{font-size:.9rem;font-weight:700;margin-bottom:4px;color:inherit;opacity:.85}
.lhp-price-amount{display:flex;flex-wrap:wrap;align-items:baseline;gap:4px .16em;font-size:2.2rem;font-weight:900;margin-bottom:6px;line-height:1}
.lhp-price-period{font-size:.9rem;font-weight:400;opacity:.8;line-height:1.3}
.lhp-price-desc{font-size:.8rem;opacity:.8;margin-bottom:20px}
.lhp-price-desc:last-child{margin-bottom:0}
.lhp-price-features{list-style:none;margin-bottom:24px;flex:1;display:flex;flex-direction:column;gap:8px}
.lhp-price-features li{font-size:.85rem;display:flex;align-items:center;gap:8px}
.lhp-price-btn{display:block;text-align:center;padding:12px;border-radius:12px;font-weight:700;font-size:.9rem;text-decoration:none;background:var(--lhp-accent,#2563eb);color:var(--lhp-on-accent,#fff);transition:opacity .2s}
.lhp-price-featured .lhp-price-btn{background:#fff;color:var(--lhp-accent-ink,#2563eb)}
.lhp-price-btn:hover{opacity:.85}
.lhp-news{max-width:720px;margin:24px auto 0;border-top:1px solid var(--lhp-d-line,#e5e7eb)}
.lhp-news-cards{max-width:1052px;display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,280px),1fr));gap:34px 26px;border-top:0}
.lhp-news-card{display:block;text-decoration:none;color:inherit}
.lhp-news-photo{display:block;overflow:hidden;border-radius:var(--lhp-img-r,12px);aspect-ratio:16/10;background:var(--lhp-soft,#f3f4f6)}
.lhp-news-photo img{display:block;width:100%;height:100%;object-fit:cover;transition:transform .5s}
.lhp-news-card:hover img{transform:scale(1.03)}
.lhp-news-nophoto{display:grid;place-items:center;height:100%;padding:16px;font-size:.9rem;font-weight:700;color:var(--lhp-accent-ink,#2563eb);background:color-mix(in srgb,var(--lhp-accent-ink,#2563eb) 9%,var(--lhp-card,#fff))}
.lhp-news-meta{display:flex;align-items:center;gap:10px;margin:12px 0 5px}
.lhp-news-card .lhp-news-title{display:block;min-width:0;font-size:1.02rem;line-height:1.65;word-break:auto-phrase}
.lhp-news-item{display:flex;align-items:baseline;gap:12px;padding:16px 4px;border-bottom:1px solid var(--lhp-d-line,#e5e7eb);transition:opacity .2s;flex-wrap:wrap;text-decoration:none;color:inherit}
.lhp-news-item:hover{opacity:.7}
.lhp-news-date{font-size:.8rem;color:var(--lhp-mute,#6b7280);white-space:nowrap;font-variant-numeric:tabular-nums;letter-spacing:.02em;flex-shrink:0}
.lhp-news-tag{font-size:.7rem;font-weight:700;background:color-mix(in srgb, var(--lhp-accent-ink,#2563eb) 10%, var(--lhp-card,#fff));color:var(--lhp-accent-ink,#2563eb);padding:2px 10px;border-radius:9999px;white-space:nowrap;flex-shrink:0}
.lhp-news-title{font-size:.95rem;font-weight:600;line-height:1.6;flex:1;min-width:220px}
/* Instagram */
.lhp-ig-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;max-width:960px;margin:24px auto 0}
.lhp-ig-4{grid-template-columns:repeat(4,1fr)}
.lhp-ig-grid a{position:relative;display:block;overflow:hidden;border-radius:calc(var(--lhp-img-r) / 2)}
.lhp-ig-grid img{display:block;width:100%;aspect-ratio:1;object-fit:cover;border-radius:calc(var(--lhp-img-r) / 2);transition:opacity .2s}
.lhp-ig-grid a:hover img{opacity:.85}
.lhp-ig-play{position:absolute;top:10px;right:10px;width:0;height:0;border-style:solid;border-width:7px 0 7px 12px;border-color:transparent transparent transparent #fff;filter:drop-shadow(0 1px 3px rgba(0,0,0,.5))}
.lhp-section .lhp-ig-more{margin:24px 0 0;text-align:center}
.lhp-ig-more[hidden]{display:none}
.lhp-ig-follow{display:inline-flex;align-items:center;gap:8px;min-height:48px;padding:0 22px;border:1px solid var(--lhp-d-line,#d1d5db);border-radius:var(--lhp-btn-r);color:inherit;font-size:.9rem;font-weight:700;text-decoration:none;transition:opacity .2s}
.lhp-ig-follow:hover{opacity:.7}
@media(max-width:600px){.lhp-ig-4{grid-template-columns:1fr 1fr}}
.lhp-section .lhp-empty{grid-column:1/-1;margin:0 auto;padding:24px 0;text-align:center;color:var(--lhp-mute,#6b7280);font-size:.9rem}
/* 地の色を選んだ節：その色の上で読める文字の色に（白い箱と、入力の欄の中は、そのまま。lib/readable.ts） */
.lhp-dark{--lhp-text:#fff;--lhp-mute:rgba(255,255,255,.88);--lhp-rule:rgba(255,255,255,.24);--lhp-warn:#fecaca;--lhp-soft-row:rgba(255,255,255,.08)}
.lhp-dark,.lhp-dark>.lhp-section-title,.lhp-dark .lhp-form-label,.lhp-dark label{color:#fff}
.lhp-dark>.lhp-section-sub,.lhp-dark .lhp-form-hint,.lhp-dark .lhp-form-note.lhp-form-note,.lhp-dark .lhp-empty.lhp-empty{color:rgba(255,255,255,.88)}
.lhp-dark [id^="lhp-bk-loading"],.lhp-dark [id^="lhp-bk-empty"],.lhp-dark [id^="lhp-bk-prepay"]{color:#fff!important}
.lhp-tint>.lhp-section-sub,.lhp-tint .lhp-form-hint,.lhp-tint .lhp-form-note.lhp-form-note,.lhp-tint .lhp-empty.lhp-empty{color:#1f2937}
/* 入れた改行を、そのまま出す（2026-12-28 まで、文章・よくある質問の答え・説明文では、改行が消えていた） */
.lhp-lines,.lhp-text-block p,.lhp-section-sub,.lhp-card p,.lhp-testimonial p,.lhp-faq-a,.lhp-hours-note,.lhp-hero-sub,.lhp-price-desc{white-space:pre-line}
.lhp-shop-card{background:#fff;--lhp-text:initial;--lhp-mute:initial;--lhp-warn:initial}
/* メールの登録 */
.lhp-nl-form{display:flex;gap:10px;max-width:520px;margin:0 auto;text-align:left}
.lhp-nl-form input{flex:1;min-width:0;height:52px;padding:0 18px;border:1px solid var(--lhp-d-line,#d1d5db);border-radius:var(--lhp-btn-r);background:#fff;color:#111;font:inherit;font-size:16px;outline:none}
.lhp-nl-form input:focus-visible,.lhp-mg-form input:focus-visible{border-color:var(--lhp-accent,#2563eb);box-shadow:0 0 0 3px color-mix(in srgb, var(--lhp-accent,#2563eb) 20%, transparent)}
.lhp-nl-form button{flex:none;height:52px;padding:0 28px;border:none;border-radius:var(--lhp-btn-r);background:var(--lhp-accent,#2563eb);color:var(--lhp-d-on-accent,#fff);font:inherit;font-size:.95rem;font-weight:700;cursor:pointer;transition:opacity .2s}
.lhp-nl-form button:hover{opacity:.88}
.lhp-nl-form button:disabled{opacity:.6;cursor:default}
.lhp-section .lhp-form-note{color:var(--lhp-mute,#5b6472);font-size:.8rem}
.lhp-section .lhp-form-note.lhp-form-error{color:var(--lhp-warn,#b91c1c)}
.lhp-dark .lhp-form-note.lhp-form-error.lhp-form-error{color:#fecaca}
.lhp-say{margin:12px 0 0;padding:10px 14px;border-radius:12px;background:#fef2f2;color:#b91c1c;font-size:.85rem;font-weight:600;line-height:1.7;text-align:left}
.lhp-say[hidden]{display:none}
@media(max-width:560px){.lhp-nl-form{flex-direction:column}.lhp-nl-form input,.lhp-nl-form button{flex:none;width:100%}}
/* 会員限定 */
.lhp-mg [hidden]{display:none!important}
.lhp-mg-box{max-width:480px;margin:0 auto}
.lhp-mg-card{background:#fff;color:#1f2937;border:1px solid var(--lhp-d-line,#e2e8f0);border-radius:var(--lhp-r);padding:28px 24px;text-align:center}
.lhp-mg .lhp-mg-kicker{margin:0 0 10px;font-size:11px;font-weight:700;letter-spacing:.18em;color:#64748b}
.lhp-mg .lhp-mg-teaser{margin:0 0 20px;font-size:.95rem;color:#475569;line-height:1.8}
.lhp-mg-tabs{display:grid;grid-template-columns:1fr 1fr;gap:4px;padding:4px;margin-bottom:16px;border-radius:var(--lhp-btn-r);background:var(--lhp-d-surface,#f1f5f9)}
.lhp-mg-tabs button{min-height:42px;border:none;border-radius:var(--lhp-btn-r);background:none;color:#475569;font:inherit;font-size:.875rem;font-weight:700;cursor:pointer}
.lhp-mg-tabs button[aria-pressed="true"]{background:#fff;color:#111827;box-shadow:0 1px 3px rgba(15,23,42,.14)}
.lhp-mg-form{display:flex;flex-direction:column;gap:10px;position:relative}
.lhp-mg-form input{width:100%;height:50px;padding:0 16px;border:1px solid var(--lhp-d-line,#d1d5db);border-radius:var(--lhp-r);background:#fff;color:#111;font:inherit;font-size:16px;outline:none;box-sizing:border-box}
.lhp-mg-form button[type="submit"],.lhp-mg-main{width:100%;min-height:52px;border:none;border-radius:var(--lhp-btn-r);background:var(--lhp-mg,var(--lhp-d-accent,#0369a1));color:var(--lhp-mg-ink,#fff);font:inherit;font-size:.95rem;font-weight:700;cursor:pointer}
.lhp-mg-form button[type="submit"]:disabled,.lhp-mg-main:disabled{opacity:.6;cursor:default}
.lhp-mg .lhp-mg-note{margin:0;min-height:1.6em;font-size:.8rem;line-height:1.6;color:#475569}
.lhp-mg .lhp-mg-note.ng{color:#b91c1c}
.lhp-mg-link{border:none;background:none;padding:6px;color:#475569;font:inherit;font-size:.8rem;text-decoration:underline;text-underline-offset:3px;cursor:pointer}
.lhp-mg-body{text-align:left}
.lhp-mg-body>:first-child{margin-top:0}
.lhp-mg-foot{display:flex;justify-content:space-between;align-items:center;margin-top:20px;padding-top:12px;border-top:1px solid var(--lhp-d-line,#e2e8f0)}
.lhp-form-success{text-align:center;padding:40px 24px;color:#16a34a;font-weight:700;font-size:1.1rem;background:#f0fdf4;border-radius:12px;border:1px solid #bbf7d0}
.lhp-share-row{display:flex;justify-content:center;gap:12px;flex-wrap:wrap}
.lhp-share-btn{display:inline-flex;align-items:center;gap:6px;padding:10px 20px;border-radius:9999px;font-size:.85rem;font-weight:700;text-decoration:none;transition:opacity .2s}
.lhp-share-btn:hover{opacity:.8}
.lhp-share-line{background:#06c755;color:#fff}
.lhp-share-tw{background:#000;color:#fff}
.lhp-share-fb{background:#1877f2;color:#fff}
.lhp-buy-card{max-width:480px;margin:0 auto;background:#fff;border:1px solid #e5e7eb;border-radius:var(--lhp-r);padding:32px;text-align:center}
.lhp-buy-label{font-size:1.4rem;font-weight:900;margin-bottom:8px;color:#111}
.lhp-buy-desc{font-size:.9rem;color:#6b7280;margin-bottom:24px}
.lhp-mform{max-width:560px;margin:40px auto 0}
.lhp-mform-steps{display:flex;align-items:center;margin-bottom:32px;gap:0}
.lhp-mform-dot{width:32px;height:32px;border-radius:50%;background:#e5e7eb;color:#4b5563;display:flex;align-items:center;justify-content:center;font-size:.75rem;font-weight:700;flex-shrink:0;transition:all .3s}
.lhp-mform-dot.active{background:var(--lhp-accent,#2563eb);color:var(--lhp-on-accent,#fff)}
.lhp-mform-line{flex:1;height:2px;background:#e5e7eb;transition:background .3s}
.lhp-mform-line.active{background:var(--lhp-accent,#2563eb)}
.lhp-mstep-label{font-size:.8rem;font-weight:700;color:var(--lhp-mute,#5b6472);text-transform:uppercase;letter-spacing:.08em;margin-bottom:20px}
.lhp-mform-btn{width:100%;padding:14px;border:none;border-radius:var(--lhp-btn-r);color:#fff;font-size:1rem;font-weight:700;cursor:pointer;font-family:inherit;transition:opacity .2s}
.lhp-mform-btn:hover{opacity:.85}
.lhp-mform-btn-back{background:#f3f4f6!important;color:#374151!important}
.lhp-mform-confirm{background:var(--lhp-soft,#f9fafb);border-radius:12px;padding:20px;margin-bottom:20px}
.lhp-mconfirm-table{width:100%;border-collapse:collapse}
.lhp-mconfirm-table th{width:8rem;text-align:left;font-size:.85rem;color:var(--lhp-mute,#6b7280);font-weight:600;padding:8px 0;border-bottom:1px solid var(--lhp-rule,#e5e7eb);vertical-align:top}
.lhp-mconfirm-table td{font-size:.9rem;color:var(--lhp-text,#111);padding:8px 0;border-bottom:1px solid var(--lhp-rule,#e5e7eb);white-space:pre-line}
.lhp-reviews-summary{display:flex;align-items:center;gap:10px;margin-bottom:28px}
.lhp-reviews-score{font-size:2.5rem;font-weight:900;color:var(--lhp-text,#111);line-height:1}
.lhp-reviews-stars{color:#f59e0b;font-size:1.3rem}
.lhp-reviews-count{color:var(--lhp-mute,#6b7280);font-size:.9rem}
.lhp-reviews-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:16px;margin-top:8px}
@media(max-width:768px){.lhp-reviews-grid{grid-template-columns:1fr}}
.lhp-review-card{background:var(--lhp-soft,#f9fafb);border-radius:var(--lhp-r);padding:20px}
.lhp-review-stars{color:#f59e0b;font-size:.95rem;margin-bottom:8px}
.lhp-review-text{color:var(--lhp-text,#444);font-size:.875rem;line-height:1.6;margin-bottom:12px}
.lhp-review-author{font-size:.8rem;font-weight:700;color:var(--lhp-text,#111)}
.lhp-review-author span{font-weight:400;color:var(--lhp-mute,#6b7280);margin-left:6px}
@media(max-width:600px){.lhp-hide-mobile{display:none!important}}
@media(min-width:601px){.lhp-hide-desktop{display:none!important}}
@media(max-width:768px){
  .lhp-hero{min-height:300px;padding:56px 20px}
  .lhp-hero h1{font-size:clamp(1.6rem,7vw,3rem)}
  .lhp-hero-sub{font-size:1rem}
  .lhp-section{padding:48px 20px}
  .lhp-section-title{font-size:clamp(1.4rem,5vw,2rem)}
  .lhp-cta{padding:56px 20px}
  .lhp-contact{padding:56px 20px}
  .lhp-grid-3{grid-template-columns:1fr}
  .lhp-price-grid{grid-template-columns:1fr}
  .lhp-price-featured{transform:none}
  .lhp-countdown-timer{gap:16px}
  .lhp-cdt-n{font-size:2.8rem}
  .lhp-testimonials-bg{padding:48px 20px}
  .lhp-hours{max-width:100%}
  .lhp-map{height:280px!important}
}
.lhp-foot{padding:40px 24px}
@media(max-width:480px){
  .lhp-foot{padding:40px 16px}
  .lhp-hero{min-height:260px;padding:48px 16px}
  .lhp-hero h1{font-size:clamp(1.4rem,8vw,2.4rem)}
  .lhp-hero-sub{font-size:.95rem}
  .lhp-btn-primary{padding:12px 28px;font-size:.95rem}
  .lhp-section{padding:40px 16px}
  .lhp-cta{padding:48px 16px}
  .lhp-contact{padding:48px 16px}
  .lhp-cdt-n{font-size:2.2rem}
  .lhp-countdown-timer{gap:12px}
  /* 題は、日付と分類の下に 1 行で（同じ行に置くと、細い列で 1 文字ずつ折れる） */
  .lhp-news-title{min-width:0;flex:1 1 100%;word-break:auto-phrase}
  .lhp-news-item{gap:6px 10px}
  .lhp-card{padding:18px}
  .lhp-col{padding:16px}
  .lhp-price-card{padding:20px}
  .lhp-testimonial{padding:16px}
  .lhp-faq-q{padding:14px 16px}
  .lhp-faq-a{padding:12px 16px}
}

/* ─── 仕上げ層：和文タイポグラフィ・可読性・アクセシビリティ ───────────
   ここは最後に置く。デザインスタイル固有の指定より後に効かせたい共通の
   底上げだけを入れる（色や形はスタイル側の裁量を奪わない）。 */

/* palt: 和文の約物と仮名の字間を詰める。入れていない和文サイトは、
   内容が同じでも「素人が作った」ように見える。効果が一番大きい一行。 */
body{font-feature-settings:'palt' 1;font-kerning:normal;-webkit-font-smoothing:antialiased;-moz-osx-font-smoothing:grayscale}

/* 和文の折り返し。禁則を守り、見出しは行の長さを均す（1文字だけ落ちるのを防ぐ）。 */
h1,h2,h3,h4,.lhp-section-title,.lhp-hero h1,.lhp-cta h2,.lhp-price-name,.lhp-card h3{
  text-wrap:balance;line-break:strict;word-break:normal;word-break:auto-phrase;overflow-wrap:anywhere}
p,li,.lhp-hero-sub,.lhp-card p,.lhp-col p{line-break:strict;word-break:normal;overflow-wrap:anywhere}
/* 短い文（ひとこと・カード・流れ・表・中央に寄せた文）は、文節の切れ目で折り返す（「…です」の「す。」だけが次の行に落ちない）。
   対応していないブラウザでは、これまでどおり。長い文章は、右端がでこぼこになるので、文節では切らない（2026-12-28） */
.lhp-hero-sub,.lhp-section-sub,.lhp-card p,.lhp-col p,.lhp-step p,.lhp-info td,.lhp-cta p,.lhp-slide-text,.lhp-price-desc,.lhp-form-hint,.lhp-text-block[style*="center"] p{word-break:auto-phrase}
/* 表の右の欄は、スマホでは幅が狭いので、文節で折り返すと行の終わりが大きくあく。ふつうに折り返す */
@media(max-width:520px){.lhp-info td{word-break:normal}}
.lhp-hero-center .lhp-hero-sub,.lhp-section-sub,.lhp-cta p,.lhp-text-block[style*="center"] p{text-wrap:balance}
/* 韓国語は、語の途中で折り返さない（訳したページ） */
html:lang(ko) :is(h1,h2,h3,h4,p,li,th,td,label,a,button){word-break:keep-all}

/* 見出しは字間を詰め、小さい文字はわずかに開ける（和文の可読性）。 */
.lhp-hero h1{letter-spacing:-.01em}
.lhp-hero-sub{line-height:1.8}
.lhp-card p,.lhp-col p,.lhp-testimonial p{line-height:1.85}

/* キーボード操作の現在地を必ず見せる（inputの outline:none を打ち消す）。 */
a:focus-visible,button:focus-visible,input:focus-visible,select:focus-visible,
textarea:focus-visible,summary:focus-visible,[tabindex]:focus-visible{
  outline:3px solid var(--lhp-accent,#f59e0b);outline-offset:2px}

/* 指で押せる大きさを確保する。 */
@media(max-width:768px){
  .lhp-btn-primary,.lhp-btn-cta,.lhp-form button,.lhp-mform-btn,.lhp-nav-link{min-height:44px}
}

::selection{background:var(--lhp-accent,#f59e0b);color:#fff}
html{scroll-behavior:smooth}

/* 常時動く装飾はスマホでは止める（発熱とスクロールのカクつきの原因）。 */
@media(max-width:768px){
  body::before,body::after{animation:none!important;display:none!important}
}

/* 動きを減らす設定の人には動かさない。スクロール表示アニメは
   透明のままにならないよう、必ず見えている状態に固定する。 */
.lhp-gallery-stack{display:block!important;max-width:760px;margin-inline:auto;padding-bottom:32px}
.lhp-gallery-stack .lhp-gallery-img{position:sticky;top:80px;display:block;width:100%;aspect-ratio:4/3;object-fit:cover;margin-bottom:56px;box-shadow:0 14px 40px #0002}
@media(prefers-reduced-motion:reduce){.lhp-gallery-stack .lhp-gallery-img{position:static}}
@media(prefers-reduced-motion:reduce){
  *,*::before,*::after{
    animation-duration:.001ms!important;animation-iteration-count:1!important;
    transition-duration:.001ms!important}
  html{scroll-behavior:auto}
  [data-lhp-anim]{opacity:1!important;transform:none!important}
}
`;

type SiteFacts = { name?: string; address?: string; phone?: string; email?: string; industry?: string; siteId?: string; slug?: string };
/** サイトを 1 枚の HTML にする。広告（アフィリエイト）のあるサイトには、「PR」の表示も付ける（lib/affiliate/page.ts。無いサイトでは何も変わらない） */
export function exportToHTML(pages: Page[], seo: SEOSettings, settings: SiteSettings, siteName: string, businessInfo?: SiteFacts): string {
  return affiliatePage(buildHTML(pages, seo, settings, siteName, businessInfo), readAffiliate(settings), { live: true, siteName, keep: true }).html;
}
function buildHTML(
  pages: Page[],
  seo: SEOSettings,
  settings: SiteSettings,
  siteName: string,
  businessInfo?: SiteFacts
): string {
  const firstPage = pages[0] ?? { blocks: [], seo: {} as SEOSettings };
  const effectiveSeo = firstPage.seo?.title ? firstPage.seo : seo;
  const title = effectiveSeo.title || siteName;
  // 自分で書いた説明文を必ず優先する。空のときは、SEO設定の「紹介文」（1 ページ目だけ）、それも無ければ本文から作る（空タグで公開しない）。
  // 2026-12-23まで、紹介文の欄は「検索結果に表示」と書いてあるのに、検索向けの説明（meta description）には使っていなかった
  const bizIntro = (settings as { businessInfo?: { description?: unknown } }).businessInfo?.description;
  const intro = typeof bizIntro === 'string' && !isPlaceholderText(bizIntro) ? bizIntro.replace(/\s+/g, ' ').trim().slice(0, 160) : '';
  const desc = effectiveSeo.description || intro || autoDescription(firstPage.blocks || [], siteName);
  const multiPage = pages.length > 1;

  // ページごとの題・説明・URL（公開のページは、配信のときに、開かれたページだけに切り分ける。lib/page-switch.ts）
  const paths = pagePaths(pages);
  const pageSeoMap = Object.fromEntries(pages.map((p, i) => [p.id, {
    // ブラウザの題・meta の値にそのまま入れる文字（HTML としては読まれない）。逃がすのは jsonForScript だけ
    title: p.seo?.title || seo.title || siteName,
    desc: p.seo?.description || seo.description || (i === 0 ? intro : '') || autoDescription(p.blocks || [], siteName),
    path: paths[i],
  }]));

  // Navigation bar (multi-page only)
  const navBar = multiPage ? `
${pageMenu(siteName, pages.map((p) => ({ id: p.id, name: p.name })))}
<script>
var LHP_SEO=${jsonForScript(pageSeoMap)};
${pageSwitchJs(firstPage.id)}
</script>` : '';

  // デザイン設定（pagesHtml より前に宣言が必要 — renderBlock に渡すため。
  // 以前は宣言前参照になっており、本番ビルドでは undefined が渡って設定が無視される潜在バグだった）
  const designStyle = settings.designStyle || 'modern';
  const accentColor = settings.accentColor || '#f59e0b';
  const heroLayout  = settings.heroLayout  || 'center';
  const splitHero = heroLayout === 'split' || pages.some(p => p.blocks.some(b => b.type === 'hero' && b.data?.heroLayout === 'split'));
  const headerStyle = settings.headerStyle || 'transparent';
  const animLevel   = settings.animLevel   || 'full';
  // 見た目の案（lib/style-direction-plan.ts）を採用した作品だけが持つ設定。無い作品は従来どおり
  const styleDirection = isDirection(settings.styleDirection) ? settings.styleDirection : '';
  const calmMotion = settings.motionProfile === 'calm';
  const theme = settings.design ? readableTheme(normalizeDesign(settings.design)) : undefined;

  // 記事の一覧のならべ方・題の見せ方の CSS（使っている形の分だけ）
  const parts = pages.flatMap((p) => p.blocks);
  const own = [heroCss(parts.filter((b) => b.type === 'hero').map((b) => heroLook(b.data?.look))), newsCss(parts.filter((b) => b.type === 'news').map((b) => newsLook(b.data?.look)))].filter(Boolean).join('\n');

  // Page sections
  /* 画像の遅延読み込み・非同期デコード（loading未指定の <img> だけ）。
     ただし、最初に見えるページの1枚目は遅延させない（LCPがその分だけ遅れる）。

     判定は**ページごとに閉じる**。ページをまたいで見ると、
     ・2ページ目に写真つきヒーローがあるだけで、1ページ目の先頭画像まで
       遅延扱いになる（最初に見える画像が遅れる）
     ・逆に、隠れているページの画像を優先してしまうこともある
     どちらも実際に起きた。

     優先を与えるのは**最初のページだけ**。2ページ目以降は
     `hidden` で始まるので、そこへ優先を配ってはいけない。
     また、そのページの中に既に自分で fetchpriority="high" を書いている
     画像（写真つきヒーロー）がある場合は、ほかの画像を優先しない。 */
  const decoratePage = (html: string, isFirstPage: boolean) => {
    const heroTakesPriority = /<img[^>]*\bfetchpriority="high"/i.test(html);
    let n = 0;
    return html.replace(/<img (?![^>]*\bloading=)/gi, () =>
      (isFirstPage && !heroTakesPriority && ++n === 1)
        ? '<img fetchpriority="high" decoding="async" '
        : '<img loading="lazy" decoding="async" ');
  };

  /*
    そのページで、A/B の対が成立している種類だけを拾う。

    成立の条件は「Bの印が付いたブロック」と「印の無い同じ種類のブロック」が
    どちらもあること。片方しか無いときは振り分けない（全員に出す）。
  */
  function abVariantResolver(page: { blocks: Block[] }): (block: Block) => 'a' | 'b' | null {
    const pairedTypes = new Set<string>();
    for (const b of page.blocks) {
      if (b.data?.['abVariant'] !== 'b') continue;
      if (page.blocks.some(o => o.type === b.type && !o.data?.['abVariant'])) pairedTypes.add(b.type);
    }
    return (block: Block) => {
      if (!pairedTypes.has(block.type)) return null;
      return block.data?.['abVariant'] === 'b' ? 'b' : 'a';
    };
  }

  // Cookie のお知らせから出す「プライバシーポリシー」の行き先（お店がフッターに置いたものだけ。無ければ出さない）は lib/site-analytics.ts の privacyLinkOf

  // アフィリエイトの商品（節の中の番号の先）。始めていないサイトでは null
  const ads = readAffiliate(settings);
  // 空いている時間から選ぶ予約のページ（予約の節と、下の帯の「予約する」）
  const bookingUrl = businessInfo?.siteId ? `${process.env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp'}/api/hp/scheduling/link?siteId=${encodeURIComponent(businessInfo.siteId)}` : undefined;
  // スマホの下に出すボタン（lib/quick-bar.ts）。色は、サイトの差し色
  const bar = barLinks(settings, pages, bookingUrl);
  const barColor = theme ? { main: theme.accent, on: theme.onAccent } : { main: safeCssColor(accentColor, '#0369a1'), on: labelOn(accentColor) ?? '#ffffff' };
  const pagesHtml = pages.map((page, idx) => {
    const abVariantFor = abVariantResolver(page);
    // ページの題（h1）は「最初の画面」の節が持つ。その節が無いページで、いちばん上がスライドなら、スライドが持つ（lib/html-parts.ts の renderSlides）。
    // どちらでもないページは、最初に出てくる節の見出しを題にする（withPageTitle）
    const noHero = !page.blocks.some((x) => x.type === 'hero');
    const blocksHtml = withPageTitle(decoratePage(
      page.blocks.map((b, at) => renderBlock(b, { ads, heroLayout, accentColor, abVariantFor, styleDirection, theme, pageTitle: noHero && at === 0, imagePriority: idx === 0, bookingUrl, quickBar: bar.length > 0, siteName })).filter(Boolean).join('\n'),
      idx === 0,
    ));
    return multiPage ? pageBox(idx, page.id, blocksHtml) : blocksHtml;
  }).join('\n')
    // ファーストビュー（最初のブロック）はスクロールアニメ対象から外して即時表示（白紙時間対策）
    .replace('data-lhp-anim', 'data-lhp-instant data-lhp-anim');

  const siteIdScript = businessInfo?.siteId
    ? `<script>window.__LHPSID=${jsonForScript(businessInfo.siteId)};</script>`
    : '';

  // Dynamic OGP image via /api/og, falling back to hero bgImage if available
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || 'https://laruvisona.jp';
  const heroBgImage = firstPage.blocks.find(b => b.type === 'hero')?.data?.bgImage as string | undefined;
  /* SEO設定画面のOG画像（settings.businessInfo.ogImage）も、公開した時点の値として焼き込む。
     公開ページの head はこの公開HTMLから読む（lib/published-head.ts）。 */
  const bizOgImage = httpUrl((settings as { businessInfo?: { ogImage?: unknown } }).businessInfo?.ogImage);
  const ogImageUrl = bizOgImage ? bizOgImage : heroBgImage && heroBgImage.startsWith('http')
    ? heroBgImage
    : `${appUrl}/api/og?title=${encodeURIComponent(title.slice(0, 40))}&desc=${encodeURIComponent(desc.slice(0, 60))}${businessInfo?.industry ? `&industry=${businessInfo.industry}` : ''}`;

  // A/B test: detect if any page has both A and B hero variants
  // 振り分けの script を入れるのは、対が成立しているページがあるときだけ。
  // 片方しか無いのに入れると、来訪者の半分に何も出なくなる。
  const hasABTest = pages.some(p =>
    p.blocks.some(b => b.data?.['abVariant'] === 'b'
      && p.blocks.some(o => o.type === b.type && !o.data?.['abVariant']))
  );
  // 制作スタジオの完成像（abPreview）：訪問者の振り分けはせず、いま直している案だけを出す
  const abShow = (settings as { abPreview?: unknown }).abPreview;
  const abScript = hasABTest && (abShow === 'a' || abShow === 'b') ? `<style>[data-ab]:not([data-ab="${abShow}"]){display:none!important}</style>` : hasABTest ? `<script>
(function(){
  var k='laru_ab_'+(window.__LHPSID||'x');
  var v=sessionStorage.getItem(k);
  var isNew=!v;
  if(!v){v=Math.random()<0.5?'a':'b';sessionStorage.setItem(k,v);}
  document.querySelectorAll('[data-ab]').forEach(function(el){
    if(el.getAttribute('data-ab')!==v)el.style.display='none';
  });
  if(isNew&&window.__LHPSID){
    var a=window.__LHPA;if(a&&a.slug&&a.token)fetch('/api/sites/ab-track',{method:'POST',headers:{'Content-Type':'application/json','x-laruhp-analytics':a.token},body:JSON.stringify({slug:a.slug,variant:v})}).catch(function(){});
  }
})();
</script>` : '';

  /*
    閲覧パスワードは、**公開HTMLには一切入れない。**

    2026-09-17まで、ここでこう書き出していた。

      <script>(function(){ var pw="実際のパスワード"; ...白い覆いを被せる... })()</script>

    ページは丸ごと配信されたあとで覆われるだけ。ソースを表示すれば
    パスワードは読めるし、本文もそこに全部ある。保護になっていなかった。
    編集画面は「アクセス時にパスワードの入力が必要になります」と書いている。

    いまは配信の手前（proxy.ts の sitePasswordGate）で止める。
    合っているときだけ本文を返すので、ここには何も出さない。
    ここに戻すと、パスワードがまた平文で世に出る。
  */
  const pwScript = '';

  // 空の値を出さない。url:'' や telephone:'' は、
  // 「電話番号が無い」ではなく「空文字が電話番号」と読まれる。
  /*
    店舗の構造化データは、**ここでは作らない。**

    ここで作っていたものは、次の2つの問題を抱えていた。

    1. 住所も電話もメールも、いつも空だった。
       公開のときに渡されるのは name / industry / siteId / slug だけで
       （app/api/sites/[id]/publish/route.ts）、住所などは settings の
       businessInfo に入っている。渡されないので入りようがない。
    2. URLが必ず laruvisona.jp/hp/<slug> になっていた。
       独自ドメインで公開していても、こちらを名乗る。

    さらに、配信するページ（app/hp/[slug]/page.tsx）が**2つ目の構造化データ**を
    出している。そちらは住所も営業時間も独自ドメインのURLも入った正しいもの。
    結果、検索側には**食い違う店舗情報が2件**見えていた。

    構造化データは見た目に出ないし、検索結果に反映されるまで数週間かかる。
    だから誰も気づかない。

    正しいほう（配信するページ側）に一本化する。あちらは保存されている値を
    そのつど読むので、住所を直したら次の表示から反映される。
    ここで焼き込むと、公開し直すまで古いままになる。
  */

  /*
    チャットとブログの設置タグは、**ここでは出さない。**

    配信するページ（app/hp/[slug]/page.tsx）も同じタグを出していた。
    公開HTMLの中の script は、配信時に本物へ作り直して実行される
    （components/PublishedSite.tsx）。つまり**両方が動いていた。**
      ・ブログの記事一覧が二重に描かれる
      ・チャットの窓が二重に立ち上がりうる

    さらに、ここで焼き込むと識別子が古いままになる。
    契約したあとに識別子が入っても、**自分で「公開」を押し直すまで
    タグが入らない。** その案内はどこにも出ていなかった。

    配信するページ側だけにした。あちらは保存されている値をそのつど読むので、
    識別子が入った次の表示から効く。公開し直す必要が無い。
  */
  const laruBotScript = '';
  const laruSeoScript = '';

  // お店が自分で入れた計測と、その Cookie のお知らせ（計測が無ければ、どちらも出さない。lib/site-analytics.ts）
  const analytics = siteAnalytics(settings);
  const analyticsScript = hasAnalytics(analytics) ? `<script data-lhp-analytics>${analyticsJs(analytics)}</script>` : '';

  const gaEventScript = analytics.ga ? `<script>
(function(){
  if(typeof gtag!=='function')return;
  /* Form submit events */
  ['lhp-form-contact','lhp-form-booking'].forEach(function(id){
    var form=document.getElementById(id);
    if(!form)return;
    form.addEventListener('submit',function(){
      gtag('event','form_submit',{event_category:'contact',event_label:id==='lhp-form-booking'?'booking':'contact'});
    });
  });
  /* CTA button click events */
  document.querySelectorAll('.lhp-btn-primary,.lhp-cta a,.lhp-nav-cta').forEach(function(el){
    el.addEventListener('click',function(){
      gtag('event','cta_click',{event_category:'engagement',event_label:(el.textContent||'').trim().slice(0,50)});
    });
  });
  /* Scroll depth events (25/50/75/100%) */
  var depths=[25,50,75,100];var fired={};
  window.addEventListener('scroll',function(){
    var scrolled=(window.scrollY+window.innerHeight)/document.documentElement.scrollHeight*100;
    depths.forEach(function(d){
      if(!fired[d]&&scrolled>=d){
        fired[d]=true;
        gtag('event','scroll_depth',{event_category:'engagement',event_label:d+'%',non_interaction:true});
      }
    });
  },{passive:true});
})();
</script>` : '';

  // Font selection
  const FONT_MAP: Record<string, { url: string; family: string }> = {
    'noto':     { url: 'Noto+Sans+JP:wght@400;500;700;900', family: "'Noto Sans JP'" },
    'zen':      { url: 'Zen+Kaku+Gothic+New:wght@400;500;700;900', family: "'Zen Kaku Gothic New'" },
    'mincho':   { url: 'Shippori+Mincho:wght@400;500;700;800', family: "'Shippori Mincho'" },
    'rounded':  { url: 'M+PLUS+Rounded+1c:wght@400;500;700;900', family: "'M PLUS Rounded 1c'" },
    'biz':      { url: 'BIZ+UDPGothic:wght@400;700', family: "'BIZ UDPGothic'" },
    'kaisei':   { url: 'Kaisei+Opti:wght@400;500;700;800', family: "'Kaisei Opti'" },
    'klee':     { url: 'Klee+One:wght@400;600', family: "'Klee One'" },
  };
  const fontKey = settings.fontFamily || 'noto';
  const font = FONT_MAP[fontKey] || FONT_MAP['noto'];
  const fontCss = `body,input,textarea,select,button{font-family:${font.family},-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif}`;

  // Scroll animation + typewriter + counter script
  const animScript = `<script>
(function(){
  /* JSが動いたら CSS の自動表示フォールバック(lhp-auto-reveal)を解除し、スクロール連動に切替。
     解除前に、既に画面内にある要素へ lhp-visible を付けておかないと
     「フォールバックで表示→lhp-jsで一瞬消える」ちらつきが出る */
  document.querySelectorAll('[data-lhp-anim]').forEach(function(el){
    var r=el.getBoundingClientRect();
    if(r.top<window.innerHeight&&r.bottom>0)el.classList.add('lhp-visible');
  });
  document.documentElement.classList.add('lhp-js');
  /* ── scroll reveal ── */
  var animLevel='${animLevel}';
  var els=document.querySelectorAll('[data-lhp-anim]');
  if(animLevel==='none'){
    els.forEach(function(el){el.classList.add('lhp-visible');});
  } else if(els.length){
    els.forEach(function(el){var dur=el.getAttribute('data-lhp-dur');if(dur)el.style.transitionDuration=dur+'ms';${animLevel === 'subtle' ? "el.style.transform='none';" : ''}});
    var io=new IntersectionObserver(function(entries){
      entries.forEach(function(e){if(e.isIntersecting){e.target.classList.add('lhp-visible');io.unobserve(e.target);}});
    },{threshold:0.08});
    els.forEach(function(el){io.observe(el);});
  }

  /* 「動きなし」を選んだ場合と、端末側で動きを減らす設定のときは、
     この下の演出（打ち込み）も止める。 */
  var reduceDevice=!!(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches);
  var reduce=animLevel==='none'||reduceDevice;
  /* 控えめな動き（見た目の案を採用した作品）：打ち込みをしない。 */
  var calm=${calmMotion ? 'true' : 'false'};

  /* ── typewriter (bold / sharp styles) ── */
  var style='${designStyle}';
  if(!reduce&&!calm&&(style==='bold'||style==='sharp')){
    var h1=document.querySelector('.lhp-hero h1');
    /* 見出しに改行が入っているときは打ち込まない。
       打ち直すと、書き手が決めた折り返しが消えて1行に戻ってしまう。 */
    if(h1&&!h1.querySelector('br')){
      var txt=h1.textContent||'';
      h1.textContent='';
      h1.style.borderRight='3px solid rgba(255,255,255,.7)';
      h1.style.minHeight='1.2em';
      var i=0;
      var type=function(){
        if(i<txt.length){h1.textContent+=txt[i++];setTimeout(type,55+Math.random()*35);}
        else{setTimeout(function(){h1.style.borderRight='none';},900);}
      };
      setTimeout(type,400);
    }
  }

  /* ── ヒーローの動画 ──
     写真（poster）を先に出しているので、動画は「あってもなくても成立する」飾り。
     動きを減らす設定・動きなしの設定のときは取りに行かない。
     画面に入ってから読み、音は出さず、止める手段を出す。 */
  document.querySelectorAll('[data-lhp-hero-video]').forEach(function(box){
    var mp4=box.getAttribute('data-src'), webm=box.getAttribute('data-src-webm');
    /* ここで見るのは端末の設定だけ。
       「動き」の設定（animLevel）は、スクロールで出てくる演出のためのもの。
       動く背景は、書き手がその欄に置き場所を入れたときだけ出る別の選択なので、
       演出を止めている作品でも、置いたなら出す。
       端末が「動きを減らす」設定のときは、どちらであっても取りに行かない。 */
    if(reduceDevice||(!mp4&&!webm))return;
    var made=false;
    var build=function(){
      if(made)return; made=true;
      var v=document.createElement('video');
      v.muted=true; v.defaultMuted=true; v.loop=true; v.playsInline=true;
      v.setAttribute('playsinline','');
      v.setAttribute('muted','');
      v.setAttribute('aria-hidden','true');
      v.preload='auto';
      if(webm){var s1=document.createElement('source');s1.src=webm;s1.type='video/webm';v.appendChild(s1);}
      if(mp4){var s2=document.createElement('source');s2.src=mp4;s2.type='video/mp4';v.appendChild(s2);}
      box.insertBefore(v,box.firstChild);
      var btn=box.querySelector('[data-lhp-vtoggle]');
      /* 出す合図は1つに絞らない。端末や回線によっては playing が遅れて、
         映像は出ているのに止めるボタンだけ出ない、ということが起きる。
         「絵が用意できた」と分かる合図のどれかで出す。 */
      var shown=false;
      var show=function(){
        if(shown)return; shown=true;
        box.classList.add('lhp-on');
        if(btn){btn.hidden=false;}
      };
      v.addEventListener('playing',show);
      v.addEventListener('loadeddata',show);
      v.addEventListener('timeupdate',show);
      v.addEventListener('error',function(){ shown=false; box.classList.remove('lhp-on'); if(btn)btn.hidden=true; });
      if(btn){
        btn.addEventListener('click',function(){
          if(v.paused){v.play();btn.textContent='停止';btn.setAttribute('aria-label','背景の動きを止める');}
          else{v.pause();btn.textContent='再生';btn.setAttribute('aria-label','背景の動きを再生する');}
        });
      }
      var p=v.play();
      if(p&&p.catch)p.catch(function(){ /* 自動再生できない端末では写真のまま */ });
    };
    if(typeof IntersectionObserver==='function'){
      var vio=new IntersectionObserver(function(es){
        es.forEach(function(e){ if(e.isIntersecting){ build(); vio.disconnect(); } });
      },{rootMargin:'200px'});
      vio.observe(box);
    } else { build(); }
  });

  /* 数字を 0 から数え上げる演出は、やめた（2026-12-28）。途中の数字を料金と読み違えるうえに、
     「5,000円〜8,000円」が「50,008,000円」に、「98.5点」が「99点」になったまま止まっていた。
     前に公開したページの分は、配信のときに止める（lib/published-patch.ts） */
})();
</script>`;

  return withoutNotes(`<!DOCTYPE html>
<html lang="ja">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(desc)}">
${seo.keywords ? `<meta name="keywords" content="${escapeHtml(seo.keywords)}">` : ''}
<meta property="og:title" content="${escapeHtml(seo.ogTitle || title)}">
<meta property="og:description" content="${escapeHtml(seo.ogDescription || desc)}">
<meta property="og:image" content="${escapeHtml(seo.ogImage || ogImageUrl)}">
<meta property="og:type" content="website">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(seo.ogTitle || title)}">
<meta name="twitter:description" content="${escapeHtml(seo.ogDescription || desc)}">
<meta name="twitter:image" content="${escapeHtml(seo.ogImage || ogImageUrl)}">
<meta name="robots" content="${settings.noIndex ? 'noindex,nofollow' : 'index,follow'}">
${businessInfo?.slug ? `<link rel="canonical" href="${appUrl}/hp/${escapeHtml(businessInfo.slug)}">` : ''}
${siteIdScript}
${abScript}
${analyticsScript}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin="">
<link href="https://fonts.googleapis.com/css2?family=${font.url}&display=swap" rel="stylesheet">
<style>:root{${DESIGN_STYLES[designStyle] ?? DESIGN_STYLES.modern};--lhp-accent:${safeCssColor(accentColor, '#f59e0b')};--lhp-on-accent:${labelOn(accentColor) ?? '#fff'};--lhp-accent-ink:${readableTint(accentColor, '#f9fafb') ?? safeCssColor(accentColor, '#f59e0b')};}${CSS}</style>
<style>${fontCss}
${animLevel === 'none' ? '[data-lhp-anim]{opacity:1!important;transform:none!important}' : `[data-lhp-anim]{opacity:0;transition-property:opacity,transform;transition-timing-function:ease;transition-duration:${animLevel === 'subtle' ? '.4s' : '.6s'};animation:lhp-auto-reveal .6s ease 1s forwards}
html.lhp-js [data-lhp-anim]{animation:none}
@keyframes lhp-auto-reveal{to{opacity:1;transform:none}}
[data-lhp-instant]{opacity:1!important;transform:none!important;animation:none!important}
[data-lhp-anim="fade"]{transform:none}
[data-lhp-anim="slide-up"]{transform:translateY(32px)}
[data-lhp-anim="slide-left"]{transform:translateX(-32px)}
[data-lhp-anim="slide-right"]{transform:translateX(32px)}
[data-lhp-anim="zoom"]{transform:scale(0.92)}
[data-lhp-anim].lhp-visible{opacity:1;transform:none}`}
${headerStyle === 'solid' ? '.lhp-nav{background:#1e293b!important;color:#fff!important;border-bottom:1px solid rgba(255,255,255,0.1)!important}' : ''}
${headerStyle === 'colored' ? `.lhp-nav{background:var(--lhp-accent)!important;color:var(--lhp-on-accent)!important}.lhp-nav .lhp-nav-cta{background:var(--lhp-on-accent);color:var(--lhp-accent-ink)}` : ''}
${splitHero ? `/* 左右に分けるヒーロー。内側の幅を広げないと、写真が42%＝約300pxにしかならず、   1440pxの画面で切手のように小さく見える。写真を主役にできる幅にする。 */.lhp-hero-split .lhp-hero-inner{display:flex;flex-direction:row;align-items:center;gap:clamp(28px,4vw,56px);max-width:1180px;width:100%;margin:0 auto}.lhp-hero-split .lhp-hero-content{flex:1 1 38%;min-width:0}.lhp-hero-split-img{flex:1 1 62%;border-radius:4px;overflow:hidden;aspect-ratio:4/3}.lhp-hero-split-img img,.lhp-hero-split-img picture{width:100%;height:100%;display:block}.lhp-hero-split-img img{object-fit:cover;object-position:center}@media(max-width:768px){.lhp-hero-split .lhp-hero-inner{flex-direction:column;gap:24px}/* 16:9 は横長すぎて、店内写真だと椅子や鏡が切れる。4:3 で場の様子を残す。
   設定を持つサイトだけ、スマホでは縦長(3:4)に変えられるようCSS変数で受ける（既定は4:3のまま） */.lhp-hero-split-img{width:100%;flex:none;aspect-ratio:var(--lhp-hero-split-ar-sp,4/3)}.lhp-hero-split .lhp-hero-content{width:100%}}` : ''}
${splitHero && settings.design ? `@media(max-width:768px){.lhp-hero-split-img{--lhp-hero-split-ar-sp:3/4}}` : ''}
${STYLE_EXTRAS[designStyle] ?? ''}
</style>
${settings.design ? `<style>${designCss(settings.design)}</style>` : ''}
${own ? `<style>${own}</style>` : ''}
${pages.some(p => p.blocks.some(b => isDirection(b.data.compositionStyle))) ? `<style>${COMPOSITION_CSS}</style>` : ''}
${styleDirection ? `<style>${STYLE_DIRECTION_CSS}</style>` : ''}
${bar.length ? `<style>${BAR_CSS}</style>` : ''}
${calmMotion ? `<style>${CALM_MOTION_CSS}</style>` : ''}
${settings.customCss ? `<style>${safeStyleText(settings.customCss)}</style>` : ''}
</head>
<body class="lhp-style-${designStyle}"${styleDirection ? ` data-style-direction="${styleDirection}"` : ''}${calmMotion ? ' data-motion="calm"' : ''}>
${pwScript}
${navBar}
${pagesHtml}
${laruBotScript}
${laruSeoScript}
${animScript}
${cookieNotice(analytics, privacyLinkOf(settings))}
<script>
(function(){
  /* Nav hamburger toggle */
  var toggles=document.querySelectorAll('.lhp-nav-toggle');
  toggles.forEach(function(btn){
    btn.addEventListener('click',function(){
      var nav=btn.closest('.lhp-nav');
      if(!nav)return;
      var links=nav.querySelector('.lhp-nav-links');
      if(links)links.classList.toggle('lhp-nav-open');
    });
  });
  /* Smooth scroll for anchor links */
  document.querySelectorAll('.lhp-nav-links a[href^="#"]').forEach(function(a){
    a.addEventListener('click',function(e){
      var id=(a.getAttribute('href')||'').slice(1);
      var el=document.getElementById(id);
      if(el){e.preventDefault();el.scrollIntoView({behavior:'smooth',block:'start'});}
      document.querySelectorAll('.lhp-nav-links').forEach(function(l){l.classList.remove('lhp-nav-open');});
    });
  });
})();
</script>
<script>
(function(){
  /* 動きを切っているときは、何も隠さない。
     この仕掛けは [data-lhp-anim] とは別系統で、以前は animLevel を見ていなかった。
     そのため「アニメーションなし」を選んでいても、ギャラリーの写真・質問・料金表が
     opacity:0 のまま始まり、スクロールするまで出てこなかった
     （印刷・スクリーンショット・スクロールしない閲覧では最後まで空白のまま）。 */
  if('${animLevel}'==='none')return;
  /* 端末側で「動きを減らす」設定にしている人にも出さない */
  try{ if(window.matchMedia&&window.matchMedia('(prefers-reduced-motion: reduce)').matches)return; }catch(e){}
  var els=document.querySelectorAll('.lhp-section-wrap,.lhp-cta,.lhp-testimonials-bg,.lhp-col,.lhp-card,.lhp-review-card,.lhp-faq-item,.lhp-gallery-img,.lhp-price-card,.lhp-buy-card,.lhp-hero-inner');
  if(!('IntersectionObserver' in window))return;
  var style=document.createElement('style');
  style.textContent='.lhp-fade{opacity:0;transform:translateY(28px);transition:opacity .6s ease,transform .6s ease}.lhp-fade.lhp-visible{opacity:1;transform:none}.lhp-fade-d1{transition-delay:.08s}.lhp-fade-d2{transition-delay:.16s}.lhp-fade-d3{transition-delay:.24s}.lhp-fade-d4{transition-delay:.32s}.lhp-fade-d5{transition-delay:.40s}';
  document.head.appendChild(style);
  els.forEach(function(el){el.classList.add('lhp-fade');});
  /* stagger children inside multi-col layouts */
  document.querySelectorAll('.lhp-grid,.lhp-3col').forEach(function(grid){
    var children=grid.children;
    for(var i=0;i<Math.min(children.length,5);i++){
      children[i].classList.add('lhp-fade','lhp-fade-d'+(i+1));
    }
  });
  var obs=new IntersectionObserver(function(entries){
    entries.forEach(function(e){if(e.isIntersecting){e.target.classList.add('lhp-visible');obs.unobserve(e.target);}});
  },{threshold:0.12,rootMargin:'0px 0px -40px 0px'});
  document.querySelectorAll('.lhp-fade').forEach(function(el){obs.observe(el);});
  /* hero always visible */
  document.querySelectorAll('.lhp-hero-inner').forEach(function(el){el.classList.add('lhp-visible');});
})();
</script>
${gaEventScript}
<div id="lhp-lb" role="dialog" aria-modal="true" aria-label="画像ビューア">
  <span id="lhp-lb-close" aria-label="閉じる">&#x2715;</span>
  <span class="lhp-lb-arrow" id="lhp-lb-prev" aria-label="前の画像">&#8249;</span>
  <img id="lhp-lb-img" src="" alt="拡大画像" />
  <span class="lhp-lb-arrow" id="lhp-lb-next" aria-label="次の画像">&#8250;</span>
  <div id="lhp-lb-counter"></div>
</div>
<script>(function(){
  var lb=document.getElementById('lhp-lb');
  var lbImg=document.getElementById('lhp-lb-img');
  var lbCounter=document.getElementById('lhp-lb-counter');
  if(!lb||!lbImg)return;
  var current=[],idx=0;
  function show(){lbImg.src=current[idx];lbCounter.textContent=(idx+1)+' / '+current.length;lb.classList.add('lhp-lb-open');document.body.style.overflow='hidden';}
  function close(){lb.classList.remove('lhp-lb-open');document.body.style.overflow='';}
  function prev(){idx=(idx-1+current.length)%current.length;show();}
  function next(){idx=(idx+1)%current.length;show();}
  document.getElementById('lhp-lb-close').onclick=close;
  document.getElementById('lhp-lb-prev').onclick=function(e){e.stopPropagation();prev();};
  document.getElementById('lhp-lb-next').onclick=function(e){e.stopPropagation();next();};
  lb.onclick=function(e){if(e.target===lb)close();};
  document.addEventListener('keydown',function(e){if(!lb.classList.contains('lhp-lb-open'))return;if(e.key==='Escape')close();if(e.key==='ArrowLeft')prev();if(e.key==='ArrowRight')next();});
  document.querySelectorAll('.lhp-lb-trigger').forEach(function(el){
    el.addEventListener('click',function(){
      var group=el.getAttribute('data-lhp-lb-group');
      var i=parseInt(el.getAttribute('data-lhp-lb-idx')||'0',10);
      current=Array.from(document.querySelectorAll('[data-lhp-lb-group="'+group+'"]')).map(function(x){return x.getAttribute('data-lhp-lb-src')||'';});
      idx=i;show();
    });
  });
})();</script>
${pagesHtml.includes('data-lhp-slides') ? `<script>${SLIDES_JS}</script>` : ''}
${pagesHtml.includes(' data-lhp-menu="') ? `<script>${MENU_PICK_JS}</script>` : ''}
${settings.globalFooter?.enabled ? `<footer style="background:${safeCssColor(settings.globalFooter.bgColor, '#111827')};color:${safeCssColor(settings.globalFooter.textColor, '#e5e7eb')}">
<div class="lhp-foot" style="max-width:1100px;margin:0 auto">
<div style="display:flex;flex-wrap:wrap;gap:24px 40px;margin-bottom:24px">
<div style="flex:1;min-width:200px">
<div style="font-weight:700;font-size:1.05rem;margin-bottom:4px">${escapeHtml(settings.globalFooter.logo || siteName)}</div>
${settings.globalFooter.tagline ? `<div style="font-size:.875rem;opacity:.7;white-space:pre-line;line-height:1.8">${escapeHtml(settings.globalFooter.tagline)}</div>` : ''}
</div>
${settings.globalFooter.links?.length ? `<nav aria-label="フッター" style="display:flex;flex-wrap:wrap;gap:12px 24px;align-items:start">
${settings.globalFooter.links.filter(l => l?.label).map(l => `<a href="${escapeHtml(safeUrl(l.href, '#'))}" style="color:inherit;opacity:.8;font-size:.875rem;text-decoration:none">${escapeHtml(l.label)}</a>`).join('')}
</nav>` : ''}
</div>
${settings.globalFooter.copyright ? `<div style="border-top:1px solid color-mix(in srgb,currentColor 16%,transparent);padding-top:16px;font-size:.75rem;opacity:.6">${escapeHtml(settings.globalFooter.copyright)}</div>` : ''}
</div>
</footer>` : ''}
${bar.length ? `${barHtml(bar, barColor)}
<script>${BAR_JS}</script>` : ''}
</body>
${publishedMetaComment({ siteName, businessInfo: publishedBusinessInfo(settings), primaryColor: publishedPrimaryColor(settings) })}
</html><!--lhpv:${EXPORT_VERSION}-->`);
}

/** 公開時点のOGカードの色（設定にあるときだけ） */
function publishedPrimaryColor(settings: SiteSettings): string | undefined {
  const c = (settings as unknown as { primaryColor?: unknown }).primaryColor;
  return typeof c === 'string' && /^#[0-9a-f]{3,8}$/i.test(c) ? c : undefined;
}

/** 公開時点の事業者情報（構造化データ用）。SEO設定画面の値は「次の公開時に反映」 */
function publishedBusinessInfo(settings: SiteSettings): Record<string, unknown> | undefined {
  // 公開してよい項目だけ（settings 全体や、ほかの値は焼き込まない）
  return pickPublicBusinessInfo((settings as { businessInfo?: unknown }).businessInfo);
}
