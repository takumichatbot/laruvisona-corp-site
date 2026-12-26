// アプリ内課金（App Store・Google Play）の商品の一覧。2026-12-16（オーナーの方針：全サービス・Web と同じ支払額・一定まで無料＋有料プラン）
//
// - 有料プランに無料お試しは付けない。お試しの役目は無料プラン（会社ごとの上限つき・期限なし）が持つ。
//   ストアの初回特典（Apple の introductory offer・Google の free-trial の特典）は作らないこと
//
// - アプリで売るのは月払いだけ。年払い・半年払い（まとめ払い）は Web だけ（オーナーの方針 2026-12-16：ストアの手数料・値段の上限・
//   返金の扱いがまとめ払いに合わないため）。アプリの中では Web のまとめ払いを案内しない（ストアの決まり）
// - App Store：サービスごとに定期購入のグループ。商品の ID は jp.laruvisona.laru.<サービス>.<プラン>.monthly
// - Google Play：プランごとに定期購入の商品（<サービス>_<プラン>）。基本プランは monthly（特典は付けない）
// - 正本：LARU HP のプランは HP（会社の契約の表）。LARUbot・LARU CALL・LARU SEO は larubot
//   （larubot.tokyo 側の 14 回目の返事の 2 章のプラン。larubot へは <サービス>.<プラン>.<払い方> の名前で送る）
// - LARU CALL（16 回目の返事・出荷 322）：3 プランは 1 つのグループ。追加の件数は消耗型（CONSUMABLES）。
// - LARU CALL のオプション（18 回目の返事・出荷 325）：Smart Transfer・AI Team・フォローコール。オプションごとに別のグループ。
//   営業電話（AI）Lite・Standard・Pro（22・23 回目の返事）は、フォローコールと同じグループ（発信のオプションは 1 社に 1 つ）。
//   larubot へは call_option.<オプション>.monthly。買えるのはアプリで LARU CALL の基本プランを契約中の会社だけ（larubot が確かめる）
// - ストアの ID は、いったんストアに作ると変えられない。ここを変えるときは、ストアの商品と一緒に変える
export type StoreService = 'hp' | 'bot' | 'seo' | 'call' | 'call_option';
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
  /** larubot の口（/api/hp/v1/store/*）に送る商品の名前（owner が larubot のときだけ）。例 bot.starter.annual */
  larubotProduct: string | null;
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

// larubot のプラン（larubot の名前がそのままストアの ID に使える形）
const BOT_PLANS: Array<{ plan: string; id: string }> = [
  { plan: 'starter', id: 'starter' },
  { plan: 'professional', id: 'professional' },
  { plan: 'laru_cloud', id: 'laru_cloud' },
];
const CALL_PLANS: Array<{ plan: string; id: string }> = [
  { plan: 'entry', id: 'entry' },
  { plan: 'standard', id: 'standard' },
  { plan: 'pro', id: 'pro' },
];
const SEO_PLANS: Array<{ plan: string; id: string }> = [
  { plan: 'lite', id: 'lite' },
  { plan: 'starter', id: 'starter' },
  { plan: 'pro', id: 'pro' },
  { plan: 'premium', id: 'premium' },
];
// LARU CALL のオプション（larubot の services.call.options の鍵と同じ名前）
const CALL_OPTIONS: Array<{ plan: string; id: string }> = [
  { plan: 'smart_transfer', id: 'smart_transfer' },
  { plan: 'ai_team', id: 'ai_team' },
  { plan: 'followcall', id: 'followcall' },
  // 営業電話（AI）の 3 段（larubot の 22・23 回目の返事）。会社が持つ発信のオプションは 1 つだけなので、ストアでは
  // フォローコールと同じ定期購入のグループに入れる（下から followcall → sales_call_lite → sales_call → sales_call_pro）。
  // 同じグループの中の変更は、larubot が change_in_store で通す
  { plan: 'sales_call_lite', id: 'sales_call_lite' },
  { plan: 'sales_call', id: 'sales_call' },
  { plan: 'sales_call_pro', id: 'sales_call_pro' },
];

function items(
  service: StoreService, owner: CatalogItem['owner'], plans: Array<{ plan: string; id: string }>,
  periods: readonly StorePeriod[] = ['monthly'],
): CatalogItem[] {
  return plans.flatMap(({ plan, id }) => periods.map((period) => ({
    service, plan, period, owner,
    appleProductId: `${BUNDLE}.${service}.${id}.${period}`,
    googleProductId: `${service}_${id}`,
    googleBasePlanId: period,
    larubotProduct: owner === 'larubot' ? `${service}.${id}.${period}` : null,
  })));
}

/** いま売るもの */
export const STORE_CATALOG: readonly CatalogItem[] = [
  ...items('hp', 'hp', HP_PLANS),
  ...items('bot', 'larubot', BOT_PLANS),
  ...items('seo', 'larubot', SEO_PLANS),
  ...items('call', 'larubot', CALL_PLANS),
  ...items('call_option', 'larubot', CALL_OPTIONS),
];

/** 消耗型（LARU CALL の追加の件数・番号の用意代）。App Store は消耗型・Google Play は 1 回きりの商品。期限なし（ストアの決まり）。calls：足す件数（番号の用意代は 0） */
export type ConsumableItem = { service: 'call'; id: string; calls: number; appleProductId: string; googleProductId: string; larubotProduct: string };
const consumable = (id: string, calls: number): ConsumableItem => ({
  service: 'call', id, calls,
  appleProductId: `${BUNDLE}.call.${id}`,
  googleProductId: `call_${id}`,
  larubotProduct: `call.${id}`,
});
/**
 * 番号の用意代（2026-12-26・オーナーの決定：アプリでも取る）。Web のお申し込みと同じ 1,100 円（税込）を、お申し込みのときに 1 回だけ。
 * 解約から 7 日のうちに戻った会社にはかからない。7 日たって番号を手放したあとの申し込みでは、もう 1 回かかる（larubot の「Web の返事 09」の 1 章。Web と同じ）。
 * かかるのは、アプリで LARU CALL を申し込んだ、受付の番号をまだ持っていない会社だけ（larubot が、買う前の確かめの number_fee で知らせる）
 */
export const NUMBER_FEE: ConsumableItem = consumable('number_setup', 0);
export const CONSUMABLES: readonly ConsumableItem[] = [consumable('extra_10', 10), consumable('extra_50', 50), NUMBER_FEE];
export function consumableByAppleId(id: string): ConsumableItem | null {
  return CONSUMABLES.find((c) => c.appleProductId === id) ?? null;
}
export function consumableByGoogleId(id: string): ConsumableItem | null {
  return CONSUMABLES.find((c) => c.googleProductId === id) ?? null;
}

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
