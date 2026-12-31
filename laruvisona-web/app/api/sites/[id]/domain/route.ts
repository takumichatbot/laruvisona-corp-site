import { NextResponse } from 'next/server';
import { hpContext, type HpContext } from '@/lib/hp-account/context';
import { companyChangedRefusal, companyRefusal, siteAdminRefusal } from '@/lib/hp-account/scope';
import { readPlan } from '@/lib/hp-account/plan';
import { isFreePlan } from '@/lib/hp-account/usage-budget';
import { isAdminEmail } from '@/lib/adminAuth';
import { createDomainStore, isDomainMigrationMissing } from '@/lib/domain-store-supabase';
import { dnsPort, renderPort, probePort } from '@/lib/domain-ports';
import { addDomain, releaseDomain, type Deps, type DomainRecord } from '@/lib/domain-service';
import { renderTarget } from '@/lib/render-domains';
import {
  dnsInstructions, statusLabel, forwardTargetFor, DNS_SUPPORT_NOTES, type DomainStatus,
} from '@/lib/domain';
import { readContactBody } from '@/lib/contact-contract';
import { beforePrimaryDomainRelease } from '@/lib/publication-target-sync';
import { moveBaseBeforeDomainRelease, syncArticleTargetLater, targetHold } from '@/lib/hp-account/article-target';
import { scopeCid } from '@/lib/hp-account/scope';

// 独自ドメインの一覧・追加・解除。処理の本体は lib/domain-service.ts にある。
// このファイルは認証と入出力の変換だけを行う。

export const dynamic = 'force-dynamic';

export function expectedTargets() {
  return {
    expectedTarget: renderTarget(),
    expectedApexIp: process.env.RENDER_APEX_IP || '216.24.57.1',
  };
}

export async function buildDeps(ctx: HpContext): Promise<Deps> {
  const e = expectedTargets();
  return {
    store: await createDomainStore(ctx),
    dns: dnsPort,
    render: renderPort,
    probe: probePort,
    expectedTarget: e.expectedTarget,
    expectedApexIps: [e.expectedApexIp],
    mainHost: process.env.NEXT_PUBLIC_APP_URL,
  };
}

/**
 * ログイン（今の形は Supabase、LARU アカウントの形は larubot のトークン・Web のセッション）と権限。
 * 読むのは会社の人。追加・確認・切替・解除は admin だけ（LARU アカウント。画面を描いたときの会社が違えば 409）
 */
export async function domainContext(req: Request, change: boolean): Promise<{ ctx: HpContext; response?: undefined } | { ctx?: undefined; response: Response }> {
  const c = await hpContext();
  if (!c.ok) return { response: c.response };
  const refused = change ? (siteAdminRefusal(c.ctx.scope) ?? companyChangedRefusal(req, c.ctx.scope)) : companyRefusal(c.ctx.scope);
  if (refused) return { response: refused };
  return { ctx: c.ctx };
}

// GET — 状態と、利用者が追加すべきDNSレコード
export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await domainContext(req, false);
  if (auth.response) return auth.response;
  const user = auth.ctx.user;

  const { id } = await params;
  const deps = await buildDeps(auth.ctx);
  let site;
  try { site = await deps.store.getOwnedSite(id, user.id); }
  catch { return NextResponse.json({ error: '独自ドメイン設定を確認できません' }, { status: 503 }); }
  if (!site) return NextResponse.json({ error: 'サイトが見つかりません' }, { status: 404 });

  const e = expectedTargets();

  let rows: DomainRecord[];
  let migrationPending = false;
  try {
    rows = await deps.store.listDomains(id);
  } catch (error) {
    if (!isDomainMigrationMissing(error)) {
      return NextResponse.json({ error: '独自ドメイン設定を確認できません' }, { status: 503 });
    }
    rows = [];
    migrationPending = true;
  }

  // supabase/site_domains.sql をまだ適用していない環境では表が無い。
  // その場合でも既存の接続済みドメインは画面から見えるようにしておく
  // （デプロイとSQL適用の順番がどちらでも、既存顧客の画面が壊れないため）。
  if (rows.length === 0 && site.custom_domain) {
    migrationPending = true;
    return NextResponse.json({
      liveDomain: site.custom_domain,
      migrationPending,
      domains: [{
        host: site.custom_domain,
        status: 'legacy' as DomainStatus,
        ...statusLabel('legacy'),
        isPrimary: true,
        canBePrimary: false,
        lastError: null,
        lastCheckedAt: null,
        records: [],
      }],
      notes: DNS_SUPPORT_NOTES,
      ...e,
    });
  }

  return NextResponse.json({
    liveDomain: site.custom_domain,
    migrationPending,
    domains: rows.map(r => ({
      host: r.host,
      status: r.status,
      ...statusLabel(r.status),
      isPrimary: site.custom_domain === r.host,
      // 「接続確認済み」と「主な公開URL」は別。切替できるかはここで示す。
      canBePrimary: (r.status === 'connected' || r.status === 'legacy') && site.custom_domain !== r.host,
      // 主な公開URLでないホストは、そこへ転送される。
      //   alias  … 外部（レジストラ・CDN）の転送設定を観測したホスト
      //   その他 … 確認が取れていて、こちらが308で転送するホスト
      forwardsTo: forwardTargetFor(r, site.custom_domain),
      lastError: r.last_error,
      lastCheckedAt: r.last_checked_at,
      records: dnsInstructions(r.host, r.verification_token, e),
    })),
    notes: DNS_SUPPORT_NOTES,
    ...e,
  });
}

