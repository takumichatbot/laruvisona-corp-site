import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { readSequenceBody, sequenceId, sequenceSiteId } from '@/lib/sequence-contract';
import { enroll } from '@/lib/sequences';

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
  // 送る相手（このサイトのお客さまで、メールアドレスのある方）と、動いている自動メールか
  const service = c.ctx.service();
  const [person, seq] = await Promise.all([
    service.from('contacts').select('id,email').eq('id', contactId).eq('site_id', siteId).maybeSingle(),
    service.from('hp_sequences').select('id').eq('site_id', siteId).eq('id', id).eq('active', true).is('deleted_at', null).maybeSingle(),
  ]);
  if (person.error || seq.error) return NextResponse.json({ error: '読み込めませんでした。時間をおいて、もう一度お試しください。' }, { status: 503 });
  if (!person.data?.email) return NextResponse.json({ error: 'メールアドレスのあるお客さまを選んでください。' }, { status: 400 });
  if (!seq.data) return NextResponse.json({ error: '先に、この自動メールを「動かす」にしてください。' }, { status: 400 });
  const done = await enroll(service, siteId, contactId, id);
  if (done === 'error') return NextResponse.json({ error: '送り始められませんでした。時間をおいて、もう一度お試しください。' }, { status: 503 });
  if (done === 'already') return NextResponse.json({ error: 'この方には、もう送り始めています。' }, { status: 409 });
  return NextResponse.json({ ok: true });
}
