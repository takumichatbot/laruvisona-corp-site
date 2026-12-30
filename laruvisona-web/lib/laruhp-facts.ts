// LARU HP について、案内ページに書いてよい事実。
//
// 価格・契約条件・プラン内容の「正」はここ。案内ページ・料金ページ・
// 新LPプレビューは、すべてここから読む。数字を画面側に直接書かない。
//
// ここに無いもの（導入社数・満足度・第三者の推薦・効果の数値・他の顧客が
// どれを選んだかという主張）は、裏が取れていないので載せない。

import { FREE_SITE_LIMIT } from './site-creation-access';
import { HP_SEO_ARTICLES_PER_MONTH } from './laru-entitlement';
import { priceIn, priceText, shownYen, WEB_TAX } from '@/lib/consumption-tax';


export const PLANS = [
  {
    id: 'hp',
    name: 'HP単体',
    monthly: 1980,
    annualPerMonth: 1650,
    lead: 'ホームページを作って公開する',
    includes: [
      'ホームページの作成・公開',
      'AIによる文章と画像の生成',
      'マウスだけで直せる編集画面',
      'SEOの自動設定（メタタグ・構造化データ）',
      'サーバー・SSL・laruvisona.jp のサブドメイン',
      'お問い合わせフォーム',
      '空き枠・担当者・設備の予約管理',
      'スマホの下に出す、電話・LINE・予約のボタン',
      '見られたページと、電話が押された数',
      'Google Analytics 連携',
      'メールでのサポート',
    ],
    excludes: ['LARUbot Lite（AIチャットボット）', 'LARUSEO（AIブログ）'],
    badge: null as string | null,
    highlight: false,
    landing: true,
  },
  {
    id: 'lite',
    name: 'Lite',
    monthly: 2980,
    annualPerMonth: 2483,
    lead: 'ホームページに、小さくAIを足してみる',
    includes: [
      'HP単体プランのすべて',
      'LARUbot Lite（AIチャットボット）',
      '来店のお礼などの、自動で送るメール（3件まで）',
    ],
    excludes: ['LARUSEO（AIブログ）'],
    badge: null,
    highlight: false,
    landing: false,
  },
  {
    id: 'hp-bot',
    name: 'HP + Bot',
    monthly: 4980,
    annualPerMonth: 4150,
    lead: 'ホームページに、問い合わせ対応のAIを足す',
    includes: [
      'HP単体プランのすべて',
      // HP + Bot に付くのは LARUbot Standard（lib/laru-entitlement.ts。LARUbot 側は starter）。以前「Lite」と書いていた（2026-10-20 直す）
      'LARUbot Standard（AIチャットボット）',
      '相談の続き・返信のお知らせ（LARU OS）',
      '来店のお礼などの、自動で送るメール（5件まで）',
      'メールでのサポート（同じ窓口）',
    ],
    excludes: ['LARUSEO（AIブログ）'],
    // 「よく選ばれています」等、他の顧客の行動についての主張は書かない。
    // 販売者としての推奨であることが分かる言い方にする。
    badge: 'おすすめ',
    highlight: true,
    landing: true,
  },
  {
    id: 'hp-bot-seo',
    name: 'HP + Bot + SEO',
    monthly: 9800,
    annualPerMonth: 8166,
    lead: 'さらに、検索から人を集める記事も自動で書く',
    includes: [
      'HP + Bot プランのすべて',
      'LARUSEO（AIブログ）',
      'メールでのサポート（同じ窓口）',
    ],
    excludes: [],
    badge: null,
    highlight: false,
    landing: true,
  },
  {
    id: 'agency',
    name: 'エージェンシー',
    monthly: 19800,
    annualPerMonth: 16500,
    lead: '複数のクライアントサイトを、1つのアカウントで持つ',
    includes: [
      'HP + Bot + SEO プランのすべて',
      'クライアントサイトを1アカウントで管理（999サイトまで）',
      'クライアント別のダッシュボード',
      'メールでのサポート（同じ窓口）',
    ],
    excludes: [],
    badge: null,
    highlight: false,
    landing: false,
  },
] as const;

