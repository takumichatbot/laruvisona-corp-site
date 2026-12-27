/*
  アフィリエイトの控え（sites.settings_json.affiliate）。2026-12-28
  ・商品（広告のリンク）は、サイトごとに 1 か所。記事や節には番号だけを書くので、ここを 1 回直すと、使っている所が全部替わる
  ・書くのはサーバーだけ（lib/laru-entitlement.ts の SERVER_OWNED_SETTING_KEYS）。制作スタジオの保存では替わらない・「未公開の変更」にも数えない
  ・読むたびに形を確かめ直す：広告の会社の住所でないリンクや画像は、出さない
  ・制作スタジオのプレビュー（ブラウザの中）でも読むので、サーバーだけの部品は使わない
*/
import { aspById, aspOfUrl, destOf, goLabel, httpsUrl, isAspId, type AspId } from './asp';
import type { ParsedAd, ShopLink } from './parse';

type Obj = Record<string, unknown>;
export type CheckState = 'ok' | 'gone' | 'unknown';
export type AdItem = { id: string; name: string; note: string; photo: string; shops: ShopLink[]; at: string; up?: string; check?: { at: string; state: CheckState } };
export type AdTable = { id: string; title: string; cols: string[]; rows: Array<{ item: string; name: string; cells: string[] }>; at: string };
export type Affiliate = {
  since: string;
  /** 何について書くサイトか・だれに向けて・サイトの紹介（広告の会社の登録で聞かれる） */
  theme: string; reader: string; about: string;
  author: { name: string; text: string; photo: string };
  /** 登録した広告の会社（登録した日） */
  asp: Partial<Record<AspId, string>>;
  /** 登録は 1 つでよい、として次へ進んだ */
  aspNext: boolean;
  items: AdItem[]; tables: AdTable[];
  /** 使っている AI から下書きを受け取る鍵（そのままは持たない。照らし合わせの印だけ） */
  inbox: { hash: string; at: string } | null;
  /** 受け取った下書きが、どこから来たか（記事の番号 → 名前） */
  from: Record<string, { by: string; at: string }>;
  /** 前のブログの URL → 移した記事の番号（前の URL を開いた人を、新しい記事へ送る） */
  moved: Record<string, string>;
  /** WordPress から移している様子 */
  wp: WpState | null;
};
export type WpState = { url: string; total: number; done: number; failed: number; at: string; state: 'run' | 'done' | 'stop'; note: string };
/** 動いているはずなのに、10 分たっても進んでいない（サーバーが入れ替わった）：止まったものとして扱う */
export const wpStuck = (s: WpState | null, now: Date): boolean => s?.state === 'run' && now.getTime() - Date.parse(s.at) > 10 * 60_000;
export const AFF_KEY = 'affiliate';
export const MAX = { items: 500, shops: 4, tables: 50, cols: 4, rows: 10, name: 80, note: 200, label: 60, theme: 80, about: 300, author: 300 } as const;

