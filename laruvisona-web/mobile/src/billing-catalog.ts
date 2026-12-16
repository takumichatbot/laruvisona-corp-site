/*
  アプリ内課金の商品（2026-12-16）。HP のサーバーの lib/store/catalog.ts と同じ ID（ストアに作った商品と同じ。変えられない）。
  ・アプリで売るのは月払いだけ（年払い・半年払いは Web だけ。アプリの中では案内しない）。有料プランにお試しは付けない
  ・プラン名と説明は、各サービスの公開ページ・ストアに登録した文言と同じ（言い換えない）。値段はストアから読む（ここには持たない）
  ・App Store：サービスごとに 1 つの定期購入のグループ。Google Play：プランごとの商品・基本プラン monthly
*/
export type ServiceKey = 'hp' | 'bot' | 'seo' | 'call';

export type PlanDef = { kind: 'plan'; service: ServiceKey; plan: string; name: string; lead: string; apple: string; google: string };
export type ExtraDef = { kind: 'extra'; service: 'call'; id: string; name: string; lead: string; calls: number; apple: string; google: string };
export type ItemDef = PlanDef | ExtraDef;

export const SERVICE_INFO: Record<ServiceKey, { product: string; tab: 'hp' | 'chat' | 'seo' | 'call'; terms: string; privacy: string }> = {
  hp: { product: 'LARU HP', tab: 'hp', terms: 'https://laruvisona.jp/laruHP/terms', privacy: 'https://laruvisona.jp/laruHP/privacy' },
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

export const ITEMS: ItemDef[] = [...PLANS, ...EXTRAS];

export function itemByStoreId(id: string): ItemDef | null {
  return ITEMS.find((d) => d.apple === id || d.google === id) ?? null;
}
