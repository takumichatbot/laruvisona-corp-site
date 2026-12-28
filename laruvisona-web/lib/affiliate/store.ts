/*
  アフィリエイトの控えを書く。読んでから書くまでに、ほかの保存が入っていたら、読み直してもう一度（制作スタジオの保存や、ほかの人の操作を消さない）。2026-12-28
*/
import { revalidatePath } from 'next/cache';
import { AFF_KEY, readAffiliate, type Affiliate } from './data';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export type Owner = { column: string; value: string };
export type Saved = { ok: true; aff: Affiliate } | { ok: false; status: 404 | 409 | 503; error: string };

/** fn：いまの控え（始めていなければ null）から、次の控えを作る。null を返せば、書かずに終わる。投げた誤りは、そのまま呼んだ側へ */
export async function changeAffiliate(db: Db, siteId: string, owner: Owner | null, fn: (cur: Affiliate | null) => Affiliate | null): Promise<Saved> {
  for (let i = 0; i < 5; i++) {
    let q = db.from('sites').select('settings_json, updated_at, slug').eq('id', siteId);
    if (owner) q = q.eq(owner.column, owner.value);
    const { data, error } = await q.maybeSingle();
    if (error) return { ok: false, status: 503, error: 'サイトを読み込めませんでした' };
    if (!data) return { ok: false, status: 404, error: 'サイトが見つかりませんでした' };
    const settings = data.settings_json && typeof data.settings_json === 'object' && !Array.isArray(data.settings_json) ? data.settings_json as Record<string, unknown> : {};
    const cur = readAffiliate(settings), next = fn(cur);
    if (!next) return { ok: true, aff: cur as Affiliate };
    const w = await db.from('sites').update({ settings_json: { ...settings, [AFF_KEY]: next } }).eq('id', siteId).eq('updated_at', data.updated_at).select('id');
    if (w.error) return { ok: false, status: 503, error: '保存できませんでした' };
    if (w.data?.length) { refreshSite(data.slug); return { ok: true, aff: next }; }
  }
  return { ok: false, status: 409, error: '別の画面で、同じサイトが更新されています。少し待ってから、もう一度お試しください' };
}
/** 公開ページの作り置きを、新しくする（トップ・記事） */
export function refreshSite(slug: unknown): void {
  if (typeof slug !== 'string' || !slug) return;
  try { revalidatePath(`/hp/${slug}`, 'layout'); } catch { /* 作り置きは、時間切れで替わる */ }
}
