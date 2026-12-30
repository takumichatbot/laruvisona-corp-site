/*
  サイトの控え（sites.data）のうち、サーバーが持つ 1 つの項目だけを書く。2026-12-31（自動で投稿の lib/affiliate/auto-store.ts から分けた）
  読んでから書くまでに、ほかの保存が入っていたら、読み直してもう一度。公開ページの作り置き・制作スタジオの版（lib/site-version.ts）には、かかわらない
*/
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
type Obj = Record<string, unknown>;
export const objOf = (v: unknown): Obj => (v && typeof v === 'object' && !Array.isArray(v) ? v as Obj : {});
export type DataSaved<T> = { ok: true; value: T; wrote: boolean } | { ok: false; status: 404 | 409 | 503; at: 'read' | 'write' };
/** fn：いまの値から、次の値を作る。null を返せば、書かずに終わる。空のならびを返せば、項目ごと消す */
export async function changeSiteData<T>(db: Db, siteId: string, owner: { column: string; value: string } | null, key: string, read: (data: unknown) => T, fn: (cur: T) => T | null): Promise<DataSaved<T>> {
  for (let i = 0; i < 6; i++) {
    let q = db.from('sites').select('data, updated_at').eq('id', siteId);
    if (owner) q = q.eq(owner.column, owner.value);
    const { data, error } = await q.maybeSingle();
    if (error) return { ok: false, status: 503, at: 'read' };
    if (!data) return { ok: false, status: 404, at: 'read' };
    const cur = read(data.data), next = fn(cur);
    if (next === null) return { ok: true, value: cur, wrote: false };
    const rest = { ...objOf(data.data), [key]: next };
    if (Array.isArray(next) && !next.length) delete (rest as Obj)[key];
    const w = await db.from('sites').update({ data: rest }).eq('id', siteId).eq('updated_at', data.updated_at).select('id');
    if (w.error) return { ok: false, status: 503, at: 'write' };
    if (w.data?.length) return { ok: true, value: next, wrote: true };
  }
  return { ok: false, status: 409, at: 'write' };
}
