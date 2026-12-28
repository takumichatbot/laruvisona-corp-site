/*
  業種別の見本のサイト。2026-12-28
  お客さまのサイトと同じ作り方（lib/html-export.ts）・同じ出し方（lib/page-switch.ts・lib/site-words.ts・components/PublishedSite.tsx）で出す。
  見本のためだけの見た目や部品は足さない＝ここで見えるものは、LARU HP でそのまま作れるもの
*/
import { readAffiliate } from '@/lib/affiliate/data';
import { affiliatePage, markdownAds } from '@/lib/affiliate/page';
import { footText } from '@/lib/affiliate/render';
import { exportToHTML } from '@/lib/html-export';
import { plainExcerpt, renderMarkdown } from '@/lib/markdown';
import { fillNews, hasNewsBox } from '@/lib/news-list';
import { applyTranslationToHtml, translateOne } from '@/lib/translate-apply';
import { publicPages, servePage } from '@/lib/page-switch';
import { bodyWords, pageWords } from '@/lib/site-words';
import { publicLook } from '@/lib/public-look';
import { siteBar } from '@/lib/quick-bar';
import { siteInitial } from '@/lib/site-icon';
import { siteMenu } from '@/lib/site-menu';
import type { PostView } from '@/components/PostArticle';
import type { SamplePost, SampleSite, SampleLang } from './types';
import { SAMPLE_AD_HREF } from './stub';
import { daidokoro } from './daidokoro';
import { kissa } from './kissa';
import { kurashi } from './kurashi';
import { ryokan } from './ryokan';
import { yuian } from './yuian';

export const SAMPLES: readonly SampleSite[] = [yuian, ryokan, kurashi, kissa, daidokoro];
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

const posts = (s: SampleSite): SamplePost[] => [...(s.posts ?? [])].sort((x, y) => (x.published_at < y.published_at ? 1 : -1));
/** 広告のリンクは、見本では、どこへも開かない（押すと、見本だと出る。lib/samples/stub.ts）。計測の画像も置かない */
const quiet = (html: string): string => html.replace(/<a\b[^>]*\brel="sponsored[^"]*"[^>]*>/g, (a) => a.replace(/ href="[^"]*"/, ` href="${SAMPLE_AD_HREF}"`).replace(/ (?:target|referrerpolicy|data-aff)="[^"]*"/g, '')).replace(/<img class="aff-px"[^>]*>/g, '');

/** 予約の節の「空き時間を見て予約する」と、スマホの下の「予約する」は、見本の予約の画面へ（お客さまのサイトでは、そのサイトの /reserve へ行く） */
const toReserve = (html: string, base: string): string => html.replace(/href="#booking"(?= class="lhp-sticky-cta-btn")/g, `href="${base}/reserve"`).replace(/(data-bar="booking" href=)"[^"]*"/g, `$1"${base}/reserve"`);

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
  const { html: carded } = affiliatePage(served.html, readAffiliate(settings), { live: true, siteName: s.name });
  const booked = s.booking ? toReserve(carded, o.base) : carded;
  const listed = quiet(hasNewsBox(booked) ? fillNews(booked, posts(s), o.base) : booked);
  const say = (t: string) => (map ? translateOne(map, t) ?? t : t);
  const url = (id: string) => served.link(id) ?? '#';
  return {
    name: say(s.name), html: listed, title: meta?.title ?? s.name, description: meta?.desc ?? '', path: served.path === '/' ? '' : served.path, lang, langs, words,
    chat: s.chat ? { hello: say(s.chat.hello), talks: s.chat.talks.map((t) => ({ q: say(t.q), a: say(t.a), keys: t.keys, ...(t.to && t.toText ? { href: url(t.to), toText: say(t.toText) } : {}) })) } : null,
  };
}
/** 見本の記事 1 本（お客さまのサイトの記事のページと同じ作り方。app/hp/[slug]/post/[postId]/page.tsx）。無い記事は null */
export function samplePost(s: SampleSite, o: { id: string; base: string }): (PostView & { description: string }) | null {
  const all = posts(s), post = all.find((x) => x.id === o.id);
  if (!post) return null;
  const html = sampleHtml(s), aff = readAffiliate(sampleSettings(s)), ads = markdownAds(aff, { live: true });
  const body = quiet(renderMarkdown(post.content, ads)), rest = all.filter((x) => x.id !== post.id);
  return {
    look: publicLook(html), siteName: s.name, home: o.base, menu: siteMenu(html, o.base), base: o.base, post, body, hasAds: ads.used(),
    foot: aff?.items.length ? footText(aff, s.name) : '', author: aff && (aff.author.name || aff.author.text) ? aff.author : null,
    bar: s.booking ? toReserve(siteBar(html, o.base), o.base) : siteBar(html, o.base),
    popular: aff ? [...rest].sort((x, y) => y.views - x.views).slice(0, 5) : [], others: rest.slice(0, 5), description: plainExcerpt(post.content, 120),
  };
}
/** ブラウザのタブに出す小さなアイコン（お客さまのサイトと同じく、店名の最初の文字を、サイトの色の上に） */
export function sampleIcon(s: SampleSite): string {
  const d = (s.settings as { design?: { accent?: string; onAccent?: string } }).design ?? {};
  return `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" rx="12" fill="${d.accent ?? '#1f2937'}"/><text x="32" y="44" font-size="34" text-anchor="middle" fill="${d.onAccent ?? '#fff'}" font-family="serif">${siteInitial(s.name)}</text></svg>`)}`;
}
