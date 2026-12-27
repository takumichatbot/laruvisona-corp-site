/*
  アプリ内課金の値段（円・税込。App Store と Google Play で同じ）。2026-12-28
  ストアで決めた額の控え。ストアの値段を変えるときは、ここも一緒に直す。
  使う所：紹介の報酬の計算（税別にして 20%。lib/referral/earn.ts）。アプリの画面に出す値段は、ストアが返す額を使う（ここは使わない）
*/
import { productKey, STORE_CATALOG, type CatalogItem } from './catalog';

const YEN: Readonly<Record<string, number>> = {
  'hp:hp': 2180, 'hp:lite': 3280, 'hp:hp-bot': 5480, 'hp:hp-bot-seo': 10800, 'hp:agency': 21800,
  'bot:starter': 5500, 'bot:professional': 27400, 'bot:laru_cloud': 55000,
  'seo:lite': 5500, 'seo:starter': 9900, 'seo:pro': 24800, 'seo:premium': 39800,
  'call:entry': 6580, 'call:standard': 12980, 'call:pro': 27400,
  'call_option:smart_transfer': 3280, 'call_option:ai_team': 5480, 'call_option:followcall': 5480,
  'call_option:sales_call_lite': 10800, 'call_option:sales_call': 21800, 'call_option:sales_call_pro': 43800,
};
/** 税込の値段。控えに無い商品は null */
export const storeYen = (item: Pick<CatalogItem, 'service' | 'plan' | 'period'>): number | null => YEN[productKey(item).replace(/:monthly$/, '')] ?? null;
/** 控えのもれ（試験で、0 件であることを見る） */
export const missingYen = (): string[] => STORE_CATALOG.filter((x) => storeYen(x) === null).map(productKey);
/** 税込 → 税別（10%。1 円に満たない分は切り捨て） */
export const withoutTax = (yen: number): number => Math.floor((yen * 10) / 11);