/** 契約条件。特商法・FAQと矛盾しないようにここで一元管理する */
export const TERMS = {
  firstMonthFree: '月払いは初月無料（2ヶ月目から課金）',
  minimumMonths: 6,
  cancel: '7ヶ月目からは月単位でいつでも解約できます',
  cancelNote: '最低利用期間（6ヶ月）の途中では解約できません',
  annualNote: '年払いは実質2ヶ月分無料。一括請求で、途中解約時の返金はありません',
  taxNote: WEB_TAX ? '料金は税込で表示しています（消費税10%）' : '表示はすべて税別です',
  /** 無料でできる範囲。実装（lib/site-creation-access.ts）に合わせる。以前は「保存・公開にはご契約が必要」と書いていたが、保存は無料登録でできる */
  freeScope: `試作はログイン前から無料。無料登録で${FREE_SITE_LIMIT}サイトまで保存でき、公開するときにご契約いただきます`,
  payment: 'クレジットカード決済',
  domainNote: '独自ドメインの取得・更新費はLARU HPの月額料金とは別です。料金と更新申込期間は登録事業者・ドメインごとに異なります',
} as const;

/** テンプレートのある業種（app/laruHP/page.tsx の INDUSTRIES と同じ） */
export const INDUSTRIES = [
  { id: 'restaurant', name: '飲食店・カフェ' },
  { id: 'beauty', name: '美容室・サロン' },
  { id: 'clinic', name: '整体・クリニック' },
  { id: 'legal', name: '士業・コンサル' },
  { id: 'construction', name: '建設・工務店' },
  { id: 'realestate', name: '不動産' },
  { id: 'retail', name: '小売・EC' },
  { id: 'fitness', name: 'フィットネス' },
  { id: 'hotel', name: 'ホテル・旅館' },
  { id: 'education', name: '教育・スクール' },
  { id: 'wedding', name: 'ウェディング' },
  { id: 'pet', name: 'ペットサロン' },
  { id: 'dental', name: '歯科クリニック' },
  { id: 'photo', name: 'フォトスタジオ' },
  { id: 'accounting', name: '税理士・会計士' },
] as const;

/** 主CTA。目的は1つ（無料で始める）に統一し、ページ内で何度も出す */
export const PRIMARY_CTA = {
  label: '初月無料で始める',
  href: '/laruHP/auth/signup',
  sub: 'クレジットカード決済・最低6ヶ月',
} as const;

// 飛び先はページに実在する id を指すこと。2026-09-17 まで '#works' を指していたが
// LARU HP のLPに id="works" の節は無く、押しても何も起きなかった。
export const SECONDARY_CTA = {
  label: '作れるサイトを見る',
  href: '#experience',
} as const;

export const FAQ = [
  {
    q: `本当に月額${shownYen(PLANS[0].monthly)}円だけですか？`,
    a: `サーバー利用料・SSL証明書・laruvisona.jp のサブドメインは月額${priceText(PLANS[0].monthly)}に含まれています。独自ドメインを使う場合は、取得・更新費を登録事業者へ別途支払います。料金は登録事業者とドメインの種類によって異なります。`,
  },
  {
    q: '独自ドメインを持っていなくても始められますか？',
    a: '始められます。まず追加料金のない標準URLで公開し、必要になった時点で独自ドメインを取得して切り替えられます。取得する場合は、お客様自身の名義とアカウントで管理する方法を推奨しています。',
  },
  {
    q: 'すでに持っているドメインも使えますか？',
    a: '使えます。現在の登録事業者から移管する必要はありません。LARU HPの設定画面にドメインを追加し、表示されたDNSレコードを登録します。メールを利用中の場合はMXやメール認証用TXTを残したまま接続します。',
  },
  {
    q: '初月無料と6ヶ月契約の関係は？',
    a: `月払いは最初の1ヶ月が0円、2ヶ月目から月額${priceText(PLANS[0].monthly)}です。最低利用期間は6ヶ月（初月の0円を含む）で、その間の解約はできません。7ヶ月目からは月単位でいつでも解約できます。年払いは月額の10ヶ月分を一括で支払う割引プランで、初月無料クーポンの対象外です。`,
  },
  {
    q: '解約はどうやってしますか？',
    a: '7ヶ月目以降、管理画面のサブスクリプション管理から手続きできます。メール（info@laruvisona.jp）でも受け付けています。次の更新日（毎月のお支払い日）の前日までに手続きいただければ、更新日からのお支払いはありません。更新日までは、そのまま使えます。',
  },
  {
    q: 'HTMLやCSSの知識は要りますか？',
    a: '要りません。文字はクリックして直接書き換え、画像はアップロードするだけです。ブロックの追加や削除もマウス操作で完結します。',
  },
  {
    q: '作ったサイトは検索で見つけてもらえますか？',
    a: '業種別の構造化データ（JSON-LD）、メタタグ、ページ構成が自動で設定されます。順位を保証するものではありませんが、検索エンジンが内容を理解するための土台は最初から整った状態で公開されます。',
  },
  {
    q: 'HPに付くLARUbotと、通常版の違いは？',
    a: 'LARU HPの予約管理は、すべてのHPプランで利用できます。Bot付きのプランに含まれるLARUbot（Lite・Standard）は、ホームページ上の質問対応に機能を絞ったものです。通常版のLARUbotは別サービスで、無料から始められます（有料は月額5,500円・税込から）。顧客管理や自動のメール配信は、通常版のLARU Cloud（月額55,000円・税込）で使えます。',
  },
  {
    q: '年払いはありますか？',
    a: `あります。月払い12ヶ月分と比べて実質2ヶ月分が無料になり、HP単体プランなら年額${priceText(PLANS[0].monthly * 10)}です。一括請求で、途中解約時の返金はありません。`,
  },
  {
    q: '制作会社ですが、複数のクライアントをまとめて管理できますか？',
    a: `エージェンシープラン（月額${priceIn(PLANS[4].monthly)}）で、複数のクライアントサイトを1つのアカウントから管理できます。`,
  },
] as const;

