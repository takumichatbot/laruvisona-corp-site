/*
  業種別の見本のサイト。2026-12-28
  お客さまのサイトと同じ作り方（lib/html-export.ts）・同じ出し方（lib/page-switch.ts・lib/site-words.ts・components/PublishedSite.tsx）で出す。
  見本のためだけの見た目や部品は足さない＝ここで見えるものは、LARU HP でそのまま作れるもの
*/
import { exportToHTML } from '@/lib/html-export';
import { applyTranslationToHtml, translateOne } from '@/lib/translate-apply';
import { publicPages, servePage } from '@/lib/page-switch';
import { bodyWords, pageWords } from '@/lib/site-words';
import { siteInitial } from '@/lib/site-icon';
import type { SampleSite, SampleLang } from './types';
import { ryokan } from './ryokan';

export const SAMPLES: readonly SampleSite[] = [ryokan];
export const sampleOf = (slug: string): SampleSite | null => SAMPLES.find((s) => s.slug === slug) ?? null;

/** 公開したサイトの settings_json と同じ形（訳は translations に入る） */
export function sampleSettings(s: SampleSite): Record<string, unknown> {
  return { ...s.settings, translations: Object.fromEntries(Object.entries(s.words ?? {}).map(([lang, map]) => [lang, { v: 2, map }])) };
}
const built = new Map<string, string>();
/** 公開したときの HTML（全部のページ入り）。中身はコードにあって変わらないので、1 度だけ作る */
export function sampleHtml(s: SampleSite): string {
  let html = built.get(s.slug);
  if (!html) { html = exportToHTML(s.pages, s.pages[0].seo, s.settings, s.name, { name: s.name, siteId: '' }); built.set(s.slug, html); }
  return html;
}

export type SampleView = {
  /** お店の名前（訳したページでは、その言葉で） */
  name: string; html: string; title: string; description: string; path: string; lang: SampleLang | null; langs: string[];
  words: ReturnType<typeof pageWords>['words'];
  chat: { hello: string; talks: Array<{ q: string; a: string; href?: string; toText?: string; keys: string[] }> } | null;
};
/** 開かれたページ。base：見本の住所（/demo/ryokan）。無いページは null */
export function sampleView(s: SampleSite, o: { page: string; base: string; lang?: string | null }): SampleView | null {
  const settings = sampleSettings(s), html = sampleHtml(s);
  const { words, langs } = pageWords(settings, o.lang, html);
  const lang = words ? (o.lang as SampleLang) : null;
  const map = lang ? s.words![lang]! : null;
  const whole = map ? applyTranslationToHtml(html, bodyWords(lang, map)) : html;
  const served = servePage(whole, { page: o.page, base: o.base, lang, langs });
  if (!served || served === 'none') return null;
  const meta = publicPages(whole).find((x) => x.id === served.id);
  const say = (t: string) => (map ? translateOne(map, t) ?? t : t);
  const url = (id: string) => served.link(id) ?? '#';
  return {
    name: say(s.name), html: served.html, title: meta?.title ?? s.name, description: meta?.desc ?? '', path: served.path === '/' ? '' : served.path, lang, langs, words,
    chat: s.chat ? { hello: say(s.chat.hello), talks: s.chat.talks.map((t) => ({ q: say(t.q), a: say(t.a), keys: t.keys, ...(t.to && t.toText ? { href: url(t.to), toText: say(t.toText) } : {}) })) } : null,
  };
}
/** ブラウザのタブに出す小さなアイコン（お客さまのサイトと同じく、店名の最初の文字を、サイトの色の上に） */
export function sampleIcon(s: SampleSite): string {
  const d = (s.settings as { design?: { accent?: string; onAccent?: string } }).design ?? {};
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="${d.accent ?? '#1f2937'}"/><text x="32" y="44" font-size="34" text-anchor="middle" fill="${d.onAccent ?? '#fff'}" font-family="serif">${siteInitial(s.name)}</text></svg>`)}`;
}
