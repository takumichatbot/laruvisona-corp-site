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
    content: `当社は、以下の場合を除き、ユーザーの個人情報を第三者に提供しません。\n・ユーザーの同意がある場合\n・法令に基づく場合（行政機関・裁判所等からの要請）\n・人の生命・身体・財産の保護のために必要な場合\n\n業務の一部を外部の会社に委託し、必要な範囲で情報を取り扱わせることがあります（委託先は、各サービスとアプリの説明に書いています）。`,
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

/*
  LARU アプリ（iPhone・Android）の章。2026-12-22
  アプリの中の「AI に送る内容」（mobile/src/ai-consent.ts）と、larubot.tokyo のプライバシーポリシーの第 3〜5・7 条と、同じことを書く
  （AI へ送る内容の表は、larubot.tokyo 側の 38 回目の返事の 1-1）。
  片方を変えたら、もう片方も直す
*/
const LARU_APP = [
  {
    title: '集める情報と使い道',
    content: `・アカウント：お名前、メールアドレス、会社名、パスワード（暗号化して保管します）。ログイン、本人の確認、大切なお知らせに使います。\n・お仕事の内容：お電話の受付（かけてきた方の電話番号・お名前・ご用件、通話の録音と文字）、チャットの会話と画像、お問い合わせ、予約・注文、お客さまの情報、作ったサイトと記事。サービスの提供に使います。\n・写真・カメラ・ファイル：ご自身で選んだもの、その場で撮ったものだけ。サイトや返信に載せるために使います。写真ライブラリの中身をまとめて読み取ることはありません。\n・購入の記録：Apple・Google から受け取る、商品・期限・取引の番号。ご契約の反映に使います。カード番号は受け取りません。\n・通知の宛先：通知をオンにした端末の識別子。受付や予約などを知らせるために使います。\n・利用の記録：アクセスの日時、IP アドレス、端末とアプリの種類、エラーの内容。不具合の調査と、不正な利用の防止に使います。\n\n位置情報と連絡先は使いません。広告のために、ほかの会社のアプリやサイトをまたいで行動を追跡することもありません。`,
  },
  {
    title: 'AI の会社へ送る内容',
    content: `アプリの AI の機能（受け答え・要約・書き直し・文章や画像の下書き・読み取りなど）では、次の内容を外部の AI の会社へ送って処理します。送る前に、アプリの画面で送る内容と送り先を示して、同意をいただきます。同意は、アプリの「アカウントと契約」の「AI に送る内容」から、いつでも取り消せます。\n・電話（LARU CALL）：通話の音声と文字（留守番電話の音声を含みます）、お客さまのお名前・電話番号・ご用件、会社の Q&A と会社の情報、AI からかける電話で担当者が入れた「お伝えすること」 → OpenAI、Google（Gemini）\n・チャット（LARUbot）：お客さまとの会話と画像、登録した Q&A・資料・商品、名刺の写真、メールの内容、お客さま・案件の情報（お名前・会社名・対応の記録）、会社の情報 → Google（Gemini）、OpenAI\n・SEO（LARU SEO）：キーワード、記事の文、会社の紹介、調べるサイトの URL と公開されている中身、ホームページのチャットでお客さまが書いた質問（キーワードを拾うとき） → Google（Gemini）、OpenAI\n・HP（LARU HP）：サイトの文、お問い合わせ・会話・口コミの内容 → Anthropic（Claude）／AI で写真を作るときの説明の文、取り込むホームページの URL と公開されている中身 → Google（Gemini）\n\n使い道は、受け答え・要約・下書きを作ることだけです。当社が、送った内容を独自の AI の学習に使うことはありません。上の 3 社は、事業者向けの API の規約で、送られた内容を AI の学習に使わないと定めています（Google は有料の契約で使う場合の定めで、当社は有料の契約で使っています）。送られた内容は、不正な利用を防ぐために、それぞれの会社に一定の期間（30〜55 日ほど）保管されることがあります。\n\n会社でご契約の電話・チャットの AI の受け答えは、会社の設定とご契約にもとづいて動きます。アプリでの同意を取り消しても止まりませんので、止めるときは、それぞれの設定で止めてください。`,
  },
  {
    title: '情報を預ける会社',
    content: `サービスの提供に必要な範囲で、次の会社に情報の取り扱いを委託しています。\n・Render（サーバー・データベース）、Amazon Web Services（写真・ファイルの保管）、Cloudflare（配信と安全の確保）、Sentry（エラーの記録）\n・Resend（メールの送信）、Twilio（電話・SMS）、LINE（LINE での通知を選んだとき）\n・Apple・Google（アプリ内課金と、アプリの通知）、Stripe（Web でのお支払い）\n\n当社は、委託先と上の AI の会社に、この方針と同じ水準で情報を守ることを求めます。これらの会社のサーバーは、アメリカ・シンガポールなど、日本の外にあることがあります。`,
  },
  {
    title: '保存する期間と、消し方',
    content: `情報は、ご契約のあいだと、サービスの提供に必要な期間、保存します。\nアプリの「アカウントと契約」→「アカウントの削除へ進む」から、いつでもアカウントを削除できます。アカウントと、ご自身が持ち主の会社のデータは、原則として 30 日以内に消えます。お支払いの記録など、法令で保存が必要なものは残ります。通知の宛先は、ログアウトしたときと、アカウントを削除したときに消します。\nそのほかの開示・訂正・削除のご希望は、アプリの「お問い合わせ・報告」か、info@laruvisona.jp へご連絡ください。`,
  },
  {
    title: 'お客さま（電話・チャット・サイトの相手の方）の情報',
    content: `アプリに表示されるお客さまの情報は、アプリを使っている会社が管理するものです。当社は、その会社の委託を受けて取り扱います。ご自身の情報についてのお問い合わせは、まずその会社へお願いします。`,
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
        <p className="text-slate-500 text-sm mb-12">最終更新日: 2026年12月22日</p>

        <div className="space-y-8">
          {SECTIONS.map((section, i) => (
            <div key={i}>
              <h2 className="text-lg font-bold text-white mb-3">{section.title}</h2>
              <p className="text-slate-400 text-sm leading-relaxed whitespace-pre-line">{section.content}</p>
            </div>
          ))}
        </div>

        <section id="laru-app" className="mt-16 pt-12 border-t border-white/10 scroll-mt-20">
          <h2 className="text-2xl font-black mb-3">LARU アプリ（iPhone・Android）について</h2>
          <p className="text-slate-400 text-sm leading-relaxed mb-8">
            LARU アプリは、LARU CALL・LARUbot・LARU SEO・LARU HP をお使いの会社のためのアプリです。アプリで扱う情報は、次のとおりです。
            各サービスの詳しい扱いは、<a href="https://larubot.tokyo/privacy" className="text-blue-400 hover:text-blue-300">LARUbot・LARU SEO・LARU CALL のプライバシーポリシー</a>と、
            <a href="https://laruhp.com/privacy" className="text-blue-400 hover:text-blue-300">LARU HP のプライバシーポリシー</a>もご覧ください。
          </p>
          <div className="space-y-8">
            {LARU_APP.map((s) => (
              <div key={s.title}>
                <h3 className="text-lg font-bold text-white mb-3">{s.title}</h3>
                <p className="text-slate-400 text-sm leading-relaxed whitespace-pre-line">{s.content}</p>
                {/* アプリを使わずに削除を頼む道（Google Play の決まり）。くわしい手順は /account-deletion */}
                {s.title === '保存する期間と、消し方' && (
                  <p className="text-slate-400 text-sm leading-relaxed mt-3">
                    アカウントの削除を頼む手順は、<Link href="/account-deletion" className="text-blue-400 hover:text-blue-300">アカウントの削除（LARU アプリ）</Link>にまとめています。アプリを消したあとでも、メールでご依頼いただけます。
                  </p>
                )}
              </div>
            ))}
          </div>
        </section>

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
