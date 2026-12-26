/*
  訳したページの言葉を、ブラウザの中で引く部分（components/SiteWords.tsx が使う）。2026-12-27
  言葉の表（lib/site-words.ts）は大きいので、ブラウザへは、いまの言葉の分だけをサーバーから渡す。ここから表を読み込まない
*/
export type WordLang = 'en' | 'zh' | 'ko';
export const isWordLang = (v: unknown): v is WordLang => v === 'en' || v === 'zh' || v === 'ko';
/** ブラウザへ渡す形（その言葉の分だけ） */
export type SiteWords = { lang: WordLang; html: string; words: Record<string, string>; patterns: Array<[string, string]> };

/** 比べるときの形（translate-apply.ts の normText と同じ） */
const norm = (s: string): string => s.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();

const DAYS: Record<WordLang, string[]> = {
  en: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
  zh: ['周日', '周一', '周二', '周三', '周四', '周五', '周六'],
  ko: ['일', '월', '화', '수', '목', '금', '토'],
};
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 1 つの文を訳す。訳すものが無ければ null */
export function translateWord(w: SiteWords, text: string, attr = false): string | null {
  const key = norm(text);
  if (!key) return null;
  if (attr && typeof w.words[`@${key}`] === 'string') return w.words[`@${key}`];
  if (typeof w.words[key] === 'string') return w.words[key];
  if (key.length > 400) return null;
  for (const [src, to] of w.patterns) {
    const m = new RegExp(src).exec(key);
    if (!m) continue;
    return to.replace(/\{(\d):([dmw])\}|\$(\d)/g, (_, i: string | undefined, kind: string | undefined, plain: string | undefined) => {
      const v = m[Number(i ?? plain)] ?? '';
      if (kind === 'd') { const d = '日月火水木金土'.indexOf(v); return d >= 0 ? DAYS[w.lang][d] : v; }
      if (kind === 'm') return w.lang === 'en' ? MONTHS[Number(v) - 1] ?? v : v;
      return kind === 'w' && typeof w.words[norm(v)] === 'string' ? w.words[norm(v)] : v;
    });
  }
  return null;
}
