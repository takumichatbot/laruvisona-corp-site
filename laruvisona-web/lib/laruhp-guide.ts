/*
  LARU HP の作成ガイド（laruhp.com/articles）に、LARU SEO の記事を混ぜて出す。2027-01-03（larubot の「Web の返事 27」）
  記事を書くのは larubot の側（はじめは週 3 本）。ここは、公開の口（Content API）を読んで出すだけで、書きかえない。
  ・いまの 25 本（app/laruHP/articles/articles-data.ts）は、そのまま。同じ slug が来たら、25 本の方を出す
  ・5 分ごとに読み直す。読めないあいだは、前に読めた分を出しつづける（1 日まで）。1 度も読めていなければ、25 本だけ
  ・正規の住所は、口の canonical_url をそのまま。検索に出すのは、indexable と is_primary_target が両方 true で、住所がここのときだけ
  ・使う所：proxy.ts（301・404・410・503 とサイトマップ）・一覧（app/laruHP/articles）・記事（app/laruHP/guide/article）。控えは、proxy とページで別々に持つ（組み立てで、別の入れ物になるため）
*/
import { LARUHP_ARTICLE_SLUGS } from './laruhp-public';
import { LARUHP_ORIGIN } from './laruhp-host';
import { getContent, listContent, resolveMoved, type ArticleResult, type ContentArticle, type ContentItem } from './hp-seo-content';
import { isValidSlug } from './laruseo-articles';

/** 作成ガイドのための公開 ID（だれでも読める口の番号。秘密の値ではない）。手元の確かめだけ、環境の変数で替えられる */
export const GUIDE_ID = process.env.LARUHP_GUIDE_PUBLIC_ID || '75d6c34c-e84b-492c-bd7f-b75117b53f76';
/** 記事の札。larubot と決めた：ぜんぶ、これでそろえる */
export const GUIDE_CATEGORY = 'HP作成ガイド';
const OWN = new Set<string>(LARUHP_ARTICLE_SLUGS);
export const guideUrl = (slug: string): string => `${LARUHP_ORIGIN}/articles/${slug}`;
const here = (x: Pick<ContentItem, 'slug' | 'canonicalUrl'>): boolean => x.canonicalUrl === guideUrl(x.slug);

/* ── 控え：5 分は手元のもの。過ぎたら読み直し、1.5 秒で来なければ前のものを返す（読み直しは、うしろで続く）。届かないときは、前のものを 1 日まで ── */
const FRESH = 5 * 60_000, KEEP = 24 * 60 * 60_000, AGAIN = 60_000, MAX = 300;
type Clock = { now: () => number; wait: (ms: number) => Promise<void> };
const CLOCK: Clock = { now: () => Date.now(), wait: (ms) => new Promise((r) => { const t = setTimeout(r, ms); if (typeof t === 'object' && 'unref' in t) t.unref(); }) };
/** read：読めなかったときは null。返すものも、読めず・控えも無いときは null */
export function keeper<T>(read: (key: string) => Promise<T | null>, clock: Clock = CLOCK): (key?: string) => Promise<T | null> {
  const kept = new Map<string, { at: number; value: T }>(), missed = new Map<string, number>(), busy = new Map<string, Promise<T | null>>();
  const put = <V>(m: Map<string, V>, k: string, v: V) => { m.delete(k); if (m.size >= MAX) m.delete(m.keys().next().value as string); m.set(k, v); };
  const load = (key: string): Promise<T | null> => {
    const going = busy.get(key); if (going) return going;
    const job = read(key).catch(() => null).then((value) => {
      if (value === null) put(missed, key, clock.now()); else { put(kept, key, { at: clock.now(), value }); missed.delete(key); }
      busy.delete(key); return value;
    });
    busy.set(key, job); return job;
  };
  return async (key = '') => {
    const hit = kept.get(key), age = hit ? clock.now() - hit.at : Infinity;
    if (hit && age < FRESH) return hit.value;
    // 届かなかったばかりなら、1 分はたずね直さない（larubot が止まっているあいだ、開く人を待たせない）
    const resting = clock.now() - (missed.get(key) ?? -Infinity) < AGAIN, old = hit && age < KEEP ? hit.value : null;
    if (resting) return old;
    return (await Promise.race([load(key), clock.wait(old ? 1500 : 4000).then(() => null)])) ?? old;
  };
}

