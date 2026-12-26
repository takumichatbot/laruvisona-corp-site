/*
  手元の見本のストア（2026-12-16）。debug-local で VITE_STORE_SAMPLE=1 のビルドだけで使う（billing-native.ts）。
  App Store Connect の審査用のスクリーンショット（アプリ内課金の画面）を、ブラウザで撮るため。値段は App Store に登録した日本の値段と同じ。
  ふだんは購入・復元をしない（押しても、何も起きない）。release には入らない（scripts/check-release.mjs が「STORE_SAMPLE_MARK」で確かめる）
*/
import type { PluginListenerHandle } from '@capacitor/core';
import type { StoreProduct } from './billing-native';

export const STORE_SAMPLE_MARK = 'laru-store-sample-2026-12-16';

const YEN: Record<string, number> = {
  'hp.hp': 2180, 'hp.lite': 3280, 'hp.hp_bot': 5480, 'hp.hp_bot_seo': 10800, 'hp.agency': 21800,
  'bot.starter': 5500, 'bot.professional': 27400, 'bot.laru_cloud': 55000,
  'seo.lite': 5500, 'seo.starter': 9900, 'seo.pro': 24800, 'seo.premium': 39800,
  'call.entry': 6580, 'call.standard': 12980, 'call.pro': 27400,
  'call_option.smart_transfer': 3280, 'call_option.ai_team': 5480, 'call_option.followcall': 5480,
  // 営業電話（AI）の 3 段：まだストアに登録していない（Web と同じ支払額の見込み。Pro は Apple の値段の表で確かめる）
  'call_option.sales_call_lite': 10800, 'call_option.sales_call': 21800, 'call_option.sales_call_pro': 43800,
  'call.extra_10': 880, 'call.extra_50': 4400,
  // 番号の用意代（はじめの 1 回だけ）。Web と同じ 1,100 円（税込）
  'call.number_setup': 1100,
};
const keyOf = (id: string) => id.replace(/^jp\.laruvisona\.laru\./, '').replace(/\.monthly$/, '');
const handle: PluginListenerHandle = { remove: async () => undefined };

/*
  動く見本：試験のページが window.__laruStore = { subs: [] } を置いたときだけ、買う・替える・止める・復元するが動く
  （tools/isolated/v2/app-plans-check.mjs）。取引は、Xcode の StoreKit の試験と同じ「Xcode」の環境の形で作る。
  この形を受けるのは隔離環境の HP のサーバーだけ（LARU_STORE_ALLOW_XCODE=1 かつ本番でない）
*/
type Sub = { productId: string; original: string; accountToken: string; start: number; expires: number; willAutoRenew: boolean; renewsTo: string; finished: boolean };
/** 1 回きりの購入（追加の件数・番号の用意代）。サーバーが受け取って終えたら、消える */
type Good = { productId: string; id: string; accountToken: string; at: number };
const isGood = (id: string) => /^call\.(extra_\d+|number_setup)$/.test(keyOf(id));
/** on：アプリが付けた受け口（renewal など）。試験から呼ぶと、端末の「設定」で止めた、などを起こせる。tx：いまの取引の形 */
type Live = { subs: Sub[]; goods?: Good[]; manage?: (subs: Sub[]) => void; delay?: number; on?: Record<string, (x: unknown) => void>; tx?: (x: Sub) => unknown;
  /** 次の購入を、ストアの不調で失敗させる（プラグインの断りと同じ形）・本人がやめたことにする */
  fail?: { message: string; code: string } | null; cancel?: boolean };
