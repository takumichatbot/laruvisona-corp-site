/*
  自動で投稿の控え（sites.data.autoPost）を書く所。2026-12-28（しくみは auto.ts）
  読んでから書くまでに、ほかの保存が入っていたら、読み直してもう一度（store.ts と同じ）。公開ページの作り置きには、かかわらない
*/
import { AUTO_KEY, MAX_STOCK, newStockId, NOT_YET, readAuto, type AutoMode, type AutoPost, type StockItem } from './auto';
import { AffRefusal, type Work } from './service';
import type { Owner } from './store';
import { readStory } from './write';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type Obj = Record<string, unknown>;
const objOf = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
export type AutoSaved = { ok: true; auto: AutoPost; wrote: boolean } | { ok: false; status: 404 | 409 | 503; error: string };
/** fn：いまの控えから、次の控えを作る。null を返せば、書かずに終わる */
export async function changeAuto(db: Db, siteId: string, owner: Owner | null, fn: (cur: AutoPost) => AutoPost | null): Promise<AutoSaved> {
  for (let i = 0; i < 6; i++) {
    let q = db.from('sites').select('data, updated_at').eq('id', siteId);
    if (owner) q = q.eq(owner.column, owner.value);
    const { data, error } = await q.maybeSingle();
    if (error) return { ok: false, status: 503, error: 'サイトを読み込めませんでした' };
    if (!data) return { ok: false, status: 404, error: 'サイトが見つかりませんでした' };
    const cur = readAuto(data.data), next = fn(cur);
    if (!next) return { ok: true, auto: cur, wrote: false };
    const w = await db.from('sites').update({ data: { ...objOf(data.data), [AUTO_KEY]: next } }).eq('id', siteId).eq('updated_at', data.updated_at).select('id');
    if (w.error) return { ok: false, status: 503, error: '保存できませんでした' };
    if (w.data?.length) return { ok: true, auto: next, wrote: true };
  }
  return { ok: false, status: 409, error: '別の画面で、同じサイトが更新されています。少し待ってから、もう一度お試しください' };
}

