/*
  アフィリエイト：自動で投稿。2026-12-28（オーナーの頼み「下書きまでじゃなくて、投稿までもできるモード」）
  話をためておくと（ストック）、決めた曜日の時刻に、AI が 1 つずつ記事にする。話していないことは書かない（write.ts の決まりのまま）。
  ・tap  … 決めた時刻に記事を作り、下書きに入れて知らせる。公開は、読んでからひと押し
  ・auto … 前の日に記事を作って知らせ、決めた時刻に公開する。それまでは、直す・やめるができる。読んで確かめたほうがよい記事は、公開せずに下書きで止める
  置き場所は sites.data.autoPost（公開ページも、公開の版も読まない所）。書くのは auto-store.ts だけ。ここは、計算と文だけ（画面からも使う）
*/
import type { Story } from './write';

export const AUTO_KEY = 'autoPost';
export type AutoMode = 'off' | 'tap' | 'auto';
/** ためた話。admin：管理者が入れた話か（公開まで任せるとき、管理者でない人の話は、管理者が読むまで公開しない）。short：この話だけでは記事にならなかった */
export type StockItem = { id: string; story: Story; items: string[]; photo: string; at: string; by: string; admin: boolean; short?: true };
/** draft：下書きに入れた・set：公開の時刻を入れた・held：確かめてほしくて止めた・empty：話が無かった・failed：作れなかった・off：公開していないなどで休んだ */
export type MadeState = 'draft' | 'set' | 'held' | 'empty' | 'failed' | 'off';
export type AutoMade = { slot: string; topic: string; post: string; state: MadeState; why: WhyKey | '' };
export type AutoPost = {
  mode: AutoMode; /** 0＝日曜 */ days: number[]; /** 日本時間の時 */ hour: number;
  /** 決めた人・決めた時刻（これより前の回は、作らない） */ by: string; since: string;
  stock: StockItem[]; made: AutoMade[];
  /** 作っている途中の回。post：先に決めておく記事の番号（同じ回で 2 本作らない） */ busy: { slot: string; at: string; tries: number; post: string } | null;
  /** 話が無かった回が、続いた数（知らせるのは 2 回まで） */ empty: number;
};
export const MAX_STOCK = 60;
const MADE_KEEP = 20, HOUR = 3_600_000, JST = 9 * HOUR;
/** 公開まで任せるとき：何時間前に作るか・少なくとも何時間前か。ひと押しのとき：おくれてもよい時間 */
export const AUTO_LEAD = 24 * HOUR, AUTO_LEAST = 2 * HOUR, TAP_GRACE = 6 * HOUR;
export const DAY_NAMES = ['日', '月', '火', '水', '木', '金', '土'] as const;
export const NO_AUTO: AutoPost = { mode: 'off', days: [3, 6], hour: 19, by: '', since: '', stock: [], made: [], busy: null, empty: 0 };

type Obj = Record<string, unknown>;
const obj = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
const str = (v: unknown, max: number): string => (typeof v === 'string' ? v.slice(0, max) : '');
const ID = /^[a-z0-9]{6,16}$/, STATES: readonly MadeState[] = ['draft', 'set', 'held', 'empty', 'failed', 'off'];
/** sites.data から読む。形のこわれた分は、無かったことにする */
export function readAuto(data: unknown): AutoPost {
  const a = obj(obj(data)[AUTO_KEY]), b = obj(a.busy), days = Array.isArray(a.days) ? [...new Set(a.days.filter((d): d is number => Number.isInteger(d) && (d as number) >= 0 && (d as number) <= 6))].sort() : null;
  return {
    mode: a.mode === 'tap' || a.mode === 'auto' ? a.mode : 'off', days: days ?? NO_AUTO.days, hour: Number.isInteger(a.hour) && (a.hour as number) >= 0 && (a.hour as number) <= 23 ? a.hour as number : NO_AUTO.hour, by: str(a.by, 80), since: str(a.since, 40),
    stock: (Array.isArray(a.stock) ? a.stock : []).map(obj).filter((x) => typeof x.id === 'string' && ID.test(x.id) && x.story).slice(0, MAX_STOCK).map((x): StockItem => ({
      id: x.id as string, story: obj(x.story) as Story, items: Array.isArray(x.items) ? x.items.filter((i): i is string => typeof i === 'string').slice(0, 20) : [], photo: str(x.photo, 2048), at: str(x.at, 40), by: str(x.by, 80), admin: x.admin === true, ...(x.short === true ? { short: true as const } : {}),
    })),
    made: (Array.isArray(a.made) ? a.made : []).map(obj).filter((x) => typeof x.slot === 'string' && STATES.includes(x.state as MadeState)).slice(0, MADE_KEEP).map((x): AutoMade => ({ slot: x.slot as string, topic: str(x.topic, 80), post: str(x.post, 40), state: x.state as MadeState, why: Object.hasOwn(WHY, String(x.why)) ? x.why as WhyKey : '' })),
    busy: typeof b.slot === 'string' && b.slot ? { slot: b.slot, at: str(b.at, 40), tries: Number.isInteger(b.tries) ? b.tries as number : 0, post: str(b.post, 40) } : null,
    empty: Number.isInteger(a.empty) ? a.empty as number : 0,
  };
}
/** 新しい順に、20 回分だけ残す（同じ回の控えは、置き換える） */
export const withMade = (list: AutoMade[], m: AutoMade): AutoMade[] => [m, ...list.filter((x) => x.slot !== m.slot)].slice(0, MADE_KEEP);
export const newStockId = (): string => Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');

