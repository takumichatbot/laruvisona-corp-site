import { NextResponse } from 'next/server';
import { hpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, siteAdminRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { foldCrm, oldCrm, parseContactUpdate, readContactBody, validContactId } from '@/lib/contact-contract';
import { dropSoon, moveSoon, rosterOpen, rosterRef } from '@/lib/hp-account/customers-sync';

const databaseError = () => NextResponse.json(
  { error: '問い合わせ情報を確認できませんでした', code: 'database_error' },
  { status: 503 },
);

export async function GET(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const refused = companyRefusal(ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  const { searchParams } = new URL(req.url);
  const siteId = searchParams.get('siteId');
  // type=booking で予約だけ（予約の画面）。limit は 1〜1000（既定 200。CRM の画面は多めに読む）
  const type = searchParams.get('type');
  if (type !== null && type !== 'contact' && type !== 'booking') return NextResponse.json({ error: '種類を確認してください' }, { status: 400 });
  const limitRaw = Number(searchParams.get('limit') ?? 200);
  const limit = Number.isInteger(limitRaw) && limitRaw >= 1 && limitRaw <= 1000 ? limitRaw : 200;

  const { data: sites, error: sitesError } = await supabase.from('sites').select('id, settings_json').eq(owner.column, owner.value);
  if (sitesError) return databaseError();
  const siteIds = (sites || []).map(s => s.id);
  // お客さまの名簿（LARU で 1 つ）を使える会社か。roster：名簿での番号。付いている問い合わせは、タグ・メモ・連絡する日を名簿で見る（lib/hp-account/customers-sync.ts）
  const cid = ctx.scope.mode === 'larubot' ? ctx.scope.cid : null, roster = await rosterOpen(ctx.service(), cid);
  if (!siteIds.length) return NextResponse.json({ contacts: [], ...(roster ? { roster } : {}) });

  let query = supabase
    .from('contacts')
    .select('*')
    .in('site_id', siteIds)
    // 予約表の予約は、予約の画面にある（自動のメールを送るために作った行は、ここには出さない。lib/sequences.ts）
    .is('extra_fields->>appointment_id', null)
    .order('created_at', { ascending: false })
    .limit(limit);

  if (siteId) query = query.eq('site_id', siteId);
  if (type) query = query.eq('type', type);

  const { data, error: contactsError } = await query;
  if (contactsError) return databaseError();
  if (!roster || !cid) return NextResponse.json({ contacts: (data || []).map(foldCrm) });
  const settings = new Map((sites || []).map(s => [s.id, s.settings_json]));
  return NextResponse.json({ roster, contacts: (data || []).map((row) => { const ref = rosterRef(row, settings.get(row.site_id), cid); return { ...foldCrm(row), ...(ref ? { roster: ref } : {}) }; }) });
}

export async function PATCH(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  // LARU アカウント：問い合わせの更新は admin と member
  const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  let parsed;
  try {
    parsed = parseContactUpdate(await readContactBody(req, 20_000));
  } catch (error) {
    return NextResponse.json({ error: (error as Error).message }, { status: 400 });
  }
  const { id, updates } = parsed;

  const { data: sites, error: sitesError } = await supabase.from('sites').select('id').eq(owner.column, owner.value);
  if (sitesError) return databaseError();
  const siteIds = (sites || []).map(s => s.id);
  if (!siteIds.length) return NextResponse.json({ error: '問い合わせが見つかりません' }, { status: 404 });

  // 前の CRM の画面の値が残っている行は、ここで 1 か所にまとめる（lib/contact-contract.ts の oldCrm）
  let moved: ReturnType<typeof oldCrm> = null;
  if (Object.keys(updates).some((k) => k.startsWith('crm_'))) {
    const cur = await supabase.from('contacts').select('crm_status, crm_note, crm_followup_at, extra_fields').eq('id', id).in('site_id', siteIds).maybeSingle();
    if (cur.error) return databaseError();
    if (cur.data) moved = oldCrm(cur.data);
  }

  const { data: updated, error } = await supabase
    .from('contacts')
    .update({ ...moved, ...updates })
    .eq('id', id)
    .in('site_id', siteIds)
    .select('id');
  if (error) return databaseError();
  if (!updated || updated.length !== 1) return NextResponse.json({ error: '問い合わせが見つかりません' }, { status: 404 });
  if (['crm_tags', 'crm_note', 'crm_followup_at'].some((k) => k in updates)) await moveSoon(ctx.service(), id);
  return NextResponse.json({ ok: true });
}

export async function DELETE(req: Request) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  // LARU アカウント：問い合わせを消すのは admin だけ
  const refused = siteAdminRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  const supabase = ctx.db;
  const owner = siteOwner(ctx.scope);

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!validContactId(id)) return NextResponse.json({ error: '問い合わせを確認してください' }, { status: 400 });

  const { data: sites, error: sitesError } = await supabase.from('sites').select('id').eq(owner.column, owner.value);
  if (sitesError) return databaseError();
  const siteIds = (sites || []).map(s => s.id);
  if (!siteIds.length) return NextResponse.json({ error: '問い合わせが見つかりません' }, { status: 404 });

  const { data: deleted, error } = await supabase
    .from('contacts')
    .delete()
    .eq('id', id)
    .in('site_id', siteIds)
    .select('id');
  if (error) return databaseError();
  if (!deleted || deleted.length !== 1) return NextResponse.json({ error: '問い合わせが見つかりません' }, { status: 404 });
  if (ctx.scope.mode === 'larubot') await dropSoon(ctx.scope.cid, [`contact:${id}`]);
  return NextResponse.json({ ok: true });
}
