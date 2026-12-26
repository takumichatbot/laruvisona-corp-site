/**
 * 公開済みHTMLに、保存してある翻訳をあてる。
 *
 * これが無かったので、翻訳は「完了しました（142件）」と出るのに、
 * 案内されたURL（/hp/<slug>?lang=en）を開くと日本語のページが出ていた。
 * しかもそのURLを sitemap で検索側に送っていた。
 *
 * やり方は「テキストの節だけ差し替える」。タグの中（属性・スクリプト・スタイル）には
 * 触らない。壊すくらいなら、訳さないほうがよい。
 */

import { mapPageSeo } from './page-switch';

const ENTITIES: Record<string, string> = {
  '&amp;': '&', '&lt;': '<', '&gt;': '>', '&quot;': '"', '&#39;': "'", '&nbsp;': ' ',
};

function decode(text: string): string {
  return text.replace(/&(amp|lt|gt|quot|#39|nbsp);/g, m => ENTITIES[m] ?? m);
}

function encode(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/** 比べるときの形：空白と改行の違いを無くす（保存した文章・書き出した HTML・対応表で、改行と空白の形が違うため） */
export const normText = (s: string): string => s.replace(/[\x00-\x1f\x7f]/g, ' ').replace(/\s+/g, ' ').trim();

const BR = /^<\s*br\b[^>]*>$/i;
type Run = { at: number[]; text: string };

/** スクリプト・スタイル・入力の欄は、閉じるタグまでを 1 つの節として読む（中の「<」を、タグの始まりと取り違えないため） */
const NODE = /<(script|style|textarea)\b[^>]*>[\s\S]*?<\/\1\s*>|<!--[\s\S]*?-->|<[^>]*>/gi;

/**
 * HTML を、タグと文字の節に分け、表示される文のまとまりを拾う。<br> だけで分かれた節は 1 つの文とみなす（改行のある見出し）。
 * スクリプト・スタイル・入力の欄の中と、タグの中（属性）は拾わない。
 * 2026-12-27 までは「<」で単純に切っていたので、計測のタグの中の「i<a.length」から先が全部スクリプトの中とみなされ、
 * アクセス解析を入れたサイトでは、訳しても画面が日本語のままだった。
 */
function textRuns(html: string): { parts: string[]; runs: Run[] } {
  const parts: string[] = [];
  const runs: Run[] = [];
  let now: Run | null = null;
  const words = (part: string) => {
    if (!part) return;
    const i = parts.push(part) - 1;
    const text = decode(part).trim();
    if (!text) return;
    if (now) { now.at.push(i); now.text += `\n${text}`; } else { now = { at: [i], text }; runs.push(now); }
  };
  let at = 0;
  for (const m of html.matchAll(NODE)) {
    words(html.slice(at, m.index));
    parts.push(m[0]);
    at = m.index + m[0].length;
    if (!BR.test(m[0])) now = null;                  // <br> は、文の途中の改行
  }
  words(html.slice(at));
  return { parts, runs };
}

/** 公開中の HTML に出ている文（訳すもとになる。applyTranslationToHtml が差し替える単位と同じ） */
export const htmlTexts = (html: string): string[] => textRuns(html).runs.map((r) => r.text);

/** 対応表から 1 つ引く（空白と改行の違いは見ない） */
function finder(map: Record<string, string>): (text: string) => string | null {
  const index = new Map(Object.entries(map).map(([k, v]) => [normText(k), v]));
  return (text) => { const v = index.get(normText(text)); return typeof v === 'string' && v ? v : null; };
}
export const translateOne = (map: Record<string, string> | null | undefined, text: string | null | undefined): string | null => (map && text ? finder(map)(text) : null);

export function applyTranslationToHtml(html: string, map: Record<string, string> | null | undefined): string {
  if (!html || !map || !Object.keys(map).length) return html;
  const find = finder(map);
  const { parts, runs } = textRuns(html);
  const swap = (i: number, hit: string) => {
    const raw = parts[i];
    const lead = /^\s*/.exec(raw)![0]; const tail = /\s*$/.exec(raw)![0];
    parts[i] = lead + encode(hit) + tail;
  };
  for (const run of runs) {
    const whole = find(run.text);
    if (whole && run.at.length === 1) { swap(run.at[0], whole); continue; }
    if (whole) {
      // <br> で分かれた文：はじめの節に全部を入れ（訳の改行は <br>）、残りの節と、あいだの <br> を消す
      const [first, last] = [run.at[0], run.at[run.at.length - 1]];
      for (let i = first + 1; i <= last; i++) parts[i] = '';
      parts[first] = encode(whole).replace(/\n/g, '<br>');
      continue;
    }
    for (const i of run.at) { const hit = find(decode(parts[i])); if (hit) swap(i, hit); }
  }
  return mapPageSeo(parts.join(''), find);   // ページを替えたときの、ブラウザの題と説明も
}

/** 対応している言語。翻訳の作成側（app/api/ai/translate）と同じ並びにする。 */
export const TRANSLATION_LOCALES: Record<string, { name: string; hreflang: string }> = {
  en: { name: 'English', hreflang: 'en' },
  zh: { name: '中文（简体）', hreflang: 'zh-Hans' },
  ko: { name: '한국어', hreflang: 'ko' },
};

export function isTranslationLocale(value: unknown): value is string {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(TRANSLATION_LOCALES, value);
}

export type StoredTranslation = { v?: number; map?: Record<string, string>; translatedAt?: string; textCount?: number; rest?: number };

/** settings_json.translations から、その言語の対応表を取り出す。無ければ null。 */
export function translationFor(
  settings: Record<string, unknown> | null | undefined,
  locale: string,
): StoredTranslation | null {
  if (!settings || !isTranslationLocale(locale)) return null;
  const all = settings.translations as Record<string, StoredTranslation> | undefined;
  const found = all?.[locale];
  if (!found || !found.map || !Object.keys(found.map).length) return null;
  return found;
}
