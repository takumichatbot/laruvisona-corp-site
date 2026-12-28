/*
  公開する HTML から、作る人のための注（コメント）を外す。2026-12-28
  <style> と <script> の中の説明が、お客さまのサイトの「ページのソース」に、そのまま出ていた（1 ページで 11KB ほど。開くのも、その分おそい）。
  ・文字列（お店の人が書いた文は、必ずこの中）・正規表現・url(…) の中は触らない。閉じていない注は、そのまま残す
*/
const BLOCK = /(<(style|script)\b[^>]*>)([\s\S]*?)(<\/\2>)/gi;
export const withoutNotes = (html: string): string =>
  html.replace(BLOCK, (all, open: string, tag: string, body: string, close: string) => (body.includes('/*') && !/\btype\s*=\s*["']?application\//i.test(open) ? `${open}${stripNotes(body, tag.toLowerCase() === 'style')}${close}` : all));

/** ここに「/」が来たら、割り算ではなく正規表現のはじまり */
const BEFORE_REGEX = /(?:^|[(,=:[!&|?{};+\-*%~^<>]|\b(?:return|typeof|case|in|of|void|delete))$/;
export function stripNotes(s: string, css: boolean): string {
  const parts: string[] = [];
  let from = 0, i = 0, last = '';
  const keep = (t: string) => { if (t) { parts.push(t); last = t.slice(-24); } };
  while (i < s.length) {
    const c = s[i], next = s[i + 1];
    if (c === '"' || c === "'" || (c === '`' && !css)) {
      for (i++; i < s.length && s[i] !== c; i++) if (s[i] === '\\') i++;
      i++;
    } else if (c === '/' && next === '*') {
      const end = s.indexOf('*/', i + 2);
      if (end < 0) break;
      // その行に注しか無ければ、行ごと。そうでなければ、前と後ろの言葉がくっつかないように、空白か改行を残す
      let b = i; while (b > from && (s[b - 1] === ' ' || s[b - 1] === '\t')) b--;
      const before = b > from ? s[b - 1] : last.slice(-1), after = before === '' || before === '\n' ? /^[ \t]*(?:\n|$)/.exec(s.slice(end + 2, end + 82)) : null, nl = s.indexOf('\n', i);
      keep(s.slice(from, after ? b : i));
      if (!after) keep(nl >= 0 && nl < end ? '\n' : css ? '' : ' ');
      i = from = end + 2 + (after ? after[0].length : 0);
    } else if (css && c === 'u' && /^url\(\s*[^\s"')]/.test(s.slice(i, i + 40))) {
      const end = s.indexOf(')', i); i = end < 0 ? s.length : end + 1;
    } else if (!css && c === '/' && next === '/') {
      const end = s.indexOf('\n', i); i = end < 0 ? s.length : end;
    } else if (!css && c === '/' && BEFORE_REGEX.test((i - from < 24 ? last : '').concat(s.slice(Math.max(from, i - 24), i)).trimEnd())) {
      let set = false;
      for (i++; i < s.length && s[i] !== '\n' && (set || s[i] !== '/'); i++) { if (s[i] === '\\') i++; else if (s[i] === '[') set = true; else if (s[i] === ']') set = false; }
      i++;
    } else i++;
  }
  keep(s.slice(from));
  return parts.join('');
}