/**
 * プランと、AIチャット・SEO の付き方についての質問（/faq の一覧に出す）。
 * 実装（lib/laru-entitlement.ts・lib/site-creation-access.ts）で確かめられることだけを書く。
 */
export const PLAN_FAQ = [
  {
    q: 'ログイン前や無料で、どこまで試せますか？',
    a: `${TERMS.freeScope}。料金がかかるのは公開するときからで、月払いなら最初の1ヶ月は0円です。`,
  },
  {
    q: 'HP単体とBot付き、LiteとStandardの違いは？',
    a: 'HP単体は、ホームページの作成・公開・問い合わせフォーム・予約までです。Bot付きのプランでは、AIチャット（LARUbot）が公開サイトに付きます。Liteは登録できるQ&Aが15件・チャット内のメニューが2件、Standardは30件・3件です。',
  },
  {
    q: 'SEO付きのプランでは何が付きますか？',
    a: `AIチャットに加えてLARU SEOが付き、AIが作った記事（月${HP_SEO_ARTICLES_PER_MONTH}本まで）が公開サイトの「コラム」欄に自動で表示されます。検索順位を保証するものではありません。`,
  },
  {
    q: 'AIチャットやSEOの記事は、自分でコードを貼って設置しますか？',
    a: '貼る必要はありません。Bot付き・SEO付きのプランを契約すると自動で連携され、公開サイトに設置されます。',
  },
  {
    q: 'お客様がページを閉じたあとも、相談を続けられますか？',
    a: 'HP + Bot・HP + Bot + SEO では、LARUbot の相談の続き（LARU OS）を使えます。AIで終わらない相談は担当者が引き継ぎ、お客様は返信のお知らせ（メール／LINE）から同じ相談に戻れます。お知らせは、お客様と担当者がそれぞれ受け取りを選んだときだけ届きます。LINEは1社あたり月の上限があり、届くことを約束するものではありません。Lite・エージェンシーでの提供範囲は確認中のため、お問い合わせください。',
  },
  {
    q: '電話の受付もできますか？',
    a: 'LARU HPのプランには含まれません。会社の電話にAIが出て、ご用件と折り返し先を受け付けるAI電話受付「LARU CALL」（別契約）があります。料金と申込はLARU CALLのページ（larubot.tokyo/laru-call）でご案内しています。',
  },
  {
    q: 'プランを変えたら、サイトは作り直しですか？下げたら消えますか？',
    a: '作り直しはありません。上げると、追加された機能が公開サイトに自動で付きます。下げると公開サイトのAIチャットや記事の表示は外れますが、サイトは消えず、チャットの設定や記事などのデータは保持されます。料金の差額は日割りで次回の請求に反映されます。',
  },
] as const;

/**
 * 公開したあとの「問い合わせ・相談の続き・電話」と、LARU HP のプランとの関係（2026-10-20）。
 * LARUbot・LARU OS・LARU CALL の製品と正本の案内は LARUbot 側（larubot.tokyo）。ここには HP のプランとの関係と、
 * 正本で公開されている事実（larubot.tokyo/pricing.md・/laru-call）だけを書く。料金・契約条件はここに持たない。
 * 根拠と照合表：docs/change-2026-10-20-call-os-guide.md
 */
