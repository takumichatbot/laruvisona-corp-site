/*
  アプリ内課金の商品（2026-12-16）。HP のサーバーの lib/store/catalog.ts と同じ ID（ストアに作った商品と同じ。変えられない）。
  ・アプリで売るのは月払いだけ（年払い・半年払いは Web だけ。アプリの中では案内しない）。有料プランにお試しは付けない
  ・プラン名と説明は、各サービスの公開ページ・ストアに登録した文言と同じ（言い換えない）。値段はストアから読む（ここには持たない）
  ・App Store：サービスごとに 1 つの定期購入のグループ。Google Play：プランごとの商品・基本プラン monthly
*/
export type ServiceKey = 'hp' | 'bot' | 'seo' | 'call';

export type PlanDef = { kind: 'plan'; service: ServiceKey; plan: string; name: string; lead: string; apple: string; google: string };
export type ExtraDef = { kind: 'extra'; service: 'call'; id: string; name: string; lead: string; calls: number; apple: string; google: string };
/** LARU CALL のオプション（larubot.tokyo 側の 18 回目の返事・出荷 325）。オプションごとに別の定期購入のグループ。rule はアプリでの上限の決まり */
export type OptionDef = { kind: 'option'; service: 'call'; option: string; name: string; lead: string; rule: string; apple: string; google: string };
export type ItemDef = PlanDef | ExtraDef | OptionDef;

export const SERVICE_INFO: Record<ServiceKey, { product: string; tab: 'hp' | 'chat' | 'seo' | 'call'; terms: string; privacy: string }> = {
  hp: { product: 'LARU HP', tab: 'hp', terms: 'https://laruhp.com/terms', privacy: 'https://laruhp.com/privacy' },
  bot: { product: 'LARUbot', tab: 'chat', terms: 'https://larubot.tokyo/terms', privacy: 'https://larubot.tokyo/privacy' },
  seo: { product: 'LARU SEO', tab: 'seo', terms: 'https://larubot.tokyo/terms', privacy: 'https://larubot.tokyo/privacy' },
  call: { product: 'LARU CALL', tab: 'call', terms: 'https://larubot.tokyo/terms', privacy: 'https://larubot.tokyo/privacy' },
};
export const SERVICE_ORDER: ServiceKey[] = ['hp', 'bot', 'seo', 'call'];

const plan = (service: ServiceKey, id: string, planName: string, name: string, lead: string): PlanDef => ({
  kind: 'plan', service, plan: planName, name, lead,
  apple: `jp.laruvisona.laru.${service}.${id}.monthly`,
  google: `${service}_${id}`,
});

/** 安い順（画面もこの順に出す） */
export const PLANS: PlanDef[] = [
  plan('hp', 'hp', 'hp', 'HP単体', 'ホームページを作って公開する'),
  plan('hp', 'lite', 'lite', 'Lite', 'ホームページに、小さくAIを足してみる'),
  plan('hp', 'hp_bot', 'hp-bot', 'HP + Bot', 'ホームページに、問い合わせ対応のAIを足す'),
  plan('hp', 'hp_bot_seo', 'hp-bot-seo', 'HP + Bot + SEO', 'さらに、検索から人を集める記事も自動で書く'),
  plan('hp', 'agency', 'agency', 'エージェンシー', '複数のクライアントサイトを、1つのアカウントで持つ'),
  plan('bot', 'starter', 'starter', 'Starter', 'まず問い合わせ対応を自動化したい方に。'),
  plan('bot', 'professional', 'professional', 'Professional', 'アプリ化＋チャット内決済で売上に直結。'),
  plan('bot', 'laru_cloud', 'laru_cloud', 'LARU Cloud', '顧客管理から案件化・自動フォローまで。'),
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

/*
  LARU CALL のオプション（月払い・自動更新）。名前と説明は larubot の管理画面のプランの画面・LARU CALL のページと同じ。
  上限（rule）は 18 回目の返事の 3 章：分数は Web と同じ数え方（Smart Transfer は担当者へつないだ時間・フォローコールは AI が話した時間。1 分単位の切り上げ）。
  買えるのは、アプリで LARU CALL の基本プランを契約中の会社だけ（larubot が確かめる）。基本プランが終わると、オプションも使えない
*/
const option = (id: string, name: string, lead: string, rule: string): OptionDef => ({
  kind: 'option', service: 'call', option: id, name, lead, rule,
  apple: `jp.laruvisona.laru.call_option.${id}.monthly`,
  google: `call_option_${id}`,
});
export const OPTIONS: OptionDef[] = [
  option('smart_transfer', 'Smart Transfer', '担当者へおつなぎ',
    '担当者へつないだ時間は、1 か月ごとに 30 分まで含みます。超えたあとは担当者へおつながず、AI が用件を伺って、担当者からの折り返しにします。'),
  option('ai_team', 'AI Team', '受付・予約・営業・見積・サポートの AI が、同じお客様・案件の上で仕事を引き継ぎます',
    '時間の上限はありません。アプリでのご契約では、SMS でのお知らせは準備中です。'),
  option('followcall', 'フォローコール', 'AI が御社の名前でおかけします',
    'AI が話した時間は、1 か月ごとに 60 分まで含みます。超えたあとは、次の期間までかけません。'),
];
export const OPTION_NOTE = 'オプションは、アプリで LARU CALL の基本プランをご契約中の会社が追加できます。基本プランが終わると、オプションも使えなくなります（オプションの定期購入は、別に解約してください）。分数は 1 分単位の切り上げです。';

export const ITEMS: ItemDef[] = [...PLANS, ...OPTIONS, ...EXTRAS];

export function itemByStoreId(id: string): ItemDef | null {
  return ITEMS.find((d) => d.apple === id || d.google === id) ?? null;
}

/** 画面の印（data-testid）などに使う、サービスの中の名前 */
export function itemKey(d: ItemDef): string {
  return d.kind === 'plan' ? d.plan : d.kind === 'option' ? d.option : d.id;
}
