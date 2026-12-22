import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { readSequenceBody, sequenceId, sequenceSiteId } from '@/lib/sequence-contract';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(req: Request) {
  let body, siteId: string, id: string, contactId: string;
  try {
    body = await readSequenceBody(req, 10_000);
    siteId = sequenceSiteId(body.siteId);
    id = sequenceId(body.sequenceId);
    if (typeof body.contactId !== 'string' || !UUID.test(body.contactId)) throw Error('顧客を確認してください');
    contactId = body.contactId;
  } catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }

  const c = await hpContext();
  if (!c.ok) return c.response.status === 401 ? NextResponse.json({ error: 'ログインしてください' }, { status: 401 }) : c.response;
  const refused = siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  const owner = siteOwner(c.ctx.scope);
  const { data: site, error } = await c.ctx.db.from('sites').select('id').eq('id', siteId).eq(owner.column, owner.value).single();
  if (error || !site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  const { data, error: enrollError } = await c.ctx.service().rpc('laruhp_sequence_enroll_specific', {
    p_contact: contactId, p_site: siteId, p_sequence: id,
  });
  if (enrollError) return NextResponse.json({ error: '顧客を登録できませんでした' }, { status: 500 });
  if (!(data as { enrolled?: boolean } | null)?.enrolled) return NextResponse.json({ error: 'この顧客は登録済みです' }, { status: 409 });
  return NextResponse.json({ ok: true });
}
