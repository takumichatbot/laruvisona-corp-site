// App Store Server Notifications V2 の受け口（App Store Connect に登録する URL。本番・Sandbox とも）。2026-12-16
// Apple の署名を確かめてから（lib/store/apple.ts）、定期購入は状態を、消耗型（LARU CALL の追加の件数）は返金を、正本へ渡す。
// 会社は控え（新しい DB の 14）か、買う前に渡した札（appAccountToken）から引く。引けないときは 409（Apple があとで送り直す）
import { NextResponse } from 'next/server';
import { appleConfigFromEnv, appleSnapshot, StoreVerificationError, verifyAppleNotification } from '@/lib/store/apple';
import { byAppleProductId, consumableByAppleId } from '@/lib/store/catalog';
import { accountByToken, applyCredits, applySubscription } from '@/lib/store/gateway';
import { gatewayDepsFromEnv, notFound, readJson } from '@/lib/store/server';

export async function POST(req: Request) {
  const deps = gatewayDepsFromEnv();
  if (!deps) return notFound();
  const body = await readJson(req, 200_000);
  if (typeof body?.signedPayload !== 'string') return NextResponse.json({ error: 'invalid_request' }, { status: 400 });
  try {
    const { notification, tx, renewal } = await verifyAppleNotification(appleConfigFromEnv(), body.signedPayload);
    if (!tx) return NextResponse.json({ ok: true, ignored: notification.notificationType ?? null });
    const account = await accountByToken(deps.db, typeof tx.appAccountToken === 'string' ? tx.appAccountToken : null);
    const eventAt = new Date(notification.signedDate ?? tx.signedDate ?? Date.now()).toISOString();
    const consumable = consumableByAppleId(tx.productId ?? '');
    if (consumable) {
      const refund = notification.notificationType === 'REFUND' || notification.notificationType === 'REVOKE' || !!tx.revocationDate;
      if (!refund) return NextResponse.json({ ok: true, ignored: notification.notificationType ?? null });
      const r = await applyCredits(deps, {
        store: 'apple', sourceId: String(tx.transactionId), item: consumable, quantity: tx.quantity ?? 1, state: 'revoked', eventAt,
        environment: appleSnapshot(tx, null, { at: Date.now() }).environment, account,
      });
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 409 });
    }
    const item = byAppleProductId(tx.productId ?? '');
    if (!item) return NextResponse.json({ ok: true, ignored: 'unknown_product' });
    const snap = appleSnapshot(tx, renewal, { at: Date.now(), eventAt: notification.signedDate ?? null });
    const r = await applySubscription(deps, { snap, item, account });
    return r.ok ? NextResponse.json({ ok: true, state: r.state }) : NextResponse.json({ error: r.error }, { status: 409 });
  } catch (e) {
    if (e instanceof StoreVerificationError) return NextResponse.json({ error: e.code }, { status: 400 });
    console.error('[store/apple/notifications] 受け取れません:', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'unavailable' }, { status: 503 });
  }
}
