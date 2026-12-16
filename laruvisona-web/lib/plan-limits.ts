// free … LARU アカウントの形で、使える有料の契約が無い会社（lib/hp-account/plan.ts の planForUse。2026-12-16 一定まで無料＋有料プラン）。
//        作る・AI で作る・直す・プレビューまで。公開・独自ドメイン・ネットショップ・メール配信は有料プランから。
//        AI と写真の追加は会社ごとの月の枠（lib/hp-account/usage-budget.ts）
export const PLAN_SITE_LIMIT: Record<string, number> = {
  free: 1,
  hp: 1,
  lite: 1,
  'hp-bot': 2,
  'hp-bot-seo': 3,
  agency: 999,
};

// 注意: 'analytics' はいまどこからも参照されていない（hasFeature を呼ぶ側が無い）。
// アクセス解析のAPI（app/api/sites/analytics）にプラン判定は無いので、
// 実際には全プランで見られる。表と実物が食い違っていると、あとで
// 「hpは解析なし」と読んで作った処理が既存の利用者から機能を取り上げる。
// 実物に合わせて hp にも入れてある。有料の線引きにするなら、まずAPI側に
// 判定を足し、料金表の記載も直すこと。
export const PLAN_FEATURES: Record<string, string[]> = {
  free: ['builder', 'contacts', 'analytics'],
  hp: ['builder', 'publish', 'shop', 'contacts', 'analytics'],
  lite: ['builder', 'publish', 'shop', 'contacts', 'larubot', 'sequences', 'analytics'],
  'hp-bot': ['builder', 'publish', 'shop', 'contacts', 'larubot', 'sequences', 'analytics'],
  'hp-bot-seo': ['builder', 'publish', 'shop', 'contacts', 'larubot', 'sequences', 'analytics', 'translate', 'seo'],
  agency: ['builder', 'publish', 'shop', 'contacts', 'larubot', 'sequences', 'analytics', 'translate', 'seo', 'whitelabel'],
};

export function getSiteLimit(plan: string | null): number {
  if (!plan) return 0;
  return PLAN_SITE_LIMIT[plan] ?? 1;
}

export function hasFeature(plan: string | null, feature: string): boolean {
  if (!plan) return false;
  return (PLAN_FEATURES[plan] ?? []).includes(feature);
}

// メールシーケンスの本数。料金ページ（app/laruHP/plans/page.tsx）の
// 「メールシーケンス」の行と必ず一致させること。
// 2026-09-17: 料金表では hp:− / lite:3件 / hp-bot・hp-bot-seo:5件 と売っていたのに、
// app/api/sequences/route.ts にプラン判定も本数の上限も無く、どのプランでも
// 無制限に作れていた。表に書いた線引きは、必ずAPI側にも置く。
export const PLAN_SEQUENCE_LIMIT: Record<string, number> = {
  free: 0,
  hp: 0,
  lite: 3,
  'hp-bot': 5,
  'hp-bot-seo': 5,
  agency: 5,
};

export function getSequenceLimit(plan: string | null): number {
  if (!plan) return 0;
  return PLAN_SEQUENCE_LIMIT[plan] ?? 0;
}
