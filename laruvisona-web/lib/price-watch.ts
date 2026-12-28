/*
  Web の料金の見張り（起動のあとと、6 時間ごと。/api/cron/config-check から）。2026-12-27
  画面の料金と Stripe の金額が違う・価格が止まっている・初月無料のクーポンが使えないと、申し込みはその場で断られる
  （表示と違う額を請求しないために、決済の直前に verifyPrice で止めているため）。売れないままになるので、お客さまより先に気づく。
  読むだけ（Stripe にも DB にも書かない。消費税の税率だけは、まだ無ければ、ここで 1 つ作られる）。価格の ID・鍵は、返さないしログにも書かない
*/
import { SHOWN_AMOUNT, verifyFirstMonthCoupon, verifyPrice, type CouponFacts, type PriceFacts } from './price-integrity';

export type PriceWatch = { prices: 'ok' | 'wrong' | 'unknown'; live: boolean | null; wrong: string[] };
type Billing = 'monthly' | 'annual';
export type PriceReader = {
  price: (id: string) => Promise<PriceFacts & { active?: boolean | null; livemode?: boolean | null }>;
  coupon: (id: string) => Promise<CouponFacts>;
  /** 消費税の税率（lib/hp-account/stripe-tax.ts）。用意できないと、申し込みの画面を開けない */
  tax?: () => Promise<string | null>;
};
/** Stripe が「無い」と答えた（通信の失敗と分ける） */
const gone = (e: unknown) => [400, 404].includes(Number((e as { statusCode?: unknown } | null)?.statusCode));

export async function watchPrices(idOf: (plan: string, billing: Billing) => string | undefined, couponId: string | undefined, read: PriceReader): Promise<PriceWatch> {
  const wrong: string[] = [];
  const live: boolean[] = [];
  let unknown = false;
  const plans = Object.keys(SHOWN_AMOUNT);
  await Promise.all(plans.flatMap((plan) => (['monthly', 'annual'] as const).map(async (billing) => {
    const name = `${plan}（${billing === 'monthly' ? '月払い' : '年払い'}）`;
    const id = idOf(plan, billing);
    if (!id) { wrong.push(`${name}：価格の ID が無い`); return; }
    try {
      const p = await read.price(id);
      if (typeof p.livemode === 'boolean') live.push(p.livemode);
      const v = verifyPrice(plan, billing, p);
      if (p.active === false) wrong.push(`${name}：価格が止まっている`);
      else if (!v.ok) wrong.push(`${name}：${v.reason}`);
    } catch (e) { if (gone(e)) wrong.push(`${name}：価格が見つからない`); else unknown = true; }
  })));
  if (!couponId) wrong.push('初月無料：クーポンの ID が無い');
  else {
    try {
      const c = await read.coupon(couponId);
      for (const plan of plans) { const v = verifyFirstMonthCoupon(plan, c); if (!v.ok) wrong.push(`初月無料（${plan}）：${v.reason}`); }
    } catch (e) { if (gone(e)) wrong.push('初月無料：クーポンが見つからない'); else unknown = true; }
  }
  if (read.tax) {
    // 401・403：鍵に税率の権限が無い。待っても直らない
    try { await read.tax(); } catch (e) { if (gone(e) || [401, 403].includes(Number((e as { statusCode?: unknown } | null)?.statusCode))) wrong.push('消費税：税率を用意できない'); else unknown = true; }
  }
  return { prices: wrong.length ? 'wrong' : unknown ? 'unknown' : 'ok', live: live.length ? live.every(Boolean) : null, wrong: wrong.sort() };
}
