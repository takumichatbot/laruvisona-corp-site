/*
  LARU の紹介：決まりの値と文。2026-12-28（オーナーの決定）
  紹介した人に、お客さまが払った月額・年額の料金（税別）の 20% を、はじめてのお支払いから 12 か月。
  参加は無料・LARU の有料プランの契約はいらない・紹介の紹介には払わない。
  画面・公開ページ・メール・計算は、どれもここの値を使う（ここを直せば、全部そろう）。
  割合や月数を下げるときの約束（決まりの「変更と終了」）：すでに契約しているお客さまの分は、はじめの割合のまま最後まで払う。
  → 下げる前に、お客さまごとに「はじめの割合」を持てる形へ直すこと（いまの DB の関数は、呼ぶときの割合で計算する）
*/
export const REF = {
  /** 報酬の割合（%）・何か月ぶん・リンクを押してから何日・振り込む最低の額・やめるときに払う最低の額（円） */
  rate: 20, months: 12, days: 90, min: 5000, leaveMin: 1000,
  /** 参加の決まりの版（参加のときに控える。中身を変えたら、ここも変える） */
  terms: '2027-01',
} as const;

/**
 * 公開してよいか。参加の決まりの確認（オーナー・専門家）と、本番の DB の段 19 がそろったら true にする。
 * それまでは、運営（ADMIN_EMAIL）だけが見られる。紹介リンクを押しても、数えずに、案内のトップへ送るだけ。
 * true にすると、案内のページ（laruhp.com/partner・/partner/terms）・下の一覧のリンク・プライバシーポリシーの足す文も出る。その日に、プライバシーポリシーの最終更新日も直す。
 */
export const REF_LIVE = false;

/** 紹介リンクの文字（laruhp.com/r/<文字>） */
export const REF_CODE = /^[a-z0-9][a-z0-9-]{2,29}$/;
const RESERVED = new Set(['official', 'support', 'admin', 'info', 'help', 'staff', 'press', 'test', 'login', 'pay', 'koushiki', 'unei', 'terms', 'api', 'app']);
/** 使えない文字の理由。使えるときは '' */
export function codeProblem(code: string): string {
  if (!REF_CODE.test(code) || code.endsWith('-') || code.includes('--')) return '半角の小文字・数字・ハイフンで、3〜30 文字にしてください';
  if (/laru/.test(code) || RESERVED.has(code)) return 'LARU の公式と見分けがつかなくなる文字は使えません';
  return '';
}
/** はじめの文字（見まちがえやすい字を使わない 7 文字） */
export const newCode = (): string => Array.from(crypto.getRandomValues(new Uint8Array(7)), (b) => 'abcdefghijkmnpqrstuvwxyz23456789'[b % 32]).join('');
export const refUrl = (code: string): string => `https://laruhp.com/r/${code}`;
export const refUrlShown = (code: string): string => `laruhp.com/r/${code}`;

/** 報酬（円）。1 円に満たない分は切り捨て。DB の関数（90 の 19 の laruhp_ref_paid）と同じ計算 */
export const rewardOf = (paid: number): number => Math.floor((paid * REF.rate) / 100);
export const yen = (n: number): string => `${n < 0 ? '−' : ''}${Math.abs(Math.round(n)).toLocaleString('ja-JP')}円`;
/** 文の中に書くときの額（「5,000 円に届かない月は」）。数だけを大きく出す所は yen */
export const yenIn = (n: number): string => yen(n).replace('円', '\u00a0円');

/** 日本時間の日付（YYYY-MM-DD） */
export const jstDay = (d: Date): string => new Date(d.getTime() + 9 * 3600_000).toISOString().slice(0, 10);
/** 日本時間の月の 1 日 */
export const jstMonth = (d: Date): string => `${jstDay(d).slice(0, 7)}-01`;
/** 月の 1 日を、n か月ずらす */
export function shiftMonth(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number), t = y * 12 + (m - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, '0')}-01`;
}
/** その月の分を振り込む日（翌月の末日。DB の laruhp_ref_close と同じ） */
export const dueOn = (month: string): string => { const d = new Date(`${shiftMonth(month, 2)}T00:00:00Z`); d.setUTCDate(0); return d.toISOString().slice(0, 10); };
export const monthLabel = (month: string): string => { const [y, m] = month.split('-').map(Number); return `${y} 年 ${m} 月`; };
export const dayLabel = (day: string): string => { const [y, m, d] = day.split('-').map(Number); return `${y} 年 ${m} 月 ${d} 日`; };

/**
 * LARUbot・LARU CALL・LARU SEO を、Web で契約した分も数えるか。larubot のお支払いの一覧（毎晩読む。charges.ts）が 2026-12-28 19:30 から読めるようになったので true。
 * アプリ（App Store・Google Play）で契約した分は、どのサービスも、ストアの記録で数える
 */
export const REF_COUNTS_BOT_WEB: boolean = true;
/** 数える契約 */
export const REF_SCOPE = REF_COUNTS_BOT_WEB ? 'LARU の有料プラン（LARU HP・LARUbot・LARU CALL・LARU SEO）' : 'LARU HP の有料プランと、LARU のアプリで契約した有料プラン';

/** 決まりの短い形（画面の下・メール）。くわしい文は公開ページ（laruhp.com/partner/terms。lib/referral/terms.ts） */
export const REF_SHORT: ReadonlyArray<[what: string, how: string]> = [
  ['参加', '無料です。LARU の有料プランの契約はいりません'],
  ['対象', REF_SCOPE],
  ['報酬', `お客さまが払った料金（税別）の ${REF.rate}% を、はじめてのお支払いから ${REF.months}\u00a0か月`],
  ['数える人', `リンクを押してから ${REF.days}\u00a0日のうちに登録した、はじめてのお客さま。自分や、自分の会社は数えません`],
  ['お支払い', `毎月の末にしめて、翌月の末に振り込みます。合計が ${yenIn(REF.min)}に届かない月は、次の月へ繰り越します`],
  ['お願い', '紹介する記事や投稿には「PR」か「広告」と書いてください'],
];
/** 収入の約束に見えないように、報酬の額を出す所に、必ず添える */
export const REF_NO_PROMISE = '収入を約束するものではありません。';
