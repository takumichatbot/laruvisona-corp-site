import Link from 'next/link';
import { PLANS, TERMS, ANNUAL_TOTAL } from '@/lib/laruhp-facts';
import PublicFrame from '@/components/laruhp/PublicFrame';
import { COMPANY_PHONE_LABEL } from '@/lib/company-contact';
import { priceText, WEB_TAX } from '@/lib/consumption-tax';
import { SETS, SETS_LIVE, annualOf, setLabel } from '@/lib/set-plans';

export const metadata = { title: '特定商取引法に基づく表記 | LARU HP', robots: { index: true, follow: true }, alternates: { canonical: 'https://laruhp.com/tokusho' } };

export default function TokushoPage() {
  const items = [
    { label: '販売業者', value: '株式会社LaruVisona' },
    { label: '代表責任者', value: '齋藤 匠' },
    { label: '本店所在地', value: '〒174-0072 東京都板橋区南常盤台1丁目11-6-101号室' },
    { label: '事業所（サービス運営拠点）', value: '〒170-0005 東京都豊島区南大塚1丁目22-3 CASA南大塚101号室' },
    { label: '電話番号', value: COMPANY_PHONE_LABEL },
    { label: 'メールアドレス', value: 'info@laruvisona.jp' },
    { label: 'サービス名', value: `LARU HP（ホームページ作成SaaS）${SETS_LIVE ? '\nLARU 法人向けセット（LARU HP・LARUbot・LARU CALL・LARU SEO）' : ''}` },
    {
      label: '販売価格',
      // 販売しているプランを全部書く。1プランだけ書いていた時期があり、
      // 実際には5プランと年払いを売っていた。表記はPLANSから作る。
      value: [
        ...PLANS.map(p => {
          const annual = ANNUAL_TOTAL[p.id === 'hp-bot' ? 'hpBot' : p.id === 'hp-bot-seo' ? 'hpBotSeo' : (p.id as 'hp' | 'lite' | 'agency')];
          return `${p.name}：月額${priceText(p.monthly)}／年払い（一括） ${priceText(annual)}`;
        }),
        // 法人向けのセット（公開してから）
        ...(SETS_LIVE ? [
          ...SETS.map((s) => `${setLabel(s)}：月額${priceText(s.monthly)}／年払い（一括） ${priceText(annualOf(s))}`),
          '法人向けセットのほかにかかるもの：電話番号の用意代 1,100円（税込・番号を用意するときに1回だけ）、電話が月の件数をこえた分 1件88円（税込）',
        ] : []),
        `${TERMS.firstMonthFree}`,
        `${TERMS.annualNote}`,
        WEB_TAX ? '※お支払いいただくのは、税込の金額です（消費税10%。かっこの中は税別の金額です）' : '※消費税は別途申し受けます',
      ].join('\n'),
    },
    { label: '支払方法', value: `クレジットカード（Visa・Mastercard・American Express・JCB）\nStripe, Inc. による安全な決済処理${SETS_LIVE ? '\n法人向けセットの年払いは、請求書（銀行振込）も選べます' : ''}` },
    { label: '支払時期', value: '月払い：ご契約開始時にカードを登録し、初月は0円。2ヶ月目から毎月同日に自動課金\n年払い：ご契約時に1年分を一括でご請求し、以後は毎年同日に自動更新' },
    { label: 'サービス提供時期', value: '決済完了後、即時ご利用いただけます' },
    { label: '最低利用期間', value: `${TERMS.minimumMonths}ヶ月（初回契約日から起算）` },
    { label: 'キャンセル・解約', value: `月払い：${TERMS.cancelNote}。${TERMS.cancel}。最低利用期間中の返金はできません。\n年払い：${TERMS.annualNote}。\n解約は管理画面の「お支払い・解約」、またはメールにてお申し込みください。` },
    { label: '動作環境', value: 'Google Chrome・Mozilla Firefox・Apple Safari の最新版を推奨します。Internet Explorerは非対応です。' },
    { label: '個人情報の取扱い', value: '当社の「プライバシーポリシー」に従い適切に管理いたします。' },
  ];

  return (
    <PublicFrame quiet width={860} crumbs={[['特定商取引法に基づく表記']]} title="特定商取引法に基づく表記" lead={<p>最終更新日: 2026年12月31日</p>}>
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          {items.map((item, i) => (
            <div key={i} className={`flex flex-col sm:flex-row border-b border-slate-200 last:border-0`}>
              <div className="w-full sm:w-48 flex-shrink-0 px-6 pt-4 text-slate-600 text-sm font-bold sm:pb-4 sm:border-r border-slate-200">
                {item.label}
              </div>
              <div className="px-6 pt-1 pb-4 sm:pt-4 text-slate-800 text-sm leading-loose whitespace-pre-line">
                {item.value}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-12 text-center">
          <Link href="https://laruhp.com/" className="text-sky-700 underline underline-offset-4 text-sm">← LARU HP トップに戻る</Link>
        </div>
    </PublicFrame>
  );
}
