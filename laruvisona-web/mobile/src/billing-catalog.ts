/*
  アプリ内課金の商品（2026-12-16）。HP のサーバーの lib/store/catalog.ts と同じ ID（ストアに作った商品と同じ。変えられない）。
  ・アプリで売るのは月払いだけ（年払い・半年払いは Web だけ。アプリの中では案内しない）。有料プランにお試しは付けない
  ・プラン名と説明は、各サービスの公開ページ・ストアに登録した文言と同じ（言い換えない）。値段はストアから読む（ここには持たない）
  ・App Store：サービスごとに 1 つの定期購入のグループ。Google Play：プランごとの商品・基本プラン monthly
*/
export type ServiceKey = 'hp' | 'bot' | 'seo' | 'call';

/** rule：買う前に知っておく上限（チャットの AI の返事の、月の回数など） */
export type PlanDef = { kind: 'plan'; service: ServiceKey; plan: string; name: string; lead: string; rule?: string; apple: string; google: string };
export type ExtraDef = { kind: 'extra'; service: 'call'; id: string; name: string; lead: string; rule?: string; calls: number; apple: string; google: string };
/**
 * LARU CALL のオプション（larubot.tokyo 側の 18 回目の返事・出荷 325）。rule はアプリでの上限の決まり。
 * group：どれか 1 つだけ持てるまとまり（outbound＝発信。フォローコールと営業電話（AI）の 3 段。ストアでは 1 つの定期購入のグループ）。
 * 無いものは、オプションごとに別の定期購入のグループ（いくつでも足せる）
 */
export type OptionDef = { kind: 'option'; service: 'call'; option: string; name: string; lead: string; rule: string; apple: string; google: string; group?: 'outbound'; recommend?: boolean; link?: { label: string; url: string } };
export type ItemDef = PlanDef | ExtraDef | OptionDef;

export const SERVICE_INFO: Record<ServiceKey, { product: string; tab: 'hp' | 'chat' | 'seo' | 'call'; terms: string; privacy: string }> = {
  hp: { product: 'LARU HP', tab: 'hp', terms: 'https://laruhp.com/terms', privacy: 'https://laruhp.com/privacy' },
  bot: { product: 'LARUbot', tab: 'chat', terms: 'https://larubot.tokyo/terms', privacy: 'https://larubot.tokyo/privacy' },
  seo: { product: 'LARU SEO', tab: 'seo', terms: 'https://larubot.tokyo/terms', privacy: 'https://larubot.tokyo/privacy' },
  call: { product: 'LARU CALL', tab: 'call', terms: 'https://larubot.tokyo/terms', privacy: 'https://larubot.tokyo/privacy' },
};
/** 画面に並べる順（下のタブと同じ：電話・チャット・HP・SEO） */
export const SERVICE_ORDER: ServiceKey[] = ['call', 'bot', 'hp', 'seo'];

const plan = (service: ServiceKey, id: string, planName: string, name: string, lead: string, rule?: string): PlanDef => ({
  kind: 'plan', service, plan: planName, name, lead, ...(rule ? { rule } : {}),
  apple: `jp.laruvisona.laru.${service}.${id}.monthly`,
  google: `${service}_${id}`,
});

/*
  チャットの AI の返事の、会社ごとの月の回数（larubot の「Web の返事 06」2026-12-26 の 1 章。HP の料金ページと同じ数字）。
  HP + Bot・HP + Bot + SEO に付くのは、LARUbot の Starter と同じもの。エージェンシーは、会社の全部のサイトを合わせた回数（「Web の返事 09」の 2 章）
*/
const aiReplies = (n: number, chat = false, of = '') => `${chat ? 'チャットの ' : ''}AI の返事は、1 か月 ${n.toLocaleString('en-US')} 回まで${of ? `（${of}）` : ''}。`;
/** LARUbot の無料プランの分（「この会社の LARUbot：無料プラン」のあとに付ける） */
export const FREE_BOT_NOTE = '（AI の返事は 1 か月 100 回まで）';
/** 回数に達したあとのこと（LARUbot と LARU HP のプランの一覧の下に、1 回だけ出す） */
export const AI_REPLY_NOTE = 'AI の返事が月の回数に達すると、翌月 1 日まで AI の返事を休みます。お問い合わせはそのまま届き、アプリから返信できます。';
/** Web フォームの、無料と有料のちがい（larubot の「Web の返事 14」の 2 章。どの有料プランでも同じなので、同じ 2 つの一覧の下に 1 回だけ出す） */
export const WEB_FORM_NOTE = 'LARUbot の Web フォームは、無料プランでは 1 つ・受付は 1 か月 50 件までです。LARUbot か LARU HP の有料プランでは 50 個まで作れて、受付の数に上限はありません。フォームの下の「by LARU」を消すことと、自動のお返事の文を直すこともできます。';

