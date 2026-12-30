/*
  受託開発の料金の目安（「〜」の参考価格）。2026-12-23
  この表の額は、すべて税別。画面には、税込を大きく・税別を小さく書く（2026-12-30 オーナーの決定。どのサービスも同じ書き方）→ incl・priced を使う

  /services の料金の一覧（app/services/page.tsx の SERVICES）と、その下の見積もりの試算（lib/dev-estimate.ts・components/company/DevEstimate.tsx）が、
  同じこの表から金額を出す。片方だけ直して、同じページの中で金額が食い違わないようにするため。
  金額を変えるときは、ここだけを直す（画面の文・構造化データ・試算・困りごとのページ lib/trouble-data.ts は、ここから作る）。

  2026-12-24（オーナーの決定）：全体を 2 割ほど下げた（点検 15→12 万・修理 5→4 万・調査のみ 3→2.5 万・ホームページ 30→25 万・
  仕組みづくり 50→40 万・Webサービス 150→120 万・まずは 1 画面 25→20 万・保守 月 3→2.5 万）。あわせて、大きさで金額を足す決まりを入れた：
  修理は 1 か所ごと／ホームページは 6 ページ目から 1 ページ 5 万／仕組みづくりは 3 画面目から・Webサービスは 7 画面目から 1 画面 20 万。
  足す金額は、もとの金額を割ったもの（25 万 ÷ 5 ページ・40 万 ÷ 2 画面・120 万 ÷ 6 画面）。ずれないことは tests/dev-estimate.test.ts が確かめる。
*/
import { taxed } from './consumption-tax';

export const DEV_PRICES = {
  /** AIシステム 安全点検（期間 1〜2週間・報告書） */
  audit: { no: '01', title: 'AIシステム 安全点検', from: 120_000 },
  /** サイト・システムの修理。from：直す所 1 か所ごとの金額。investigate：原因調査のみ（修理に進む場合は調査費を差し引く） */
  repair: { no: '02', title: 'サイト・システムの修理', from: 40_000, investigate: 25_000 },
  /** ホームページ制作・改修。pages：この金額に入るページ数の目安。perPage：それより多いページの、1 ページごとの金額（from ÷ pages） */
  homepage: { no: '03', title: 'ホームページ制作・改修', from: 250_000, pages: 5, perPage: 50_000 },
  /** 業務の仕組みづくり（まずは1画面・2週間から）。screens：この金額に入る画面の数。perScreen：それより多い画面の、1 画面ごとの金額 */
  system: { no: '04', title: '業務の仕組みづくり', from: 400_000, screens: 2, perScreen: 200_000 },
  /** Webサービスの開発。firstScreen：まずは1画面・2週間。screens：from に入る画面の数。perScreen：それより多い画面の、1 画面ごとの金額 */
  webservice: { no: '05', title: 'Webサービスの開発', from: 1_200_000, firstScreen: 200_000, screens: 6, perScreen: 200_000 },
  /** 保守・運用（月額） */
  care: { no: '06', title: '保守・運用', monthly: 25_000 },
} as const;

/** 「¥150,000」の形（渡した額を、そのまま） */
export const yen = (amount: number): string => `¥${Math.round(amount).toLocaleString('en-US')}`;
/** 画面に書く額。税別の額を渡すと、税込で返す：150,000 → 「¥165,000」 */
export const incl = (amount: number): string => yen(taxed(amount));
/** 大きく出す額（税込）と、その下に小さく添える税別の額 */
export const priced = (amount: number, tail: '' | '〜' = '〜', head = ''): { price: string; before: string } => ({ price: `${head}${incl(amount)}${tail}`, before: `税別 ${yen(amount)}${tail}` });
