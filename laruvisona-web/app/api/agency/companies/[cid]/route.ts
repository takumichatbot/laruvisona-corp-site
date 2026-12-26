// エージェンシー：クライアントの会社の名前を直す・やめる（stopped）・また使う（active）。2026-12-27。決まりは lib/hp-account/client-companies.ts
import { NextResponse } from 'next/server';
import { readContactBody } from '@/lib/contact-contract';
import { changeClient, clientName } from '@/lib/hp-account/client-companies';
import { agencyApi } from '@/lib/hp-account/agency-api';
import { clientLink } from '@/lib/hp-account/plan';

export const dynamic = 'force-dynamic';

export async function PATCH(req: Request, { params }: { params: Promise<{ cid: string }> }) {
  const a = await agencyApi(req);
  if (!a.ok) return a.response;
  const { cid } = await params;
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 5_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  const keys = Object.keys(body);
  if (keys.length !== 1 || (keys[0] !== 'name' && keys[0] !== 'state')) return NextResponse.json({ error: '入力を確認してください' }, { status: 400 });
  const name = keys[0] === 'name' ? clientName(body.name) : null;
  if (keys[0] === 'name' && !name) return NextResponse.json({ error: '会社の名前を入れてください（100 字まで）', code: 'name_required' }, { status: 400 });
  if (keys[0] === 'state' && body.state !== 'active' && body.state !== 'stopped') return NextResponse.json({ error: '入力を確認してください' }, { status: 400 });

  const l = await clientLink(a.deps.db, cid);
  if (!l.ok) return NextResponse.json({ error: 'クライアントの会社を確認できませんでした' }, { status: 503 });
  if (!l.link || l.link.agency !== a.agency) return NextResponse.json({ error: 'クライアントの会社が見つかりません', code: 'not_found' }, { status: 404 });
  const r = await changeClient(a.deps, l.link, { sub: a.sub, ...(name ? { name } : { state: body.state as 'active' | 'stopped' }) });
  if (!r.ok) return NextResponse.json({ error: r.error, code: r.code }, { status: r.status });
  return NextResponse.json({ ok: true, client: { cid: r.link.cid, name: r.link.name, state: r.link.state } });
}
