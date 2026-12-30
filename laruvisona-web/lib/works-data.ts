// 開発実績（WORKS）の掲載データ。トップページのカードと /works/[slug] 詳細の両方で使用。
// 方針: 検証できない数値実績（導入企業数・売上等）は載せない。

import { FLASTAL_OPERATOR, type WorkKind } from './work-kind';

export interface Work {
  slug: string;
  name: string;
  /** 自社プロダクトか、受託開発か（言い方は lib/work-kind.ts） */
  kind: WorkKind;
  /** サービスを運営している会社・団体（権利も、運営者にある） */
  operator: string;
  /** 当社がした範囲。1 行 */
  scope: string;
  category: string;
  tagline: string;
  /** プロダクト概要（2-3文） */
  overview: string;
  /** 技術スタック（タグ表示） */
  tech: string[];
  highlights: string[];
  /** 外部/内部リンク。null なら非表示（準備中など） */
  link: { label: string; url: string; external: boolean } | null;
  /**
   * 実際の画面。枠だけ置いて「準備中」と出すのはやめた。
   * 実績を見に来た人に空の枠を見せるのは、何も無いのと同じか、それ以下である。
   */
  shots: { src: string; alt: string; w: number; h: number; caption: string }[];
  /**
   * 開発体制。案件ごとに、どこからどこまでを自分たちがやったのかが違う。
   * ページ側で「企画から運用まで1名で」と決め打ちしていたため、企画を担当していない
   * クライアント案件の詳細ページにも同じ文が出ていた。案件のデータとして持つ。
   */
  structure: { headline: string; detail: string };
  /** コンテンツ未確定（クライアント提供待ち）の場合 true */
  placeholder: boolean;
  accent: 'indigo' | 'cyan' | 'purple';
}

