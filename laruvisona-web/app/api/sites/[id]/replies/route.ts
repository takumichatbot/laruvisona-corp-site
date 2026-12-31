import { NextResponse } from 'next/server';
import { readContactBody } from '@/lib/contact-contract';
import { hpContext } from '@/lib/hp-account/context';
import { companyRefusal, siteOwner, siteWriteRefusal } from '@/lib/hp-account/scope';
import { REPLY_TEMPLATES_KEY, dropReply, putReply, replyTemplates, type ReplyTemplate } from '@/lib/reply-templates';

// 問い合わせの返信に使う定型文（サイトごと）。2026-12-31
// POST /api/sites/[id]/replies { op: 'put', label, body, was? } … 足す・直す（同じ名前なら、文を差し替える。was：直す前の名前）
//                              { op: 'drop', label }            … 消す
// 読むのは GET /api/sites・/api/sites/[id]（settings_json.replyTemplates。lib/reply-templates.ts）
export const dynamic = 'force-dynamic';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const c = await hpContext();
  if (!c.ok) return c.response;
  const refused = companyRefusal(c.ctx.scope) ?? siteWriteRefusal(c.ctx.scope);
  if (refused) return refused;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'サイトが見つかりませんでした' }, { status: 404 });
  let input: Record<string, unknown>;
  try { input = await readContactBody(req); } catch (e) { return NextResponse.json({ error: (e as Error).message }, { status: 400 }); }
  const label = typeof input.label === 'string' ? input.label : '', body = typeof input.body === 'string' ? input.body : '';
  if (input.op !== 'put' && input.op !== 'drop') return NextResponse.json({ error: '操作を確かめてください' }, { status: 400 });

  // 読んでから書くまでに、ほかの保存（制作スタジオなど）が入っていたら、読み直してもう一度
  const owner = siteOwner(c.ctx.scope), db = c.ctx.db;
  for (let i = 0; i < 5; i++) {
    const { data, error } = await db.from('sites').select('settings_json, updated_at').eq('id', id).eq(owner.column, owner.value).maybeSingle();
    if (error) return NextResponse.json({ error: 'サイトを読み込めませんでした' }, { status: 503 });
    if (!data) return NextResponse.json({ error: 'サイトが見つかりませんでした' }, { status: 404 });
    const settings = (data.settings_json && typeof data.settings_json === 'object' && !Array.isArray(data.settings_json) ? data.settings_json : {}) as Record<string, unknown>;
    const cur = replyTemplates(settings);
    let next: ReplyTemplate[];
    if (input.op === 'put') {
      const r = putReply(cur, label, body, typeof input.was === 'string' ? input.was : '');
      if ('error' in r) return NextResponse.json({ error: r.error, field: r.field }, { status: 400 });
      next = r.list;
    } else next = dropReply(cur, label);
    const w = await db.from('sites').update({ settings_json: { ...settings, [REPLY_TEMPLATES_KEY]: next } }).eq('id', id).eq(owner.column, owner.value).eq('updated_at', data.updated_at).select('id');
    if (w.error) return NextResponse.json({ error: '保存できませんでした' }, { status: 503 });
    if (w.data?.length) return NextResponse.json({ templates: next });
  }
  return NextResponse.json({ error: '別の画面で、同じサイトが更新されています。少し待ってから、もう一度お試しください' }, { status: 409 });
}
