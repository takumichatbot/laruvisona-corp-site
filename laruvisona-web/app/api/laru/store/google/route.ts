// アプリ内課金：Google Play で買ったあと（アプリから。LARU アカウントの形だけ）。2026-12-16
// 本文：{ product_id, purchase_token }
// Play Developer API で読み直し（lib/store/google.ts）、札（obfuscatedExternalAccountId）から会社を引いて、正本へ渡す。
// 定期購入は確認（acknowledge）、消耗型（LARU CALL の追加の件数）は larubot に足せたあとに消費（consume）する
import { NextResponse } from 'next/server';
import { isAdminAlias } from '@/lib/adminAuth';
import { hpContext } from '@/lib/hp-account/context';
import {
  confirmGoogleSubscription, finishGoogleProduct, getGoogleProductPurchase, getGoogleSubscription, googleConfigFromEnv, googleSnapshot,
} from '@/lib/store/google';
import { StoreVerificationError } from '@/lib/store/apple';
import { byGoogleProduct, consumableByGoogleId } from '@/lib/store/catalog';
import { accountByToken, applyCredits, applySubscription, claimAccount } from '@/lib/store/gateway';
import { bad, gatewayDepsFromEnv, notFound, readJson } from '@/lib/store/server';

export async function POST(req: Request) {
  const base = gatewayDepsFromEnv();
  const cfg = googleConfigFromEnv();
  if (!base || !cfg) return notFound();
  const c = await hpContext();
  if (!c.ok) return c.response;
  if (c.ctx.scope.mode !== 'larubot') return notFound();
  const deps = { ...base, ownerTest: isAdminAlias(c.ctx.user.email) };   // 運営の試し用のアカウントの、試しの購入
  const body = await readJson(req, 8_000);
  const productId = body?.product_id;
  const token = body?.purchase_token;
  if (typeof productId !== 'string' || typeof token !== 'string') return bad('invalid_request');
  try {
    const consumable = consumableByGoogleId(productId);
    if (consumable) {
      const p = await getGoogleProductPurchase(cfg, productId, token);
      if (p.purchaseState !== 0) return bad('google_not_purchased');
      const account = (await accountByToken(deps.db, p.obfuscatedExternalAccountId ?? null)) ?? claimAccount(p.obfuscatedExternalAccountId, c.ctx.scope, c.ctx.user.id);
      const r = await applyCredits(deps, {
        store: 'google', sourceId: token, item: consumable, quantity: p.quantity ?? 1, state: 'purchased',
        eventAt: new Date(Number(p.purchaseTimeMillis) || Date.now()).toISOString(),
        environment: p.purchaseType === 0 ? 'sandbox' : 'production', account, expectCid: c.ctx.scope.cid,
      });
      if (!r.ok) return bad(r.error, r.error === 'company_mismatch' ? 409 : 400);
      // 消費：同じ購入の受け渡しが 2 回重なっても通す（lib/store/google.ts の finishGoogleProduct）
      if (r.sent && p.consumptionState !== 1) await finishGoogleProduct(cfg, productId, token);
      return NextResponse.json({ kind: 'credits', sent: r.sent, left: r.left, error: r.error });
    }
    const sub = await getGoogleSubscription(cfg, token);
    const snap = googleSnapshot(sub, token, { at: Date.now() });
    const item = byGoogleProduct(snap.productId, snap.basePlanId);
    if (!item) return bad('invalid_product');
    // 札の無い購入（Google Play の画面で買われた定期購入）は、開いている会社の管理者の会社へ付ける（claimAccount）
    const account = (await accountByToken(deps.db, snap.account)) ?? claimAccount(snap.account, c.ctx.scope, c.ctx.user.id);
    const r = await applySubscription(deps, { snap, item, account, expectCid: c.ctx.scope.cid });
    if (!r.ok) return bad(r.error, r.error === 'company_mismatch' ? 409 : 400);
    // 確認：Google からの知らせ（RTDN）の口と重なって、向こうが先に確認していても通す（lib/store/google.ts の confirmGoogleSubscription）
    if (snap.needsAcknowledge) await confirmGoogleSubscription(cfg, snap.productId, token);
    return NextResponse.json({ kind: 'subscription', state: r.state, period_end: r.periodEnd, sent: r.sent, error: r.error });
  } catch (e) {
    if (e instanceof StoreVerificationError) {
      // 理由の符号だけを残す（2026-12-26：400 を返したのに記録が無く、あとから理由を確かめられなかった）。購入の中身・人の名前は書かない
      console.warn('[store/google] 確かめられません:', e.code);
      return bad(e.code);
    }
    console.error('[store/google] 受け取れません:', e instanceof Error ? e.message : e);
    return NextResponse.json({ error: '購入を確かめられませんでした。時間をおいて「購入を復元」をお試しください。' }, { status: 503 });
  }
}