export const WORKS: Work[] = [
  {
    slug: 'larubot',
    name: 'LARUbot',
    kind: 'own',
    operator: '株式会社LaruVisona',
    scope: '企画・設計・開発・運用のすべて',
    category: 'AIチャットボット',
    // 2026-12-30：いまの LARUbot（larubot.tokyo）に合わせて直す。「全32機能」「リアルタイムAI音声通話」は、いまは無い・確かめられない（電話は LARU CALL）
    tagline: 'Web と LINE の問い合わせに、AI が答えます',
    overview:
      'ホームページと LINE に届く問い合わせに AI が答え、答えきれない相談は担当者が同じ画面で引き継ぐサービスです。会話・お客さまの名簿・案件が 1 か所に残り、Web フォーム、日程調整、メールの自動配信、チャットの中での支払いまでつながります。',
    tech: ['Python', 'PostgreSQL', 'Stripe', 'LINE Messaging API', '生成AI連携', 'マルチテナント構成'],
    highlights: [
      'Web サイトと LINE 公式アカウントの自動応答',
      '担当者への引き継ぎと、相談の続き（LARU OS）',
      'お客さまの名簿と、案件の管理',
      'Web フォーム・日程調整・メールの自動配信',
      'チャットの中での支払い（Stripe）',
      'API・Webhook での、ほかの道具との連携',
    ],
    link: { label: 'LARUbot を見る', url: 'https://larubot.tokyo/larubot', external: true },
    shots: [
      { src: '/company/products/larubot-2612.webp', alt: 'LARUbotのサービス画面', w: 1200, h: 750, caption: 'larubot.tokyo/larubot（実際のページ）' },
      { src: '/company/products/larubot-sp-2612.webp', alt: 'LARUbotのスマートフォン表示', w: 390, h: 750, caption: 'スマートフォンでの表示' },
    ],
    structure: {
      headline: '企画・設計・開発・運用まで、1名でフルスタック開発',
      detail: '要件定義からUI/UX設計、フロントエンド・バックエンド実装、インフラ構築、リリース後の運用改善までを一気通貫で担当。自社サービスなので、決めてから直すまでが速い。',
    },
    placeholder: false,
    accent: 'indigo',
  },
  {
    slug: 'laruhp',
    name: 'LARU HP',
    kind: 'own',
    operator: '株式会社LaruVisona',
    scope: '企画・設計・開発・運用のすべて',
    category: 'ホームページ作成サービス',
    tagline: 'AIで最高のHPを最短で',
    overview:
      '業種と名前、見た人にしてほしいことを選ぶと、その仕事に合うホームページの下書きができるサービスです。文章は、話した内容をもとに AI が書き、パソコンでもスマートフォンでも直せます。公開したあとの予約・問い合わせ・ブログ・ショップも、同じ画面で扱えます。',
    tech: ['Next.js', 'React', 'TypeScript', 'PostgreSQL', '生成AI連携', 'Stripe'],
    highlights: [
      '業種に合わせた下書きと、AI による文章',
      'マウスとスマートフォンで直せる編集画面',
      '予約・フォーム・ショップ・ブログ・多言語',
      'SEOの自動設定（JSON-LD・メタタグ）',
      '代理店向けの、サイトのまとめて管理',
    ],
    link: { label: 'LARU HP サービスサイトへ', url: 'https://laruhp.com/', external: true },
    shots: [
      { src: '/lp/studio-edit-2612.webp', alt: 'LARU HPの制作画面', w: 1200, h: 750, caption: '実際の制作画面' },
      { src: '/company/products/laruhp-sp-2612b.webp', alt: 'LARU HPの紹介ページのスマートフォン表示', w: 390, h: 750, caption: 'laruhp.com（スマートフォンでの表示）' },
    ],
    structure: {
      headline: '企画・設計・開発・運用まで、1名でフルスタック開発',
      detail: '要件定義からUI/UX設計、フロントエンド・バックエンド実装、インフラ構築、リリース後の運用改善までを一気通貫で担当。自社サービスなので、決めてから直すまでが速い。',
    },
    placeholder: false,
    accent: 'cyan',
  },
  {
    slug: 'larucall',
    name: 'LARU CALL',
    kind: 'own',
    operator: '株式会社LaruVisona',
    scope: '企画・設計・開発・運用のすべて',
    category: 'AI電話受付',
    tagline: '出られない電話に、AIが出て受け付ける',
    overview:
      '会社の電話に AI が出て、ご用件・お名前・折り返し先をうかがい、担当者へ知らせるサービスです。施術中・現場・営業時間外など、出られないときの電話を受けます。LARUbot とは別の契約で、LARU CALL だけでも使えます。',
    tech: ['Python', 'PostgreSQL', 'Twilio / SIP', '音声AI連携', 'Stripe'],
    highlights: [
      'AI が電話に出て、用件と折り返し先を受け付ける',
      '受けた内容を、すぐ担当者へ知らせる',
      '電話の中で、予約を受ける',
      '担当者へ、電話をつなぐ（オプション）',
    ],
    link: { label: 'LARU CALL を見る', url: 'https://larubot.tokyo/laru-call', external: true },
    shots: [
      { src: '/company/products/larucall-2612.webp', alt: 'LARU CALLのサービス紹介ページ', w: 1200, h: 750, caption: 'larubot.tokyo/laru-call（実際のページ）' },
      { src: '/company/products/larucall-sp-2612.webp', alt: 'LARU CALLの紹介ページのスマートフォン表示', w: 390, h: 750, caption: 'スマートフォンでの表示' },
    ],
    structure: {
      headline: '電話回線と音声AIの接続から、受付の記録・決済まで自社で開発',
      detail: '電話回線（SIP）と音声AIをつなぐ所、受けた内容の記録と知らせ、申し込みと支払いまでを、自社で開発・運用しています。当社の電話も、LARU CALL が受けています。',
    },
    placeholder: false,
    accent: 'indigo',
  },
  {
    slug: 'flastal',
    name: 'FLASTAL',
    kind: 'client',
    operator: FLASTAL_OPERATOR,
    scope: '画面の実装・決済・公開後の運用（企画はクライアント）',
    category: 'Webサービス',
    tagline: '応援する気持ちを、ひとつの花に',
    // iOSアプリはまだ出していない。出すまでは、実際に動いているWebサービスとして書く。
    // 出していないものを実績に書かない。
    // TODO: クライアントの許可を得たうえで、詳細とスクリーンショットを足す
    overview:
      '推しへフラワースタンドを贈るためのクラウドファンディングサービス。ファン同士が費用を出し合い、匿名のまま会場へ届けられます。当社は、画面の実装から決済、公開後の運用までを担当しています。',
    tech: ['Next.js', 'Stripe決済', 'PostgreSQL', 'Prisma'],
    highlights: ['ファン同士で費用を出し合う企画の仕組み', 'Stripeによる集金と返金の処理', '匿名配送と会場への手配'],
    link: { label: 'flastal.com を見る', url: 'https://www.flastal.com', external: true },
    shots: [
      { src: '/company/products/flastal.jpg', alt: 'FLASTALのトップページ', w: 1200, h: 595, caption: 'flastal.com（実際の画面）' },
      { src: '/company/products/flastal-sp.jpg', alt: 'FLASTALのスマートフォン表示', w: 390, h: 750, caption: 'スマートフォンでの表示' },
    ],
    structure: {
      headline: '画面の実装から決済、公開後の運用までを担当',
      detail: 'クライアントの企画に対して、フロントエンド・バックエンドの実装、Stripeによる集金と返金の処理、公開後の運用改善を担当しています。企画そのものはクライアント側です。',
    },
    placeholder: false,
    accent: 'purple',
  },
];

export function getWork(slug: string): Work | undefined {
  return WORKS.find(w => w.slug === slug);
}

export const ACCENT_STYLES: Record<Work['accent'], { chip: string; border: string; text: string }> = {
  indigo: { chip: 'bg-indigo-500/15 text-indigo-300 border-indigo-400/20', border: 'hover:border-indigo-400/40', text: 'text-indigo-400' },
  cyan:   { chip: 'bg-cyan-500/15 text-cyan-300 border-cyan-400/20',       border: 'hover:border-cyan-400/40',   text: 'text-cyan-400' },
  purple: { chip: 'bg-purple-500/15 text-purple-300 border-purple-400/20', border: 'hover:border-purple-400/40', text: 'text-purple-400' },
};
