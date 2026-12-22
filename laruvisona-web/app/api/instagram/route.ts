import { NextResponse } from 'next/server';
import { hpContext, hpServiceDb } from '@/lib/hp-account/context';
import { readContactBody } from '@/lib/contact-contract';
import { siteAdminRefusal } from '@/lib/hp-account/scope';
import { instagramMedia } from '@/lib/instagram-feed';
import { linkInstagram } from '@/lib/instagram-link';

// Instagram の連携（人ごと）。つなぐと、会社（今の形では本人）のサイトの「Instagram」の節に、最新の投稿が出る（lib/instagram-feed.ts）

/** GET /api/instagram — つないでいるか・最新の投稿 */
export async function GET() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const user = c.ctx.user;

  const { data: profile, error: profileError } = await c.ctx.db.from('profiles').select('instagram_access_token, instagram_username').eq('id', user.id).single();
  if (profileError) return NextResponse.json({ error: 'Instagram設定を確認できませんでした' }, { status: 503 });

  const me = profile as { instagram_access_token?: string | null; instagram_username?: string | null } | null;
  const token = me?.instagram_access_token;
  // 鍵が切れると、鍵だけ消してユーザー名を残す（つなぎ直しを案内する）
  if (!token) return NextResponse.json({ connected: false, expired: !!me?.instagram_username, username: me?.instagram_username ?? null, media: [] });

  const r = await instagramMedia(token);
  if (r.ok) return NextResponse.json({ connected: true, username: me?.instagram_username ?? null, media: r.media });
  if (!r.expired) return NextResponse.json({ error: 'Instagram に確かめられませんでした', media: [] }, { status: 503 });
  const cleared = await c.ctx.db.from('profiles').update({ instagram_access_token: null }).eq('id', user.id).select('id');
  if (cleared.error || cleared.data?.length !== 1) {
    return NextResponse.json({ error: '期限切れの接続情報を更新できませんでした' }, { status: 503 });
  }
  return NextResponse.json({ connected: false, expired: true, username: me?.instagram_username ?? null, media: [] });
}

/** POST /api/instagram — アクセストークンを確かめて、つなぐ */
export async function POST(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { user, scope } = c.ctx;
  // つなぐと公開中のサイトの見え方が変わるので、公開と同じく管理者だけ
  const refused = siteAdminRefusal(scope);
  if (refused) return refused;

  const body = await readContactBody(req, 8_000).catch(() => null);
  const access_token = typeof body?.access_token === 'string' ? body.access_token.trim() : '';
  if (access_token.length < 16 || access_token.length > 4096 || /[\u0000-\u001f\u007f]/.test(access_token)) {
    return NextResponse.json({ error: 'アクセストークンを確かめてください' }, { status: 400 });
  }

  let verify: Response;
  try {
    verify = await fetch(`https://graph.instagram.com/me?fields=id,username&access_token=${encodeURIComponent(access_token)}`, { signal: AbortSignal.timeout(12_000) });
  } catch {
    return NextResponse.json({ error: 'Instagram につながりませんでした。時間をおいて、もう一度お試しください' }, { status: 503 });
  }
  if (!verify.ok) return NextResponse.json({ error: 'このアクセストークンでは、つなげませんでした。プロアカウントか・期限が切れていないか・貼り付けた文字が全部入っているかを、確かめてください' }, { status: 400 });

  const igUser = await verify.json().catch(() => null) as { id?: unknown; username?: unknown } | null;
  if (!igUser || typeof igUser.id !== 'string' || typeof igUser.username !== 'string' || igUser.username.length > 100) {
    return NextResponse.json({ error: 'Instagram の答えを読めませんでした。時間をおいて、もう一度お試しください' }, { status: 502 });
  }

  const { data: updated, error } = await c.ctx.db.from('profiles')
    .update({ instagram_access_token: access_token, instagram_username: igUser.username }).eq('id', user.id).select('id');
  if (error || updated?.length !== 1) return NextResponse.json({ error: 'Instagram設定を保存できませんでした' }, { status: 503 });
  // 会社のサイトに出す Instagram を、これにする（書けなくても、つなぐことはできている。作った人・使った人から探して出す）
  const link = await linkInstagram(hpServiceDb(), scope, user.id, { by: user.id, username: igUser.username });
  if (!link.ok) console.warn('[instagram] サイトとの結び付きを、全部は書けませんでした');
  return NextResponse.json({ ok: true, username: igUser.username });
}

/** DELETE /api/instagram — 連携を外す */
export async function DELETE() {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { user, scope } = c.ctx;

  const { error } = await c.ctx.db.from('profiles').update({ instagram_access_token: null, instagram_username: null }).eq('id', user.id);
  if (error) return NextResponse.json({ error: 'Instagram設定を保存できませんでした' }, { status: 503 });
  if (scope.mode !== 'larubot' || scope.cid) await linkInstagram(hpServiceDb(), scope, user.id, null);
  return NextResponse.json({ ok: true });
}
