/**
 * LARU アプリ（株式会社LaruVisona）のストアのページと、アプリの紹介ページ（/app）で使う事実。
 * 公開された日に、出たほうの released を true にする（/app のボタン・QR の行き先の案内・iPhone の Safari の帯が出る）。
 * 値段はストアに登録した値段（税込。App Store と Google Play で同じ）のうち、いちばん安い段。変えたら、ここも直す（正は lib/store と mobile/store/play/products.json）
 */
export const LARU_APP = {
  url: 'https://laruvisona.jp/app',
  ios: { appId: '6846971432', url: 'https://apps.apple.com/jp/app/id6846971432', released: false as boolean },
  android: { packageName: 'jp.laruvisona.laru', url: 'https://play.google.com/store/apps/details?id=jp.laruvisona.laru', released: false as boolean },
};

export type AppService = {
  key: 'call' | 'chat' | 'hp' | 'seo'; product: string; label: string; color: string; soft: string;
  /** 見出し。切れてよい所で分ける（スマホでも、言葉の途中で折り返さない） */
  heading: string[]; body: string[]; shot: { src: string; alt: string }; free: string | null; from: number; more: string;
};

/** 4 つのサービス。見出しの 1 行目は、各サービスの公開ページ・ストアの説明文と同じ言葉（言い換えない） */
export const APP_SERVICES: AppService[] = [
  {
    key: 'call', product: 'LARU CALL', label: '電話', color: '#0F766E', soft: '#CCFBF1',
    heading: ['出られない電話に、', 'AIが出て受け付けます。'],
    body: ['ご用件・お名前・折り返し先をAIがうかがい、受付票にして担当者へ知らせます。', 'アプリを開くと、折り返しが要る電話が上に並びます。受付票から、そのまま電話をかけられます。'],
    shot: { src: '/laru-app/call-reception.webp', alt: 'LARU アプリの電話の受付票の画面。ご用件・お名前・折り返し先と、AI のまとめが並んでいる' },
    free: null, from: 6580, more: 'https://larubot.tokyo/laru-call',
  },
  {
    key: 'chat', product: 'LARUbot', label: 'チャット', color: '#1D4ED8', soft: '#DBEAFE',
    heading: ['SaaS 4つ分の機能を、', 'LARUbotひとつに。'],
    body: ['AIチャットボット・CRM・MA・決済・SEO集客を、ひとつに統合。', 'AIで終わらない相談は、担当者に引き継ぎます。通知から会話を開いて、スマートフォンで返信できます。'],
    shot: { src: '/laru-app/chat.webp', alt: 'LARU アプリのチャットの会話の画面。お客さまと AI のやり取りと、担当を受け持つボタンがある' },
    free: 'AIの返事 月100回まで', from: 5500, more: 'https://larubot.tokyo/',
  },
  {
    key: 'hp', product: 'LARU HP', label: 'HP', color: '#0369A1', soft: '#E0F2FE',
    heading: ['その仕事に、', 'ふさわしい', 'ホームページを。'],
    body: ['写真を選ぶ。言葉を整える。あなたの仕事が伝わるサイトを、ここで。', '質問に答えると下書きができます。直すのも、公開するのも、届いた問い合わせへの返信も、アプリの中で。'],
    shot: { src: '/laru-app/hp-preview.webp', alt: 'LARU アプリで作ったホームページのプレビューの画面。住まいづくりの会社の見本のサイトが表示されている' },
    free: 'サイト1つ・プレビューまで', from: 2180, more: 'https://laruhp.com/?ref=app',
  },
  {
    key: 'seo', product: 'LARU SEO', label: 'SEO', color: '#6D28D9', soft: '#EDE9FE',
    heading: ['SEOコンテンツ運用を、', 'AIで効率化する。'],
    body: ['キーワード発掘・競合分析・高品質記事生成・WordPress自動投稿・順位トラッキング。', 'キーワードを入れるとAIが下書きを書きます。読んで、直して、公開まで。'],
    shot: { src: '/laru-app/seo.webp', alt: 'LARU アプリの SEO の画面。つくった記事が、公開済みと下書きに分かれて並んでいる' },
    free: null, from: 5500, more: 'https://larubot.tokyo/',
  },
];
