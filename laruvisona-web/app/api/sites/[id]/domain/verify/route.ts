import { NextResponse } from 'next/server';
import { verifyDomain } from '@/lib/domain-service';
import { statusLabel, dnsInstructions, DNS_SUPPORT_NOTES } from '@/lib/domain';
import { buildDeps, domainContext, expectedTargets } from '../route';
import { readContactBody } from '@/lib/contact-contract';
import { afterDomainChange } from '@/lib/publication-target-sync';
import { syncArticleTargetLater, syncArticleTargetSoon } from '@/lib/hp-account/article-target';
import { scopeCid } from '@/lib/hp-account/scope';

// POST /api/sites/[id]/domain/verify — 所有確認 → 外部登録 → 到達確認
// 判定と副作用の順序は lib/domain-service.ts の verifyDomain にある。

export const dynamic = 'force-dynamic';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await domainContext(req, true);
  if (auth.response) return auth.response;
  const user = auth.ctx.user;

  const { id } = await params;
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 10_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  if (Object.keys(body).some(key => key !== 'host')) return NextResponse.json({ error: '入力を確認してください' }, { status: 400 });
  const deps = await buildDeps(auth.ctx);

  let res;
  try {
    res = await verifyDomain(deps, {
      siteId: id,
      userId: user.id,
      host: body.host,
    });
  } catch {
    return NextResponse.json({ error: '独自ドメイン設定を確認できません' }, { status: 503 });
  }
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  // 主な公開URLに切り替わったら、新しい base で記事ページが 200 になってから LARU SEO の公開先を更新する
  // （LARU アカウントの形では、確かめるたびにも合わせる：切り替えた直後は証明書がまだで、登録できていないことがあるため。続けて押しても 1 分に 1 回）
  if (auth.ctx.mode !== 'larubot') { if (res.switched) await afterDomainChange(auth.ctx, id, 'domain_primary_set'); }
  else if (res.switched) await syncArticleTargetLater(auth.ctx.service(), scopeCid(auth.ctx.scope), 'domain_primary_set');
  else await syncArticleTargetSoon(auth.ctx.service(), scopeCid(auth.ctx.scope), 'domain_checked');

  let row;
  try { row = await deps.store.getDomain(id, res.host); }
  catch { return NextResponse.json({ error: '独自ドメイン設定を確認できません' }, { status: 503 }); }
  return NextResponse.json({
    host: res.host,
    status: res.status,
    ...statusLabel(res.status),
    switched: res.switched,
    evidence: res.evidence,
    lastError: res.lastError,
    notes: DNS_SUPPORT_NOTES,
    records: row ? dnsInstructions(res.host, row.verification_token, expectedTargets()) : [],
  });
}

// 副作用のある処理をリンクやプリフェッチで踏ませない
export async function GET() {
  return NextResponse.json({ error: 'Method Not Allowed' }, { status: 405 });
}