/* ── いつ ── */
/** from からあと（ちょうども含む）で、いちばん近い回 */
export function slotAfter(a: Pick<AutoPost, 'days' | 'hour'>, from: Date): Date | null {
  const j = new Date(from.getTime() + JST);
  for (let i = 0; i <= 7; i++) {
    const t = Date.UTC(j.getUTCFullYear(), j.getUTCMonth(), j.getUTCDate() + i, a.hour) - JST;
    if (t >= from.getTime() && a.days.includes(new Date(t + JST).getUTCDay())) return new Date(t);
  }
  return null;
}
const had = (a: AutoPost, slot: Date) => a.made.some((m) => m.slot === slot.toISOString());
/** いま記事を作る回。無ければ null */
export function dueSlot(a: AutoPost, now: Date): Date | null {
  if (a.mode === 'off') return null;
  const auto = a.mode === 'auto', slot = slotAfter(a, new Date(now.getTime() + (auto ? AUTO_LEAST : -TAP_GRACE)));
  if (!slot || had(a, slot) || slot.toISOString() < a.since) return null;
  return slot.getTime() - now.getTime() <= (auto ? AUTO_LEAD : 0) ? slot : null;
}
/** 次に記事になる回（画面に出す）。もう作ってある回は、飛ばす */
export function nextSlot(a: AutoPost, now: Date): Date | null {
  if (a.mode === 'off') return null;
  let from = new Date(now.getTime() + (a.mode === 'auto' ? AUTO_LEAST : 0));
  for (let i = 0; i < 8; i++) { const s = slotAfter(a, from); if (!s) return null; if (!had(a, s)) return s; from = new Date(s.getTime() + HOUR); }
  return null;
}
/** 「1/3（土）19:00」 */
export function slotText(at: Date | string): string { const j = new Date((typeof at === 'string' ? Date.parse(at) : at.getTime()) + JST); return `${j.getUTCMonth() + 1}/${j.getUTCDate()}（${DAY_NAMES[j.getUTCDay()]}）${j.getUTCHours()}:${String(j.getUTCMinutes()).padStart(2, '0')}`; }
/** 「きょう 19:00」「あす 19:00」。それより先は日付 */
export function soonText(at: Date | string, now: Date): string {
  const t = typeof at === 'string' ? Date.parse(at) : at.getTime(), d = Math.floor((t + JST) / (24 * HOUR)) - Math.floor((now.getTime() + JST) / (24 * HOUR)), time = slotText(new Date(t)).split('）')[1];
  return d === 0 ? `きょう ${time}` : d === 1 ? `あす ${time}` : slotText(new Date(t));
}
/** 「水・土の 19:00」 */
export const whenText = (a: Pick<AutoPost, 'days' | 'hour'>): string => `${a.days.length === 7 ? '毎日' : `${a.days.map((d) => DAY_NAMES[d]).join('・')}の`} ${a.hour}:00`;

/* ── 確かめてほしいとき ── */
export type WhyKey = 'closed' | 'member' | 'care' | 'same' | 'dropped' | 'short' | 'limit' | 'ai' | 'story' | 'stop';
export const WHY: Record<WhyKey, string> = {
  closed: 'サイトが公開されていません',
  member: '管理者でない方の話なので、管理者が読んでから公開します',
  care: '言い切りの言葉が入っています。読んで、直してから公開してください',
  same: '同じ題の記事が、もうあります',
  dropped: '話に出ていない文を、いくつか外しました。つながりを確かめてください',
  short: '短い記事になりました。話を足すか、このまま公開するかを選んでください',
  limit: '今月の AI は、上限に達しました。来月 1 日に、また動きます',
  ai: 'AI が答えませんでした。話は、ストックに残してあります',
  story: 'この話だけでは、記事になりませんでした。話を足してください',
  stop: '公開をやめて、下書きに戻しました',
};
/** 公開まで任せるときに、止めて確かめてもらう理由。'' なら、そのまま公開してよい */
/**
 * 話の長さ。短い話は、短い記事になる（話していないことは書かないため）。300 字に届かない記事は、任せていても公開しない（holdReason の short）。
 * ためるときに、先に知らせる
 */
export const STORY_GOOD = 150;
export const storyChars = (s: Story): number => (['topic', 'used', 'good', 'bad', 'who', 'more'] as const).reduce((n, k) => n + (s[k] ?? '').replace(/\s/g, '').length, 0);
export const thinStory = (s: Story): boolean => storyChars(s) < STORY_GOOD;
export const THIN_SAY = '短めの話です。どんなときに使うか・困った所・前に使っていた物との違いを足すと、読みごたえのある記事になります。';
export function holdReason(w: { title: string; chars: number; dropped: number; care: boolean }, o: { titles: string[]; admin: boolean; live: boolean }): WhyKey | '' {
  const plain = (t: string) => t.normalize('NFKC').replace(/[\s、。「」『』!?！？・]/g, '');
  return !o.live ? 'closed' : !o.admin ? 'member' : w.care ? 'care' : o.titles.some((t) => plain(t) === plain(w.title)) ? 'same' : w.dropped > 3 ? 'dropped' : w.chars < 300 ? 'short' : '';
}

