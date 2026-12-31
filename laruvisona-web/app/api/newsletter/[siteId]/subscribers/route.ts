import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { readContactBody } from '@/lib/contact-contract';
import { mailChoiceSoon } from '@/lib/mail-stop';
import { MAIL_ADD_MAX, MAIL_ADDRESS, type AddResult } from '@/lib/mail-list';

export async function GET(req: Request, { params }: { params: Promise<{ siteId: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  const { siteId } = await params;

  // Verify site belongs to user
  const { data: site, error: siteError } = await supabase.from('sites').select('id').eq('id', siteId).eq(owner.column, owner.value).single();
  if (siteError && siteError.code !== 'PGRST116') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });

  const { data, error } = await supabase
    .from('newsletter_subscribers')
    .select('id, email, name, subscribed_at, unsubscribed_at')
    .eq('site_id', siteId)
    .order('subscribed_at', { ascending: false });

  if (error) return NextResponse.json({ error: '登録者を読み込めませんでした' }, { status: 500 });

  return NextResponse.json({ subscribers: data || [] });
}

// 登録者を足す（お店の人が、管理画面かアプリから）。{ rows: [{ email, name? }] } → 足した数・もう登録されていた数・止めたままの数
// サイトの登録の口（/api/newsletter/subscribe）とは分ける：あちらは、ご本人が押す所（1 時間に 5 回まで・止めた方がもう一度登録すると、また届く）。
// こちらは、止めた方を戻さない（配信を止めた方に、また送ってしまわないように）
export async function POST(req: Request, { params }: { params: Promise<{ siteId: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);
  const { siteId } = await params;
  const bad = (error: string) => NextResponse.json({ error }, { status: 400 });

  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 300_000); } catch { return bad('一度に足せる数を超えています。分けて足してください'); }
  if (!Array.isArray(body.rows) || !body.rows.length) return bad('足す方を入れてください');
  if (body.rows.length > MAIL_ADD_MAX) return bad(`一度に足せるのは ${MAIL_ADD_MAX} 人までです`);
  const people = new Map<string, string>();
  for (const x of body.rows as unknown[]) {
    const v = x && typeof x === 'object' ? x as Record<string, unknown> : {}, email = typeof v.email === 'string' ? v.email.trim().toLowerCase() : '';
    if (!MAIL_ADDRESS.test(email) || email.length > 254) return bad(`メールアドレスを確認してください${email ? `（${email.slice(0, 60)}）` : ''}`);
    if (!people.has(email)) people.set(email, typeof v.name === 'string' ? v.name.replace(/\s+/g, ' ').trim().slice(0, 100) : '');
  }

  const { data: site, error: siteError } = await supabase.from('sites').select('id').eq('id', siteId).eq(owner.column, owner.value).single();
  if (siteError && siteError.code !== 'PGRST116') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });

  const emails = [...people.keys()], known = new Map<string, boolean>();
  for (let i = 0; i < emails.length; i += 100) {
    const { data, error } = await supabase.from('newsletter_subscribers').select('email, unsubscribed_at').eq('site_id', siteId).in('email', emails.slice(i, i + 100));
    if (error) return NextResponse.json({ error: '登録者を確認できませんでした。まだ 1 人も足していません' }, { status: 503 });
    for (const x of (data ?? []) as Array<{ email: string; unsubscribed_at: string | null }>) known.set(x.email.toLowerCase(), !!x.unsubscribed_at);
  }
  const fresh = emails.filter((x) => !known.has(x)), now = new Date().toISOString();
  if (fresh.length) {
    const { error } = await ctx.service().from('newsletter_subscribers')
      .upsert(fresh.map((email) => ({ site_id: siteId, email, name: people.get(email) || null, subscribed_at: now, unsubscribed_at: null })), { onConflict: 'site_id,email', ignoreDuplicates: true });
    if (error) return NextResponse.json({ error: '登録者を足せませんでした。時間をおいて、もう一度お試しください' }, { status: 500 });
  }
  const stopped = [...known.values()].filter(Boolean).length;
  return NextResponse.json({ added: fresh.length, already: known.size - stopped, stopped } satisfies AddResult);
}

export async function DELETE(req: Request, { params }: { params: Promise<{ siteId: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  const { siteId } = await params;
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 2_000); } catch { return NextResponse.json({ error: 'メールアドレスを確認してください' }, { status: 400 }); }
  if (Object.keys(body).some(key => key !== 'email')) return NextResponse.json({ error: 'メールアドレスを確認してください' }, { status: 400 });
  const email = body.email;
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) {
    return NextResponse.json({ error: 'メールアドレスを確認してください' }, { status: 400 });
  }

  const { data: site, error: siteError } = await supabase.from('sites').select('id').eq('id', siteId).eq(owner.column, owner.value).single();
  if (siteError && siteError.code !== 'PGRST116') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });

  const { data, error } = await supabase
    .from('newsletter_subscribers')
    .update({ unsubscribed_at: new Date().toISOString() })
    .eq('site_id', siteId)
    .eq('email', email.toLowerCase())
    .select('id');

  if (error || data?.length !== 1) return NextResponse.json({ error: '配信を解除できませんでした' }, { status: 500 });
  await mailChoiceSoon(ctx.service(), siteId, email.toLowerCase(), false);
  return NextResponse.json({ ok: true });
}
