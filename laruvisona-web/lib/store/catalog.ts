// アプリ内課金（App Store・Google Play）の商品の一覧。2026-12-16（オーナーの方針：全サービス・Web と同じ支払額・一定まで無料＋有料プラン）
//
// - 有料プランに無料お試しは付けない。お試しの役目は無料プラン（会社ごとの上限つき・期限なし）が持つ。
//   ストアの初回特典（Apple の introductory offer・Google の free-trial の特典）は作らないこと
//
// - App Store：サービスごとに定期購入のグループ。商品の ID は jp.laruvisona.laru.<サービス>.<プラン>.<monthly|annual>
// - Google Play：プランごとに定期購入の商品（<サービス>_<プラン>）。基本プランは monthly と annual（特典は付けない）
// - 正本：LARU HP のプランは HP（会社の契約の表）。LARUbot・LARU CALL・LARU SEO は larubot（larubot から一覧が届いたら足す）
// - ストアの ID は、いったんストアに作ると変えられない。ここを変えるときは、ストアの商品と一緒に変える
export type StoreService = 'hp' | 'bot' | 'seo' | 'call';
export type StorePeriod = 'monthly' | 'annual';
export type CatalogItem = {
  service: StoreService;
  /** そのサービスでのプランの名前（HP なら laruhp_company_plans.plan と同じ値） */
  plan: string;
  period: StorePeriod;
  /** 権利の正本 */
  owner: 'hp' | 'larubot';
  appleProductId: string;
  googleProductId: string;
  googleBasePlanId: StorePeriod;
};

const BUNDLE = 'jp.laruvisona.laru';

// プランの名前（HP の値）→ ストアの ID に使う名前（ハイフンは使えないので下線）
const HP_PLANS: Array<{ plan: string; id: string }> = [
  { plan: 'hp', id: 'hp' },
  { plan: 'lite', id: 'lite' },
  { plan: 'hp-bot', id: 'hp_bot' },
  { plan: 'hp-bot-seo', id: 'hp_bot_seo' },
  { plan: 'agency', id: 'agency' },
];

function items(service: StoreService, owner: CatalogItem['owner'], plans: Array<{ plan: string; id: string }>): CatalogItem[] {
  return plans.flatMap(({ plan, id }) => (['monthly', 'annual'] as const).map((period) => ({
    service, plan, period, owner,
    appleProductId: `${BUNDLE}.${service}.${id}.${period}`,
    googleProductId: `${service}_${id}`,
    googleBasePlanId: period,
  })));
}

/** いま売るもの。LARUbot・LARU CALL・LARU SEO は、larubot 側からプランの一覧が届いたら足す */
export const STORE_CATALOG: readonly CatalogItem[] = [
  ...items('hp', 'hp', HP_PLANS),
];

export function byAppleProductId(id: string): CatalogItem | null {
  return STORE_CATALOG.find((c) => c.appleProductId === id) ?? null;
}

export function byGoogleProduct(productId: string, basePlanId: string | null): CatalogItem | null {
  return STORE_CATALOG.find((c) => c.googleProductId === productId && c.googleBasePlanId === basePlanId) ?? null;
}

/** アプリが送る商品の鍵（サービス・プラン・期間）。例 hp:hp-bot:monthly */
export function productKey(c: Pick<CatalogItem, 'service' | 'plan' | 'period'>): string {
  return `${c.service}:${c.plan}:${c.period}`;
}

export function byProductKey(key: string): CatalogItem | null {
  return STORE_CATALOG.find((c) => productKey(c) === key) ?? null;
}
