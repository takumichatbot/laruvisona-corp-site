import { NextResponse } from 'next/server';
import { hpContext, type HpDb } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, postPublishRefusal, siteAdminRefusal, siteOwner, siteWriteRefusal, type SiteOwner } from '@/lib/hp-account/scope';
import { readNewsPost, validNewsId } from '@/lib/news-post-contract';
import { absorbForPost } from '@/lib/affiliate/post-save';

// 読み書きは service role（RLSバイパス）。所有権はここで検証する。
// 今の形は Supabase、LARU アカウントの形は新しい DB（lib/hp-account/context.ts の ctx.service()）

// 投稿の持ち主（= サイトの持ち主。今の形は作った人、LARU アカウントの形は会社）か検証（service roleで確実に読む）
async function verifyOwner(service: HpDb, postId: string, owner: SiteOwner) {
  const { data, error } = await service
    .from('news_posts')
    .select(`id, site_id, published, sites!inner(${owner.column})`)
    .eq('id', postId)
    .single();
  if (error && (error as { code?: string }).code !== 'PGRST116') throw new Error('post owner unavailable');
  return data && (data.sites as unknown as Record<string, string | null>)[owner.column] === owner.value
    ? data as { id: string; site_id: string; published: boolean | null }
    : null;
}

async function ownedOrResponse(service: HpDb, postId: string, owner: SiteOwner) {
  try {
    return { owned: await verifyOwner(service, postId, owner), response: null };
  } catch {
    return { owned: null, response: NextResponse.json({ error: '記事を確認できませんでした' }, { status: 503 }) };
  }
}

export async function GET(_req: Request, { params }: { params: Promise<{ postId: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = companyRefusal(ctx.scope);
  if (refused) return refused;

  const service = ctx.service();
  const { postId } = await params;
  if (!validNewsId(postId)) return NextResponse.json({ error: '記事が見つかりません（消されたか、見られなくなっています）' }, { status: 404 });
  const ownership = await ownedOrResponse(service, postId, siteOwner(ctx.scope));
  if (ownership.response) return ownership.response;
  if (!ownership.owned) return NextResponse.json({ error: '記事が見つかりません（消されたか、見られなくなっています）' }, { status: 404 });

  const { data, error } = await service.from('news_posts').select('*').eq('id', postId).single();
  if (error || !data) return NextResponse.json({ error: '記事を取得できませんでした' }, { status: 503 });
  return NextResponse.json({ post: data });
}

// 直すのは admin と member。ただし公開する・予約する・公開中の記事を直すのは admin だけ（LARU アカウント。画面の会社が違えば 409）
export async function PATCH(req: Request, { params }: { params: Promise<{ postId: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;

  const service = ctx.service();
  const { postId } = await params;
  if (!validNewsId(postId)) return NextResponse.json({ error: '記事が見つかりません（消されたか、見られなくなっています）' }, { status: 404 });
  const ownership = await ownedOrResponse(service, postId, siteOwner(ctx.scope));
  if (ownership.response) return ownership.response;
  if (!ownership.owned) return NextResponse.json({ error: '記事が見つかりません（消されたか、見られなくなっています）' }, { status: 404 });

  let updates;
  try { updates = await readNewsPost(req, false); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }
  const publishing = postPublishRefusal(ctx.scope, updates, ownership.owned.published === true);
  if (publishing) return publishing;

  // 本文に、広告の会社のコードがそのまま貼ってあったら、商品カードにする（lib/affiliate）
  const cards = await absorbForPost(ctx, ownership.owned.site_id, updates);

  const { data, error } = await service.from('news_posts')
    .update({ ...updates, updated_at: new Date().toISOString() }).eq('id', postId).select().single();
  if (error) return NextResponse.json({ error: '記事を保存できませんでした' }, { status: 503 });
  return NextResponse.json({ post: data, ...(cards ? { cards } : {}) });
}

// 消すのは admin だけ（LARU アカウント）
export async function DELETE(req: Request, { params }: { params: Promise<{ postId: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;

  const service = ctx.service();
  const { postId } = await params;
  if (!validNewsId(postId)) return NextResponse.json({ error: '記事が見つかりません（消されたか、見られなくなっています）' }, { status: 404 });
  const ownership = await ownedOrResponse(service, postId, siteOwner(ctx.scope));
  if (ownership.response) return ownership.response;
  if (!ownership.owned) return NextResponse.json({ error: '記事が見つかりません（消されたか、見られなくなっています）' }, { status: 404 });

  const { data, error } = await service.from('news_posts').delete().eq('id', postId).select('id');
  if (error) return NextResponse.json({ error: '記事を削除できませんでした' }, { status: 503 });
  if (data?.length !== 1) return NextResponse.json({ error: '記事が見つかりません（消されたか、見られなくなっています）' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
