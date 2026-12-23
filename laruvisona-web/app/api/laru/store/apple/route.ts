// アプリ内課金：App Store で買ったあと（アプリから。LARU アカウントの形だけ）。2026-12-16
// 本文：{ transaction: StoreKit 2 の jwsRepresentation, renewal?: 更新の情報の JWS }
// Apple の署名を確かめ（lib/store/apple.ts）、買う前に渡した札（appAccountToken）から会社を引いて、正本へ渡す。
// 札の無い購入（App Store の画面で買われた定期購入）は、開いている会社の管理者の会社へ付ける。
// 定期購入は状態を、消耗型（LARU CALL の追加の件数）は件数を渡す。アプリは答えを見てから finish する
import { NextResponse } from 'next/server';
import { isAdminAlias } from '@/lib/adminAuth';
import { hpContext } from '@/lib/hp-account/context';
import { appleConfigFromEnv, appleSnapshot, StoreVerificationError, verifyAppleTransaction } from '@/lib/store/apple';
import { byAppleProductId, consumableByAppleId } from '@/lib/store/catalog';
import { accountByToken, applyCredits, applySubscription, claimAccount } from '@/lib/store/gateway';
import { bad, gatewayDepsFromEnv, notFound, readJson } from '@/lib/store/server';

export async function POST(req: Request) {
  const base = gatewayDepsFromEnv();
  if (!base) return notFound();
  const c = await hpContext();
  if (!c.ok) return c.response;
  if (c.ctx.scope.mode !== 'larubot') return notFound();
  const deps = { ...base, ownerTest: isAdminAlias(c.ctx.user.email) };   // 運営の試し用のアカウントの、TestFlight の購入
  const body = await readJson(req, 32_000);
  if (typeof body?.transaction !== 'string') return bad('invalid_request');
  try {
    const { tx, renewal } = await verifyAppleTransaction(appleConfigFromEnv(), body.transaction, typeof body.renewal === 'string' ? body.renewal : null);
    const token = typeof tx.appAccountToken === 'string' && tx.appAccountToken ? tx.appAccountToken : null;
    // 札の無い購入（App Store の画面で買われた定期購入）は、開いている会社の管理者の会社へ付ける（claimAccount）
    const account = (await accountByToken(deps.db, token)) ?? claimAccount(token, c.ctx.scope, c.ctx.user.id);
    const consumable = consumableByAppleId(tx.productId ?? '');
    if (consumable) {
      const r = await applyCredits(deps, {
        store: 'apple', sourceId: String(tx.transactionId), item: consumable, quantity: tx.quantity ?? 1,
        state: tx.revocationDate ? 'revoked' : 'purchased', eventAt: new Date(tx.signedDate ?? Date.now()).toISOString(),
        environment: appleSnapshot(tx, null, { at: Date.now() }).environment, account, expectCid: c.ctx.scope.cid,
      });
      if (!r.ok) return bad(r.error, r.error === 'company_mismatch' ? 409 : 400);
      return NextResponse.json({ kind: 'credits', sent: r.sent, left: r.left, error: r.error });
    }
    const item = byAppleProductId(tx.productId ?? '');
    if (!item) return bad('invalid_product');
    const snap = appleSnapshot(tx, renewal, { at: Date.now() });
    const r = await applySubscription(deps, { snap, item, account, expectCid: c.ctx.scope.cid });
    if (!r.ok) return bad(r.error, r.error === 'company_mismatch' ? 409 : 400);
    return NextResponse.json({ kind: 'subscription', state: r.state, period_end: r.periodEnd, sent: r.sent, error: r.error });
  } catch (e) {
    if (e instanceof StoreVerificationError) return bad(e.code);
    console.error('[store/apple] 受け取れません:', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: '購入を確かめられませんでした。時間をおいて「購入を復元」をお試しください。' }, { status: 503 });
  }
}