const live = (): Live | null => (globalThis as { __laruStore?: Live }).__laruStore ?? null;
const b64 = (o: unknown) => btoa(String.fromCharCode(...new TextEncoder().encode(JSON.stringify(o)))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const jws = (o: unknown) => `${b64({ alg: 'ES256', x5c: ['xcode'] })}.${b64(o)}.c2ln`;
/** 同時に 1 つだけのまとまり（App Store の定期購入のグループと同じ分け方） */
const groupOf = (id: string) => { const [svc, item] = keyOf(id).split('.'); return svc !== 'call_option' ? svc : /^(followcall|sales_call)/.test(item) ? 'outbound' : item; };
const asTx = (x: Sub) => ({
  jws: jws({ bundleId: 'jp.laruvisona.laru', environment: 'Xcode', type: 'Auto-Renewable Subscription', productId: x.productId, transactionId: x.original, originalTransactionId: x.original,
    purchaseDate: x.start, originalPurchaseDate: x.start, expiresDate: x.expires, signedDate: Date.now(), quantity: 1, inAppOwnershipType: 'PURCHASED', appAccountToken: x.accountToken }),
  renewalJws: jws({ originalTransactionId: x.original, productId: x.productId, autoRenewProductId: x.renewsTo, autoRenewStatus: x.willAutoRenew ? 1 : 0, environment: 'Xcode', signedDate: Date.now() }),
  transactionId: x.original, originalTransactionId: x.original, productId: x.productId, productType: 'Auto-Renewable Subscription', purchaseDate: x.start, accountToken: x.accountToken,
  expiresDate: x.expires, willAutoRenew: x.willAutoRenew, renewsTo: x.renewsTo, verified: true,
});
const asGood = (x: Good) => ({
  jws: jws({ bundleId: 'jp.laruvisona.laru', environment: 'Xcode', type: 'Consumable', productId: x.productId, transactionId: x.id, originalTransactionId: x.id,
    purchaseDate: x.at, originalPurchaseDate: x.at, signedDate: Date.now(), quantity: 1, inAppOwnershipType: 'PURCHASED', appAccountToken: x.accountToken }),
  transactionId: x.id, originalTransactionId: x.id, productId: x.productId, productType: 'Consumable', purchaseDate: x.at, accountToken: x.accountToken, verified: true,
});

export function sampleStore() {
  return {
    async products(o: { ids: string[] }): Promise<{ products: StoreProduct[] }> {
      return {
        products: o.ids.filter((id) => YEN[keyOf(id)] !== undefined).map((id) => ({
          id, title: keyOf(id), description: STORE_SAMPLE_MARK, price: YEN[keyOf(id)], currency: 'JPY', type: 'sample',
          displayPrice: `¥${YEN[keyOf(id)].toLocaleString('ja-JP')}`,
        })),
      };
    },
    async purchase(o: { productId: string; accountToken: string }) {
      const s = live();
      if (!s) return { status: 'cancelled' as const };
      if (s.delay) await new Promise((r) => setTimeout(r, s.delay));
      if (s.fail) throw Object.assign(new Error(s.fail.message), { code: s.fail.code });
      if (s.cancel) return { status: 'cancelled' as const };
      if (isGood(o.productId)) {
        const at = Date.now(), g: Good = { productId: o.productId, id: `sample-${at}-${Math.floor(Math.random() * 1e6)}`, accountToken: o.accountToken, at };
        (s.goods ??= []).push(g);
        return { status: 'purchased' as const, ...asGood(g) };
      }
      const same = s.subs.find((x) => groupOf(x.productId) === groupOf(o.productId));
      if (same) {
        // 高いプランへはすぐ・安いプランへは次の更新から（App Store と同じ）
        if (YEN[keyOf(o.productId)] >= YEN[keyOf(same.productId)]) same.productId = o.productId;
        same.renewsTo = o.productId; same.willAutoRenew = true; same.finished = false;
        return { status: 'purchased' as const, ...asTx(same) };
      }
      const start = Date.now();
      const x: Sub = { productId: o.productId, original: `sample-${start}-${Math.floor(Math.random() * 1e6)}`, accountToken: o.accountToken, start, expires: start + 30 * 86_400_000, willAutoRenew: true, renewsTo: o.productId, finished: false };
      s.subs.push(x);
      return { status: 'purchased' as const, ...asTx(x) };
    },
    async finish(o: { transactionId: string }) {
      const s = live(), x = s?.subs.find((v) => v.original === o.transactionId);
      if (x) x.finished = true;
      if (s?.goods) s.goods = s.goods.filter((g) => g.id !== o.transactionId);
      return { finished: true };
    },
    async unfinished() { return { transactions: [...(live()?.subs ?? []).filter((x) => !x.finished).map(asTx), ...(live()?.goods ?? []).map(asGood)] }; },
    async entitlements() { return { transactions: (live()?.subs ?? []).map(asTx) }; },
    async sync() { return { synced: true, transactions: (live()?.subs ?? []).map(asTx) }; },
    async manage() { const s = live(); s?.manage?.(s.subs); },
    async addListener(event: string, fn: (x: unknown) => void) { const s = live(); if (s) { (s.on ??= {})[event] = fn; s.tx = asTx; } return handle; },
  };
}
