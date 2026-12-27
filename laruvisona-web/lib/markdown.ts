// 軽量・安全な Markdown → HTML レンダラ（外部依存なし）。
// HTML を先にエスケープしてから Markdown 記法を適用するため、
// 投稿者が生の HTML / <script> を埋め込んでも無効化される（XSS対策）。
// リンク/画像の URL は http(s)・相対パス・# のみ許可。
// 色は、お客さまのサイトの枠（components/SiteFrame.tsx）の中では、そのサイトの色（--pl-…）になる。

function esc(s: string): string {
  // 引用符も落とす。alt="..." のような属性の中へ入るので、
  // " が残っていると属性から抜け出して別の属性を書ける。
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

function safeUrl(u: string): string {
  return /^(https?:\/\/|\/|#|mailto:)/i.test(u.trim()) ? u.trim() : '#';
}

/**
 * アフィリエイトの印（lib/affiliate/article.ts）を、どう出すか。渡さなければ、カードと表は出さず、文の中のリンクは文字だけにする。
 * text は、もう HTML にしてある文字
 */
export type MarkdownAds = {
  card(id: string): string; table(id: string): string; inline(id: string, text: string): string;
  /** 本文にふつうに書いてあるリンクが、広告の会社のものだったとき。null：ふつうのリンクとして出す */
  link(url: string, text: string): string | null;
};
const AD_LINE = /^\[([^\]]*)\]\(#(card|table)-([a-z0-9]{6,12})\)$/;
function inline(s: string, ads?: MarkdownAds): string {
  // 組み立てたリンクや写真は、いったん取り分けておく（住所の中の * や _ を、太字などの印と読み違えないように）
  const kept: string[] = [];
  const keep = (html: string) => `\u0000${kept.push(html) - 1}\u0000`;
  s = s.replace(/\u0000/g, '');
  s = s.replace(/\[([^\]]*)\]\(#ad-([a-z0-9]{6,12})\)/g, (_m, text, id) => (ads ? keep(ads.inline(id, text)) : text));
  // 画像 ![alt](url)
  s = s.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_m, alt, url) =>
    keep(`<img src="${safeUrl(url)}" alt="${alt}" style="max-width:100%;height:auto;border-radius:10px;margin:8px 0" />`));
  // リンク [text](url)
  s = s.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, text, url) => keep(ads?.link(safeUrl(url).replace(/&amp;/g, '&'), text)
    ?? `<a href="${safeUrl(url)}" target="_blank" rel="noopener noreferrer" style="color:var(--pl-accent-ink,#2563eb);text-decoration:underline">${text}</a>`));
  // 太字 **text**
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>');
  // 斜体 *text*
  s = s.replace(/(^|[^*])\*([^*\s][^*]*)\*/g, '$1<em>$2</em>');
  // インラインコード `code`
  s = s.replace(/`([^`]+)`/g, '<code style="background:var(--pl-surface,#f1f5f9);padding:2px 6px;border-radius:4px;font-size:.9em">$1</code>');
  // 取り分けたものを戻す（リンクの文字の中の写真のように、中にもう 1 つ入っていることがある）
  for (let i = 0; i < 3 && s.includes('\u0000'); i++) s = s.replace(/\u0000(\d+)\u0000/g, (_m, n) => kept[Number(n)] ?? '');
  return s;
}

export function renderMarkdown(md: string, ads?: MarkdownAds): string {
  const lines = esc(md || '').split('\n');
  let html = '';
  let inUl = false;
  let inOl = false;
  const closeLists = () => {
    if (inUl) { html += '</ul>'; inUl = false; }
    if (inOl) { html += '</ol>'; inOl = false; }
  };
  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) { closeLists(); continue; }
    let m: RegExpMatchArray | null;
    if ((m = line.trim().match(AD_LINE))) { closeLists(); html += (m[2] === 'card' ? ads?.card(m[3]) : ads?.table(m[3])) ?? ''; continue; }
    if ((m = line.match(/^###\s+(.*)/))) { closeLists(); html += `<h3 style="font-size:1.25rem;font-weight:800;margin:1.5em 0 .5em">${inline(m[1], ads)}</h3>`; continue; }
    if ((m = line.match(/^##\s+(.*)/))) { closeLists(); html += `<h2 style="font-size:1.5rem;font-weight:800;margin:1.6em 0 .6em">${inline(m[1], ads)}</h2>`; continue; }
    if ((m = line.match(/^#\s+(.*)/))) { closeLists(); html += `<h1 style="font-size:1.9rem;font-weight:900;margin:1.5em 0 .6em">${inline(m[1], ads)}</h1>`; continue; }
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(line.trim())) { closeLists(); html += '<hr style="border:none;border-top:1px solid var(--pl-line,#e5e7eb);margin:2em 0" />'; continue; }
    if ((m = line.match(/^&gt;\s?(.*)/))) { closeLists(); html += `<blockquote style="border-left:4px solid var(--pl-line,#cbd5e1);padding:4px 16px;margin:1em 0;color:var(--pl-ink,#475569)">${inline(m[1], ads)}</blockquote>`; continue; }
    if ((m = line.match(/^[-*]\s+(.*)/))) { if (inOl) { html += '</ol>'; inOl = false; } if (!inUl) { html += '<ul style="margin:1em 0;padding-left:1.4em;list-style:disc">'; inUl = true; } html += `<li style="margin:.3em 0">${inline(m[1], ads)}</li>`; continue; }
    if ((m = line.match(/^\d+\.\s+(.*)/))) { if (inUl) { html += '</ul>'; inUl = false; } if (!inOl) { html += '<ol style="margin:1em 0;padding-left:1.4em;list-style:decimal">'; inOl = true; } html += `<li style="margin:.3em 0">${inline(m[1], ads)}</li>`; continue; }
    closeLists();
    html += `<p style="margin:1em 0;line-height:1.9">${inline(line, ads)}</p>`;
  }
  closeLists();
  return html;
}

// Markdown を除去したプレーンテキスト抜粋（メタディスクリプション用）
export function plainExcerpt(md: string | null, max = 120): string {
  if (!md) return '';
  const plain = md
    .replace(/^\s*\[[^\]]*\]\(#(?:card|table)-[a-z0-9]+\)\s*$/gm, '')   // 商品カード・比べる表の印（lib/affiliate/article.ts）
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[#>*`_~-]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > max ? plain.slice(0, max) + '…' : plain;
}
