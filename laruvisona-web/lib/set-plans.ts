/*
  法人向けのセット：LARU HP・LARUbot・LARU CALL・LARU SEO を、1 つの契約で。2026-12-30
  値段と中身は、オーナーの決定（12/30「割引を小さくする」）。1 つずつの契約は、そのまま残す。
  ・額は税別で持つ（LARU HP の料金と同じ。画面は税込を大きく。lib/consumption-tax.ts）
  ・各サービスの中身は、公開している料金のページと同じ（larubot.tokyo/pricing・/laru-call・lib/laruhp-facts.ts。12/30 に確かめた）。変わったら、ここも直す
  ・SETS_LIVE：公開しているか。false にすると、/sets と申し込みの画面は 404 になり、案内のリンクとサイトマップからも消える（隔離の確かめでは LARUHP_SETS_PREVIEW=1 で見る）
    2026-12-31 に公開（larubot の「Web の返事 23」：電話 1 件の原価は平均 約 20 円・長めに見て 34 円。いちばん大きいセットの 300 件でも、値段の 1 割ほど）
*/
import { MONTHLY } from './laruhp-facts';
import { shown } from './consumption-tax';

export const SETS_LIVE = true;

export type SetId = 'set-lite' | 'set-standard' | 'set-pro';
export type SetService = 'hp' | 'chat' | 'call' | 'seo';

/** 1 つずつ契約したときの月額（税込。larubot.tokyo の料金と、LARU HP の料金） */
const SINGLE = {
  hp: shown(MONTHLY.hp, true), hpBotSeo: shown(MONTHLY.hpBotSeo, true),
  botProfessional: 27_500, botCloud: 55_000,
  callEntry: shown(5_980, true), callStandard: shown(11_800, true), callPro: shown(24_800, true),
  seoStarter: 9_900, seoPro: 24_800,
} as const;

export type SetPlan = {
  id: SetId; name: string; lead: string;
  /** 月額（税別） */
  monthly: number;
  /** 同じ中身を、1 つずつ契約したときの、いちばん安い合計（税込）と、その内訳 */
  singles: number; singlesOf: string;
  main?: boolean;
  items: Array<{ service: SetService; name: string; what: string }>;
};

export const SETS: SetPlan[] = [
  {
    id: 'set-lite', name: 'ライト', lead: '小さな会社・お店に', monthly: 14_500,
    singles: SINGLE.hpBotSeo + SINGLE.callEntry, singlesOf: '「HP + Bot + SEO」と LARU CALL Entry を契約したとき',
    items: [
      { service: 'call', name: 'LARU CALL Entry', what: '電話 月 50 件まで（1 日に 2 件くらい）' },
      { service: 'chat', name: 'LARUbot Starter', what: 'AI の返事 月 500 回まで・1 名' },
      { service: 'hp', name: 'LARU HP', what: '作る・公開・予約・ブログ・ショップ' },
      { service: 'seo', name: 'LARU SEO Lite', what: 'AI が書く記事 月 5 本' },
    ],
  },
  {
    id: 'set-standard', name: 'スタンダード', lead: '電話と問い合わせが多い会社に', monthly: 40_000, main: true,
    singles: SINGLE.hp + SINGLE.botProfessional + SINGLE.callStandard + SINGLE.seoStarter, singlesOf: '4 つを別々に契約したとき',
    items: [
      { service: 'call', name: 'LARU CALL Standard', what: '電話 月 130 件まで（1 日に 6 件くらい）・同時に 2 通話' },
      { service: 'chat', name: 'LARUbot Professional', what: 'AI の返事 月 3,000 回まで・5 名・分析・一斉配信' },
      { service: 'hp', name: 'LARU HP', what: '作る・公開・予約・ブログ・ショップ' },
      { service: 'seo', name: 'LARU SEO Starter', what: 'AI が書く記事 月 10 本' },
    ],
  },
  {
    id: 'set-pro', name: 'プロ', lead: '部署や拠点が分かれている会社に', monthly: 85_000,
    singles: SINGLE.hp + SINGLE.botCloud + SINGLE.callPro + SINGLE.seoPro, singlesOf: '4 つを別々に契約したとき',
    items: [
      { service: 'call', name: 'LARU CALL Pro', what: '電話 月 300 件まで（1 日に 14 件くらい）・同時に 3 通話' },
      { service: 'chat', name: 'LARU Cloud', what: 'AI の返事 月 8,000 回まで・人数の上限なし・顧客と案件の管理・自動メール' },
      { service: 'hp', name: 'LARU HP', what: '作る・公開・予約・ブログ・ショップ' },
      { service: 'seo', name: 'LARU SEO Pro', what: 'AI が書く記事 月 30 本・自動で投稿' },
    ],
  },
];