/** 安い順（画面もこの順に出す） */
export const PLANS: PlanDef[] = [
  plan('hp', 'hp', 'hp', 'HP単体', 'ホームページを作って公開する'),
  plan('hp', 'lite', 'lite', 'Lite', 'ホームページに、小さくAIを足してみる', aiReplies(200, true)),
  plan('hp', 'hp_bot', 'hp-bot', 'HP + Bot', 'ホームページに、問い合わせ対応のAIを足す', aiReplies(500, true)),
  plan('hp', 'hp_bot_seo', 'hp-bot-seo', 'HP + Bot + SEO', 'さらに、検索から人を集める記事も自動で書く', aiReplies(500, true)),
  plan('hp', 'agency', 'agency', 'エージェンシー', '複数のクライアントサイトを、1つのアカウントで持つ', `${aiReplies(2000, true, '全部のサイトの合計')}クライアントごとに会社を分けて、チャット・記事・担当者を別々にできます。`),
  plan('bot', 'starter', 'starter', 'Starter', 'まず問い合わせ対応を自動化したい方に。', aiReplies(500)),
  plan('bot', 'professional', 'professional', 'Professional', 'アプリ化＋チャット内決済で売上に直結。', aiReplies(3000)),
  plan('bot', 'laru_cloud', 'laru_cloud', 'LARU Cloud', '顧客管理から案件化・自動フォローまで。', aiReplies(8000)),
  plan('seo', 'lite', 'lite', 'Lite SEO', '月5記事まで'),
  plan('seo', 'starter', 'starter', 'Starter SEO', '月10記事まで'),
  plan('seo', 'pro', 'pro', 'Pro SEO', '月30記事 + AutoPilot付'),
  plan('seo', 'premium', 'premium', 'Premium SEO', '月60記事まで'),
  plan('call', 'entry', 'entry', 'Entry', '受付 50 件まで含む・同時 1 通話'),
  plan('call', 'standard', 'standard', 'Standard', '受付 130 件まで含む・同時 2 通話'),
  plan('call', 'pro', 'pro', 'Pro', '受付 300 件まで含む・同時 3 通話'),
];

/** LARU CALL の追加の件数（消耗型・期限なし） */
export const EXTRAS: ExtraDef[] = [10, 50].map((calls) => ({
  kind: 'extra' as const, service: 'call' as const, id: `extra_${calls}`, name: `追加 ${calls} 件`,
  lead: `LARU CALL の受付件数を ${calls} 件追加します`, calls,
  apple: `jp.laruvisona.laru.call.extra_${calls}`, google: `call_extra_${calls}`,
}));

/** 日本のストアの値段は税込（値段の横に「税込」と出す。Web の「全部、税込を大きく」と同じ。2026-12-30） */
export const taxIncluded = (p: { currency?: string; displayPrice: string } | undefined): boolean => !!p && (p.currency ? p.currency === 'JPY' : /^[¥￥]/.test(p.displayPrice));

/**
 * LARU CALL の番号の用意代（お申し込みのときの 1 回だけ。2026-12-26・オーナーの決定：Web と同じ金額を、アプリでも取る）。
 * 解約から 7 日のうちに戻った会社は、前の番号のまま使えるので、かからない。7 日たつと番号を手放すので、そのあとの申し込みでは、もう 1 回かかる（Web と同じ。「Web の返事 09」の 1 章）。
 * 追加の件数の一覧には並べない。larubot が「この会社は、まだ払っていない」と答えたとき（services.call.number_fee が due）だけ、プランの画面に出す
 */
export const NUMBER_FEE: ExtraDef = {
  kind: 'extra', service: 'call', id: 'number_setup', name: '番号の用意代', calls: 0,
  lead: 'お電話の受付に使う番号を用意する費用です。お申し込みのときの 1 回だけです。',
  rule: 'お支払いのあとに、番号の用意を始めます（ふつうは数分）。用意ができたら、メールと通知でお知らせします。',
  apple: 'jp.laruvisona.laru.call.number_setup', google: 'call_number_setup',
};
/** アプリで LARU CALL を申し込む前に、いっしょに出す文（値段はストアから） */
export const numberFeeNote = (price: string) => `お申し込みのときに 1 回だけ、月額のほかに、番号の用意代 ${price}${price.endsWith('）') ? '' : ' '}がかかります。お電話の受付に使う番号を用意する費用です。プランのお申し込みのすぐあとに、この画面でお支払いいただきます。解約から 7 日を過ぎると番号を手放すため、そのあともう一度お申し込みになるときは、またかかります。`;

