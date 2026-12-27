/* リンク切れの見回り：画面の「いま確かめる」と、1 日 1 回（/api/cron/affiliate-check）。2026-12-28 */
import { checkItem, dueItems, type Get } from './check';
import { AFF_KEY, readAffiliate, type AdItem, type CheckState } from './data';
import { AffRefusal, type Work } from './service';
import { changeAffiliate } from './store';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
/** いくつかずつ、同時に確かめる（同じお店へ、いっぺんに行かないように少なめ） */
async function run(items: AdItem[], get?: Get): Promise<Map<string, CheckState>> {
  const out = new Map<string, CheckState>();
  for (let i = 0; i < items.length; i += 4) await Promise.all(items.slice(i, i + 4).map(async (it) => { out.set(it.id, await checkItem(it, get)); }));
  return out;
}
const mark = (items: AdItem[], got: Map<string, CheckState>, at: string): AdItem[] => items.map((it) => {
  const s = got.get(it.id);
  // 分からない（断られた・つながらない）ときは、前に分かっていたことを残す
  return !s ? it : { ...it, check: { at, state: s === 'unknown' && it.check?.state === 'gone' ? 'gone' : s } };
});

export async function checkLinks(w: Work, v: Record<string, unknown>, get?: Get): Promise<{ checked: number; gone: string[]; unknown: number }> {
  const { data, error } = await w.db.from('sites').select('settings_json').eq('id', w.siteId).eq(w.owner.column, w.owner.value).maybeSingle();
  if (error) throw new AffRefusal(503, 'サイトを読み込めませんでした');
  const a = readAffiliate(data?.settings_json);
  if (!a) throw new AffRefusal(404, 'まだ、商品がありません');
  const items = typeof v.id === 'string' ? a.items.filter((x) => x.id === v.id) : dueItems(a.items, w.now, 0, 24);
  const got = await run(items, get), at = w.now.toISOString();
  if (got.size) { const r = await changeAffiliate(w.db, w.siteId, w.owner, (cur) => (cur ? { ...cur, items: mark(cur.items, got, at) } : null)); if (!r.ok) throw new AffRefusal(r.status, r.error); }
  return { checked: got.size, gone: items.filter((x) => got.get(x.id) === 'gone').map((x) => x.name), unknown: [...got.values()].filter((x) => x === 'unknown').length };
}

export type Night = { sites: number; checked: number; gone: Array<{ siteId: string; name: string; items: string[] }> };
/** 1 日 1 回：公開中のサイトの、1 週間より前に見た商品を確かめる。新しく「無い」になったものを返す（知らせは呼んだ側が出す） */
export async function nightlyCheck(db: Db, now: Date, o: { get?: Get; perSite?: number; total?: number } = {}): Promise<Night> {
  const out: Night = { sites: 0, checked: 0, gone: [] };
  const { data, error } = await db.from('sites').select('id, name, settings_json').eq('published', true).not(`settings_json->${AFF_KEY}`, 'is', null).limit(1000);
  if (error) throw new Error('affiliate_sites_unavailable');
  for (const s of (data ?? []) as Array<{ id: string; name: string; settings_json: unknown }>) {
    if (out.checked >= (o.total ?? 400)) break;
    const a = readAffiliate(s.settings_json);
    const items = a ? dueItems(a.items, now, 7, o.perSite ?? 30) : [];
    if (!items.length) continue;
    const got = await run(items, o.get);
    out.sites++; out.checked += got.size;
    const fresh = items.filter((x) => got.get(x.id) === 'gone' && x.check?.state !== 'gone').map((x) => x.name);
    await changeAffiliate(db, s.id, null, (cur) => (cur ? { ...cur, items: mark(cur.items, got, now.toISOString()) } : null));
    if (fresh.length) out.gone.push({ siteId: s.id, name: s.name, items: fresh });
  }
  return out;
}
