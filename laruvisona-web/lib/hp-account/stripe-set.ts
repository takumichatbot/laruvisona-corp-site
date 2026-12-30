/*
  法人向けのセットの、Stripe の商品と値段。2026-12-30
  ・Stripe の画面で前もって作らない：はじめて申し込まれたときに、lib/set-plans.ts の額で 1 つだけ用意する（消費税の税率 lib/hp-account/stripe-tax.ts と同じ）。
    そのため、画面に出している額と、Stripe が請求する額が、ずれない
  ・値段の印（lookup_key）に額を入れてある。額を変えると新しい値段ができて、前からのお客さまは前の額のまま
  ・読めない・作れない・額が違うときは投げる（申し込みは 503。違う額では売らない）
*/
import type Stripe from 'stripe';
import { setAmount, setLabel, type SetId, type SetPlan } from '@/lib/set-plans';

type Api = { prices: Pick<Stripe['prices'], 'list' | 'create'>; products: Pick<Stripe['products'], 'retrieve' | 'create'> };
export type Billing = 'monthly' | 'annual';

const word = (id: SetId) => id.replace(/-/g, '_');
export const setProductId = (id: SetId): string => `laru_${word(id)}`;
export const setPriceKey = (s: SetPlan, billing: Billing): string => `laru_${word(s.id)}_${billing}_${setAmount(s, billing)}`;

const known = new Map<string, string>();
/** 試験用：覚えた値段を忘れる */
export const forgetSetPrices = (): void => known.clear();

const missing = (e: unknown) => (e as { code?: string } | null)?.code === 'resource_missing';
async function product(stripe: Api, s: SetPlan): Promise<string> {
  const id = setProductId(s.id);
  try {
    const p = await stripe.products.retrieve(id);
    if (!(p as { deleted?: boolean }).deleted) return id;
  } catch (e) { if (!missing(e)) throw e; }
  const made = await stripe.products.create({ id, name: `LARU ${setLabel(s)}`, description: s.items.map((x) => x.name).join('・'), metadata: { laru: s.id } }, { idempotencyKey: `${id}-product` });
  return made.id;
}

/** セットの値段の ID。無ければ作る（続けて呼んでも増えない） */
export async function setPrice(stripe: Api, s: SetPlan, billing: Billing): Promise<string> {
  const key = setPriceKey(s, billing), hit = known.get(key);
  if (hit) return hit;
  const amount = setAmount(s, billing), interval = billing === 'annual' ? 'year' as const : 'month' as const;
  const found = (await stripe.prices.list({ lookup_keys: [key], active: true, limit: 1 })).data[0];
  const price = found ?? await stripe.prices.create({
    currency: 'jpy', unit_amount: amount, recurring: { interval }, tax_behavior: 'exclusive', product: await product(stripe, s), lookup_key: key, nickname: `${setLabel(s)} ${billing === 'annual' ? '年払い' : '月払い'}`, metadata: { laru: s.id, billing },
  }, { idempotencyKey: `${key}-price` });
  if (price.unit_amount !== amount || price.currency !== 'jpy' || price.recurring?.interval !== interval) throw new Error(`set_price_mismatch:${key}`);
  known.set(key, price.id);
  return price.id;
}
