/*
  受託開発の料金の目安（すべて税別・「〜」の参考価格）。2026-12-23

  /services の料金の一覧（app/services/page.tsx の SERVICES）と、その下の見積もりの試算（lib/dev-estimate.ts・components/company/DevEstimate.tsx）が、
  同じこの表から金額を出す。片方だけ直して、同じページの中で金額が食い違わないようにするため。
  金額を変えるときは、ここだけを直す（画面の文・構造化データ・試算は、ここから作る）。
*/
export const DEV_PRICES = {
  /** AIシステム 安全点検（期間 1〜2週間・報告書） */
  audit: { no: '01', title: 'AIシステム 安全点検', from: 150_000 },
  /** サイト・システムの修理。investigate：原因調査のみ（修理に進む場合は調査費を差し引く） */
  repair: { no: '02', title: 'サイト・システムの修理', from: 50_000, investigate: 30_000 },
  /** ホームページ制作・改修。pages：この金額に入るページ数の目安 */
  homepage: { no: '03', title: 'ホームページ制作・改修', from: 300_000, pages: 5 },
  /** 業務の仕組みづくり（まずは1画面・2週間から） */
  system: { no: '04', title: '業務の仕組みづくり', from: 500_000 },
  /** Webサービスの開発。firstScreen：まずは1画面・2週間 */
  webservice: { no: '05', title: 'Webサービスの開発', from: 1_500_000, firstScreen: 250_000 },
  /** 保守・運用（月額） */
  care: { no: '06', title: '保守・運用', monthly: 30_000 },
} as const;

/** 「¥150,000」の形 */
export const yen = (amount: number): string => `¥${Math.round(amount).toLocaleString('en-US')}`;
