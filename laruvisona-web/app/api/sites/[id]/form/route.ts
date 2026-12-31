import { NextResponse } from 'next/server';
import { readContactBody } from '@/lib/contact-contract';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { readPlan } from '@/lib/hp-account/plan';
import { companyChangedRefusal, companyRefusal, scopeCid, siteWriteRefusal } from '@/lib/hp-account/scope';
import { formState, syncSiteForms, type FormState } from '@/lib/hp-account/site-form-sync';
import { laruFormsOn } from '@/lib/site-form';
import { siteNotifyEmail } from '@/lib/site-notify';
import { hasServiceAccess } from '@/lib/subscription-access';
import type { SupabaseClient } from '@supabase/supabase-js';

// 問い合わせの欄の「届け方」（larubot の「Web の返事 13」。編集の画面が使う）。LARU アカウントの形だけ
//
// GET  /api/sites/[id]/form?block=<節の番号>
//   … メールの届け先・いまのつながり（LARUbot の画面の URL・届いた数・見本の中身・「メールで受け取る」に戻すときに写す項目）
// POST /api/sites/[id]/form { block }
//   … 「LARUbot とつなぐ」を保存したあとで呼ぶ：larubot にフォームを用意して、GET と同じ答えを返す（もうあれば、替わった分だけを送る）
// 届いたお問い合わせの中身は、ここには来ない（larubot が返すのは、数と時刻だけ）
export const dynamic = 'force-dynamic';

const COLUMNS = 'id, name, slug, custom_domain, user_id, company_public_id, settings_json, blocks_json';
const gone = () => NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
const BLOCK = /^[^\u0000-\u001f]{1,200}$/;

async function answer(ctx: HpContext, cid: string, id: string, block: string) {
  const db = ctx.service();
  const [{ data: site, error }, plan] = await Promise.all([
    db.from('sites').select(COLUMNS).eq('id', id).eq('company_public_id', cid).maybeSingle(),
    readPlan(ctx, 'subscription_status'),
  ]);
  if (error || !plan.ok) return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return gone();
  const notify = await siteNotifyEmail(db as unknown as SupabaseClient, site).catch(() => null);
  let state: FormState | null = null;
  try { state = await formState(site, cid, block); } catch (e) { console.error('[site-form] いまのフォームを読めません', id, (e as Error)?.message); }
  return NextResponse.json({ available: laruFormsOn(cid), paid: hasServiceAccess(plan.row?.subscription_status), notify, linked: state?.linked ?? null, form: state?.form ?? null, ...(state ? {} : { unavailable: true }) });
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const cid = scopeCid(ctx.scope);
  if (ctx.mode !== 'larubot') return gone();
  const refused = companyRefusal(ctx.scope);
  if (refused || !cid) return refused ?? gone();
  const block = new URL(req.url).searchParams.get('block') ?? '';
  if (!BLOCK.test(block)) return NextResponse.json({ error: '節を確認してください' }, { status: 400 });
  return answer(ctx, cid, (await params).id, block);
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const { ctx } = c;
  const cid = scopeCid(ctx.scope);
  if (ctx.mode !== 'larubot' || !cid) return gone();
  const refused = siteWriteRefusal(ctx.scope) ?? companyChangedRefusal(req, ctx.scope);
  if (refused) return refused;
  let block = '';
  try { block = String((await readContactBody(req, 4000)).block ?? ''); } catch { /* 下で断る */ }
  if (!BLOCK.test(block)) return NextResponse.json({ error: '節を確認してください' }, { status: 400 });
  if (!laruFormsOn(cid)) return NextResponse.json({ error: 'いまは、LARUbot とつなげません。', code: 'forms_off' }, { status: 503 });
  const { id } = await params;
  const r = await syncSiteForms(ctx.service(), cid, id, 'linked');
  if (r.kind === 'failed') return NextResponse.json({ error: 'LARUbot とつなげませんでした。少し時間をおいて、もう一度お試しください。', code: r.code ?? 'failed' }, { status: 503 });
  return answer(ctx, cid, id, block);
}
