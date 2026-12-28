/*
  LARUbot とつないだ問い合わせの欄を、訳したページ（?lang=en・zh・ko）でも、その言葉で出す。2026-12-28
  larubot の「Web の返事 14」の 3 章：<laru-form lang="en">。部品の決まった言葉は部品が訳す。お店の文の訳は、こちらから translations で渡す。

  ・訳のもと：部品の決まった言葉（lib/site-words.ts。お名前・電話番号など）と、このサイトの「多言語翻訳」の対応表（settings_json.translations）。
    HP の欄を訳すときと同じもの。どちらにも無い文は渡さない＝日本語のまま出る（部品の決まり）
  ・項目は LARUbot の画面で直せるので、いま向こうにある項目（GET の fields）に合わせて作る。向こうで足した項目の文も、
    「多言語翻訳」で訳す文に入れる（formStrings。app/api/ai/translate）
  ・受付に残るのは、日本語の選択肢のまま（LARUbot の決まり）
*/
import { siteWords, translateWord, type SiteWords } from './site-words';
import { isWordLang, type WordLang } from './site-words-run';
import { translationFor } from './translate-apply';

type Obj = Record<string, unknown>;
const objOf = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');
const JAPANESE = /[\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}]/u;
/** 項目のほかに、フォームに出る文（題は「見出し（サイトの名前）」。サイトには出ない。フォームだけのページに出る） */
export type FormWords = { title: string; button: string; message: string };
/** 訳の長さ（日本語の文と同じ決まり）。長い訳は、短くする。ボタンだけは、途中で切らずに「送信する」の訳にする */
const MAX = { label: 100, placeholder: 100, help: 300, option: 100, title: 100, message: 1000 } as const;
const BUTTON_MAX = 30;
const fit = (t: string, max: number): string => { const a = Array.from(t); return a.length <= max ? t : `${a.slice(0, max - 1).join('').trimEnd()}…`; };

const PARTS = ['label', 'placeholder', 'help'] as const;
const optionsOf = (f: Obj): string[] => (Array.isArray(f.options) ? f.options.map(str).filter(Boolean) : []);
const titleOf = (t: string): { head: string; site: string } => { const m = /^([\s\S]+)（([^（）]+)）$/.exec(t.trim()); return m ? { head: m[1].trim(), site: m[2].trim() } : { head: t.trim(), site: '' }; };

/** AI に訳してもらう、フォームの日本語の文（部品の決まった言葉は、入れない） */
export function formStrings(fields: readonly Obj[] | null, words: FormWords): string[] {
  const known = siteWords('en', null), title = titleOf(words.title);
  const all = [...(fields ?? []).flatMap((f) => [...PARTS.map((k) => [str(f[k]), k === 'placeholder'] as const), ...optionsOf(f).map((o) => [o, false] as const)]),
    ...[title.head, title.site, words.button.trim(), words.message.trim()].map((t) => [t, false] as const)];
  return [...new Set(all.filter(([t, attr]) => JAPANESE.test(t) && translateWord(known, t, attr) === null).map(([t]) => t))];
}

/** 1 つの言葉の訳（larubot へ渡す形）。訳が 1 つも無ければ null */
export function formTranslation(fields: readonly Obj[] | null, words: FormWords, w: SiteWords): Obj | null {
  const to = (v: unknown, max: number, attr = false): string => { const t = str(v); return t ? fit(translateWord(w, t, attr) ?? '', max) : ''; };
  const items: Obj = {};
  for (const f of fields ?? []) {
    const key = str(f.key), one: Obj = {};
    if (!key) continue;
    for (const k of PARTS) { const t = to(f[k], MAX[k], k === 'placeholder'); if (t) one[k] = t; }
    const options = Object.fromEntries(optionsOf(f).flatMap((o) => { const t = to(o, MAX.option); return t ? [[o, t] as const] : []; }));
    if (Object.keys(options).length) one.options = options;
    if (Object.keys(one).length) items[key] = one;
  }
  const t = titleOf(words.title), head = to(t.head, MAX.title), press = to(words.button, 200), message = to(words.message, MAX.message);
  const out: Obj = {
    ...(head ? { title: fit(t.site ? `${head} (${to(t.site, MAX.title) || t.site})` : head, MAX.title) } : {}),
    ...(press ? { button: Array.from(press).length <= BUTTON_MAX ? press : to('送信する', BUTTON_MAX) } : {}), ...(message ? { message } : {}), ...(Object.keys(items).length ? { fields: items } : {}),
  };
  return Object.keys(out).length ? out : null;
}

/** このサイトが訳してある言葉（言葉 → 訳のもと） */
export function siteLanguages(settings: unknown): Partial<Record<WordLang, SiteWords>> {
  const s = objOf(settings);
  return Object.fromEntries(Object.keys(objOf(s.translations)).filter(isWordLang).flatMap((l) => { const t = translationFor(s, l); return t ? [[l, siteWords(l, t.map)] as const] : []; }));
}
