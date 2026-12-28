import { NextResponse } from 'next/server';
import { validContactId } from '@/lib/contact-contract';
import { hpContext } from '@/lib/hp-account/context';
import { rosterOpen, rosterRef } from '@/lib/hp-account/customers-sync';
import { companyRefusal, siteOwner } from '@/lib/hp-account/scope';
import { LarubotApiError, hpServerClientFromEnv } from '@/lib/laru-auth/hp-server-client';
import type { RosterSeen } from '@/lib/roster';

/*
  お客さまの名簿（LARU で 1 つ。正本は larubot）。2026-12-28
    GET /api/contacts/roster            → { on } … この会社で使えるか（有料プランのどれか）
    GET /api/contacts/roster?id=<問い合わせ> → { on, ref, seen } … その方の、名簿での段階・タグ・次に連絡する日（読むだけ。名簿が答えないときは seen が null）
  メモと、連絡する日の書き置きは返さない（名簿では、担当でないスタッフに見せないことがあるため）
*/
export const dynamic = 'force-dynamic';
const say = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'no-store' } });
const CONTACT = 'id, site_id, type, name, email, phone, message, extra_fields, created_at';

export async function GET(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c, refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const cid = ctx.scope.mode === 'larubot' ? ctx.scope.cid : null, on = await rosterOpen(ctx.service(), cid), id = new URL(req.url).searchParams.get('id');
  if (id === null || !on || !cid) return say({ on });
  if (!validContactId(id)) return say({ error: '問い合わせを確認してください' }, 400);
  const row = await ctx.db.from('contacts').select(CONTACT).eq('id', id).maybeSingle();
  if (row.error) return say({ error: '問い合わせ情報を確認できませんでした' }, 503);
  const owner = siteOwner(ctx.scope), site = row.data ? await ctx.db.from('sites').select('id, settings_json').eq('id', row.data.site_id).eq(owner.column, owner.value).maybeSingle() : null;
  if (site?.error) return say({ error: '問い合わせ情報を確認できませんでした' }, 503);
  if (!row.data || !site?.data) return say({ error: '問い合わせが見つかりません' }, 404);
  const ref = rosterRef(row.data, site.data.settings_json, cid);
  if (!ref) return say({ on, ref: null, seen: null });
  let seen: RosterSeen | null = null;
  try {
    const got = (await hpServerClientFromEnv()?.lookCustomers(cid, [ref]))?.get(ref);
    if (got) seen = { here: got.here, stage: got.stage, tags: got.tags, follow: got.follow };
  } catch (e) { console.warn('[roster] 名簿での様子を読めませんでした', cid, e instanceof LarubotApiError ? `${e.status} ${e.code}` : (e as Error)?.message?.slice(0, 120)); }
  return say({ on, ref, seen });
}
