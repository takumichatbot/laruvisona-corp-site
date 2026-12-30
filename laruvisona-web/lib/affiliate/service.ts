/*
  アフィリエイト：画面（Web・アプリ）が使う、読む・直すをまとめた所。2026-12-28
  API（app/api/sites/[id]/affiliate/route.ts）から呼ぶ。だれが何をしてよいかは API が決めて、ここは can を見て断る。
*/
import { draftLook } from '../public-look';
import { canonicalBase } from '../public-site-url';
import { cleanIncomingText } from '../safe-markup';
import { ASPS, aspById, isAspId, type AspId } from './asp';
import { absorbCodes, cardMark, hasAds, insertMark, marksIn, moveMark, rawAdLinks, removeMark, renameMark, tableMark, type Mark } from './article';
import { autoView, readAuto, type AutoView } from './auto';
import { careWords, type Care } from './care';
import { AffError, addAds, dropItem, dropTable, line, lines, MAX, newAffiliate, patchItem, putTable, readAffiliate, wpStuck, type Affiliate } from './data';
import { lookNow } from './looks';
import { ISSUE_TEXT, parseAds, type ParsedAd } from './parse';
import { adsLive, POST_CHARS, roadmap } from './roadmap';
import { loadStats, type AffStats } from './stats';
import { changeAffiliate, refreshSite, type Owner } from './store';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type Obj = Record<string, unknown>;
const objOf = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
export type Can = { write: boolean; admin: boolean };
export type Work = { db: Db; service: Db; owner: Owner; userId: string; siteId: string; now: Date; can: Can };
export class AffRefusal extends Error { status: number; field?: string; constructor(status: number, message: string, field?: string) { super(message); this.status = status; if (field) this.field = field; } }
const NOT_ADMIN = '公開中の記事を直すのは、会社の管理者だけができます';