/* ── 言葉（Web・アプリ・知らせで同じ） ── */
export const MODES: ReadonlyArray<{ id: AutoMode; name: string; say: string }> = [
  { id: 'off', name: '自動では、作らない', say: '記事にするのは、自分で押したときだけです。' },
  { id: 'tap', name: '記事を作って、知らせる', say: '決めた時刻に AI が 1 本作り、下書きに入れて知らせます。読んで、よければ公開を押します。' },
  { id: 'auto', name: '公開まで、おまかせ', say: '前の日に AI が 1 本作って知らせ、決めた時刻に公開します。それまでは、直すのも、やめるのもできます。' },
];
/** 公開していないサイトで「公開まで、おまかせ」を選んだとき */
export const NOT_YET = '「公開まで、おまかせ」は、サイトを公開すると選べます。それまでは「記事を作って、知らせる」が使えます。';
export const AUTO_LEADS = '話をためておくと、決めた曜日に、AI が 1 つずつ記事にします。話していないことは、書きません。';
export type Note = { title: string; body: string };
/** 端末とメールへの知らせ。left：残りの話の数 */
export function autoNote(o: { state: MadeState; why: WhyKey | ''; title: string; slot: Date; next: Date | null; left: number; site: string }, now: Date): Note | null {
  const last = o.left === 0 && (o.state === 'draft' || o.state === 'set' || o.state === 'held') ? '\n話のストックは、これで最後です。' : '', name = `『${o.title}』`;
  switch (o.state) {
    case 'draft': return { title: '記事ができました', body: `${name}。読んで、よければ公開を押してください。${last}` };
    case 'set': return { title: `${soonText(o.slot, now)} に公開します`, body: `${name}。それまでは、直すのも、やめるのもできます。${last}` };
    case 'held': return { title: '読んで確かめてほしい記事があります', body: `${name}を、公開せずに下書きで止めました。${o.why ? `${WHY[o.why]}。` : ''}${last}` };
    case 'empty': return { title: '話のストックが、ありません', body: `「${o.site}」の記事にする話を、1 つ入れてください。${o.next ? `次は、${slotText(o.next)} です。` : ''}` };
    case 'failed': return { title: '記事を作れませんでした', body: `${o.why ? `${WHY[o.why]}。` : ''}` };
    case 'off': return o.why === 'closed' ? { title: '自動で投稿を、休んでいます', body: `「${o.site}」が公開されていないためです。公開すると、また動きます。話は、ストックに残してあります。` } : null;
    default: return null;
  }
}

/** 画面に渡す形 */
export type AutoView = {
  mode: AutoMode; days: number[]; hour: number;
  /** 「公開まで、おまかせ」を選べるか（サイトを公開している） */ full: boolean;
  stock: StockItem[]; next: string | null;
  /** 公開を待っている記事 */ wait: { post: string; title: string; at: string } | null;
  made: Array<{ slot: string; topic: string; post: string; title: string; state: MadeState | 'live' | 'gone'; why: string }>;
};
export const MADE_NAME: Record<AutoView['made'][number]['state'], string> = { live: '公開中', set: '公開を待っています', draft: '下書き', held: '確かめてください', empty: '話がありませんでした', failed: '作れませんでした', off: 'お休み', gone: '消した記事' };
/** 控えと、いまの記事から、画面に出す形を作る（公開した・消した・自分で直した、を合わせる） */
export function autoView(a: AutoPost, posts: Array<{ id: string; title: string; published: boolean | null; scheduled_at?: string | null }>, o: { published: boolean; now: Date }): AutoView {
  const of = new Map(posts.map((p) => [p.id, p])), next = nextSlot(a, o.now);
  const wait = posts.filter((p) => !p.published && p.scheduled_at && a.made.some((m) => m.post === p.id && m.state === 'set')).sort((x, y) => x.scheduled_at!.localeCompare(y.scheduled_at!))[0];
  return {
    mode: a.mode, days: a.days, hour: a.hour, full: o.published, stock: a.stock, next: next?.toISOString() ?? null, wait: wait ? { post: wait.id, title: wait.title, at: wait.scheduled_at! } : null,
    made: a.made.filter((m) => m.state !== 'off' || m.why).map((m) => {
      const p = m.post ? of.get(m.post) : undefined, state = !m.post ? m.state : !p ? 'gone' as const : p.published ? 'live' as const : p.scheduled_at ? 'set' as const : m.state === 'set' ? 'draft' as const : m.state;
      return { slot: m.slot, topic: m.topic, post: p ? m.post : '', title: p?.title ?? '', state, why: m.why && (state === m.state) ? WHY[m.why] : '' };
    }),
  };
}
