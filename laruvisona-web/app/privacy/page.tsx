import Link from 'next/link';
import { companyShareMeta } from '@/lib/company-og';
import type { Metadata } from 'next';
import { COMPANY_PHONE_LABEL } from '@/lib/company-contact';

export const metadata: Metadata = {
  title: 'プライバシーポリシー | LaruVisona',
  description: '株式会社LaruVisonaの個人情報の取り扱い（収集する情報・利用目的・第三者提供・お問い合わせ窓口）を定めたプライバシーポリシーです。',
  alternates: { canonical: 'https://laruvisona.jp/privacy' },
  ...companyShareMeta('/privacy', 'プライバシーポリシー | LaruVisona', '株式会社LaruVisonaの個人情報の取り扱い（収集する情報・利用目的・第三者提供・お問い合わせ窓口）を定めたプライバシーポリシーです。'),
};

const SECTIONS = [
  {
    title: '1. 事業者情報',
    content: `株式会社LaruVisona（以下「当社」）は、個人情報の保護に関する法律（個人情報保護法）を遵守し、ユーザーの個人情報を適切に管理します。`,
  },
  {
    title: '2. 収集する個人情報',
    content: `当社は以下の情報を収集します。\n・お問い合わせ時のお名前、メールアドレス、その他入力内容\n・当社サービス利用時のアカウント情報\n・アクセスログ（IPアドレス、ブラウザ種別、利用日時等）`,
  },
  {
    title: '3. 個人情報の利用目的',
    content: `収集した個人情報は以下の目的で利用します。\n・お問い合わせへの対応\n・当社サービスの提供・運営\n・ユーザーへの重要なお知らせの連絡\n・サービスの改善・新機能開発\n・法令に基づく対応`,
  },
  {
    title: '4. 第三者提供',
    content: `当社は、以下の場合を除き、ユーザーの個人情報を第三者に提供しません。\n・ユーザーの同意がある場合\n・法令に基づく場合（行政機関・裁判所等からの要請）\n・人の生命・身体・財産の保護のために必要な場合`,
  },
  {
    title: '5. Cookieの使用',
    content: `本サイトはアクセス解析のためCookieを使用する場合があります。Cookieはブラウザの設定から無効にできますが、一部機能が使えなくなる場合があります。`,
  },
  {
    // 2026-12-03: サイトに置いている AI の機能（チャット・電話受付のお試し）で、何がどこへ送られるかを書く。
    // 書くのは実際の動きだけ。お試しの会話は記録していない（larubot.tokyo 側の作り）。
    title: '6. AIチャット・AI電話受付のお試しについて',
    content: `本サイトの画面右下のAIチャットは、当社のサービス「LARUbot」で動いています。入力された内容は、回答を作るために外部のAIサービス（Google・OpenAI）へ送られます。チャットの内容の取り扱いは、LARUbotのプライバシーポリシー（https://larubot.tokyo/privacy）に従います。\n本サイトの「電話に出るAIと、いま話してみる」（AI電話受付「LARU CALL」のお試し）を使うあいだは、ブラウザのマイクの音声が、応答を作るためにAIの提供会社（OpenAI）へ送られます。このお試しの会話を、当社は録音・保存しません。お名前・電話番号などは伺いません。回数の上限を守るため、接続元を日ごとに変わる値に置き換えて数えます。`,
  },
  {
    title: '7. 個人情報の管理・保護',
    content: `当社は個人情報への不正アクセス・紛失・破損・改ざん・漏洩を防ぐため、適切なセキュリティ対策を実施します。`,
  },
  {
    title: '8. 開示・訂正・削除',
    content: `ユーザーは自身の個人情報の開示・訂正・削除をリクエストできます。ご希望の場合は info@laruvisona.jp までご連絡ください。本人確認の上、合理的な期間内に対応いたします。`,
  },
  {
    title: '9. ポリシーの変更',
    content: `当社は本ポリシーを必要に応じて改定します。重要な変更がある場合はサービス内またはメールでお知らせします。`,
  },
  {
    title: 'お問い合わせ窓口',
    content: `個人情報の取り扱いに関するお問い合わせは以下までご連絡ください。\n株式会社LaruVisona\nメール: info@laruvisona.jp\n電話: ${COMPANY_PHONE_LABEL}`,
  },
];

export default function PrivacyPage() {
  return (
    <div className="min-h-screen bg-[#030712] text-white">
      <header className="border-b border-white/10 bg-[#0f172a]/80 backdrop-blur-xl">
        <div className="max-w-4xl mx-auto px-6 py-4 flex items-center gap-4">
          <Link href="/">
            <img src="/images/logo_dark.png" alt="LaruVisona" className="h-8 w-auto" />
          </Link>
          <span className="text-slate-600">/</span>
          <span className="text-slate-400 text-sm">プライバシーポリシー</span>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-16">
        <h1 className="text-3xl font-black mb-2">プライバシーポリシー</h1>
        <p className="text-slate-500 text-sm mb-12">最終更新日: 2026年12月3日</p>

        <div className="space-y-8">
          {SECTIONS.map((section, i) => (
            <div key={i}>
              <h2 className="text-lg font-bold text-white mb-3">{section.title}</h2>
              <p className="text-slate-400 text-sm leading-relaxed whitespace-pre-line">{section.content}</p>
            </div>
          ))}
        </div>

        <div className="mt-16 p-6 bg-white/5 border border-white/10 rounded-2xl text-sm text-slate-400">
          制定日: 2026年6月19日<br />
          株式会社LaruVisona
        </div>

        <div className="mt-8 text-center">
          <Link href="/" className="text-blue-400 hover:text-blue-300 text-sm">← トップに戻る</Link>
        </div>
      </main>
    </div>
  );
}
