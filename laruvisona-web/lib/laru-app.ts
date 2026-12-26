/**
 * LARU アプリ（株式会社LaruVisona）のストアのページと、アプリの紹介ページ（/app）で使う事実。
 * 公開された日に、出たほうの released を true にする（/app のボタン・スマホの下の入口・iPhone の Safari の帯・構造化データが替わる）。
 * 値段は、ストアに登録した値段（税込。App Store と Google Play で同じ。正は mobile/store/play/products.json）。変えたら、ここも直す（tests/laru-app-page.test.ts が見る）
 */
export const LARU_APP = {
  url: 'https://laruvisona.jp/app',
  ios: { appId: '6846971432', url: 'https://apps.apple.com/jp/app/id6846971432', released: false as boolean, os: 'iOS 15 以降' },
  android: { packageName: 'jp.laruvisona.laru', url: 'https://play.google.com/store/apps/details?id=jp.laruvisona.laru', released: false as boolean, os: 'Android 7.0 以降' },
};

export type AppServiceKey = 'call' | 'chat' | 'hp' | 'seo';
export type AppPlan = { id: string; name: string; yen: number; what: string };
export type AppService = {
  key: AppServiceKey; product: string; label: string;
  /** 白い地の上の色・その薄い色・深い水の上の色 */
  color: string; soft: string; glow: string;
  /** 各サービスの公開ページ・ストアの説明文と同じ言葉（言い換えない） */
  tagline: string;
  /** アプリの中でできること（larubot と HP のメニューにあるものだけ） */
  can: string[];
  /** 無料の範囲（無いものは null） */
  free: string | null; plans: AppPlan[]; more: string;
};

export const APP_SERVICES: AppService[] = [
  {
    key: 'call', product: 'LARU CALL', label: '電話', color: '#0F766E', soft: '#D5F5EF', glow: '#2DD4BF',
    tagline: '出られない電話に、AIが出て受け付けます。',
    can: ['受付票と、AI のまとめ', '折り返し・対応中・対応済みの管理', '予約の受付と、予約表', '担当者や部署へ、人につなぐ決まり', 'AI が答える Q&A', '受付時間・挨拶・声の設定', '人が出る時間と、臨時のお知らせ', '営業電話・フォローコール（オプション）'],
    free: null, more: 'https://larubot.tokyo/laru-call',
    plans: [
      { id: 'call_entry', name: 'Entry', yen: 6580, what: '受付 50 件まで・同時 1 通話' },
      { id: 'call_standard', name: 'Standard', yen: 12980, what: '受付 130 件まで・同時 2 通話' },
      { id: 'call_pro', name: 'Pro', yen: 27400, what: '受付 300 件まで・同時 3 通話' },
    ],
  },
  {
    key: 'chat', product: 'LARUbot', label: 'チャット', color: '#1D4ED8', soft: '#DDE7FE', glow: '#60A5FA',
    tagline: 'SaaS 4つ分の機能を、LARUbotひとつに。',
    can: ['AI の自動応答と、担当者への引き継ぎ', '会話への返信・定型文・メモ', 'Q&A と資料を、AI に教える', 'チャットの見た目と、あいさつ', 'Web フォームの受付', '顧客・案件・見積書の管理', 'LINE・Slack・Google カレンダーとの連携', '会話の分析とレポート'],
    free: 'AI の返事 月 100 回まで', more: 'https://larubot.tokyo/',
    plans: [
      { id: 'bot_starter', name: 'Starter', yen: 5500, what: 'AI の返事 月 500 回まで' },
      { id: 'bot_professional', name: 'Professional', yen: 27400, what: 'AI の返事 月 3,000 回まで・チャット内の決済' },
      { id: 'bot_laru_cloud', name: 'LARU Cloud', yen: 55000, what: 'AI の返事 月 8,000 回まで・顧客管理から自動フォローまで' },
    ],
  },
  {
    key: 'hp', product: 'LARU HP', label: 'HP', color: '#0369A1', soft: '#DCF1FC', glow: '#38BDF8',
    tagline: 'その仕事に、ふさわしいホームページを。',
    can: ['質問に答えて、下書きをつくる', '文章・写真・デザインの編集', 'プレビューと公開・独自ドメイン', 'お問い合わせの受付と返信', '予約と、ネットショップの注文', 'お知らせ・ブログ', 'メールの配信', '訪問の数と、押された所'],
    free: 'サイト 1 つを作って、プレビューするまで', more: 'https://laruhp.com/?ref=app',
    plans: [
      { id: 'hp_hp', name: 'HP単体', yen: 2180, what: 'ホームページを作って公開する' },
      { id: 'hp_lite', name: 'Lite', yen: 3280, what: 'チャットの AI の返事 月 200 回まで付き' },
      { id: 'hp_hp_bot', name: 'HP + Bot', yen: 5480, what: 'チャットの AI の返事 月 500 回まで付き' },
      { id: 'hp_hp_bot_seo', name: 'HP + Bot + SEO', yen: 10800, what: 'チャットと、AI が書く記事付き' },
      { id: 'hp_agency', name: 'エージェンシー', yen: 21800, what: '複数のクライアントサイトを、1 つのアカウントで' },
    ],
  },
  {
    key: 'seo', product: 'LARU SEO', label: 'SEO', color: '#6D28D9', soft: '#EBE4FE', glow: '#A78BFA',
    tagline: 'SEOコンテンツ運用を、AIで効率化する。',
    can: ['AI による記事の下書き', '記事を直す・公開する', 'キーワードと、検索の順位', '競合の分析', '曜日と時刻を決めて、自動で書く', 'Search Console の数字からの改善', '古い記事の書き直し', 'WordPress などの公開先'],
    free: null, more: 'https://larubot.tokyo/',
    plans: [
      { id: 'seo_lite', name: 'Lite', yen: 5500, what: '月 5 記事まで' },
      { id: 'seo_starter', name: 'Starter', yen: 9900, what: '月 10 記事まで' },
      { id: 'seo_pro', name: 'Pro', yen: 24800, what: '月 30 記事まで・自動で書く機能付き' },
      { id: 'seo_premium', name: 'Premium', yen: 39800, what: '月 60 記事まで' },
    ],
  },
];
/** どのサービスを使っていても、アプリの中でできること */
export const APP_COMMON = ['知らせの受け取りと、種類ごとの切り替え', 'プランの申し込み・変更・解約', 'スタッフの招待と、役割', '二要素認証', '会社の切り替え', 'アカウントの削除'];
/** LARU CALL の追加の件数（1 回ごとのお支払い） */
export const CALL_EXTRAS = [{ id: 'call_extra_10', calls: 10, yen: 880 }, { id: 'call_extra_50', calls: 50, yen: 4400 }];
/**
 * LARU CALL の番号の用意代（はじめの 1 回だけ。オーナーの決定 2026-12-26：Web と同じ金額を、アプリでも取る）。
 * アプリで取り始めた日（1.0.1／1.0.2 が両方のストアに出て、larubot が全部の会社で出した日）に、live を true にする。それまでは書かない
 */
export const CALL_NUMBER_FEE = { id: 'call_number_setup', yen: 1100, live: false as boolean };
export const service = (k: AppServiceKey): AppService => APP_SERVICES.find((s) => s.key === k)!;
export const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;
