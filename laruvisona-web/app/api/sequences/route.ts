import { NextResponse } from 'next/server';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, ownerArg, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { readPlan } from '@/lib/hp-account/plan';
import { getSequenceLimit } from '@/lib/plan-limits';
import {
  fromStored, parseSequenceCreate, parseSequencePatch, readSequenceBody, sequenceId, sequenceSiteId, sequenceTemplates, toStored,
  type SequenceRecord, type StoredStep,
} from '@/lib/sequence-contract';
import { bookingPublicUrl } from '@/lib/scheduling/setup';
import { linkedInbox } from '@/lib/site-form';

/** 表の形（trigger と、最初のメールの印。lib/sequence-contract.ts の toStored・fromStored で、画面の形と行き来する） */
type DbSequence = { id: string; name: string; trigger: string; steps: StoredStep[]; active: boolean; created_at: string };

// ログイン（今の形は Supabase、LARU アカウントの形は larubot のトークン）と、サイトが本人（会社）のものか。
// 読むのは会社の人、作る・変える・消すのは admin と member（画面の会社 x-laru-cid が違えば 409）
async function owner(req: Request, siteId: string, write: boolean): Promise<{ response: Response; ctx?: undefined } | { response?: undefined; ctx: HpContext }> {
  const c = await hpContext();
  if (!c.ok) return { response: c.response.status === 401 ? NextResponse.json({ error: 'ログインしてください' }, { status: 401 }) : c.response };
  const refused = write ? (siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope)) : companyRefusal(c.ctx.scope);
  if (refused) return { response: refused };
  const o = siteOwner(c.ctx.scope);
  const { data, error } = await c.ctx.db.from('sites').select('id').eq('id', siteId).eq(o.column, o.value).single();
  if (error || !data) return { response: NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 }) };
  return { ctx: c.ctx };
}

/**
 * 料金ページで売っている本数を、作る側でも守る。
 * すでに上限を超えて持っている人からは取り上げない（増やせないだけ）。
 */
async function sequenceQuota(
  ctx: HpContext,
  email: string | null | undefined,
  siteId: string,
): Promise<{ response?: NextResponse }> {
  const adminEmails = [process.env.ADMIN_EMAIL, process.env.NEXT_PUBLIC_ADMIN_EMAIL]
    .filter(Boolean).join(',').split(',').map(e => e.trim().toLowerCase()).filter(Boolean);
  if (adminEmails.includes((email || '').toLowerCase())) return {};

  // 契約（今の形は人の profiles、LARU アカウントの形は会社の契約）
  const contract = await readPlan(ctx, 'plan', { requireProfile: true });
  if (!contract.ok) return { response: NextResponse.json({ error: 'ご契約を確認できませんでした' }, { status: 503 }) };
  const profile = contract.row;

  const limit = getSequenceLimit((profile?.plan as string | null) ?? null);
  if (limit === 0) {
    return { response: NextResponse.json({
      error: 'plan_required',
      message: '自動で送るメールは、Lite 以上のプランで使えます。',
    }, { status: 403 }) };
  }

  const { count, error: countError } = await ctx.service()
    .from('hp_sequences').select('id', { count: 'exact', head: true })
    .eq('site_id', siteId).is('deleted_at', null);
  if (countError) return { response: NextResponse.json({ error: '本数を確認できませんでした' }, { status: 503 }) };
  if ((count ?? 0) >= limit) {
    return { response: NextResponse.json({
      error: 'limit_reached',
      message: `いまのプランで作れる自動メールは、${limit} 件までです。`,
    }, { status: 403 }) };
  }
  return {};
}

function output(stored: DbSequence, count = 0, sent = { sentCount: 0, lastSentAt: null as string | null }): SequenceRecord {
  const row = fromStored(stored);
  return {
    id: row.id, name: row.name, trigger: row.trigger, steps: row.steps, active: row.active,
    enrolledCount: count, sentCount: sent.sentCount, lastSentAt: sent.lastSentAt, createdAt: row.created_at,
  };
}

