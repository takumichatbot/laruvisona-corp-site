/*
  LARU SEO の記事の本文（larubot の HTML）を、アプリの画面の中に出す。2026-12-17
  ・受け取った HTML は、そのままは差し込まない。DOMParser で読んだ木をたどり、決めた種類の要素だけを作り直す
    （文字は textContent。属性は写さない。スクリプト・フォーム・枠・イベントの属性は、どれも残らない）。
  ・リンクは文字だけにする（アプリの中から、記事の中の先へは移らない）。画像は https のものだけ出す。
  ・大きすぎる本文・深すぎる入れ子は、途中で止める。
  ・直す欄（edit）では、見出しの段（h2・h3・h4）とリンク（http・https・/ で始まるもの）をそのまま残す（保存したときに、記事の形を変えないため）。
    表は包まない（直した中身を、そのまま取り出せるように）。
*/
import { h } from './ui';

/** 直す欄の見出し：段をそのまま（h1 は h2・h5 と h6 は h4 にまとめる） */
const EDIT_HEADINGS: Record<string, keyof HTMLElementTagNameMap> = { H1: 'h2', H2: 'h2', H3: 'h3', H4: 'h4', H5: 'h4', H6: 'h4' };
/** リンクの先：http・https と、/ で始まる（同じサイトの中の）ものだけ */
export function safeHref(raw: string | null): string | null {
  const v = (raw ?? '').trim();
  if (!v || v.length > 2000) return null;
  if (/^\/(?!\/)/.test(v)) return v;
  try { const u = new URL(v); return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null; } catch { return null; }
}

const KEEP: Record<string, keyof HTMLElementTagNameMap> = {
  P: 'p', UL: 'ul', OL: 'ol', LI: 'li', BLOCKQUOTE: 'blockquote', PRE: 'pre', FIGCAPTION: 'figcaption', HR: 'hr', BR: 'br',
  H1: 'h3', H2: 'h3', H3: 'h4', H4: 'h4', H5: 'h4', H6: 'h4',
  STRONG: 'strong', B: 'strong', EM: 'em', I: 'em', CODE: 'code', MARK: 'mark', SMALL: 'small', SUB: 'sub', SUP: 'sup',
  TABLE: 'table', THEAD: 'thead', TBODY: 'tbody', TR: 'tr', TD: 'td', TH: 'th',
};
/** 中身ごと捨てるもの */
const DROP = new Set(['SCRIPT', 'STYLE', 'IFRAME', 'OBJECT', 'EMBED', 'FORM', 'INPUT', 'BUTTON', 'SELECT', 'TEXTAREA', 'NOSCRIPT', 'TEMPLATE', 'SVG', 'MATH', 'HEAD', 'LINK', 'META', 'BASE', 'TITLE', 'AUDIO', 'VIDEO', 'CANVAS']);
const MAX_NODES = 6000;
const MAX_DEPTH = 24;

function httpsSrc(raw: string | null): string | null {
  if (!raw) return null;
  try { const u = new URL(raw); return u.protocol === 'https:' ? u.toString() : null; } catch { return null; }
}

export function renderArticleBody(html: string, o: { edit?: boolean } = {}): HTMLElement {
  const root = h('div', { class: 'article-body', 'data-testid': 'article-body' });
  let doc: Document;
  try { doc = new DOMParser().parseFromString(String(html || ''), 'text/html'); } catch { return root; }
  let seen = 0;
  const walk = (from: Node, to: HTMLElement, depth: number) => {
    for (const node of Array.from(from.childNodes)) {
      if (++seen > MAX_NODES) return;
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent ?? '';
        if (text.trim() || (text && to.childNodes.length)) to.append(document.createTextNode(text));
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE) continue;
      const el = node as Element;
      const name = el.tagName.toUpperCase();
      if (DROP.has(name)) continue;
      if (name === 'IMG') {
        const src = httpsSrc(el.getAttribute('src'));
        if (src) to.append(h('img', { src, alt: (el.getAttribute('alt') || '').slice(0, 200), loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' }));
        continue;
      }
      if (o.edit && name === 'A') {
        const href = safeHref(el.getAttribute('href'));
        if (href && depth < MAX_DEPTH) { const a = h('a', { href }); to.append(a); walk(el, a, depth + 1); } else walk(el, to, depth + 1);
        continue;
      }
      const tag = (o.edit ? EDIT_HEADINGS[name] : undefined) ?? KEEP[name];
      if (!tag || depth >= MAX_DEPTH) { walk(el, to, depth + 1); continue; }   // 知らない要素・リンク・枠組みは、中身だけを出す
      const made = h(tag);
      to.append(made);
      if (tag !== 'hr' && tag !== 'br') walk(el, made, depth + 1);
    }
  };
  walk(doc.body, root, 0);
  if (o.edit) return root;
  // 表は横にはみ出すので、横に送れる枠で包む
  for (const table of Array.from(root.querySelectorAll('table'))) {
    if (table.parentElement?.classList.contains('table-scroll')) continue;
    const wrap = h('div', { class: 'table-scroll' });
    table.replaceWith(wrap);
    wrap.append(table);
  }
  return root;
}