/*
  LARU CALL のオプション（月払い・自動更新）。名前と説明は larubot の管理画面のプランの画面・LARU CALL のページと同じ。
  上限と決まり（rule）は 18 回目の返事の 3 章と 19 回目の 2 章の言葉（larubot と同じ）。分数は Web と同じ数え方（1 分単位の切り上げ）。
  AI Team の SMS のお知らせは約束しない（larubot でも準備中）。フォローコールの決まりは利用規約の第5条の2 へリンクする。
  買えるのは、アプリで LARU CALL の基本プランを契約中の会社だけ（larubot が確かめる）。基本プランが終わると、オプションも使えない
*/
const option = (id: string, name: string, lead: string, rule: string, link?: OptionDef['link'], group?: OptionDef['group']): OptionDef => ({
  kind: 'option', service: 'call', option: id, name, lead, rule, ...(link ? { link } : {}), ...(group ? { group } : {}),
  apple: `jp.laruvisona.laru.call_option.${id}.monthly`,
  google: `call_option_${id}`,
});
/*
  営業電話（AI）の 3 段（larubot.tokyo 側の 22〜24 回目の返事。2026-12-17）。Web は月 9,800／19,800／39,800 円（税別）。
  アプリの値段は、ほかのプランと同じく Web と同じ支払額（税込）にいちばん近いストアの値段（オーナーの方針）。値段はストアから読む。
  アプリのご契約では、超えた分の請求（Web は 80 円／分）は無く、期間の分数で止まる（larubot の決まり）。
  名前・説明・決まりの文は、larubot の 24 回目の返事の 4 章（Web のプランの画面と同じ言葉）。決まりの文の終わりの「。」だけ足した。
  3 段に共通の文は SALES_CALL_NOTE（オプションの一覧で、3 枚の前に 1 回だけ出す）。真ん中の段に「おすすめ」（Web と同じ）
*/
const salesCall = (id: string, tier: string, lead: string, minutes: number, perDay: number, recommend = false): OptionDef => ({
  ...option(id, `営業電話（AI）${tier}`, lead, `期間ごとに ${minutes} 分まで（次の期間から、またおかけできます）。新しいご案内は 1 日 ${perDay} 本まで。`, undefined, 'outbound'),
  ...(recommend ? { recommend: true } : {}),
});
export const OPTIONS: OptionDef[] = [
  option('smart_transfer', 'Smart Transfer', '担当者へおつなぎ',
    '期間ごとに 30 分まで。超えたら、AI がご用件を伺い、担当者から折り返します。'),
  option('ai_team', 'AI Team', '受付・予約・営業・見積・サポートの AI が、同じお客様・案件の上で仕事を引き継ぎます',
    '電話とチャットで共通です。'),
  option('followcall', 'フォローコール', 'AI が御社の名前でおかけします',
    'お問い合わせ・ご利用の方へのフォローと、事業者の公開の代表番号への新しいご案内に使えます。個人の方への勧誘には使えません。期間ごとに 60 分まで（次の期間から、またおかけできます）。',
    { label: 'フォローコールの決まり（利用規約 第5条の2）', url: 'https://larubot.tokyo/terms#followcall' }, 'outbound'),
  salesCall('sales_call_lite', 'Lite', 'まず試したい・かける先が少ない会社に', 100, 20),
  salesCall('sales_call', 'Standard', '毎日こつこつ、新しいお客様へご案内したい会社に', 250, 40, true),
  salesCall('sales_call_pro', 'Pro', '営業の電話を、毎日たくさんかけたい会社に', 600, 80),
];
/** 営業電話（AI）の 3 段に共通の文（larubot の 24 回目の 4 章。strong は太字で出す所）と、決まりのリンク */
export const SALES_CALL_NOTE = {
  before: 'AI が御社の名前で、事業者の公開の代表番号へ、新しいご案内のお電話をかけます。不在・お忙しいときは日時を伺い、決まった日時に AI がかけ直します。フォローコールでできること（お問い合わせ・ご利用の方へのご連絡）も含みます。',
  strong: '個人の方への勧誘には使えません。',
  after: '段は、あとから変えられます。',
  link: { label: '営業電話（AI）の決まり（利用規約 第5条の2）', url: 'https://larubot.tokyo/terms#followcall' },
};
/** 発信のオプション（どれか 1 つ）の説明。オプションの一覧の中で、まとめて出す */
export const OUTBOUND_NOTE = 'フォローコールと営業電話（AI）は、どれか 1 つをご契約いただけます。ほかの 1 つをアプリでご契約中のときは、そのご契約からの変更になります。';
export const OPTION_NOTE = 'オプションは、アプリで LARU CALL の基本プランをご契約中の会社が追加できます。基本プランが終わると、オプションも使えなくなります（オプションの定期購入は、別に解約してください）。分数は 1 分単位の切り上げです。';