export async function GET(req: Request) {
  let siteId: string;
  try { siteId = sequenceSiteId(new URL(req.url).searchParams.get('siteId')); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }
  const auth = await owner(req, siteId, false);
  if (auth.response) return auth.response;
  const service = auth.ctx.service();
  const { data, error } = await service.from('hp_sequences').select('id,name,trigger,steps,active,created_at').eq('site_id', siteId).is('deleted_at', null).order('created_at');
  if (error) return NextResponse.json({ error: '読み込めませんでした。時間をおいて、もう一度お試しください。' }, { status: 503 });
  const rows = (data || []) as DbSequence[];
  const counts = new Map<string, number>();
  if (rows.length) {
    const { data: enrollments, error: countError } = await service.from('hp_sequence_enrollments').select('sequence_id').eq('site_id', siteId).in('state', ['queued', 'processing']);
    if (countError) return NextResponse.json({ error: '登録数を読み込めませんでした' }, { status: 500 });
    for (const item of enrollments || []) counts.set(item.sequence_id, (counts.get(item.sequence_id) || 0) + 1);
  }

  // 実際に送れているか。作っただけで動いていない状態を、画面から確かめられるようにする。
  const sent = new Map<string, { sentCount: number; lastSentAt: string | null }>();
  if (rows.length) {
    const { data: deliveries } = await service
      .from('hp_sequence_deliveries')
      .select('sent_at, hp_sequence_enrollments!inner(sequence_id, site_id)')
      .eq('hp_sequence_enrollments.site_id', siteId)
      .order('sent_at', { ascending: false })
      .limit(1000);
    for (const row of (deliveries || []) as unknown as { sent_at: string; hp_sequence_enrollments: { sequence_id: string } }[]) {
      const key = row.hp_sequence_enrollments?.sequence_id;
      if (!key) continue;
      const current = sent.get(key) || { sentCount: 0, lastSentAt: null };
      current.sentCount += 1;
      if (!current.lastSentAt || row.sent_at > current.lastSentAt) current.lastSentAt = row.sent_at;
      sent.set(key, current);
    }
  }

  // よく使う形（お店の名前・予約のページ・Google の口コミのページを入れた文）と、予約表で受けているか
  const [own, me, calendar] = await Promise.all([
    service.from('sites').select('name,slug,custom_domain,settings_json').eq('id', siteId).maybeSingle(),
    service.from('profiles').select('gmb_place_id').eq('id', auth.ctx.user.id).maybeSingle(),
    service.from('hp_booking_calendars').select('on:config->enabled').eq('site_id', siteId).maybeSingle(),
  ]);
  const site = own.data as { name: string | null; slug: string | null; custom_domain: string | null; settings_json: unknown } | null, place = (me.data as { gmb_place_id?: string | null } | null)?.gmb_place_id ?? '';
  const schedule = (calendar.data as { on?: unknown } | null)?.on === true;
  return NextResponse.json({
    sequences: rows.map(row => output(row, counts.get(row.id) || 0, sent.get(row.id) || { sentCount: 0, lastSentAt: null })),
    templates: sequenceTemplates({
      shop: site?.name?.trim() || '当店', ...(schedule && site ? { reserve: bookingPublicUrl(site) } : {}),
      ...(/^[A-Za-z0-9_-]{10,300}$/.test(place) ? { review: `https://search.google.com/local/writereview?placeid=${place}` } : {}),
    }),
    schedule,
    // お問い合わせの欄を LARUbot とつないでいる：届いた分は LARUbot に入り、お返事も LARUbot が送る
    linked: !!linkedInbox(site?.settings_json),
  });
}

export async function POST(req: Request) {
  let input;
  try { input = parseSequenceCreate(await readSequenceBody(req)); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }
  const auth = await owner(req, input.siteId, true);
  if (auth.response) return auth.response;
  const quota = await sequenceQuota(auth.ctx, auth.ctx.user.email, input.siteId);
  if (quota.response) return quota.response;
  const { data, error } = await auth.ctx.service().from('hp_sequences').insert({
    id: input.id, site_id: input.siteId, user_id: auth.ctx.user.id, name: input.name, ...toStored(input.trigger, input.steps), active: false,
  }).select('id,name,trigger,steps,active,created_at').single();
  if (error || !data) return NextResponse.json({ error: '保存できませんでした。時間をおいて、もう一度お試しください。' }, { status: 500 });
  return NextResponse.json({ sequence: output(data as DbSequence) });
}

