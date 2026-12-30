import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import BrandFonts from '@/components/BrandFonts';
import SetDone from '@/components/sets/SetDone';
import SetOrder from '@/components/sets/SetOrder';
import '@/components/sets/order.css';
import { setsOpen } from '@/lib/hp-account/set-open';
import { SETS, setById } from '@/lib/set-plans';

/*
  法人向けのセットの申し込み（/laruHP/set?plan=set-standard&billing=monthly）。2026-12-30
  案内のページ（laruvisona.jp/sets）の「このセットで申し込む」から来る。公開するまで（lib/hp-account/set-open.ts）は 404
  申し込みは POST /api/stripe/checkout（値段・会社・いまの契約は、サーバーが確かめ直す）。お支払いは Stripe の画面
*/
export function generateMetadata(): Metadata {
  return { title: setsOpen() ? '法人向けセットのお申し込み | LARU' : 'ページが見つかりません | 株式会社LaruVisona', robots: { index: false, follow: false } };
}

export default async function SetPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  if (!setsOpen()) notFound();
  const q = await searchParams;
  const plan = setById(q.plan)?.id ?? SETS.find((s) => s.main)!.id, billing = q.billing === 'annual' ? 'annual' as const : 'monthly' as const;
  return (
    <div className="so">
      <BrandFonts />
      {q.done === '1' ? <SetDone /> : <SetOrder plan={plan} billing={billing} canceled={q.canceled === '1'} />}
    </div>
  );
}
