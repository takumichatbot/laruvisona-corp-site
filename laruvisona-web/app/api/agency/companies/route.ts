// エージェンシー：クライアントの会社を作る（larubot の「Web の返事 10」の 2-1・2026-12-27）。決まりは lib/hp-account/client-companies.ts
//   POST { name, siteId } … サイトを分けて、その会社へ移す（会社の番号 ref はサイトの ID。押し直しても二重にならない）
//   POST { name, requestId } … サイトの無い会社を作る（requestId は、画面が作るときに 1 回だけ決める UUID）
import { NextResponse } from 'next/server';
import { readContactBody } from '@/lib/contact-contract';
import { addClient, clientName, moveSite } from '@/lib/hp-account/client-companies';
import { agencyApi, familySite, UUID } from '@/lib/hp-account/agency-api';
import { targetHold } from '@/lib/hp-account/article-target';

export const dynamic = 'force-dynamic';

export async function POST(req: Request) {
  const a = await agencyApi(req);
  if (!a.ok) return a.response;
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 5_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  const siteId = body.siteId === undefined || body.siteId === null || body.siteId === '' ? null : body.siteId;
  if (siteId !== null && (typeof siteId !== 'string' || !UUID.test(siteId))) return NextResponse.json({ error: 'サイトを確認してください' }, { status: 400 });
  if (siteId === null && (typeof body.requestId !== 'string' || !UUID.test(body.requestId))) return NextResponse.json({ error: '入力を確認してください' }, { status: 400 });
  const name = clientName(body.name);
  if (!name) return NextResponse.json({ error: '会社の名前を入れてください（100 字まで）', code: 'name_required' }, { status: 400 });

  let from: string | null = null;
  if (siteId) {
    const site = await familySite(a.deps.db, a.agency, siteId as string);
    if (site === 'unavailable') return NextResponse.json({ error: 'サイトを確認できませんでした' }, { status: 503 });
    if (!site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });
    if (site.company_public_id !== a.agency) return NextResponse.json({ error: 'このサイトは、もうクライアントの会社に分けてあります。画面を読み込み直してください', code: 'already_client' }, { status: 409 });
    from = site.company_public_id;
  }
  const made = await addClient(a.deps, a.agency, { sub: a.sub, name, ref: siteId ? `site:${siteId}` : `new:${String(body.requestId).toLowerCase()}` });
  if (!made.ok) return NextResponse.json({ error: made.error, code: made.code }, { status: made.status });
  const client = { cid: made.link.cid, name: made.link.name, state: made.link.state };
  if (!siteId || !from) return NextResponse.json({ ok: true, client }, { status: 201 });

  const moved = await moveSite(a.deps.db, { siteId: siteId as string, from, to: made.link.cid });
  // 会社はできている。移すのだけが済まなかったときは、もう一度押せば（同じ会社で）続きができる
  if (!moved.ok) {
    return NextResponse.json({ error: moved.code === 'target_hold' ? `会社は作れました。${targetHold('サイトを移すの')}` : '会社は作れましたが、サイトを移せませんでした。もう一度お試しください', code: moved.code, client }, { status: 503 });
  }
  return NextResponse.json({ ok: true, client, moved: true }, { status: 201 });
}