export const ITEMS: ItemDef[] = [...PLANS, ...OPTIONS, ...EXTRAS, NUMBER_FEE];

/**
 * 同時に 1 つしか持てない間柄か（同じサービスのプランどうし・同じまとまりのオプションどうし）。
 * ストアでは同じ定期購入のグループで、買うと「変更」になる（Apple は自動で切り替え、Google は前の購入を置き換える）
 */
export function sameSlot(a: ItemDef, b: ItemDef): boolean {
  if (a === b) return false;
  if (a.kind === 'plan' && b.kind === 'plan') return a.service === b.service;
  if (a.kind === 'option' && b.kind === 'option') return !!a.group && a.group === b.group;
  return false;
}

export function itemByStoreId(id: string): ItemDef | null {
  return ITEMS.find((d) => d.apple === id || d.google === id) ?? null;
}

/** 画面の印（data-testid）などに使う、サービスの中の名前 */
export function itemKey(d: ItemDef): string {
  return d.kind === 'plan' ? d.plan : d.kind === 'option' ? d.option : d.id;
}

/* ── 定期購入のこれから（次の更新日・止めたときの最後の日・次の更新で替わるプラン） ── */
/** end：今の期間の終わり・on：自動更新が入っているか（分からなければ null）・next：次の更新でなる別の商品 */
export type Renewal = { end: string | null; on: boolean | null; next: ItemDef | null };
export const jpDate = (iso: string | null | undefined): string => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
};
/** 1 行の文にする：止めた・次の更新で替わる・次の更新日。分からないときは、今の期間の終わりだけ。short：（ ）の中に入れるとき */
export function renewalText(r: Renewal | null, short = false): string {
  const day = jpDate(r?.end);
  if (!r || !day) return '';
  if (r.on === false) return `${day}で終わります${short ? '' : '（自動更新はオフ）'}`;
  if (r.next) return `${day}の更新から「${r.next.name}」に変わります`;
  return r.on ? `次の更新日 ${day}` : `${day}まで`;
}

/**
 * Google Play がうまくいかなかったわけを、使う人に分かる文にする（番号だけの文は出さない）。iPhone は、プラグインが同じように文で返す。
 * code は plugins/laru-store の Android が付ける「何が_応答の番号」（purchase_failed_12 など。番号は Play Billing の BillingResponseCode）。
 * 番号の無いもの（準備ができていない・ほかの購入の途中など）は null ＝ プラグインの文をそのまま使う
 */
export function googleReason(code: unknown): string | null {
  const n = /_(-?\d+)$/.exec(String(code ?? ''))?.[1];
  if (n === undefined) return null;
  switch (Number(n)) {
    case 12: case 2: case -1: case -3: return 'Google Play につながりませんでした。電波の良い所で、もう一度お試しください。';   // NETWORK_ERROR・SERVICE_UNAVAILABLE・SERVICE_DISCONNECTED・SERVICE_TIMEOUT
    case 3: return 'この端末では、いま Google Play のお支払いを使えません。Google Play ストアを開いて、Google アカウントを確かめてください。';   // BILLING_UNAVAILABLE
    case 4: return 'この商品は、いま購入できません。';   // ITEM_UNAVAILABLE
    default: return 'Google Play で問題が起きました。時間をおいて、もう一度お試しください。';
  }
}

/**
 * お支払いが確かめられないとき、どこを見ればよいか。その会社の契約の窓口だけを書く
 * （窓口の候補を並べると、どれを見ればよいか分からない。iPhone の画面に、ほかのストアの名前も出さない）
 */
export function payWhere(source: unknown): string {
  if (source === 'app_store') return 'App Store のお支払い方法を、購入した方が確かめてください（下の「サブスクリプションの管理」から開けます）。';
  if (source === 'google_play') return 'Google Play のお支払い方法を、購入した方が確かめてください（下の「サブスクリプションの管理」から開けます）。';
  if (source === 'stripe') return 'お支払い方法は、会社の管理者の方が、Web の管理画面の「ご契約」で替えられます。';
  return 'お支払い方法を確かめてください。分からないときは「お問い合わせ・報告」からお知らせください。';
}