/* ── 画面からの操作（app/api/sites/[id]/affiliate） ── */
async function change(w: Work, fn: (cur: AutoPost) => AutoPost | null): Promise<AutoPost> {
  if (!w.can.write) throw new AffRefusal(403, 'この会社では閲覧のみの権限です。保存・変更はできません');
  const r = await changeAuto(w.db, w.siteId, w.owner, fn);
  if (!r.ok) throw new AffRefusal(r.status, r.error);
  return r.auto;
}
/** 公開を待っている記事を、下書きに戻す。返すのは、戻した記事の題 */
async function unschedule(w: Work, posts: string[]): Promise<string[]> {
  if (!posts.length) return [];
  const { data, error } = await w.service.from('news_posts').update({ scheduled_at: null, updated_at: w.now.toISOString() }).in('id', posts).eq('site_id', w.siteId).eq('published', false).select('id, title');
  if (error) throw new AffRefusal(503, '公開をやめられませんでした。時間をおいて、もう一度お試しください');
  return ((data ?? []) as Array<{ title: string }>).map((p) => p.title);
}
/** 動き方・曜日・時刻を決める。「公開まで、おまかせ」から外したら、公開を待っている記事も、下書きに戻す */
export async function saveAuto(w: Work, v: Obj): Promise<{ back: string[] }> {
  const mode = v.mode as AutoMode, days = Array.isArray(v.days) ? [...new Set(v.days.map(Number))].filter((d) => Number.isInteger(d) && d >= 0 && d <= 6).sort() : [], hour = Number(v.hour);
  if (mode !== 'off' && mode !== 'tap' && mode !== 'auto') throw new AffRefusal(400, '動き方を選んでください', 'mode');
  if (mode !== 'off' && !days.length) throw new AffRefusal(400, '曜日を、1 つ以上選んでください', 'days');
  if (mode !== 'off' && !(Number.isInteger(hour) && hour >= 0 && hour <= 23)) throw new AffRefusal(400, '時刻を選んでください', 'hour');
  if (mode === 'auto' && !w.can.admin) throw new AffRefusal(403, '「公開まで、おまかせ」にできるのは、会社の管理者だけです', 'mode');
  if (mode === 'auto') {
    const { data, error } = await w.db.from('sites').select('published').eq('id', w.siteId).eq(w.owner.column, w.owner.value).maybeSingle();
    if (error) throw new AffRefusal(503, 'サイトを読み込めませんでした');
    if (!data?.published) throw new AffRefusal(409, NOT_YET, 'mode');
  }
  let waiting: string[] = [];
  await change(w, (a) => {
    // 公開を待っているのは、いちばん新しい set の回だけとは限らない（時刻を変えたあとなど）
    waiting = mode === 'auto' ? [] : a.made.filter((m) => m.state === 'set' && m.post && Date.parse(m.slot) > w.now.getTime()).map((m) => m.post);
    return { ...a, mode, ...(mode === 'off' ? {} : { days, hour }), by: w.userId, since: w.now.toISOString(), busy: null, empty: 0, made: a.made.map((m) => (waiting.includes(m.post) ? { ...m, state: 'draft' as const, why: 'stop' as const } : m)) };
  });
  return { back: await unschedule(w, waiting) };
}
/** 公開を待っている 1 本を、やめる（下書きに戻す） */
export async function stopAuto(w: Work, v: Obj): Promise<{ title: string }> {
  const post = typeof v.post === 'string' ? v.post : '';
  const a = await change(w, (cur) => (cur.made.some((m) => m.post === post && m.state === 'set') ? { ...cur, made: cur.made.map((m) => (m.post === post ? { ...m, state: 'draft' as const, why: 'stop' as const } : m)) } : null));
  if (!post || !a.made.some((m) => m.post === post)) throw new AffRefusal(404, 'この記事は、見つかりませんでした');
  const back = await unschedule(w, [post]);
  if (!back.length) throw new AffRefusal(409, 'この記事は、もう公開されています。やめるときは、記事の画面で下書きに戻してください');
  return { title: back[0] };
}
const readOne = (w: Work, v: Obj): Pick<StockItem, 'story' | 'items' | 'photo'> => {
  const r = readStory(v.story);
  if (!r.ok) throw new AffRefusal(400, r.error, r.key);
  const photo = typeof v.photo === 'string' ? v.photo.trim() : '';
  if (photo && !/^https:\/\/[^\s"'<>]{4,2000}$/.test(photo)) throw new AffRefusal(400, '写真を選び直してください', 'photo');
  return { story: r.story, items: Array.isArray(v.items) ? v.items.filter((i): i is string => typeof i === 'string' && /^[a-z0-9]{6,12}$/.test(i)).slice(0, 20) : [], photo };
};
/** 話をためる：{ story, items?, photo? }・{ list: [同じ形…] }。id があれば、その話を直す */
export async function putStock(w: Work, v: Obj): Promise<{ ids: string[]; count: number }> {
  const list = (Array.isArray(v.list) ? v.list.map(objOf) : [v]).slice(0, 20).map((x) => readOne(w, x)), id = typeof v.id === 'string' ? v.id : '';
  if (!list.length) throw new AffRefusal(400, '話を書いてください', 'used');
  const made = list.map((x): StockItem => ({ ...x, id: newStockId(), at: w.now.toISOString(), by: w.userId, admin: w.can.admin }));
  const a = await change(w, (cur) => {
    if (id) {
      if (!cur.stock.some((s) => s.id === id)) throw new AffRefusal(404, 'この話は、もう記事になったか、消されています');
      return { ...cur, stock: cur.stock.map((s) => (s.id === id ? { ...made[0], id, at: s.at } : s)) };
    }
    if (cur.stock.length + made.length > MAX_STOCK) throw new AffRefusal(409, `ためておける話は、${MAX_STOCK} までです。記事になるのを待つか、いらない話を消してください`);
    return { ...cur, stock: [...cur.stock, ...made], empty: 0 };
  });
  return { ids: id ? [id] : made.map((s) => s.id), count: a.stock.length };
}
const pick = (v: Obj) => (typeof v.id === 'string' ? v.id : '');
export async function dropStock(w: Work, v: Obj): Promise<{ count: number }> { return { count: (await change(w, (a) => (a.stock.some((s) => s.id === pick(v)) ? { ...a, stock: a.stock.filter((s) => s.id !== pick(v)) } : null))).stock.length }; }
/** 次の回で、先に記事にする */
export async function firstStock(w: Work, v: Obj): Promise<{ topic: string }> {
  const a = await change(w, (cur) => { const s = cur.stock.find((x) => x.id === pick(v)); return s && cur.stock[0].id !== s.id ? { ...cur, stock: [s, ...cur.stock.filter((x) => x.id !== s.id)] } : null; }), s = a.stock.find((x) => x.id === pick(v));
  if (!s) throw new AffRefusal(404, 'この話は、もう記事になったか、消されています');
  return { topic: s.story.topic ?? '' };
}