/** 公開中の記事の全部（新しい順）。読めなければ null */
const readList = async (): Promise<ContentItem[] | null> => {
  const out: ContentItem[] = [];
  for (let page = 1; page <= 20; page++) {
    const r = await listContent(GUIDE_ID, { page, limit: 100 });
    if (!r.ok) return r.reason === 'not_found' && page === 1 ? [] : null;
    for (const x of r.items) if (here(x) && !OWN.has(x.slug) && !out.some((y) => y.slug === x.slug)) out.push(x);
    if (!r.hasNext) break;
  }
  return out;
};
const list = keeper(readList);
export const guideItems = async (): Promise<ContentItem[]> => (await list()) ?? [];

type Answer = Exclude<ArticleResult, { kind: 'unavailable' }>;
/** 記事 1 本。名前が変わっていれば、最後の行き先まで辿ってから返す。読めなければ null */
const readOne = async (slug: string): Promise<Answer | null> => {
  const r = await getContent(GUIDE_ID, slug);
  if (r.kind === 'unavailable') return null;
  if (r.kind !== 'moved') return r;
  const last = OWN.has(r.slug) ? r.slug : await resolveMoved(GUIDE_ID, slug);
  return last ? { kind: 'moved', slug: last } : { kind: 'not_found' };
};
const one = keeper(readOne);
export const guideArticle = (slug: string): Promise<Answer | null> => (isValidSlug(slug) && !OWN.has(slug) ? one(slug) : Promise.resolve({ kind: 'not_found' }));

/** /articles/<slug> のうち、25 本ではないもの（口にたずねる slug）。ほかの住所は null */
export function guideSlug(pathname: string): string | null {
  const m = /^\/articles\/([^/]+)$/.exec(pathname);
  return m && isValidSlug(m[1]) && !OWN.has(m[1]) ? m[1] : null;
}

/** サイトマップに足す分（正規の住所がここのものだけ） */
export const guideSitemap = async (): Promise<Array<{ loc: string; lastmod: string }>> =>
  (await guideItems()).map((x) => ({ loc: x.canonicalUrl!, lastmod: (x.updatedAt ?? x.publishedAt ?? '').replace(/\.\d+Z$/, 'Z') }));

/** 検索に出すか（お客さまの HP と同じ決まり） */
export const guideIndex = (a: Pick<ContentArticle, 'slug' | 'canonicalUrl' | 'indexable' | 'isPrimaryTarget'>): boolean => a.indexable && a.isPrimaryTarget && here(a);

/** 一覧に出す形（こちらで書いた 25 本と、同じ欄）。readingTime：本文は一覧の口に入っていないので 0（出さない） */
export type GuideCard = { slug: string; title: string; description: string; category: string; publishedAt: string; updatedAt: string; readingTime: number; tags: readonly string[] };
/** 25 本と、LARU SEO の記事を、新しい順に混ぜる（同じ日なら、25 本の順のまま）。同じ slug は、25 本の方だけ */
export function mixGuides(own: readonly GuideCard[], items: readonly ContentItem[]): GuideCard[] {
  const mine = new Set(own.map((a) => a.slug));
  const added = items.filter((x) => !mine.has(x.slug) && (x.publishedAt ?? x.updatedAt)).map((x): GuideCard => ({
    slug: x.slug, title: x.title, description: x.metaDescription, category: GUIDE_CATEGORY, publishedAt: (x.publishedAt ?? x.updatedAt)!, updatedAt: (x.updatedAt ?? x.publishedAt)!, readingTime: 0, tags: [],
  }));
  return [...own, ...added].map((a, i) => ({ a, i, t: Date.parse(a.publishedAt) })).sort((x, y) => y.t - x.t || x.i - y.i).map((x) => x.a);
}

/* ── 本文を出す前の手当て（文は変えない） ── */
/**
 * ・絵は出さない：こちらの 25 本も字と表だけ。larubot の絵には、話に合わない字が入っている（1 本目は「日本のビジネスブログ」「専門家の確認」）。字の無い絵になったら、はじめの 2 行を外す
 * ・箇条書きの中の、項目（li）に入っていない文は、項目にする：札の形が崩れて、字がはみ出すため
 * ・「会社名｜株式会社〇〇」のような、見出しの列だけの表に印を付ける：スマホで、横に動かさずに読めるように（guide-body.css）
 */
