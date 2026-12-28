/* 記事の保存のとき、本文に貼られた広告のコードを商品カードにする（app/api/sites/[id]/posts・app/api/posts/[postId]）。2026-12-28 */
import type { HpContext } from '../hp-account/context';
import { siteOwner } from '../hp-account/scope';
import { absorbIntoItems } from './service';

/** input.content を書き替える。返すのは、カードにした数。うまくいかなければ、貼られたまま保存する（記事の保存は止めない） */
export async function absorbForPost(ctx: HpContext, siteId: string, input: { content?: string | null }): Promise<number> {
  if (!input.content || !/<a\b[^>]*href=/i.test(input.content)) return 0;
  try {
    const s = ctx.scope, larubot = s.mode === 'larubot';
    const r = await absorbIntoItems({ db: ctx.db, service: ctx.service(), owner: siteOwner(s), userId: ctx.user.id, siteId, now: new Date(), can: { write: !larubot || s.perm === 'admin' || s.perm === 'member', admin: !larubot || s.perm === 'admin' } }, input.content);
    if (r.found) input.content = r.content;
    return r.found;
  } catch (e) { console.error('[affiliate] 本文の広告を商品にできませんでした', (e as Error)?.message?.slice(0, 120)); return 0; }
}
