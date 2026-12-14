/*
  各サービスの紹介（ログイン前・まだつながっていない・ご契約前のタブに出す）。2026-12-14
  ・見出しと説明は、各サービスの公開ページの文言をそのまま使う（言い換えない）。
  ・料金・申し込みのボタン・申込ページへのリンクは置かない（App Store の審査ガイドライン 3.1.1。初版の方針）。
  ・見本の行は実在しないデータ。必ず「見本」と出す。
*/
import { h, icon } from './ui';

export type ServiceId = 'call' | 'chat' | 'hp' | 'seo';
export type TabId = 'home' | ServiceId;

type Service = {
  id: ServiceId; label: string; product: string;
  tagline: [string, string];          // 公開ページの見出し（1 行目・2 行目）
  lead: string;                        // 公開ページの説明
  steps: string[];
  sample: Array<{ title: string; meta?: string; pill: string }>;
};

export const TABS: Array<{ id: TabId; label: string; icon: string }> = [
  { id: 'home', label: 'ホーム', icon: 'home' },
  { id: 'call', label: '電話', icon: 'call' },
  { id: 'chat', label: 'チャット', icon: 'chat' },
  { id: 'hp', label: 'HP', icon: 'hp' },
  { id: 'seo', label: 'SEO', icon: 'seo' },
];

export const SERVICES: Record<ServiceId, Service> = {
  call: {
    id: 'call', label: '電話', product: 'LARU CALL',
    tagline: ['出られない電話に、', 'AIが出て受け付けます。'],
    lead: 'ご用件・お名前・折り返し先をAIがうかがい、受付票にして担当者へ知らせます。',
    steps: ['AIが電話に出る', 'ご用件・お名前・折り返し先をうかがう', '受付票にして担当者へ知らせる'],
    sample: [
      { title: '外壁の見積もりについて', meta: '田中様・13:52', pill: '折り返し' },
      { title: 'キッチンの交換について', meta: '鈴木様・12:40', pill: '折り返し' },
    ],
  },
  chat: {
    id: 'chat', label: 'チャット', product: 'LARUbot',
    tagline: ['SaaS 4つ分の機能を、', 'LARUbotひとつに。'],
    lead: 'AIチャットボット・CRM・MA・決済・SEO集客を、ひとつに統合。',
    steps: ['AIがサイトのお客様に応対する', '見込み客を CRM に登録する', '担当者へつなぐ'],
    sample: [
      { title: '担当の方と直接話したい', meta: '13:20', pill: '担当者待ち' },
      { title: '見積もりは無料ですか？', meta: '13:05', pill: 'AIが回答' },
    ],
  },
  hp: {
    id: 'hp', label: 'HP', product: 'LARU HP',
    tagline: ['その仕事に、', 'ふさわしいホームページを。'],
    lead: '写真を選ぶ。言葉を整える。あなたの仕事が伝わるサイトを、ここで。',
    steps: ['写真と文章を直す', '見え方を確かめる', '公開する', 'お問い合わせを受け取る'],
    sample: [
      { title: '浴室リフォームの相談', meta: '山本様・11:05', pill: '未読' },
    ],
  },
  seo: {
    id: 'seo', label: 'SEO', product: 'LARU SEO',
    tagline: ['SEOコンテンツ運用を、', 'AIで効率化する。'],
    lead: 'ご契約中のアカウントでは、このタブに記事の作成・公開の状況が表示されます。',
    steps: ['キーワード発掘', '競合分析', '高品質記事生成', 'WordPress自動投稿', '順位トラッキング'],
    sample: [
      { title: '外壁塗装の時期の目安と費用', pill: '公開済み' },
      { title: '浴室リフォームで失敗しない3つの点', pill: '12/16 公開' },
    ],
  },
};

/** 紹介の本文（見出し・できること・見本）。状態の説明（ログイン前・準備中など）は呼ぶ側が足す */
export function introBody(id: ServiceId): Node[] {
  const sv = SERVICES[id];
  const steps = h('ol', { class: 'steps' },
    ...sv.steps.map((label, i) => h('li', { class: 'step' },
      h('span', { class: 'step-dot', 'aria-hidden': 'true' }),
      h('span', { class: 'step-no', text: String(i + 1).padStart(2, '0') }),
      h('span', { class: 'step-label', text: label }))));
  const sample = h('section', { class: 'sample', 'aria-label': 'ご契約後の画面の見本', 'data-testid': `sample-${id}` },
    h('div', { class: 'sample-head' }, h('span', { class: 'sample-title', text: 'ご契約後の画面' }), h('span', { class: 'tag', text: '見本' })),
    ...sv.sample.map((r) => h('div', { class: 'sample-row' },
      h('span', { class: 'sample-text' }, h('span', { class: 'sample-name', text: r.title }), r.meta ? h('span', { class: 'sample-meta', text: r.meta }) : null),
      h('span', { class: 'pill-solid', text: r.pill }))));
  return [
    h('div', { class: 'tagline-block' },
      h('p', { class: 'tagline' }, sv.tagline[0], h('br'), h('span', { class: 'tagline-accent', text: sv.tagline[1] })),
      h('p', { class: 'lead', text: sv.lead })),
    h('section', { class: 'card', 'aria-label': `${sv.product} でできること` }, h('h2', { class: 'card-title', text: 'できること' }), steps),
    sample,
  ];
}

/** タブの小さなアイコン付きの目印（ホームの行・まとめの枠に使う） */
export function serviceChip(id: ServiceId): HTMLElement {
  return h('span', { class: `chip-icon svc-${id}`, 'aria-hidden': 'true' }, icon(id, 20));
}
