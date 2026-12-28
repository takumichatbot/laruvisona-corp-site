/*
  消費税の税率（Stripe の Tax Rate）を、1 つだけ用意して使う。2026-12-28（lib/consumption-tax.ts）
  ・Stripe に無ければ作る（10%・外税・消費税）。作るのは最初の 1 回だけ（印 metadata.laru で見つける。続けて呼んでも増えない）
  ・読めない・作れないときは投げる：税を付けずに売らない（申し込みは 503。見張りは lib/price-watch.ts）
*/
import type Stripe from 'stripe';
import { TAX_PERCENT, WEB_TAX } from '@/lib/consumption-tax';

type Api = { taxRates: Pick<Stripe['taxRates'], 'list' | 'create'> };
export const TAX_MARK = 'laru-hp-consumption-tax';
const KEEP_MS = 60 * 60_000;
let known: { id: string; at: number } | null = null;

/** お申し込みに付ける税率の ID。足さない設定なら null */
export async function webTaxRate(stripe: Api, on: boolean = WEB_TAX, now: number = Date.now()): Promise<string | null> {
  if (!on) return null;
  if (known && now - known.at < KEEP_MS) return known.id;
  const rates = await stripe.taxRates.list({ active: true, limit: 100 });
  const hit = rates.data.find((r) => r.metadata?.laru === TAX_MARK && r.percentage === TAX_PERCENT && !r.inclusive);
  const rate = hit ?? await stripe.taxRates.create(
    { display_name: '消費税', percentage: TAX_PERCENT, inclusive: false, country: 'JP', tax_type: 'jct', metadata: { laru: TAX_MARK } },
    { idempotencyKey: `${TAX_MARK}-${TAX_PERCENT}` },
  );
  known = { id: rate.id, at: now };
  return rate.id;
}
/** 試験用：覚えた税率を忘れる */
export const forgetTaxRate = (): void => { known = null; };
