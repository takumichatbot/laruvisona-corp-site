// アプリ内課金の毎日の読み直し（定期の処理から ADMIN_SECRET の Bearer で呼ぶ・1 日 1 回）。2026-12-16
// - 使える・支払いのやり直し・保留中の定期購入を、ストアに読み直して正本へ送り直す（通知の取りこぼしで larubot の期限の守り
//   〔period_end から 3 日〕に当たらないように。14 回目の返事の 3-2）
//     Google … Play Developer API（GOOGLE_PLAY_SERVICE_ACCOUNT_JSON）
//     Apple  … App Store Server API（APPLE_IAP_KEY_ID・APPLE_IAP_ISSUER_ID・APPLE_IAP_PRIVATE_KEY）。無ければ、渡せていないものを送り直すだけ
// - 渡せていない追加の件数（LARU CALL）も送り直す
// - Web（Stripe）・請求書の契約の知らせで、larubot へ渡せなかったものも送り直す（lib/hp-account/contract-notice.ts）
// - ?unsent=1：渡せなかった分だけを、控えのまま送り直す（ストアへは聞かない）。server.js が 5 分ごとに呼ぶ（買った直後の、反映されない時間を短くする）
import { NextResponse } from 'next/server';
import { AppStoreServerAPIClient, Environment } from '@apple/app-store-server-library';
import { requireBearer } from '@/lib/scheduled-email';
import { appleConfigFromEnv, appleSnapshot, verifyAppleTransaction } from '@/lib/store/apple';
import { getGoogleSubscription, googleConfigFromEnv, googleSnapshot } from '@/lib/store/google';
import { byAppleProductId, byGoogleProduct, CONSUMABLES } from '@/lib/store/catalog';
import { applyCredits, applySubscription, liveSubscriptions, retryableNow, unsentCredits, unsentSubscriptions } from '@/lib/store/gateway';
import type { StoreSnapshot } from '@/lib/store/snapshot';
import { gatewayDepsFromEnv, notFound } from '@/lib/store/server';
import { resendContracts } from '@/lib/hp-account/contract-notice';

function appleApi(environment: 'production' | 'sandbox'): AppStoreServerAPIClient | null {
  const { APPLE_IAP_KEY_ID: keyId, APPLE_IAP_ISSUER_ID: issuerId, APPLE_IAP_PRIVATE_KEY: key } = process.env;
  if (!keyId || !issuerId || !key) return null;
  return new AppStoreServerAPIClient(key, keyId, issuerId, appleConfigFromEnv().bundleId,
    environment === 'production' ? Environment.PRODUCTION : Environment.SANDBOX);
}

type Row = Awaited<ReturnType<typeof liveSubscriptions>>[number];
const fromRow = (row: Row): StoreSnapshot => ({
  store: row.store, storeRef: row.source_id, productId: row.store_product, basePlanId: row.store === 'google' ? 'monthly' : null,
  account: null, state: row.state, periodEnd: row.period_end, autoRenew: row.auto_renew, environment: row.environment,
  eventAt: row.event_at, replaces: null, needsAcknowledge: false,
});

export async function POST(req: Request) {
  if (!requireBearer(req, process.env.ADMIN_SECRET)) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const deps = gatewayDepsFromEnv();
  if (!deps) return notFound();
  const google = googleConfigFromEnv();
  const unsentOnly = new URL(req.url).searchParams.get('unsent') === '1';
  const counts = { checked: 0, refreshed: 0, resent: 0, failed: 0, credits_resent: 0, contracts_resent: 0 };
  try {
    for (const row of unsentOnly ? (await unsentSubscriptions(deps.db)).filter((r) => retryableNow(r)) : await liveSubscriptions(deps.db)) {
      counts.checked++;
      try {
        let snap: StoreSnapshot | null = null;
        if (unsentOnly) {
          // 控えのまま送り直す（下の send_error の分）
        } else if (row.store === 'google' && google) {
          snap = googleSnapshot(await getGoogleSubscription(google, row.source_id), row.source_id, { at: Date.now() });
        } else if (row.store === 'apple' && row.environment !== 'xcode') {
          const api = appleApi(row.environment);
          const statuses = api ? await api.getAllSubscriptionStatuses(row.source_id) : null;
          const last = statuses?.data?.flatMap((g) => g.lastTransactions ?? []).find((t) => t.originalTransactionId === row.source_id);
          if (last?.signedTransactionInfo) {
            const { tx, renewal } = await verifyAppleTransaction(appleConfigFromEnv(), last.signedTransactionInfo, last.signedRenewalInfo ?? null);
            snap = appleSnapshot(tx, renewal, { at: Date.now() });
          }
        }
        if (snap) counts.refreshed++;
        else if (row.send_error) { snap = fromRow(row); counts.resent++; }
        if (!snap) continue;
        const item = snap.store === 'apple' ? byAppleProductId(snap.productId) : byGoogleProduct(snap.productId, snap.basePlanId);
        if (!item) continue;
        const r = await applySubscription(deps, { snap, item, account: null });
        if (!r.ok || r.error) counts.failed++;
      } catch (e) {
        counts.failed++;
        console.error('[cron/store-reconcile] 読み直せません:', row.store, e instanceof Error ? e.message : e);
      }
    }
    for (const c of (await unsentCredits(deps.db)).filter((x) => !unsentOnly || retryableNow(x))) {
      const item = CONSUMABLES.find((x) => x.larubotProduct === c.product);
      if (!item) continue;
      const r = await applyCredits(deps, {
        store: c.store, sourceId: c.source_id, item, quantity: c.quantity, state: c.state, eventAt: c.event_at,
        environment: c.environment, account: null,
      });
      counts.credits_resent++;
      if (!r.ok || r.error) counts.failed++;
    }
    const contracts = await resendContracts(deps, unsentOnly);
    if (!contracts) throw new Error('contracts');
    counts.contracts_resent = contracts.sent; counts.failed += contracts.tried - contracts.sent;
  } catch (e) {
    console.error('[cron/store-reconcile] 控えを読めません:', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: 'unavailable', ...counts }, { status: 503 });
  }
  return NextResponse.json({ ok: true, ...counts });
}