export async function PATCH(req: Request) {
  const url = new URL(req.url);
  let siteId: string, id: string, updates;
  try {
    siteId = sequenceSiteId(url.searchParams.get('siteId'));
    id = sequenceId(url.searchParams.get('sequenceId'));
    updates = parseSequencePatch(await readSequenceBody(req));
  } catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }
  const auth = await owner(req, siteId, true);
  if (auth.response) return auth.response;
  const service = auth.ctx.service();
  if (Object.keys(updates).length === 1 && updates.active !== undefined) {
    const { data: result, error: rpcError } = await service.rpc('laruhp_sequence_set_active', {
      p_site: siteId, ...ownerArg(auth.ctx.scope), p_sequence: id, p_active: updates.active,
    });
    if (rpcError) return NextResponse.json({ error: '更新できませんでした' }, { status: 500 });
    if (!(result as { ok?: boolean } | null)?.ok) return NextResponse.json({ error: 'この自動メールは、見つかりませんでした。' }, { status: 404 });
    const { data: row, error: readError } = await service.from('hp_sequences').select('id,name,trigger,steps,active,created_at')
      .eq('site_id', siteId).eq('id', id).single();
    if (readError || !row) return NextResponse.json({ error: '更新結果を確認できませんでした' }, { status: 500 });
    return NextResponse.json({ sequence: output(row as DbSequence) });
  }
  // 「来店の次の日」の印は最初のメールに入っているので、きっかけか文だけを変えるときも、いまの内容と合わせて書く
  let stored: { trigger?: string; steps?: StoredStep[] } = {};
  if (updates.trigger !== undefined || updates.steps !== undefined) {
    const now = await service.from('hp_sequences').select('trigger,steps').eq('site_id', siteId).eq('id', id).is('deleted_at', null).maybeSingle();
    if (now.error) return NextResponse.json({ error: '更新できませんでした' }, { status: 500 });
    if (!now.data) return NextResponse.json({ error: 'この自動メールは、見つかりませんでした。' }, { status: 404 });
    const cur = fromStored(now.data as { trigger: string; steps: StoredStep[] });
    stored = toStored(updates.trigger ?? cur.trigger, updates.steps ?? cur.steps);
  }
  // 今の形は作った人のもの（user_id）。LARU アカウントの形は会社のサイトのもの（サイトは owner で確かめた）
  let update = service.from('hp_sequences').update({ ...updates, ...stored, updated_at: new Date().toISOString() })
    .eq('site_id', siteId).eq('id', id);
  if (auth.ctx.scope.mode === 'supabase') update = update.eq('user_id', auth.ctx.user.id);
  const { data, error } = await update.is('deleted_at', null).select('id,name,trigger,steps,active,created_at');
  if (error) return NextResponse.json({ error: '更新できませんでした' }, { status: 500 });
  if (data?.length !== 1) return NextResponse.json({ error: 'この自動メールは、見つかりませんでした。' }, { status: 404 });
  return NextResponse.json({ sequence: output(data[0] as DbSequence) });
}

export async function DELETE(req: Request) {
  const url = new URL(req.url);
  let siteId: string, id: string;
  try { siteId = sequenceSiteId(url.searchParams.get('siteId')); id = sequenceId(url.searchParams.get('sequenceId')); }
  catch (error) { return NextResponse.json({ error: (error as Error).message }, { status: 400 }); }
  const auth = await owner(req, siteId, true);
  if (auth.response) return auth.response;
  const { data, error } = await auth.ctx.service().rpc('laruhp_sequence_delete', {
    p_site: siteId, ...ownerArg(auth.ctx.scope), p_sequence: id,
  });
  if (error) return NextResponse.json({ error: '削除できませんでした' }, { status: 500 });
  if (!(data as { ok?: boolean } | null)?.ok) return NextResponse.json({ error: 'この自動メールは、見つかりませんでした。' }, { status: 404 });
  return NextResponse.json({ ok: true });
}
