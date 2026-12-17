/*
  手元の見本のストア（2026-12-16）。debug-local で VITE_STORE_SAMPLE=1 のビルドだけで使う（billing-native.ts）。
  App Store Connect の審査用のスクリーンショット（アプリ内課金の画面）を、ブラウザで撮るため。値段は App Store に登録した日本の値段と同じ。
  購入・復元はしない（押しても「見本」と答えるだけ）。release には入らない（scripts/check-release.mjs が「STORE_SAMPLE_MARK」で確かめる）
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
};
const keyOf = (id: string) => id.replace(/^jp\.laruvisona\.laru\./, '').replace(/\.monthly$/, '');
const handle: PluginListenerHandle = { remove: async () => undefined };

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
    async purchase() { return { status: 'cancelled' as const }; },
    async finish() { return { finished: true }; },
    async unfinished() { return { transactions: [] }; },
    async entitlements() { return { transactions: [] }; },
    async sync() { return { synced: true, transactions: [] }; },
    async manage() { /* 見本 */ },
    async addListener() { return handle; },
  };
}
