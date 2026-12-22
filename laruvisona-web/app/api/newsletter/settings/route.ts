import { NextResponse } from 'next/server';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, ownerArg, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { readNewsletterBody } from '@/lib/newsletter-contract';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

// ログイン（今の形は Supabase、LARU アカウントの形は larubot のトークン）と、サイトが本人（会社）のものか。
// 読むのは会社の人、止める・再開するのは admin と member（画面の会社 x-laru-cid が違えば 409）
async function ownerSite(req: Request, siteId: string, write: boolean): Promise<{ response: Response; ctx?: undefined; site?: undefined } | { response?: undefined; ctx: HpContext; site: { id: string; settings_json: unknown } }> {
  const c = await hpContext();
  if (!c.ok) return { response: c.response.status === 401 ? NextResponse.json({ error: 'ログインしてください' }, { status: 401 }) : c.response };
  const refused = write ? (siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope)) : companyRefusal(c.ctx.scope);
  if (refused) return { response: refused };
  const owner = siteOwner(c.ctx.scope);
  const { data: site, error } = await c.ctx.db.from('sites').select('id,settings_json').eq('id', siteId).eq(owner.column, owner.value).single();
  if (error || !site) return { response: NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 }) };
  return { ctx: c.ctx, site };
}

export async function GET(req: Request) {
  const siteId = new URL(req.url).searchParams.get('siteId') || '';
  if (!UUID.test(siteId)) return NextResponse.json({ error: 'サイトを確認してください' }, { status: 400 });
  const auth = await ownerSite(req, siteId, false);
  if (auth.response) return auth.response;
  const settings = auth.site.settings_json as Record<string, unknown> | null;
  return NextResponse.json({ paused: settings?.newsletter_paused === true });
}

export async function POST(req: Request) {
  let body;
  try { body = await readNewsletterBody(req, 5_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  if (typeof body.siteId !== 'string' || !UUID.test(body.siteId) || typeof body.paused !== 'boolean') {
    return NextResponse.json({ error: '入力を確認してください' }, { status: 400 });
  }
  const auth = await ownerSite(req, body.siteId, true);
  if (auth.response) return auth.response;
  const { data, error } = await auth.ctx.service().rpc('laruhp_newsletter_set_paused', {
    p_site: body.siteId, ...ownerArg(auth.ctx.scope), p_paused: body.paused,
  });
  if (error || !(data as { ok?: boolean } | null)?.ok) return NextResponse.json({ error: '設定を保存できませんでした' }, { status: 500 });
  return NextResponse.json({ ok: true, paused: body.paused });
}