export function tidyGuideHtml(html: string): string {
  return html
    .replace(/<(p|figure)\b[^>]*>\s*(?:<a\b[^>]*>\s*)?<img\b[^>]*>\s*(?:<\/a>\s*)?(?:<figcaption\b[^>]*>(?:(?!<\/figcaption>)[\s\S])*<\/figcaption>\s*)?<\/\1>\s*/g, '')
    .replace(/<img\b[^>]*>/g, '')
    .replace(/<table class="laru-table">((?:(?!<\/table>)[\s\S])*)<\/table>/g, (m, inner: string) => (inner.includes('<thead') ? m : m.replace('class="laru-table"', 'class="laru-table guide-pairs"')))
    .replace(/<(ul|ol)\b([^>]*)>((?:(?!<(?:ul|ol)\b)[\s\S])*?)<\/\1>/g, (_m, tag: string, attrs: string, inner: string) =>
      `<${tag}${attrs}>${inner.split(/(<li\b[\s\S]*?<\/li>)/).map((part) => (/^<li\b/.test(part) || !part.trim() ? part : `<li>${part.trim()}</li>`)).join('')}</${tag}>`);
}

/** 「2027年1月2日」。口の日時は世界の標準時なので、日本の日付に直す（夜に出した記事が、前の日にならないように） */
export const guideDate = (iso: string): string => new Intl.DateTimeFormat('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric' }).format(new Date(iso));

const TRADES: ReadonlyArray<readonly [id: string, words: RegExp]> = [
  ['restaurant', /飲食店|カフェ|レストラン|居酒屋/], ['beauty', /美容室|美容院|サロン/], ['clinic', /整体|整骨院|治療院|(?:^|[^科])クリニック/m], ['legal', /士業|弁護士|行政書士|司法書士|社労士/],
  ['construction', /建設|建築|工務店|リフォーム/], ['realestate', /不動産/], ['retail', /小売|雑貨|ネットショップ/], ['fitness', /フィットネス|ジム|ヨガ/], ['hotel', /ホテル|旅館|民宿/],
  ['education', /教室|スクール|学習塾|習い事/], ['wedding', /ウェディング|結婚式/], ['pet', /ペット|トリミング/], ['dental', /歯科|歯医者/], ['photo', /写真館|フォトスタジオ/], ['accounting', /税理士|会計士/],
];
/** 見出しに業種の名前が出ていれば、その業種の作り方のページへつなぐ（25 本の「この業種の作り方も見る」と同じ所に出す） */
export const tradesIn = (title: string, html: string): string[] => {
  const heads = [title, ...[...html.matchAll(/<h[23]\b[^>]*>([\s\S]*?)<\/h[23]>/g)].map((m) => m[1].replace(/<[^>]+>/g, ''))].join('\n');
  return TRADES.filter(([, words]) => words.test(heads)).map(([id]) => id).slice(0, 5);
};

/** 読むのにかかる分（1 分に 500 字）。表や箇条書きも、字として数える */
export const readingMinutes = (html: string): number => Math.max(1, Math.round(Array.from(html.replace(/<[^>]+>/g, '').replace(/\s+/g, '')).length / 500));

/** 25 本と同じ言い方で、関係の深いものを選ぶ：探している言葉（題）と、25 本の題・札に、同じ言葉があるもの。足りなければ、はじめに読む 3 本で埋める */
export function nearGuides<T extends { slug: string; title: string; tags: readonly string[]; category: string }>(title: string, all: readonly T[], count = 3): T[] {
  const words = [...new Set(title.split(/[\s｜|・、。！？「」『』【】（）()\/]+|(?:の|と|を|に|で|は|が|へ|から|まで|する|した|ための)/).filter((w) => Array.from(w).length >= 2 && !/^(?:ホームページ|ページ|HP|記載例|具体例|手順|作成手順|方法|解説)$/.test(w)))];
  const score = (a: T) => words.reduce((n, w) => n + (a.title.includes(w) ? 2 : 0) + (a.tags.some((t) => t.includes(w)) ? 1 : 0), 0);
  const first = ['hp-bunshou-kakenai', 'hp-sakusei-cost', 'hp-jibun-ka-irai-ka'];
  const ranked = all.map((a, i) => ({ a, i, n: score(a) })).filter((x) => x.n > 0).sort((x, y) => y.n - x.n || x.i - y.i).map((x) => x.a);
  return [...ranked, ...all.filter((a) => first.includes(a.slug))].filter((a, i, l) => l.findIndex((b) => b.slug === a.slug) === i).slice(0, count);
}
