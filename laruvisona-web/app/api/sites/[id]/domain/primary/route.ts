import { NextResponse } from 'next/server';
import { setPrimaryDomain } from '@/lib/domain-service';
import { buildDeps, domainContext } from '../route';
import { readContactBody } from '@/lib/contact-contract';
import { afterDomainChange } from '@/lib/publication-target-sync';
import { syncArticleTargetLater } from '@/lib/hp-account/article-target';
import { scopeCid } from '@/lib/hp-account/scope';

// POST /api/sites/[id]/domain/primary — 確認済みのドメインを「主な公開URL」にする。
//
// 旧ドメインを先に解除しなくても切り替えられる。
// 「接続確認済み」と「主な公開URL」を分けているのは、
// apex と www の両方を接続したときに、確認した順で正規URLが
// 入れ替わってしまわないようにするため。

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
    res = await setPrimaryDomain(deps, {
      siteId: id,
      userId: user.id,
      host: body.host,
    });
  } catch {
    return NextResponse.json({ error: '独自ドメイン設定を確認できません' }, { status: 503 });
  }
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  // 新しい主な公開URLで記事ページが 200 になってから、LARU SEO の公開先を同じ hp_site_id のまま更新する
  if (auth.ctx.mode === 'larubot') await syncArticleTargetLater(auth.ctx.service(), scopeCid(auth.ctx.scope), 'domain_primary_changed');
  else await afterDomainChange(auth.ctx, id, 'domain_primary_changed');
  return NextResponse.json({ ok: true, host: res.host });
}
