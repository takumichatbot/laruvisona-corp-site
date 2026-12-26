// エージェンシー：サイトを、ほかのクライアントの会社・エージェンシーの会社へ移す。2026-12-27。決まりは lib/hp-account/client-companies.ts の moveSite
//   PUT { company: クライアントの会社の ID } か { company: null }（エージェンシーの会社へ戻す）
import { NextResponse } from 'next/server';
import { readContactBody } from '@/lib/contact-contract';
import { moveSite } from '@/lib/hp-account/client-companies';
import { agencyApi, familySite, UUID } from '@/lib/hp-account/agency-api';
import { clientLink } from '@/lib/hp-account/plan';
import { targetHold } from '@/lib/hp-account/article-target';

export const dynamic = 'force-dynamic';

export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const a = await agencyApi(req);
  if (!a.ok) return a.response;
  const { id } = await params;
  if (!UUID.test(id)) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 2_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  if (Object.keys(body).length !== 1 || !('company' in body) || (body.company !== null && (typeof body.company !== 'string' || body.company.length > 200))) {
    return NextResponse.json({ error: '移す先の会社を選んでください' }, { status: 400 });
  }
  const to = body.company === null || body.company === a.agency ? a.agency : body.company as string;
  if (to !== a.agency) {
    const l = await clientLink(a.deps.db, to);
    if (!l.ok) return NextResponse.json({ error: 'クライアントの会社を確認できませんでした' }, { status: 503 });
    if (!l.link || l.link.agency !== a.agency) return NextResponse.json({ error: '移す先の会社が見つかりません', code: 'not_found' }, { status: 404 });
    if (l.link.state === 'stopped') return NextResponse.json({ error: 'やめている会社へは移せません。先に「また使う」にしてください', code: 'client_stopped' }, { status: 409 });
  }
  const site = await familySite(a.deps.db, a.agency, id);
  if (site === 'unavailable') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
  if (!site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
  const r = await moveSite(a.deps.db, { siteId: id, from: site.company_public_id, to });
  if (!r.ok) {
    return NextResponse.json({ error: r.code === 'target_hold' ? targetHold('サイトを移すの') : r.code === 'not_found' ? 'サイトが見つかりません。画面を読み込み直してください' : 'サイトを移せませんでした。もう一度お試しください', code: r.code }, { status: r.code === 'not_found' ? 404 : 503 });
  }
  return NextResponse.json({ ok: true, company: to });
}
