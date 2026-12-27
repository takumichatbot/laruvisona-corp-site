import Link from 'next/link';
import LaruHpLogo from '@/components/laruhp/LaruHpLogo';
import PublicFooter from '@/components/laruhp/PublicFooter';
import { COMPANY_PHONE_LABEL } from '@/lib/company-contact';
import { refLive } from '@/lib/referral/open';
import { REF } from '@/lib/referral/rules';

export const metadata = { title: 'プライバシーポリシー | LARU HP', robots: { index: true, follow: true }, alternates: { canonical: 'https://laruhp.com/privacy' } };

/** LARU の紹介プログラムを公開したら（lib/referral/rules.ts の REF_LIVE）、足す文。公開までは出さない（2026-12-28） */
const PARTNER: Record<string, string> = {
  '2. 収集する個人情報': '\n・紹介プログラムに参加する方の、お名前、メールアドレス、紹介する場所、報酬の振り込み先の口座（口座番号は暗号化して保管し、振り込みにだけ使います）',
  '5. Cookieの使用': `\nLARUの紹介プログラムの紹介リンクを押したときは、どのリンクから来たかを記録するためのCookieを、${REF.days}日間保存します。紹介した方に、お客様のお名前や連絡先をお知らせすることはありません。`,
};
const SECTIONS = [
  {
    title: '1. 事業者情報',
    content: `株式会社LaruVisona（以下「当社」）は、個人情報の保護に関する法律（個人情報保護法）を遵守し、ユーザーの個人情報を適切に管理します。`,
  },
  {
    title: '2. 収集する個人情報',
    content: `当社は以下の情報を収集します。\n・氏名、メールアドレス、会社名（アカウント登録時）\n・クレジットカード情報（Stripe, Inc. が安全に管理。当社はカード番号を保持しません）\n・アプリ内課金の記録（Apple・Googleから受け取る商品・期限・取引の番号。カード番号は受け取りません）\n・本サービスで作成されたWebサイトのコンテンツと写真\n・公開したWebサイトに届いたお問い合わせ・予約・注文等の内容\n・LARUアプリの通知の宛先（通知をオンにした端末の識別子）\n・アクセスログ（IPアドレス、ブラウザ種別、利用日時等）\n・お問い合わせ内容`,
  },
  {
    title: '3. 個人情報の利用目的',
    content: `収集した個人情報は以下の目的で利用します。\n・本サービスの提供・運営\n・ユーザーへの連絡（重要なお知らせ、サポート等）\n・利用料金の請求・決済処理\n・サービスの改善・新機能開発\n・不正利用の防止\n・法令に基づく対応`,
  },
  {
    title: '4. 第三者提供',
    content: `当社は、以下の場合を除き、ユーザーの個人情報を第三者に提供しません。\n・ユーザーの同意がある場合\n・法令に基づく場合（行政機関・裁判所等からの要請）\n・人の生命・身体・財産の保護のために必要な場合\n\n当社は、サービスの提供に必要な範囲で、業務委託先に個人情報の取り扱いを委託します（Render・Supabase：サーバーとデータベース、Amazon Web Services：写真・ファイルの保管、Stripe：決済、Resend：メールの送信、Sentry：エラーの記録、Apple・Google：アプリ内課金とアプリの通知）。委託先には、本ポリシーと同じ水準で情報を保護することを求めます。委託先のサーバーは、アメリカ合衆国・シンガポールなど日本国外にある場合があります。`,
  },
  {
    title: '5. Cookieの使用',
    content: `本サービスはセッション管理のためCookieを使用します。Cookieはブラウザの設定から無効にできますが、一部機能が使えなくなる場合があります。`,
  },
  {
    title: '6. アクセス解析',
    content: `ユーザーがGoogle Analytics連携を設定した場合、当該サイトの訪問データがGoogleのサーバーに送信されます。詳細はGoogleのプライバシーポリシーをご参照ください。`,
  },
  {
    // 2026-12-22：AI の機能で、何がどこへ送られるか（app/api/ai/*。送り先を変えたら、ここと laruvisona.jp/privacy・アプリの「AI に送る内容」も直す）
    title: '7. AIの機能について',
    content: `本サービスのAIの機能（文章の案、サイトとブログ記事の生成、翻訳、お問い合わせの要約、会話の分析、口コミの返信案、サイト診断等）を使うと、対象の内容（サイトの文章、お問い合わせ・会話・口コミの内容、入力した指示）が、処理のためにAnthropic（Claude）へ送られます。画像の生成とホームページの読み取りでは、入力した内容（読み取りでは、そのホームページに公開されている中身を含みます）がGoogle（Gemini）へ送られます。\n当社が、これらの内容を独自のAIモデルの学習に使用することはありません。両社は、事業者向けのAPIの規約で、送られた内容をAIモデルの学習に使用しないと定めています（Googleは有料の契約での利用の場合）。\nLARUアプリでは、送る前に同意をいただきます。同意は、アプリの「アカウントと契約」からいつでも取り消せます。`,
  },
  {
    title: '8. 個人情報の管理・保護',
    content: `当社は個人情報への不正アクセス・紛失・破損・改ざん・漏洩を防ぐため、適切なセキュリティ対策を実施します。データは、暗号化された通信で送受信し、4. に記載の委託先のデータベースとファイルの保管場所に保存します。`,
  },
  {
    title: '9. 開示・訂正・削除',
    content: `ユーザーは自身の個人情報の開示・訂正・削除をリクエストできます。ご希望の場合は info@laruvisona.jp までご連絡ください。本人確認の上、合理的な期間内に対応いたします。`,
  },
  {
    title: '10. 保存期間',
    content: `個人情報は、サービス利用目的の達成に必要な期間、または法令で定められた期間保存します。アカウントは、LARUアプリの「アカウントの削除」から、または info@laruvisona.jp へのご連絡で削除できます。アカウント削除後は、法令上の保存義務がある情報を除き、速やかに削除します。`,
  },
  {
    title: '11. ポリシーの変更',
    content: `当社は本ポリシーを必要に応じて改定します。重要な変更がある場合はメールまたはサービス内通知でお知らせします。`,
  },
  {
    title: 'お問い合わせ窓口',
    content: `個人情報の取り扱いに関するお問い合わせは以下までご連絡ください。\n株式会社LaruVisona\nメール: info@laruvisona.jp\n電話: ${COMPANY_PHONE_LABEL}`,
  },
];

