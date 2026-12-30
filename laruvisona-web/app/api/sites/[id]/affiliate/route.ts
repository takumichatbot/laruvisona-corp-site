import { after, NextResponse } from 'next/server';
import { readContactBody } from '@/lib/contact-contract';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { addPasted, AffRefusal, placeMark, readPasted, removeItem, removeTable, saveAsp, saveItem, saveProfile, saveTable, viewAffiliate, type Work } from '@/lib/affiliate/service';
import { checkLinks } from '@/lib/affiliate/watch';
import { inboxOff, inboxOn, pasteDraft } from '@/lib/affiliate/inbox';
import { dropStock, firstStock, putStock, saveAuto, stopAuto } from '@/lib/affiliate/auto-store';
import { wordpress } from '@/lib/affiliate/wordpress';
import { readPlan } from '@/lib/hp-account/plan';
import { refAllowed } from '@/lib/referral/open';
import { hasServiceAccess } from '@/lib/subscription-access';
import { bringSitePhoto } from '@/lib/site-photo';

// アフィリエイト（LARU HP）。画面（Web の /laruHP/affiliate・アプリの hp.aff）が使う、読む・直すの口。2026-12-28
//
// GET  /api/sites/[id]/affiliate            … いまの様子を全部（道しるべ・商品・表・記事・押された数）
// POST /api/sites/[id]/affiliate { op, … }  … 直す。答えは、op ごと（中身は lib/affiliate/service.ts）
//
// 商品（広告のリンク）は、直すとすぐ公開ページに出る。公開中の記事に出ているものを直せるのは、会社の管理者だけ（記事の API と同じ決まり）
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function work(ctx: HpContext, siteId: string): Work {
  const s = ctx.scope, larubot = s.mode === 'larubot';
  return { db: ctx.db, service: ctx.service(), owner: siteOwner(s), userId: ctx.user.id, siteId, now: new Date(), can: { write: !larubot || s.perm === 'admin' || s.perm === 'member', admin: !larubot || s.perm === 'admin' } };
}
const refuse = (e: unknown, where: string) => {
  if (e instanceof AffRefusal) return NextResponse.json({ error: e.message, ...(e.field ? { field: e.field } : {}) }, { status: e.status });
  console.error(`[affiliate] ${where}`, e instanceof Error ? `${e.name} ${e.message}`.slice(0, 200) : 'unknown');
  return NextResponse.json({ error: 'できませんでした。時間をおいて、もう一度お試しください' }, { status: 503 });
};

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = companyRefusal(c.ctx.scope);
  if (refused) return refused;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'サイトが見つかりませんでした' }, { status: 404 });
  const w = work(c.ctx, id);
  try { return NextResponse.json({ ...await viewAffiliate(w), can: w.can, partner: refAllowed(c.ctx) }); } catch (e) { return refuse(e, 'GET'); }
}

type Body = Record<string, unknown>;
const OPS: Record<string, (w: Work, v: Body, ctx: HpContext) => Promise<unknown>> = {
  // 読むだけ（保存しない）
  read: async (_w, v) => readPasted(v.text),
  add: addPasted,
  profile: async (w, v) => { await saveProfile(w, v); return {}; },
  asp: async (w, v) => { await saveAsp(w, v); return {}; },
  item: async (w, v) => { const r = await saveItem(w, v); return { item: r.aff.items.find((x) => x.id === v.id) ?? null, care: r.care }; },
  item_drop: async (w, v) => { await removeItem(w, v); return {}; },
  table: saveTable,
  table_drop: async (w, v) => { await removeTable(w, v); return {}; },
  place: placeMark,
  check: (w, v) => checkLinks(w, v),
  // 自動で投稿：動き方（auto）・公開を待っている記事をやめる（auto_stop）・話のストック（lib/affiliate/auto.ts）
  auto: saveAuto, auto_stop: stopAuto, stock_put: putStock, stock_drop: dropStock, stock_first: firstStock,
  inbox: async (w, v) => (v.on === false ? inboxOff(w) : inboxOn(w)),
  draft: pasteDraft,
  wordpress: async (w, v, ctx) => {
    if (!w.can.write) throw new AffRefusal(403, 'この会社では閲覧のみの権限です。保存・変更はできません');
    const plan = await readPlan(ctx, 'subscription_status');
    if (!plan.ok) throw new AffRefusal(503, 'ご契約を確かめられませんでした');
    if (v.do === 'start' && !hasServiceAccess(plan.row?.subscription_status)) throw new AffRefusal(403, 'WordPress から移すのは、有料のプランで使えます');
    return wordpress(w, v, { later: (job) => after(job), pause: 150, bring: async (url, from) => { const r = await bringSitePhoto(ctx, url, from); return 'url' in r ? r.url : null; } });
  },
};
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = siteWriteRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope);
  if (refused) return refused;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'サイトが見つかりませんでした' }, { status: 404 });
  let body: Body;
  try { body = await readContactBody(req, 400_000); } catch { return NextResponse.json({ error: '入力を確かめてください（長すぎるか、形が違います）' }, { status: 400 }); }
  const op = typeof body.op === 'string' && Object.hasOwn(OPS, body.op) ? OPS[body.op] : null;
  if (!op) return NextResponse.json({ error: 'この操作は、使えません' }, { status: 400 });
  try { return NextResponse.json({ ok: true, ...(await op(work(c.ctx, id), body, c.ctx) as object) }); } catch (e) { return refuse(e, String(body.op)); }
}
