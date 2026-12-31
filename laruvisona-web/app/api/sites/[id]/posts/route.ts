import { NextResponse } from 'next/server';
import { hpContext, hpServiceDb } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, postPublishRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { readNewsPost, validNewsId } from '@/lib/news-post-contract';
// DBの生メッセージ（テーブル名・列名・制約名）をそのまま返さない
import { safeErrorMessage } from '@/lib/api-error';
import { absorbForPost } from '@/lib/affiliate/post-save';
import { postsForPreview } from '@/lib/news-posts';

// 書き込み・管理用は service role（RLSバイパス）。所有権はアプリ側で検証する。
// 今の形は Supabase、LARU アカウントの形は新しい DB（lib/hp-account/context.ts の hpServiceDb）
const admin = () => hpServiceDb();

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: siteId } = await params;
  if (!validNewsId(siteId)) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  const all = new URL(req.url).searchParams.get('all') === 'true', preview = new URL(req.url).searchParams.get('for') === 'preview';
  const service = admin();

  // ?all=true: 管理画面用（下書き含む全件・全カラム）。要ログイン＋所有権。
  // ?for=preview: 編集画面のプレビュー用（公開中の 20 本。本文は書き出しだけ）
  if (all || preview) {
    const c = await hpContext();
    if (!c.ok) return c.response;
    const { ctx } = c;
    const refused = companyRefusal(ctx.scope);
    if (refused) return refused;
    const owner = siteOwner(ctx.scope);
    const { data: site, error: siteError } = await service.from('sites').select('id').eq('id', siteId).eq(owner.column, owner.value).single();
    if (siteError && siteError.code !== 'PGRST116') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
    if (!site) return NextResponse.json({ error: 'この操作はできません' }, { status: 403 });
    if (preview) return NextResponse.json({ posts: await postsForPreview(service, siteId) });

    const { data, error } = await service
      .from('news_posts')
      .select('*')
      .eq('site_id', siteId)
      .order('published_at', { ascending: false });
    if (error) return NextResponse.json({ error: safeErrorMessage(error, '処理できませんでした') }, { status: 500 });
    return NextResponse.json({ posts: data || [] });
  }

  // 公開: 公開済みのみ（newsブロック等）。
  const { data: publicSite, error: siteError } = await service
    .from('sites').select('id').eq('id', siteId).eq('published', true).maybeSingle();
  if (siteError) return NextResponse.json({ error: '記事を読み込めませんでした' }, { status: 503 });
  if (!publicSite) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  // category：その分類の記事だけ（記事の一覧の節で「出す分類」を決めたとき）
  const category = (new URL(req.url).searchParams.get('category') ?? '').slice(0, 80);
  let posts = service
    .from('news_posts')
    .select('id, title, category, published_at, image_url')
    .eq('site_id', siteId)
    .eq('published', true);
  if (category) posts = posts.eq('category', category);
  const { data, error } = await posts
    .order('published_at', { ascending: false })
    .limit(20);
  if (error) return NextResponse.json({ error: '記事を読み込めませんでした' }, { status: 503 });
  return NextResponse.json({ posts: data || [] });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const user = ctx.user;
  const owner = siteOwner(ctx.scope);

  const { id: siteId } = await params;
  if (!validNewsId(siteId)) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  const service = admin();

  // 所有権検証（service roleで確実に）
  const { data: site, error: siteError } = await service.from('sites').select('id').eq('id', siteId).eq(owner.column, owner.value).single();
  if (siteError && siteError.code !== 'PGRST116') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });

  let input;
  try { input = await readNewsPost(req, true); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }
  // 公開して足す・予約して足すのは admin だけ（LARU アカウント。member は下書き）
  const publishing = postPublishRefusal(ctx.scope, input);
  if (publishing) return publishing;

  // 本文に、広告の会社のコードがそのまま貼ってあったら、商品カードにする（lib/affiliate）
  const cards = await absorbForPost(ctx, siteId, input);

  // INSERT は service role（RLSバイパス）。user_id も設定。
  const { data, error } = await service.from('news_posts').insert({
    site_id: siteId,
    user_id: user.id,
    ...input,
    published: input.published ?? false,
    published_at: input.published_at || new Date().toISOString(),
  }).select().single();

  if (error) return NextResponse.json({ error: '記事を保存できませんでした' }, { status: 503 });
  return NextResponse.json({ post: data, ...(cards ? { cards } : {}) });
}