export const SUITE_LINKS = {
  /** LARU CALL の正本（公開中を 2026-10-20 に確認） */
  call: 'https://larubot.tokyo/laru-call',
  /** LARU OS の正本（2026-10-22 公開。larubot.tokyo のサイトマップ・料金・FAQ からも辿れる） */
  os: 'https://larubot.tokyo/laru-os' as string | null,
} as const;
export const AFTER_LAUNCH = [
  {
    id: 'web',
    ask: 'サイトで聞かれたことに、すぐ答える',
    product: 'LARUbot',
    body: '公開したサイトにAIチャットが付き、登録した内容の範囲で、よくある質問にその場で答えます。',
    kind: 'included',
    plan: 'Bot付きのプランに含まれ、公開サイトへ自動で設置',
    note: null as string | null,
  },
  {
    id: 'os',
    ask: '相談を、あとから続ける',
    product: 'LARU OS',
    body: 'AIで終わらない相談は担当者が引き継ぎます。お客様はページを閉じたあとも、返信のお知らせ（メール／LINE）から同じ相談に戻れます。',
    kind: 'included',
    plan: 'LARUbot の機能。Lite・HP + Bot・HP + Bot + SEO（Bot付きのプラン）で利用可',
    note: 'お知らせは、お客様・担当者がそれぞれ受け取りを選んだときだけ届きます。LINEは1社あたり月の上限があり、届くことを約束するものではありません。' as string | null,
  },
  {
    id: 'call',
    ask: '出られない電話に、AIが出る',
    product: 'LARU CALL',
    body: '会社の電話にAIが出て、ご用件・お名前・折り返し先を受付票にし、担当者へ知らせます。',
    kind: 'separate',
    plan: 'LARU HP のプランには含まれない別契約',
    note: null as string | null,
  },
] as const;

/**
 * HP に付く LARUbot ごとの LARU OS（相談の続き）の扱い。表示だけに使う（権利の判定・付与はしない）。
 * Standard は LARUbot 側 starter で、公開の料金表（larubot.tokyo/pricing.md）が「AIチャットボットを含む全有料プラン」の対象と明記。
 * Lite（HP 専用の LARUbot プラン＝LARUbot 側 lite）も対象：LARUbot の利用資格（app/services/continuity.py PAID_PLANS）に lite が含まれ、
 * 公開の専用ページ（larubot.tokyo/laru-os）も「AIチャットボットを含む有料プラン」と記載（2026-10-22 確認）。
 */
export const OS_BY_BOT: Record<'LARUbot Lite' | 'LARUbot Standard', 'yes' | 'unconfirmed'> = {
  'LARUbot Standard': 'yes',
  'LARUbot Lite': 'yes',
};

/**
 * チャットの AI の返事の、会社ごとの月の回数（LARUbot 側の決まり。larubot の「Web の返事 06」2026-12-26 の 1 章・Bot Lite 200 回／Starter 500 回）。
 * HP + Bot・HP + Bot + SEO に付くのは LARUbot 側の starter（lib/laru-entitlement.ts）。
 * エージェンシーは、会社の全部のサイトを合わせて 2,000 回（larubot の「Web の返事 09」2026-12-26 の 2 章）。
 * 達すると AI の返事は休み、会話は担当者の対応待ちに入る（管理画面・アプリから返信できる）。翌月 1 日に自動で再開し、上のプランへ変えるとその場で再開する。
 * 予約のやり取りや空き状況の答えなど、AI を使わない決まった返事は数えない。8 割に達したときと、達したときに、会社の方へ知らせる
 */
export const AI_REPLIES_PER_MONTH = { lite: 200, hpBot: 500, hpBotSeo: 500, agency: 2000 } as const;

/* 料金ページが使う月額・年額。PLANS と同じ数字を1か所で持つ。
   以前は料金ページが自前の定数を持っていて、案内ページと食い違い得た。 */
export const MONTHLY = { hp: 1980, lite: 2980, hpBot: 4980, hpBotSeo: 9800, agency: 19800 } as const;
export const ANNUAL = { hp: 1650, lite: 2483, hpBot: 4150, hpBotSeo: 8166, agency: 16500 } as const;
export const ANNUAL_TOTAL = { hp: 19800, lite: 29800, hpBot: 49800, hpBotSeo: 98000, agency: 198000 } as const;
