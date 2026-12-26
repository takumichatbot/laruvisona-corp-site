// Google Play のリアルタイム デベロッパー通知（Pub/Sub の push）の受け口。2026-12-16
// 送り手（Pub/Sub の push のサービスアカウント）を OIDC で確かめ（lib/store/google.ts）、通知の中身は信じずに Play Developer API で読み直す。
// 返金（voidedPurchaseNotification）：1 回きりの商品は追加の件数を外し、定期購入は読み直す。会社が引けないときは 409（Pub/Sub が送り直す）
import { NextResponse } from 'next/server';
import {
  confirmGoogleSubscription, getGoogleSubscription, googleConfigFromEnv, googleSnapshot, parseRtdn, rtdnConfigFromEnv, RTDN_REVOKED, verifyRtdnPush,
} from '@/lib/store/google';
import { StoreVerificationError } from '@/lib/store/apple';
import { byGoogleProduct, CONSUMABLES } from '@/lib/store/catalog';
import { accountByToken, applyCredits, applySubscription, creditBySource } from '@/lib/store/gateway';
import { gatewayDepsFromEnv, notFound, readJson } from '@/lib/store/server';

export async function POST(req: Request) {
  const deps = gatewayDepsFromEnv();
  const cfg = googleConfigFromEnv();
  const rtdn = rtdnConfigFromEnv();
  if (!deps || !cfg || !rtdn) return notFound();
  try {
    await verifyRtdnPush(rtdn, req.headers.get('authorization'));
    const msg = parseRtdn(await readJson(req, 64_000));
    if (!msg || 'test' in msg) return NextResponse.json({ ok: true });
    if (msg.packageName !== cfg.packageName) return NextResponse.json({ ok: true, ignored: 'other_package' });
    if ('voided' in msg && msg.productType === 2) {
      const data = await creditBySource(deps.db, 'google', msg.purchaseToken);
      const item = CONSUMABLES.find((c) => c.larubotProduct === data?.product);
      if (!data || !item) return NextResponse.json({ ok: true, ignored: 'unknown_purchase' });
      const r = await applyCredits(deps, {
        store: 'google', sourceId: msg.purchaseToken, item, quantity: data.quantity, state: 'revoked',
        eventAt: new Date(msg.eventTimeMillis || Date.now()).toISOString(), environment: data.environment, account: null,
      });
      return r.ok ? NextResponse.json({ ok: true }) : NextResponse.json({ error: r.error }, { status: 409 });
    }
    const revoked = ('voided' in msg) || ('notificationType' in msg && msg.notificationType === RTDN_REVOKED);
    const sub = await getGoogleSubscription(cfg, msg.purchaseToken);
    const snap = googleSnapshot(sub, msg.purchaseToken, { at: Date.now(), revoked });
    const item = byGoogleProduct(snap.productId, snap.basePlanId);
    if (!item) return NextResponse.json({ ok: true, ignored: 'unknown_product' });
    const r = await applySubscription(deps, { snap, item, account: await accountByToken(deps.db, snap.account) });
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 });
    // 確認：アプリからの受け渡しの口と重なって、向こうが先に確認していても通す（断られたままだと、Pub/Sub が同じ知らせを送り直し続ける）
    if (snap.needsAcknowledge && r.sent) await confirmGoogleSubscription(cfg, snap.productId, msg.purchaseToken);
    return NextResponse.json({ ok: true, state: r.state });
  } catch (e) {
    if (e instanceof StoreVerificationError) {
      const status = e.code === 'rtdn_unauthorized' ? 401 : e.code === 'google_purchase_not_found' ? 200 : 400;
      // 理由の符号だけを残す（送り手を確かめられなかったものは、よそからの試しが多いので書かない）
      if (e.code !== 'rtdn_unauthorized') console.warn('[store/google/rtdn] 確かめられません:', e.code);
      return NextResponse.json({ error: e.code }, { status });
    }
    console.error('[store/google/rtdn] 受け取れません:', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'unavailable' }, { status: 503 });
  }
}
