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

/* ── スクリプトの代わりに、押すと替わる形にする所（枠の中ではスクリプトが動かない）── */
/** タブ：見出しを押すと中身が替わる（ラジオボタンと CSS で。lib/html-export.ts の tabs の形） */
function liveTabs(html: string): { html: string; most: number } {
  let t = 0, most = 0;
  const out = html.replace(/<div class="lhp-tabs"([^>]*)>(\s*<div role="tablist"[^>]*>)([\s\S]*?)<\/div>(?=\s*<div role="tabpanel")/g, (_m, attrs: string, list: string, buttons: string) => {
    const name = `pv-tab-${t++}`;
    let i = 0;
    const labels = buttons.replace(/<button\b[^>]*?\sstyle="([^"]*)"[^>]*>([\s\S]*?)<\/button>/g, (_b, style: string, label: string) => `<label for="${name}-${i++}" style="${style}">${label}</label>`);
    most = Math.max(most, i);
    return `<div class="lhp-tabs pv-tabs"${attrs}>${Array.from({ length: i }, (_x, k) => `<input type="radio" name="${name}" id="${name}-${k}"${k ? '' : ' checked'}>`).join('')}${list}${labels}</div>`;
  });
  return { html: out, most };
}
const tabRules = (most: number) => (most ? `.pv-tabs{position:relative}.pv-tabs>[data-tab-panel]{display:none!important}.pv-tabs label{border-bottom-color:transparent!important;color:var(--lhp-mute,#6b7280)!important}${
  Array.from({ length: most }, (_x, k) => `.pv-tabs>input:nth-of-type(${k + 1}):checked~[data-tab-panel]:nth-of-type(${k + 2}){display:block!important}.pv-tabs>input:nth-of-type(${k + 1}):checked~[role=tablist]>label:nth-of-type(${k + 1}){border-bottom-color:var(--lhp-accent,#2563eb)!important;color:var(--lhp-accent-ink,#2563eb)!important}`).join('')}` : '');
/** 「☰」のメニュー：押すと開く・もう一度押すと閉じる */
function liveMenus(html: string): string {
  let n = 0;
  return html.replace(/<button class="lhp-nav-toggle"[^>]*>([\s\S]*?)<\/button>/g, (_m, mark: string) => { const id = `pv-nav-${n++}`; return `<input type="checkbox" class="pv-nav" id="${id}"><label class="lhp-nav-toggle" for="${id}" aria-label="メニュー">${mark}</label>`; });
}
/** カウントダウン：開いたときの残りを入れておく（00 のままだと、日付を入れ忘れたように見える） */
function countdowns(html: string, now: number): string {
  return html.replace(/data-target="([^"]*)"([\s\S]*?)id="cd-s-([\w-]+)">00</g, (m, at: string, _between: string, id: string) => {
    const left = Math.max(0, new Date(unescape(at)).getTime() - now);
    if (!Number.isFinite(left)) return m;
    const two = (v: number) => String(Math.floor(v)).padStart(2, '0');
    const of: Record<string, string> = { d: two(left / 86400000), h: two((left % 86400000) / 3600000), m: two((left % 3600000) / 60000), s: two((left % 60000) / 1000) };
    return m.replace(new RegExp(`id="cd-([dhms])-${id}">00<`, 'g'), (_x, k: string) => `id="cd-${k}-${id}">${of[k]}<`);
  });
}

export function previewFrames(input: string, now = Date.now()): string {
  const tabs = liveTabs(countdowns(liveMenus(input), now));
  // スクリプトは、枠の中では動かない（sandbox）。入れたままだと、読む量が増え、止めた印が記録に並ぶだけなので、先に外す（押したときの動きの書き込みも）
  const still = tabs.html.replace(/<script\b[^>]*>[\s\S]*?<\/script\s*>/gi, '').replace(/\son[a-z]+="[^"]*"/gi, '');
  // スクリプトで中身が入る節（商品・Instagram など）の「公開したページでは…」の文が、1 マスの幅に縮まないように
  // ふわっと出る動きは、スクリプトが無いと 1 秒待ってから出るので、初めから見せる。
  // 電話・ほかのホームページへのリンクは、枠の中では開けない（押すと枠がまっ白になる）ので、押せない形に。同じページの中の場所（#contact など）へは動く
  const html = still.replace('</head>', `<style>noscript{grid-column:1/-1}a[href]:not([href^="#"]){pointer-events:none}[data-lhp-anim]{opacity:1!important;transform:none!important;animation:none!important}.pv-tabs>input,.pv-nav{position:absolute;width:1px;height:1px;margin:0;opacity:0;pointer-events:none}.pv-nav:checked~:is(.lhp-nav-menu,.lhp-nav-links){display:flex!important}${tabRules(tabs.most)}</style></head>`);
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
