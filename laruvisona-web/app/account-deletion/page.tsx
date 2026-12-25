import Link from 'next/link';
import { companyShareMeta } from '@/lib/company-og';
import type { Metadata } from 'next';

/*
  LARU アプリのアカウントの削除を頼むページ（2026-12-25）。
  Google Play の決まり：アカウントを作れるアプリは、アプリの中の道のほかに、アプリを使わずに削除を頼める Web のページが要る
  （Play Console ヘルプ「Understanding Google Play's app account deletion requirements」）。
    ・アプリか開発者の名前を、ストアの掲載と同じに書く
    ・削除を頼む道を、目立つ所に置く（リンク・メール・フォームのどれか）。アプリへ戻さない
    ・先に要る手順（定期購入の解約など）を、はっきり書く
    ・残すデータがあれば、そのことを知らせる
  中身は、プライバシーポリシーの「LARU アプリ」の章（/privacy#laru-app の「保存する期間と、消し方」）と同じ約束。ここで新しい約束は足さない。
*/
const TITLE = 'アカウントの削除（LARU アプリ） | LaruVisona';
const DESCRIPTION = 'LARU アプリ（株式会社LaruVisona）のアカウントと、関連するデータの削除を頼む方法です。アプリの中から、または、メールでご依頼いただけます。';
const MAIL = 'info@laruvisona.jp';
const MAIL_LINK = `mailto:${MAIL}?subject=${encodeURIComponent('アカウントの削除')}`;

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: 'https://laruvisona.jp/account-deletion' },
  ...companyShareMeta('/account-deletion', TITLE, DESCRIPTION),
};

const box = 'p-6 bg-white/5 border border-white/10 rounded-2xl';
const h2 = 'text-lg font-bold text-white mb-3';
const text = 'text-slate-400 text-sm leading-relaxed';
const link = 'text-blue-400 hover:text-blue-300';

export default function AccountDeletionPage() {
  return (
    <div className="min-h-screen bg-[#030712] text-white">
      <header className="border-b border-white/10 bg-[#0f172a]/80 backdrop-blur-xl">
        <div className="max-w-4xl mx-auto px-6 py-4 flex items-center gap-4">
          <Link href="/">
            <img src="/images/logo_dark.png" alt="LaruVisona" className="h-8 w-auto" />
          </Link>
          <span className="text-slate-600">/</span>
          <span className="text-slate-400 text-sm">アカウントの削除</span>
        </div>
      </header>

      <main className="max-w-4xl mx-auto px-6 py-16">
        <h1 className="text-3xl font-black mb-2">アカウントの削除（LARU アプリ）</h1>
        <p className="text-slate-500 text-sm mb-10">LARU（提供：株式会社LaruVisona）</p>

        <p className={`${text} mb-10`}>
          LARU アプリのアカウントと、関連するデータの削除は、次のどちらかの方法でご依頼いただけます。アプリを消したあとでも、メールでご依頼いただけます。
        </p>

        <div className="space-y-6">
          <section id="in-app" className={box}>
            <h2 className={h2}>方法 1：アプリの中から</h2>
            <ol className={`${text} list-decimal pl-5 space-y-1`}>
              <li>アプリの右上の丸いボタンを押して、「アカウントと契約」を開きます。</li>
              <li>下のほうの「アカウントの削除へ進む」を押します。</li>
              <li>内容を確かめて、パスワードを入れると、削除が始まります。</li>
            </ol>
          </section>

          <section id="by-mail" className={box}>
            <h2 className={h2}>方法 2：メールで（アプリを使わずに）</h2>
            <p className={text}>
              登録しているメールアドレスから、<a href={MAIL_LINK} className={link}>{MAIL}</a> へ、件名を「アカウントの削除」としてお送りください。
              ご本人であることを確かめたうえで、削除します。
            </p>
            <p className="mt-5">
              <a href={MAIL_LINK} className="inline-block px-5 py-3 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-sm font-bold">メールで削除を依頼する</a>
            </p>
          </section>
        </div>

        <div className="space-y-8 mt-12">
          <section id="before">
            <h2 className={h2}>削除の前に：定期購入（サブスクリプション）の解約</h2>
            <p className={text}>
              App Store・Google Play で購入した定期購入は、アカウントを削除しても、自動では止まりません。先に、購入したストアで解約してください。
            </p>
            <ul className={`${text} list-disc pl-5 mt-3 space-y-1`}>
              <li>Google Play：Google Play のアプリで、右上のプロフィール →「お支払いと定期購入」→「定期購入」</li>
              <li>App Store：iPhone の「設定」→ いちばん上のお名前 →「サブスクリプション」</li>
            </ul>
          </section>

          <section id="deleted">
            <h2 className={h2}>削除されるもの</h2>
            <p className={text}>アカウントと、ご自身が持ち主の会社のデータは、原則として 30 日以内に消えます。通知の宛先は、アカウントを削除したときに消します。</p>
          </section>

          <section id="kept">
            <h2 className={h2}>残るもの</h2>
            <p className={text}>
              お支払いの記録など、法令で保存が必要なものは残ります。くわしくは、
              <Link href="/privacy#laru-app" className={link}>プライバシーポリシーの「LARU アプリ」の章</Link>をご覧ください。
            </p>
          </section>

          <section id="english" lang="en">
            <h2 className={h2}>Deleting your LARU account (English)</h2>
            <p className={text}>
              LARU is provided by LaruVisona, K.K. You can ask us to delete your LARU account and its data in either of two ways.
              In the app: open &quot;アカウントと契約&quot; from the round button at the top right, then choose &quot;アカウントの削除へ進む&quot;.
              Without the app: email <a href={MAIL_LINK} className={link}>{MAIL}</a> from your registered address with the subject &quot;アカウントの削除&quot;. We delete the account after confirming it is you.
              Subscriptions bought on the App Store or Google Play are not cancelled automatically, so please cancel them in the store first.
              Your account and the data of companies you own are deleted within 30 days as a rule. Payment records and other data that the law requires us to keep are retained.
            </p>
          </section>
        </div>

        <div className="mt-16 p-6 bg-white/5 border border-white/10 rounded-2xl text-sm text-slate-400">
          株式会社LaruVisona<br />
          お問い合わせ：<a href={`mailto:${MAIL}`} className={link}>{MAIL}</a>
        </div>

        <div className="mt-8 text-center">
          <Link href="/" className="text-blue-400 hover:text-blue-300 text-sm">← トップに戻る</Link>
        </div>
      </main>
    </div>
  );
}