export type AffPost = { id: string; title: string; category: string; published: boolean; published_at: string | null; /** 公開する時刻を決めてある下書き */ scheduled_at: string | null; chars: number; ads: number; marks: Mark[]; raw: number; from: string; views: number; clicks: number };
export type AffView = {
  site: { id: string; name: string; url: string; domain: string; published: boolean; ready: boolean; /** トップに記事の一覧がある（見た目の着せ替えができる） */ blog: boolean; /** いまの見た目の名前（決めていなければ ''） */ lookName: string; /** サイトの色（記事を書く画面の見本に使う） */ look: Record<string, string> };
  /** 広告を出せるサイトか（独自ドメインで公開している） */
  live: boolean; started: boolean;
  aff: Omit<Affiliate, 'inbox' | 'from' | 'moved'> & { inbox: { at: string } | null };
  road: ReturnType<typeof roadmap>;
  posts: AffPost[];
  /** 商品ごとの、使っている所（記事の番号・表の番号・ページの数） */
  used: Record<string, { posts: string[]; tables: string[]; pages: number }>;
  /** 表ごとの、使っている所 */
  usedTables: Record<string, { posts: string[]; pages: number }>;
  stats: AffStats;
  /** 自動で投稿（曜日・時刻・話のストック・できた記事） */
  auto: AutoView;
};
type SiteRow = { id: string; name: string; slug: string | null; custom_domain: string | null; published: boolean | null; blocks_json: unknown; settings_json: unknown; data?: unknown };
type PostRow = { id: string; title: string; content: string | null; category: string | null; published: boolean | null; published_at: string | null; scheduled_at?: string | null; updated_at: string | null };
const count = (s: string) => Array.from(s.replace(/\[[^\]\n]*\]\(#(?:card|table|ad)-[a-z0-9]+\)/g, '').replace(/[#*_`>\-\s]/g, '')).length;

/** トップのページに、記事の一覧の節があるか */
const newsOnTop = (blocksJson: unknown): boolean => { const o = objOf(blocksJson), first = Array.isArray(blocksJson) ? blocksJson : objOf(Array.isArray(o.pages) ? o.pages[0] : null).blocks; return Array.isArray(first) && first.some((b) => objOf(b).type === 'news'); };
/** ページの節の中の、商品と表の番号（同じものは、ページの数だけ） */
export function adsInPages(blocksJson: unknown): { items: string[]; tables: string[]; /** 「全部ならべる」の節の数 */ all: number; blocks: number } {
  const o = objOf(blocksJson), pages = Array.isArray(blocksJson) ? [{ blocks: blocksJson }] : Array.isArray(o.pages) ? o.pages : [];
  const items: string[] = [], tables: string[] = [];
  let blocks = 0, all = 0;
  for (const p of pages) for (const b of Array.isArray(objOf(p).blocks) ? objOf(p).blocks as unknown[] : []) {
    blocks++;
    const t = objOf(b).type, d = objOf(objOf(b).data);
    if (t === 'aff-cards' && d.all === true) all++;
    else if (t === 'aff-cards' && Array.isArray(d.items)) items.push(...d.items.filter((x): x is string => typeof x === 'string'));
    if (t === 'aff-table' && typeof d.table === 'string' && d.table) tables.push(d.table);
  }
  return { items, tables, all, blocks };
}

async function readSite(w: Work): Promise<SiteRow> {
  const { data, error } = await w.db.from('sites').select('id, name, slug, custom_domain, published, blocks_json, settings_json, data').eq('id', w.siteId).eq(w.owner.column, w.owner.value).maybeSingle();
  if (error) throw new AffRefusal(503, 'サイトを読み込めませんでした');
  if (!data) throw new AffRefusal(404, 'サイトが見つかりませんでした');
  return data as SiteRow;
}
async function readPosts(w: Work): Promise<PostRow[]> {
  const { data, error } = await w.service.from('news_posts').select('id, title, content, category, published, published_at, scheduled_at, updated_at').eq('site_id', w.siteId).order('published_at', { ascending: false }).limit(1000);
  if (error) throw new AffRefusal(503, '記事を読み込めませんでした');
  return (data ?? []) as PostRow[];
}
async function readPost(w: Work, id: unknown): Promise<PostRow> {
  if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) throw new AffRefusal(400, '記事を選んでください', 'post');
  const { data, error } = await w.service.from('news_posts').select('id, title, content, category, published, published_at, updated_at').eq('id', id).eq('site_id', w.siteId).maybeSingle();
  if (error) throw new AffRefusal(503, '記事を読み込めませんでした');
  if (!data) throw new AffRefusal(404, 'この記事は、見つかりませんでした（消されています）');
  return data as PostRow;
}
/** 記事の本文を書き直す（ほかの画面で直されていたら断る） */
async function writePost(w: Work, p: PostRow, content: string): Promise<void> {
  if (p.published && !w.can.admin) throw new AffRefusal(403, NOT_ADMIN);
  if (content.length > 100_000) throw new AffRefusal(400, '本文が長すぎます');
  let q = w.service.from('news_posts').update({ content, updated_at: w.now.toISOString() }).eq('id', p.id).eq('site_id', w.siteId);
  if (p.updated_at) q = q.eq('updated_at', p.updated_at);
  const { data, error } = await q.select('id');
  if (error) throw new AffRefusal(503, '記事を保存できませんでした');
  if (!data?.length) throw new AffRefusal(409, 'この記事は、別の画面で直されています。読み込み直してから、もう一度お試しください');
}

export async function viewAffiliate(w: Work): Promise<AffView> {
  const [site, rows, stats] = await Promise.all([readSite(w), readPosts(w), loadStats(w.service, w.siteId, w.now)]);
  const saved = readAffiliate(site.settings_json), a = saved ?? newAffiliate(w.now);
  const used: AffView['used'] = {}, usedTables: AffView['usedTables'] = {};
  const of = (id: string) => (used[id] ??= { posts: [], tables: [], pages: 0 }), ofT = (id: string) => (usedTables[id] ??= { posts: [], pages: 0 });
  const items = new Set(a.items.map((x) => x.id)), tables = new Set(a.tables.map((x) => x.id));
  let placed = 0;
  const posts = rows.map((p): AffPost => {
    const marks = marksIn(p.content).filter((m) => (m.kind === 'table' ? tables.has(m.id) : items.has(m.id))), raw = rawAdLinks(p.content).length;
    for (const m of marks) { const list = m.kind === 'table' ? ofT(m.id).posts : of(m.id).posts; if (!list.includes(p.id)) list.push(p.id); }
    placed += marks.length + raw;
    const st = stats.byPost[p.id];
    return { id: p.id, title: p.title, category: p.category ?? '', published: p.published === true, published_at: p.published_at, scheduled_at: p.published ? null : p.scheduled_at ?? null, chars: count(p.content ?? ''), ads: marks.length + raw, marks, raw, from: a.from[p.id]?.by ?? '', views: st?.views ?? 0, clicks: st?.clicks ?? 0 };
  });
  for (const t of a.tables) for (const r of t.rows) if (r.item && items.has(r.item) && !of(r.item).tables.includes(t.id)) of(r.item).tables.push(t.id);
  const inPages = adsInPages(site.blocks_json);
  for (const id of inPages.items) if (items.has(id)) { of(id).pages++; placed++; }
  if (inPages.all) for (const id of items) { of(id).pages += inPages.all; placed++; }
  for (const id of inPages.tables) if (tables.has(id)) { ofT(id).pages++; placed++; }
  const written = posts.filter((p) => p.chars >= POST_CHARS).length, domain = (site.custom_domain ?? '').trim(), ready = inPages.blocks > 1;
  const road = roadmap({ aff: saved, site: { name: site.name, published: site.published === true, domain, ready }, posts: { written, live: posts.filter((p) => p.published).length }, placed, clicks: stats.clicks });
  return {
    site: { id: site.id, name: site.name, url: canonicalBase(site), domain, published: site.published === true, ready, blog: newsOnTop(site.blocks_json), lookName: lookNow(site.settings_json)?.look.name ?? '', look: draftLook(site.settings_json) },
    live: adsLive(site) && site.published === true, started: !!saved,
    aff: { since: a.since, theme: a.theme, reader: a.reader, about: a.about, author: a.author, asp: a.asp, aspNext: a.aspNext, items: a.items, tables: a.tables, wp: a.wp && wpStuck(a.wp, w.now) ? { ...a.wp, state: 'stop', note: '途中で止まりました。「続きから」で、残りを移せます。' } : a.wp, inbox: a.inbox ? { at: a.inbox.at } : null },
    road, posts, used, usedTables, stats, auto: autoView(readAuto(site.data), rows.map((p) => ({ id: p.id, title: p.title, published: p.published, scheduled_at: p.scheduled_at })), { published: site.published === true, now: w.now }),
  };
}

/* ── 直す ── */
async function change(w: Work, fn: (cur: Affiliate) => Affiliate | null): Promise<Affiliate> {
  if (!w.can.write) throw new AffRefusal(403, 'この会社では閲覧のみの権限です。保存・変更はできません');
  try {
    const r = await changeAffiliate(w.db, w.siteId, w.owner, (cur) => fn(cur ?? newAffiliate(w.now)));
    if (!r.ok) throw new AffRefusal(r.status, r.error);
    return r.aff;
  } catch (e) { if (e instanceof AffError) throw new AffRefusal(400, e.message, e.field || undefined); throw e; }
}
/** 読めたリンクを、画面に出す形で返す（保存はしない） */
export type ReadAd = { name: string; asp: AspId; aspName: string; label: string; keep: boolean; pixel: boolean; dest: string; picture: string; url: string };
export function readPasted(text: unknown): { ads: ReadAd[]; notes: string[] } {
  const r = parseAds(text);
  return {
    ads: r.ads.map(({ name, shop: s }) => ({ name, asp: s.asp, aspName: aspById(s.asp).name, label: s.label, keep: s.keep === true, pixel: !!s.pixel, dest: s.dest ?? '', picture: s.banner?.src ?? '', url: s.url })),
    notes: r.issues.map((x) => ISSUE_TEXT[x]),
  };
}
const mustRead = (text: unknown): ParsedAd[] => { const r = parseAds(text); if (!r.ads.length) throw new AffRefusal(400, r.issues.map((x) => ISSUE_TEXT[x]).join('\n') || ISSUE_TEXT.empty, 'text'); return r.ads; };
const cleanAsp = (v: unknown): AspId => { if (!isAspId(v) || !ASPS.find((a) => a.id === v)?.join) throw new AffRefusal(400, '広告の会社を選んでください'); return v; };

/** サイトのこと・書いている人のこと（送られた項目だけ直す） */
export const saveProfile = (w: Work, v: Obj) => change(w, (a) => {
  const who = objOf(v.author), author = { ...a.author };
  if ('name' in who) author.name = line(who.name, 40);
  if ('text' in who) author.text = lines(cleanIncomingText(String(who.text ?? '')), MAX.author);
  if ('photo' in who) author.photo = String(who.photo ?? '');
  return { ...a, ...('theme' in v ? { theme: line(v.theme, MAX.theme) } : {}), ...('reader' in v ? { reader: line(v.reader, MAX.theme) } : {}), ...('about' in v ? { about: lines(cleanIncomingText(String(v.about ?? '')), MAX.about) } : {}), author };
});
export const saveAsp = (w: Work, v: Obj) => change(w, (a) => {
  if (v.next === true) return { ...a, aspNext: true };
  const id = cleanAsp(v.id), asp = { ...a.asp };
  if (v.on === false) delete asp[id]; else asp[id] = asp[id] ?? w.now.toISOString();
  return { ...a, asp };
});
/** 貼られたリンクを足す。post：そのまま、その記事に入れる */
export async function addPasted(w: Work, v: Obj): Promise<{ made: string[]; same: string[]; care: Care[]; placed: { title: string; near: string } | null }> {
  const ads = mustRead(v.text), into = typeof v.into === 'string' ? v.into : undefined;
  const post = v.post ? await readPost(w, v.post) : null;
  if (post?.published && !w.can.admin) throw new AffRefusal(403, NOT_ADMIN);
  let made: string[] = [], same: string[] = [];
  // 広告の会社のリンクを貼れた＝その会社に登録ずみ。道しるべの印も付ける
  const next = await change(w, (a) => { const r = addAds(a, ads, w.now, { into, name: v.name as string, note: v.note as string, photo: v.photo as string }); made = r.made; same = r.same; return { ...r.next, asp: { ...joinedBy(ads, w.now), ...r.next.asp } }; });
  let placed: { title: string; near: string } | null = null;
  if (post) {
    let content = post.content ?? '', near = '';
    for (const id of [...made, ...same]) { const it = next.items.find((x) => x.id === id); if (it) { const r = insertMark(content, cardMark(it), it.name); content = r.content; near = r.near || near; } }
    await writePost(w, post, content);
    placed = { title: post.title, near };
  }
  return { made, same, care: careWords(v.name as string, v.note as string), placed };
}
const joinedBy = (ads: ParsedAd[], now: Date) => Object.fromEntries(ads.map((x) => x.shop.asp).filter((id) => ASPS.find((a) => a.id === id)?.join).map((id) => [id, now.toISOString()]));

/** 公開中の記事に出ているか（出ているものを直すのは、管理者だけ：直すと、すぐ公開ページが替わる） */
async function guardShown(w: Work, id: string): Promise<PostRow[]> {
  const rows = (await readPosts(w)).filter((p) => marksIn(p.content).some((m) => m.id === id));
  if (!w.can.admin && rows.some((p) => p.published)) throw new AffRefusal(403, NOT_ADMIN);
  return rows;
}
const idOf = (v: unknown) => { if (typeof v !== 'string' || !/^[a-z0-9]{6,12}$/.test(v)) throw new AffRefusal(404, '見つかりませんでした（消されています）'); return v; };
export async function saveItem(w: Work, v: Obj): Promise<{ aff: Affiliate; care: Care[] }> {
  const id = idOf(v.id), rows = await guardShown(w, id);
  const swap = v.text === undefined ? undefined : { at: Number(v.at) || 0, ad: mustRead(v.text)[0] };
  let before = '';
  const aff = await change(w, (a) => { before = a.items.find((x) => x.id === id)?.name ?? ''; return patchItem(a, id, { name: v.name, note: v.note, photo: v.photo, labels: v.labels, swap, drop: typeof v.drop === 'number' ? v.drop : undefined, first: typeof v.first === 'number' ? v.first : undefined }, w.now); });
  const it = aff.items.find((x) => x.id === id);
  if (it && before && it.name !== before) for (const p of rows) { const c = renameMark(p.content ?? '', id, cardMark(it)); if (c !== p.content) await writePost(w, p, c).catch(() => {}); }
  return { aff, care: careWords(it?.name, it?.note) };
}
/** 商品を消す。使っている記事からも外す */
export async function removeItem(w: Work, v: Obj): Promise<Affiliate> {
  const id = idOf(v.id), rows = await guardShown(w, id);
  for (const p of rows) await writePost(w, p, removeMark(removeMark(p.content, 'card', id), 'ad', id));
  return change(w, (a) => dropItem(a, id));
}
export async function saveTable(w: Work, v: Obj): Promise<{ id: string }> {
  const had = v.id ? idOf(v.id) : null;
  const rows = had ? await guardShown(w, had) : [];
  let id = '';
  const aff = await change(w, (a) => { const r = putTable(a, had, v, w.now); id = r.id; return r.next; });
  const t = aff.tables.find((x) => x.id === id);
  if (t) for (const p of rows) { const c = renameMark(p.content ?? '', id, tableMark(t)); if (c !== p.content) await writePost(w, p, c).catch(() => {}); }
  return { id };
}
export async function removeTable(w: Work, v: Obj): Promise<Affiliate> {
  const id = idOf(v.id), rows = await guardShown(w, id);
  for (const p of rows) await writePost(w, p, removeMark(p.content, 'table', id));
  return change(w, (a) => dropTable(a, id));
}
/** 記事に入れる・上へ・下へ・外す */
export async function placeMark(w: Work, v: Obj): Promise<{ title: string; near: string }> {
  if (!w.can.write) throw new AffRefusal(403, 'この会社では閲覧のみの権限です。保存・変更はできません');
  const id = idOf(v.id), kind = v.kind === 'table' ? 'table' as const : v.kind === 'ad' ? 'ad' as const : 'card' as const, post = await readPost(w, v.post);
  const site = await readSite(w), a = readAffiliate(site.settings_json), content = post.content ?? '';
  if (v.do === 'remove') { await writePost(w, post, removeMark(content, kind, id)); refreshSite(site.slug); return { title: post.title, near: '' }; }
  if (v.do === 'up' || v.do === 'down') { if (kind !== 'ad') await writePost(w, post, moveMark(content, kind, id, v.do === 'up' ? -1 : 1)); refreshSite(site.slug); return { title: post.title, near: '' }; }
  const it = a?.items.find((x) => x.id === id), t = a?.tables.find((x) => x.id === id);
  const mark = kind === 'table' ? (t ? tableMark(t) : '') : it ? cardMark(it) : '';
  if (!mark) throw new AffRefusal(404, '見つかりませんでした（消されています）');
  const r = insertMark(content, mark, kind === 'table' ? t!.title : it!.name);
  await writePost(w, post, r.content);
  refreshSite(site.slug);
  return { title: post.title, near: r.near };
}

/**
 * 記事の保存のとき：本文に広告のコードがそのまま貼られていたら、商品にして、カードに替える（はじめての人は、コードを本文に貼ってしまう）。
 * 広告のコードが無ければ、何もしない。html：よそのブログから移すとき（本文が HTML）
 */
export async function absorbIntoItems(w: Work, content: string, o: { html?: boolean } = {}): Promise<{ content: string; found: number }> {
  if (!/<a\b[^>]*href=/i.test(content)) return { content, found: 0 };
  let out = { content, found: 0 };
  await change(w, (a) => {
    let next = a, asp: Affiliate['asp'] = {};
    out = absorbCodes(content, (ads) => {
      const r = addAds(next, ads.map((x) => ({ ...x, name: x.name || aspById(x.shop.asp).name })), w.now);
      next = r.next; asp = { ...asp, ...joinedBy(ads, w.now) };
      return ads.map((x) => next.items.find((it) => it.shops.some((s) => s.url === x.shop.url))).filter((x) => !!x);
    }, o);
    return out.found ? { ...next, asp: { ...asp, ...next.asp } } : null;
  });
  return out;
}
export { hasAds };