/*
  契約の持ち方（LARU HP の側）：
  ・LARU HP の機能は「HP + Bot + SEO」と同じ（サイト 3 つ・多言語・ブログの下書き）。会社の契約の控えの plan も、この名前で持つ
    （LARU HP の中の「このプランで使えるか」の判定を、セットのために増やさない）
  ・どのセットかは、同じ控えの features.set に置く（lib/hp-account/stripe-company.ts が、Stripe の契約から写す）
*/
export const SET_HP_PLAN = 'hp-bot-seo';
/** 電話が月の件数をこえた分の、1 件の値段（税別。税込 88円）。請求は lib/hp-account/call-over.ts */
export const SET_OVER_YEN = 80;
/** 申し込んだあと、はじめに開く画面（larubot。質問に答えて進む初期設定。「Web の返事 23」の 2 章） */
export const SET_START: Readonly<Record<Exclude<SetService, 'hp'>, string>> = {
  call: 'https://larubot.tokyo/call-next/start', chat: 'https://larubot.tokyo/start/bot', seo: 'https://larubot.tokyo/start/seo',
};
export const setById = (id: unknown): SetPlan | null => SETS.find((s) => s.id === id) ?? null;
/** 契約の名前（設定・アプリ・メール） */
export const setLabel = (s: Pick<SetPlan, 'name'>): string => `法人向けセット（${s.name}）`;
/** 会社の契約の控えから、いま使っているセット。アプリ（ストア）の契約に替わったあとの、前の印は見ない */
export function setOfPlan(row: { plan?: string | null; features?: unknown; billing_source?: string | null } | null | undefined): SetPlan | null {
  if (!row || row.plan !== SET_HP_PLAN || row.billing_source === 'app_store' || row.billing_source === 'google_play') return null;
  const f = row.features;
  return f && typeof f === 'object' && !Array.isArray(f) ? setById((f as Record<string, unknown>).set) : null;
}

/** 1 つずつより、月にいくら安いか（税込） */
export const savingOf = (s: SetPlan): number => s.singles - shown(s.monthly, true);
/** 年払い（税別）。10 か月分 */
export const annualOf = (s: SetPlan): number => s.monthly * 10;
/** お支払い 1 回の額（税別）。Stripe の値段と同じ */
export const setAmount = (s: SetPlan, billing: 'monthly' | 'annual'): number => (billing === 'annual' ? annualOf(s) : s.monthly);

/** くらべる表。値は、ライト・スタンダード・プロの順。true：使える／false：なし */
export const SET_ROWS: Array<{ service: SetService; head: string; rows: Array<{ label: string; values: [string | boolean, string | boolean, string | boolean] }> }> = [
  { service: 'call', head: '電話（LARU CALL）', rows: [
    { label: '月に受けられる電話', values: ['50 件', '130 件', '300 件'] },
    { label: '同時に受けられる数', values: ['1 通話', '2 通話', '3 通話'] },
  ] },
  { service: 'chat', head: 'チャット（LARUbot）', rows: [
    { label: 'AI の返事', values: ['月 500 回', '月 3,000 回', '月 8,000 回'] },
    { label: '使える人数', values: ['1 名', '5 名', '上限なし'] },
    { label: '分析・一斉配信・API', values: [false, true, true] },
    { label: '顧客と案件の管理・自動メール', values: [false, false, true] },
  ] },
  { service: 'hp', head: 'ホームページ（LARU HP）', rows: [
    { label: '作る・公開・独自ドメイン', values: [true, true, true] },
    { label: '予約・ブログ・ショップ', values: [true, true, true] },
  ] },
  { service: 'seo', head: '記事（LARU SEO）', rows: [
    { label: 'AI が書く記事', values: ['月 5 本', '月 10 本', '月 30 本'] },
    { label: '自動で投稿', values: [false, false, true] },
  ] },
];

/** 契約の決まり（画面に出す文） */
export const SET_TERMS: Array<{ t: string; d: string }> = [
  // 30 件は、larubot が数えて止める（はじめてセットになった日から 30 日。払い方に関係なく、1 社 1 回。「Web の返事 23」の 2 章）
  { t: 'はじめの月は無料', d: '電話は 30 件まで（こえた分は、留守番電話で受けます）。2 か月目からお支払いです。最低 6 か月のご契約になります。' },
  { t: '年払いは、2 か月分お得', d: '12 か月分を、10 か月分の値段で。はじめの 30 日の電話は、30 件までです。' },
  { t: '請求書払い（銀行振込）', d: '年払いのときに使えます。カードは要りません。' },
  { t: 'いまの契約から替えられる', d: 'いま別々に使っている分は、残りの日数を日割りで差し引きます。' },
  { t: '電話が、月の件数をこえたら', d: '2 か月目からは、止めずに受けます。こえた分は、1 件 88円（税込）です。' },
  { t: '電話番号の用意代', d: '新しい番号を用意するときに、はじめの 1 回だけ 1,100円（税込）をいただきます。' },
];

/** 相談のフォームへ入れる文（500 字まで。送る人が書き直せる） */
export const askText = (s: SetPlan): string => `【法人向けセットの相談】${s.name}（月 ${shown(s.monthly, true).toLocaleString('ja-JP')}円・税込）\n・${s.items.map((x) => x.name).join('\n・')}\n\nいま使っているもの・聞きたいこと：\n`;