export default function PrivacyPage() {
  const live = refLive();
  return (
    <div className="min-h-screen bg-[#030712] text-white">
      <header className="border-b border-white/10 bg-[#0f172a]/80 backdrop-blur-xl">
        <div className="max-w-4xl mx-auto px-6 py-4 flex items-center gap-4">
          <Link href="https://laruhp.com/" className="flex items-center gap-2">
            <LaruHpLogo plate className="w-10" sizes="40px" />
          </Link>
          <span className="text-slate-600">/</span>
          <span className="text-slate-400 text-sm">プライバシーポリシー</span>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-16">
        <h1 className="text-3xl font-black mb-2">プライバシーポリシー</h1>
        <p className="text-slate-500 text-sm mb-12">最終更新日: 2026年12月22日</p>

        <div className="space-y-8">
          {SECTIONS.map((section, i) => (
            <div key={i}>
              <h2 className="text-lg font-bold text-white mb-3">{section.title}</h2>
              <p className="text-slate-400 text-sm leading-relaxed whitespace-pre-line">{section.content}{live ? PARTNER[section.title] ?? '' : ''}</p>
            </div>
          ))}
        </div>

        <div className="mt-16 p-6 bg-white/5 border border-white/10 rounded-2xl text-sm text-slate-400">
          制定日: 2026年6月17日<br />
          株式会社LaruVisona
        </div>

        <div className="mt-8 text-center">
          <Link href="https://laruhp.com/" className="text-blue-400 hover:text-blue-300 text-sm">← LARU HP トップに戻る</Link>
        </div>
      </main>
      <PublicFooter dark />
    </div>
  );
}
