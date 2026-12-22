import { mapPlaceOf } from '@/lib/map-embed';

/*
  アプリのプレビューの中の、地図と動画。2026-12-22
  アプリの画面は外のページを枠に入れない（CSP の frame-src 'none'・プレビューの枠はスクリプトも動かさない）ので、地図と動画は出ない。
  空の箱のままだと壊れて見えるため、同じ大きさの箱に、公開したページで何が出る所かを書いておく（地図は、住所から作ったものなら住所も）。
*/
const unescape = (s: string) => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const escape = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const attr = (attrs: string, name: string) => unescape(new RegExp(`\\s${name}="([^"]*)"`, 'i').exec(attrs)?.[1] ?? '');

const VIDEO = /^https:\/\/(?:www\.youtube(?:-nocookie)?\.com\/embed\/|player\.vimeo\.com\/video\/)/;

/**
 * ページがいくつもあるサイトで、見るページだけを出す（プレビューの枠はスクリプトを動かさないので、メニューを押しても替わらない）。
 * ページの入れ物の印は lib/page-switch.ts の pageBox
 */
export function previewPage(html: string, index: number): string {
  let at = -1;
  const out = html.replace(/(<!--lhp-page:(\d+)--><div id="[^"]*" class="lhp-page")(?: hidden)?>/g, (_m, head: string, n: string) => { if (Number(n) === index) at = index; return `${head}${Number(n) === index ? '' : ' hidden'}>`; });
  if (at < 0) return html;
  let k = -1;
  return out.replace(/<a class="lhp-nav-link"/g, (m) => (++k === index ? '<a class="lhp-nav-link lhp-nav-active"' : m));
}

export function previewFrames(input: string): string {
  // スクリプトで中身が入る節（商品・Instagram など）の「公開したページでは…」の文が、1 マスの幅に縮まないように
  // ふわっと出る動きは、スクリプトが無いと 1 秒待ってから出るので、初めから見せる。
  // 電話・ほかのホームページへのリンクは、枠の中では開けない（押すと枠がまっ白になる）ので、押せない形に。同じページの中の場所（#contact など）へは動く
  const html = input.replace('</head>', '<style>noscript{grid-column:1/-1}a[href]:not([href^="#"]){pointer-events:none}[data-lhp-anim]{opacity:1!important;transform:none!important;animation:none!important}</style></head>');
  // 枠に入れたページ（地図・動画）と、操作のできる動画のファイル（controls。背景で動く動画は、そのまま）
  return html.replace(/<iframe\b([^>]*)>\s*<\/iframe>|<video\b([^>]*\scontrols\b[^>]*)>\s*<\/video>/gi, (_m, frame?: string, video?: string) => {
    const attrs = frame ?? video ?? '';
    const cls = attr(attrs, 'class');
    const map = /(?:^|\s)lhp-map(?:\s|$)/.test(cls);
    const place = map ? mapPlaceOf(attr(attrs, 'src')) : null;
    const text = map ? `公開したページでは、ここに地図が出ます。${place ? `（印の場所：${place}）` : ''}`
      : video !== undefined || VIDEO.test(attr(attrs, 'src')) ? '公開したページでは、ここに動画が出ます。' : '公開したページでは、ここにほかのページの中身が出ます。';
    // 地図の高さは style に付いている。動画は、外の枠の形いっぱいに
    const style = `display:flex;align-items:center;justify-content:center;box-sizing:border-box;width:100%;${map ? attr(attrs, 'style') : 'height:100%'};padding:16px;background:#e8edf3;color:#475569;font-size:14px;line-height:1.7;text-align:center`;
    return `<div${cls ? ` class="${escape(cls)}"` : ''} style="${escape(style)}"><span>${escape(text)}</span></div>`;
  });
}
