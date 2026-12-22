import { Capacitor, registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { sampleStore } from './store-sample';

/*
  アプリ内課金のネイティブ部分（plugins/laru-store：iOS は StoreKit 2・Android は Google Play Billing Library 8）。2026-12-16
  ブラウザ（手元の試験）にはストアが無いので、storeKind() が null を返し、画面は「アプリで使えます」とだけ出す
*/
export type StoreProduct = {
  id: string; title: string; description: string; displayPrice: string; price: number; type: string;
  period?: { unit: string; value: number }; billingPeriod?: string; basePlanId?: string; currency?: string;
};
/** App Store の取引（jws は StoreKit 2 の jwsRepresentation。HP のサーバーが署名を確かめる） */
export type AppleTx = {
  jws: string; transactionId: string; originalTransactionId: string; productId: string; productType: string;
  purchaseDate?: number; accountToken?: string; expiresDate?: number; revoked?: boolean; upgraded?: boolean; verified: boolean;
  /** 定期購入の更新の情報（App Store が署名した形・自動更新が入っているか・次の更新でなる商品）。読めないときは無い */
  renewalJws?: string; willAutoRenew?: boolean; renewsTo?: string;
};
/** Google Play の購入（purchaseToken を HP のサーバーへ渡し、サーバーが Google に読み直す） */
export type GooglePurchase = {
  purchaseToken: string; productId: string; orderId?: string; state: 'purchased' | 'pending' | 'unknown';
  acknowledged: boolean; autoRenewing: boolean; purchaseTime?: number; kind?: 'subs' | 'inapp'; accountToken?: string;
};
export type StoreTx = AppleTx | GooglePurchase;
export type PurchaseStatus = 'purchased' | 'cancelled' | 'pending' | 'owned' | 'unknown';

interface LaruStorePlugin {
  products(o: { ids: string[]; kind?: 'subs' | 'inapp' }): Promise<{ products: StoreProduct[] }>;
  purchase(o: { productId: string; accountToken: string; oldPurchaseToken?: string }): Promise<{ status: PurchaseStatus; purchases?: GooglePurchase[] } & Partial<AppleTx>>;
  finish(o: { transactionId: string }): Promise<{ finished: boolean }>;
  unfinished(): Promise<{ transactions: StoreTx[] }>;
  entitlements(): Promise<{ transactions: StoreTx[] }>;
  sync(): Promise<{ synced: boolean; transactions: StoreTx[] }>;
  manage(o?: { productId?: string }): Promise<void>;
  addListener(event: 'transaction', fn: (tx: AppleTx) => void): Promise<PluginListenerHandle>;
  /** 定期購入の様子が変わった（自動更新を止めた・戻した・次の商品が替わった）。iPhone だけ */
  addListener(event: 'renewal', fn: (tx: AppleTx) => void): Promise<PluginListenerHandle>;
  addListener(event: 'purchase', fn: (p: GooglePurchase) => void): Promise<PluginListenerHandle>;
  addListener(event: 'purchaseIntent', fn: (o: { productId: string }) => void): Promise<PluginListenerHandle>;
}

// 手元の見本のストア（審査用のスクリーンショットをブラウザで撮るため）。debug-local で VITE_STORE_SAMPLE=1 のときだけ。
// ビルドのときに決まる定数なので、release では見本の部品ごと消える（scripts/check-release.mjs が確かめる）
const STORE_SAMPLE = import.meta.env.MODE === 'debug-local' && import.meta.env.VITE_STORE_SAMPLE === '1';

export const LaruStore: LaruStorePlugin = STORE_SAMPLE
  ? (sampleStore() as unknown as LaruStorePlugin)
  : registerPlugin<LaruStorePlugin>('LaruStore');

/** この端末のストア（ブラウザでは null。見本のときは App Store の形） */
export function storeKind(): 'apple' | 'google' | null {
  if (STORE_SAMPLE) return 'apple';
  const p = Capacitor.getPlatform();
  return p === 'ios' ? 'apple' : p === 'android' ? 'google' : null;
}

export const isAppleTx = (t: StoreTx): t is AppleTx => typeof (t as AppleTx).jws === 'string';