const objOf = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
export const line = (v: unknown, max: number): string => (typeof v === 'string' ? Array.from(v.replace(/[\u0000-\u001f\u007f\u2028-\u202e]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, max).join('') : '');
export const lines = (v: unknown, max: number): string => (typeof v === 'string' ? Array.from(v.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028-\u202e]/g, ' ').replace(/\n{3,}/g, '\n\n').trim()).slice(0, max).join('') : '');
const when = (v: unknown): string => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v.slice(0, 30) : '');
const ID = /^[a-z0-9]{6,12}$/;
export const isAffId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);
export const newAffId = (taken: ReadonlySet<string> = new Set()): string => {
  for (;;) { const id = Array.from(crypto.getRandomValues(new Uint8Array(8)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join(''); if (!taken.has(id)) return id; }
};
/** 写真：自分のサイトの写真（https）か、このサイトの中の写真 */
const photoOf = (v: unknown): string => {
  const s = typeof v === 'string' ? v.trim() : '';
  return /^\/(?!\/)[^\s"'<>\\]{1,500}$/.test(s) ? s : httpsUrl(s, 2000)?.toString() ?? '';
};

/** 保存してある・貼られたリンク 1 つ。広告の会社の住所でなければ null */
export function readShop(v: unknown): ShopLink | null {
  const o = objOf(v), u = httpsUrl(o.url), a = u ? aspOfUrl(u) : null;
  const id = a?.id ?? (o.asp === 'other' ? 'other' as const : null);
  if (!u || !id) return null;
  const asp = aspById(id), pixel = httpsUrl(o.pixel), b = objOf(o.banner), src = httpsUrl(b.src);
  const dest = httpsUrl(o.dest)?.toString() ?? destOf(u);
  const size = (n: unknown) => (typeof n === 'number' && n > 0 && n <= 2000 ? Math.round(n) : 0);
  return {
    asp: id, url: u.toString(), label: line(o.label, MAX.label * 2) || goLabel(id, dest), ...(o.keep === true ? { keep: true } : {}),
    ...(pixel && asp.image.test(pixel.hostname) ? { pixel: pixel.toString() } : {}), ...(dest ? { dest } : {}),
    ...(src && asp.image.test(src.hostname) ? { banner: { src: src.toString(), w: size(b.w), h: size(b.h) } } : {}),
  };
}
function readItem(v: unknown): AdItem | null {
  const o = objOf(v), shops = (Array.isArray(o.shops) ? o.shops : []).map(readShop).filter((x): x is ShopLink => !!x).slice(0, MAX.shops);
  const name = line(o.name, MAX.name);
  if (!isAffId(o.id) || !name || !shops.length) return null;
  const c = objOf(o.check), state = c.state === 'ok' || c.state === 'gone' || c.state === 'unknown' ? c.state : null;
  return { id: o.id, name, note: lines(o.note, MAX.note), photo: photoOf(o.photo), shops, at: when(o.at), ...(when(o.up) ? { up: when(o.up) } : {}), ...(state ? { check: { at: when(c.at), state } } : {}) };
}
function readTable(v: unknown): AdTable | null {
  const o = objOf(v), cols = (Array.isArray(o.cols) ? o.cols : []).map((x) => line(x, 30)).filter(Boolean).slice(0, MAX.cols);
  if (!isAffId(o.id) || !cols.length) return null;
  const rows = (Array.isArray(o.rows) ? o.rows : []).map(objOf).map((r) => ({ item: isAffId(r.item) ? r.item : '', name: line(r.name, MAX.name), cells: cols.map((_, i) => line((Array.isArray(r.cells) ? r.cells : [])[i], 80)) }))
    .filter((r) => r.name || r.item).slice(0, MAX.rows);
  return { id: o.id, title: line(o.title, MAX.name), cols, rows, at: when(o.at) };
}
const map = <T>(v: unknown, key: RegExp, one: (x: unknown) => T | null, max: number): Record<string, T> => {
  const out: Record<string, T> = Object.create(null);
  for (const [k, x] of Object.entries(objOf(v)).slice(0, max)) { const y = key.test(k) ? one(x) : null; if (y !== null) out[k] = y; }
  return { ...out };
};
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** このサイトの控え。アフィリエイトを始めていなければ null */
export function readAffiliate(settings: unknown): Affiliate | null {
  const raw = objOf(settings)[AFF_KEY];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const o = raw as Obj, a = objOf(o.author), inbox = objOf(o.inbox), seen = new Set<string>();
  const once = <T extends { id: string }>(x: T | null): x is T => !!x && !seen.has(x.id) && !!seen.add(x.id);
  return {
    since: when(o.since), theme: line(o.theme, MAX.theme), reader: line(o.reader, MAX.theme), about: lines(o.about, MAX.about),
    author: { name: line(a.name, 40), text: lines(a.text, MAX.author), photo: photoOf(a.photo) },
    asp: Object.fromEntries(Object.entries(objOf(o.asp)).filter(([k, v]) => isAspId(k) && when(v))) as Affiliate['asp'],
    aspNext: o.aspNext === true,
    items: (Array.isArray(o.items) ? o.items : []).map(readItem).filter(once).slice(0, MAX.items),
    tables: (Array.isArray(o.tables) ? o.tables : []).map(readTable).filter(once).slice(0, MAX.tables),
    inbox: typeof inbox.hash === 'string' && /^[0-9a-f]{64}$/.test(inbox.hash) ? { hash: inbox.hash, at: when(inbox.at) } : null,
    from: map(o.from, UUID, (x) => { const y = objOf(x), by = line(y.by, 40); return by ? { by, at: when(y.at) } : null; }, 2000),
    wp: readWp(o.wp),
    moved: map(o.moved, /^\/[^\s"'<>\\]{0,300}$/, (x) => (typeof x === 'string' && UUID.test(x) ? x : null), 3000),
  };
}
function readWp(v: unknown): WpState | null {
  const o = objOf(v), url = httpsUrl(o.url)?.toString() ?? '', n = (x: unknown) => (typeof x === 'number' && x >= 0 && x < 1e6 ? Math.floor(x) : 0);
  return url && when(o.at) ? { url, total: n(o.total), done: n(o.done), failed: n(o.failed), at: when(o.at), state: o.state === 'run' || o.state === 'done' ? o.state : 'stop', note: line(o.note, 200) } : null;
}
export const newAffiliate = (now: Date): Affiliate => ({
  since: now.toISOString(), theme: '', reader: '', about: '', author: { name: '', text: '', photo: '' }, asp: {}, aspNext: false, items: [], tables: [], inbox: null, from: {}, moved: {}, wp: null,
});

/* ── 直す（読んだ控えから、次の控えを作る。書くのは lib/affiliate/store.ts） ── */
export class AffError extends Error { field: string; constructor(message: string, field = '') { super(message); this.name = 'AffError'; this.field = field; } }
const ids = (a: Affiliate) => new Set([...a.items.map((x) => x.id), ...a.tables.map((x) => x.id)]);

/** 貼られたリンクを足す。into：いまある商品に、別のお店として足す。同じ URL がもうあれば、足さずにその商品を返す */
export function addAds(a: Affiliate, ads: ParsedAd[], now: Date, o: { into?: string; name?: string; note?: string; photo?: string } = {}): { next: Affiliate; made: string[]; same: string[] } {
  const items = a.items.map((x) => ({ ...x, shops: [...x.shops] })), taken = ids(a), made: string[] = [], same: string[] = [];
  if (o.into) {
    const it = items.find((x) => x.id === o.into);
    if (!it) throw new AffError('この商品は、見つかりませんでした（消されています）。');
    for (const ad of ads) {
      if (it.shops.some((s) => s.url === ad.shop.url)) continue;
      if (it.shops.length >= MAX.shops) throw new AffError(`1 つの商品に付けられるお店は、${MAX.shops} つまでです。`);
      it.shops.push(ad.shop);
    }
    it.up = now.toISOString();
    return { next: { ...a, items }, made: [], same: [it.id] };
  }
  for (const ad of ads) {
    const had = items.find((x) => x.shops.some((s) => s.url === ad.shop.url));
    if (had) { same.push(had.id); continue; }
    if (items.length >= MAX.items) throw new AffError(`登録できる商品は、${MAX.items} 個までです。使っていない商品を消してから、足してください。`);
    const single = ads.length === 1, name = line((single ? o.name : '') || ad.name, MAX.name);
    if (!name) throw new AffError('商品の名前を入れてください。', 'name');
    const id = newAffId(taken); taken.add(id); made.push(id);
    items.unshift({ id, name, note: single ? lines(o.note, MAX.note) : '', photo: single ? photoOf(o.photo) : '', shops: [ad.shop], at: now.toISOString() });
  }
  return { next: { ...a, items }, made, same };
}
export type ItemPatch = { name?: unknown; note?: unknown; photo?: unknown; labels?: unknown; swap?: { at: number; ad: ParsedAd }; drop?: number; first?: number };
export function patchItem(a: Affiliate, id: string, p: ItemPatch, now: Date): Affiliate {
  const it = a.items.find((x) => x.id === id);
  if (!it) throw new AffError('この商品は、見つかりませんでした（消されています）。');
  const name = p.name === undefined ? it.name : line(p.name, MAX.name);
  if (!name) throw new AffError('商品の名前を入れてください。', 'name');
  let shops = it.shops.map((s) => ({ ...s }));
  let check = it.check;
  if (Array.isArray(p.labels)) shops = shops.map((s, i) => { const l = line((p.labels as unknown[])[i], MAX.label); return s.keep || !l ? s : { ...s, label: l }; });
  if (p.swap) { if (!shops[p.swap.at]) throw new AffError('このリンクは、見つかりませんでした。'); shops[p.swap.at] = p.swap.ad.shop; check = undefined; }
  if (p.first !== undefined && shops[p.first]) shops = [shops[p.first], ...shops.filter((_, i) => i !== p.first)];
  if (p.drop !== undefined) {
    if (shops.length <= 1) throw new AffError('リンクが 1 つだけの商品からは、外せません。商品ごと消すか、リンクを貼り直してください。');
    shops = shops.filter((_, i) => i !== p.drop); check = undefined;
  }
  const next: AdItem = { ...it, name, note: p.note === undefined ? it.note : lines(p.note, MAX.note), photo: p.photo === undefined ? it.photo : photoOf(p.photo), shops, up: now.toISOString() };
  if (check) next.check = check; else delete next.check;
  return { ...a, items: a.items.map((x) => (x.id === id ? next : x)) };
}
export const dropItem = (a: Affiliate, id: string): Affiliate => ({
  ...a, items: a.items.filter((x) => x.id !== id),
  tables: a.tables.map((t) => ({ ...t, rows: t.rows.map((r) => (r.item === id ? { ...r, item: '', name: r.name || a.items.find((x) => x.id === id)?.name || '' } : r)) })),
});
export function putTable(a: Affiliate, id: string | null, v: unknown, now: Date): { next: Affiliate; id: string } {
  if (id && !a.tables.some((t) => t.id === id)) throw new AffError('この表は、見つかりませんでした（消されています）。');
  if (!id && a.tables.length >= MAX.tables) throw new AffError(`比べる表は、${MAX.tables} 個までです。`);
  const key = id ?? newAffId(ids(a)), known = new Set(a.items.map((x) => x.id));
  const t = readTable({ ...objOf(v), id: key, at: now.toISOString() });
  if (!t) throw new AffError('比べることを、1 つ以上入れてください（例：大きさ・しまいやすさ）。', 'cols');
  t.rows = t.rows.map((r) => ({ ...r, item: known.has(r.item) ? r.item : '' })).filter((r) => r.item || r.name);
  if (t.rows.length < 2) throw new AffError('比べる物を、2 つ以上入れてください。', 'rows');
  return { next: { ...a, tables: id ? a.tables.map((x) => (x.id === id ? t : x)) : [t, ...a.tables] }, id: key };
}
export const dropTable = (a: Affiliate, id: string): Affiliate => ({ ...a, tables: a.tables.filter((t) => t.id !== id) });
/** この商品のリンクの、広告の会社（重なりは 1 つに） */
export const aspsOf = (it: AdItem): AspId[] => [...new Set(it.shops.map((s) => s.asp))];