// PUT — 候補として登録する（配信もRender登録もしない）
export async function PUT(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await domainContext(req, true);
  if (auth.response) return auth.response;
  const user = auth.ctx.user;
  // LARU アカウントの形：独自ドメインは有料プランから（無料の会社は足せない。外すのはいつでもできる）。運営は確かめのため通す
  if (auth.ctx.scope.mode === 'larubot' && !isAdminEmail(user.email)) {
    const plan = await readPlan(auth.ctx, 'plan, subscription_status', { forUse: true });
    if (!plan.ok) return NextResponse.json({ error: '独自ドメイン設定を確認できません' }, { status: 503 });
    if (isFreePlan(plan.row?.plan)) {
      return NextResponse.json({ error: '独自ドメインは有料プランでお使いいただけます。', code: 'paid_plan_required' }, { status: 403 });
    }
  }

  const { id } = await params;
  let body: Record<string, unknown>;
  try { body = await readContactBody(req, 10_000); } catch { return NextResponse.json({ error: '入力を確認してください' }, { status: 400 }); }
  if (Object.keys(body).some(key => key !== 'customDomain')) return NextResponse.json({ error: '入力を確認してください' }, { status: 400 });
  const deps = await buildDeps(auth.ctx);

  let res;
  try {
    res = await addDomain(deps, {
      siteId: id,
      userId: user.id,
      input: body.customDomain,
    });
  } catch {
    return NextResponse.json({ error: '独自ドメイン設定を確認できません' }, { status: 503 });
  }
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });

  return NextResponse.json({
    ok: true,
    host: res.host,
    status: res.status,
    ...statusLabel(res.status),
  });
}

// DELETE — 解除。外部の解除が終わるまで記録は消さない。
export async function DELETE(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await domainContext(req, true);
  if (auth.response) return auth.response;
  const user = auth.ctx.user;

  const { id } = await params;
  const host = new URL(req.url).searchParams.get('host');
  const deps = await buildDeps(auth.ctx);

  // 主な公開URLを外すときは、外したあとの base へ LARU SEO の公開先を先に移す（移せなければ解除を保留）
  const company = auth.ctx.mode === 'larubot' ? scopeCid(auth.ctx.scope) ?? '' : null;
  const moved = company === null ? await beforePrimaryDomainRelease(auth.ctx, id, host) : await moveBaseBeforeDomainRelease(auth.ctx.service(), company, id, host);
  if (!moved) return NextResponse.json({ error: targetHold('解除'), code: 'publication_target_pending' }, { status: 503 });
  let res;
  try { res = await releaseDomain(deps, { siteId: id, userId: user.id, host }); }
  catch { return NextResponse.json({ error: '独自ドメイン設定を確認できません' }, { status: 503 }); }
  if (!res.ok) return NextResponse.json({ error: res.error }, { status: res.status });
  // 解除したあと（途中で止まったときも）、いまの公開 URL に合わせる
  if (company) await syncArticleTargetLater(auth.ctx.service(), company, 'domain_released');

  return NextResponse.json({
    ok: true,
    host: res.host,
    released: res.released,
    message: res.message ?? null,
  });
}
