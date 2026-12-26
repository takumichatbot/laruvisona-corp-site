import type { Metadata } from 'next';
import Link from 'next/link';
import QRCode from 'qrcode';
import CompanyFooter from '@/components/company/CompanyFooter';
import { APP_SERVICES, LARU_APP, type AppService } from '@/lib/laru-app';
import { companyShareMeta } from '@/lib/company-og';
import { breadcrumbLd } from '@/lib/organization-ld';
import { jsonForScript } from '@/lib/safe-markup';

/*
  LARU アプリの紹介ページ（2026-12-26）。SNS・名刺・メールから案内する先。QR もこのページへ向ける（ストアの URL が変わっても刷り直さない）。
  ストアのボタンは、公開された日に lib/laru-app.ts の released を true にすると出る。それまでは「審査中」とだけ書く。
  文は、ストアの説明文・各サービスの公開ページと同じ言葉を先に置き、アプリでできることだけを足す（できないことは書かない）
*/
const TITLE = 'アプリ「LARU」｜電話・チャット・HP・SEO を、ひとつに。 | 株式会社LaruVisona';
const DESCRIPTION = '電話のAI受付（LARU CALL）、AIチャット（LARUbot）、ホームページ（LARU HP）、SEO（LARU SEO）を、1つのアプリで。お店や会社に届く電話・チャット・問い合わせを、スマートフォンで受けて、そのまま返せます。iPhone・Android 対応。';

export const metadata: Metadata = {
  title: TITLE,
  description: DESCRIPTION,
  alternates: { canonical: LARU_APP.url },
  ...companyShareMeta('/app', TITLE, DESCRIPTION),
  // iPhone の Safari の上に出る、App Store への帯（公開してから）
  ...(LARU_APP.ios.released ? { itunes: { appId: LARU_APP.ios.appId } } : {}),
};

const yen = (n: number) => `¥${n.toLocaleString('ja-JP')}`;

const STEPS = [
  { title: 'アプリを入れる', body: 'iPhone は App Store、Android は Google Play から。アプリは無料です。' },
  { title: 'LARU アカウントを作る', body: 'メールアドレスとパスワードで、アプリの中で作れます。もうお持ちの方は、そのままログインしてください。' },
  { title: '使いたいものから始める', body: 'ホームページとチャットは、無料の範囲から。電話と SEO は、使うときに申し込めます。' },
];

const FAQ: Array<{ q: string; a: React.ReactNode }> = [
  { q: 'Web で契約しているサービスも、アプリで使えますか。', a: '使えます。同じ LARU アカウントでログインすると、いまのご契約のまま使えます。' },
  { q: 'スタッフと一緒に使えますか。', a: '使えます。会社にスタッフを招待すると、電話やチャットの担当を分けられます。' },
  { q: '解約は、いつでもできますか。', a: 'アプリの中で申し込んだプランは、購入したストアの「サブスクリプション」から、いつでも自動更新を止められます。止めても、その期間の終わりまでは使えます。' },
  { q: 'アカウントを消したいときは。', a: <>アプリの「アカウントと設定」から消せます。アプリが手元に無いときは、<Link href="/account-deletion" className="underline underline-offset-4">アカウントの削除のページ</Link>からご依頼ください。</> },
];

function Phone({ src, alt, className = '', eager = false }: { src: string; alt: string; className?: string; eager?: boolean }) {
  return (
    <div className={`overflow-hidden rounded-[2.1rem] border-[6px] border-slate-900 bg-slate-900 shadow-[0_24px_60px_-18px_rgba(3,105,161,0.45)] ${className}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={alt} width={620} height={1348} loading={eager ? 'eager' : 'lazy'} decoding="async" className="block h-auto w-full rounded-[1.7rem]" />
    </div>
  );
}

function StoreButtons() {
  const stores = [
    { key: 'ios', name: 'App Store', note: 'iPhone', ...LARU_APP.ios },
    { key: 'android', name: 'Google Play', note: 'Android', ...LARU_APP.android },
  ];
  return (
    <div className="flex flex-wrap gap-3">
      {stores.map((s) => (s.released ? (
        <a key={s.key} href={s.url} className="inline-flex min-h-[56px] min-w-[190px] flex-col justify-center rounded-2xl bg-slate-900 px-6 text-white transition-colors hover:bg-slate-700">
          <span className="text-[11px] text-slate-300">{s.note} の方</span>
          <span className="text-base font-bold">{s.name} で入手</span>
        </a>
      ) : (
        <div key={s.key} className="inline-flex min-h-[56px] min-w-[190px] flex-col justify-center rounded-2xl border border-slate-300 bg-white/70 px-6 text-slate-600">
          <span className="text-[11px]">{s.note} の方</span>
          <span className="text-base font-bold text-slate-700">{s.name}：審査中</span>
        </div>
      )))}
    </div>
  );
}

function ServiceRow({ s, flip }: { s: AppService; flip: boolean }) {
  return (
    <section aria-labelledby={`svc-${s.key}`} className="grid items-center gap-8 md:grid-cols-2 md:gap-14">
      <div className={flip ? 'md:order-2' : ''}>
        <p className="mb-4 inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[13px] font-bold" style={{ background: s.soft, color: s.color }}>
          <span className="h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden="true" />
          {s.label}（{s.product}）
        </p>
        <h2 id={`svc-${s.key}`} className="mb-4 text-2xl font-black leading-snug tracking-tight text-slate-900 md:text-[2rem]">{s.heading.map((x) => <span key={x} className="inline-block">{x}</span>)}</h2>
        {s.body.map((b) => <p key={b} className="mb-3 text-[15px] leading-loose text-slate-600">{b}</p>)}
        <a href={s.more} target="_blank" rel="noopener noreferrer" className="mt-2 inline-flex min-h-[44px] items-center text-sm font-bold underline-offset-4 hover:underline" style={{ color: s.color }}>
          {s.product} をくわしく見る →
        </a>
      </div>
      {/* 写真は上の半分だけ見せる（下は次の行にすべり込む）。色は、サービスごとの色 */}
      <div className={`relative h-[380px] overflow-hidden rounded-[2rem] md:h-[440px] ${flip ? 'md:order-1' : ''}`} style={{ background: `linear-gradient(160deg, ${s.soft}, #F8FAFC)` }}>
        <Phone src={s.shot.src} alt={s.shot.alt} className="absolute left-1/2 top-10 w-[250px] -translate-x-1/2 md:w-[285px]" />
      </div>
    </section>
  );
}

export default async function LaruAppPage() {
  const qr = await QRCode.toString(LARU_APP.url, { type: 'svg', margin: 0, errorCorrectionLevel: 'M', color: { dark: '#0B1220', light: '#0000' } });
  return (
    <div className="min-h-screen bg-white text-slate-900">
      <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: jsonForScript(breadcrumbLd([{ name: 'ホーム', path: '/' }, { name: 'アプリ「LARU」', path: '/app' }])) }} />

      <div className="relative overflow-hidden bg-[linear-gradient(180deg,#DDF1FE_0%,#EFF8FF_55%,#FFFFFF_100%)]">
        {/* 水に差す光（LARU のロゴと同じ考え） */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="absolute -top-40 left-[8%] h-[150%] w-28 rotate-[24deg] bg-white/50" />
          <div className="absolute -top-40 left-[46%] h-[150%] w-16 rotate-[24deg] bg-white/45" />
          <div className="absolute -top-40 left-[78%] h-[150%] w-40 rotate-[24deg] bg-white/50" />
        </div>

        <header className="relative mx-auto flex max-w-6xl items-center justify-between px-5 py-5 md:px-8">
          <Link href="/" className="text-[13px] font-bold text-slate-600 hover:text-slate-900">株式会社LaruVisona</Link>
          <Link href="/contact" className="inline-flex min-h-[44px] items-center rounded-full border border-slate-300 bg-white/70 px-5 text-[13px] font-bold text-slate-700 hover:bg-white">お問い合わせ</Link>
        </header>

        <div className="relative mx-auto grid max-w-6xl items-center gap-12 px-5 pb-16 pt-6 md:grid-cols-[1.05fr_0.95fr] md:px-8 md:pb-24 md:pt-10">
          <div>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/laru-app/laru-logo.svg" alt="LARU" width={187} height={60} className="mb-8 h-[52px] w-auto md:h-[60px]" />
            <h1 className="mb-6 text-[2rem] font-black leading-tight tracking-tight md:text-5xl md:leading-[1.2]">
              <span className="inline-block">電話・チャット・</span><span className="inline-block">HP・SEO を、</span><span className="inline-block">ひとつに。</span>
            </h1>
            <p className="mb-8 max-w-xl text-[15px] leading-loose text-slate-600 md:text-base md:leading-loose">
              出られなかった電話も、サイトのチャットも、ホームページの問い合わせも。お店や会社に届くものを、スマートフォンで受けて、そのまま返せるアプリです。
            </p>
            <StoreButtons />
            {!(LARU_APP.ios.released && LARU_APP.android.released) && (
              <p className="mt-4 text-[13px] text-slate-500">ストアの審査が終わりしだい、ここから入手できるようになります。</p>
            )}
          </div>
          <div className="relative mx-auto flex w-full max-w-[460px] justify-center">
            <Phone src="/laru-app/home.webp" alt="LARU アプリのホームの画面。今日の電話・チャット・HP・SEO のまとめと、対応が必要なものが並んでいる" className="relative z-10 w-[230px] md:w-[270px]" eager />
            <Phone src="/laru-app/hp-edit.webp" alt="LARU アプリのホームページの編集の画面" className="-ml-16 mt-16 hidden w-[210px] sm:block md:w-[240px]" eager />
          </div>
        </div>
      </div>

      <main>
        <div className="mx-auto grid max-w-6xl gap-20 px-5 py-16 md:gap-28 md:px-8 md:py-24">
          {APP_SERVICES.map((s, i) => <ServiceRow key={s.key} s={s} flip={i % 2 === 1} />)}
        </div>

        <section aria-labelledby="start" className="bg-slate-50 px-5 py-16 md:px-8 md:py-20">
          <div className="mx-auto max-w-6xl">
            <h2 id="start" className="mb-10 text-2xl font-black tracking-tight md:text-3xl">はじめ方</h2>
            <ol className="m-0 grid list-none gap-5 p-0 md:grid-cols-3">
              {STEPS.map((x, i) => (
                <li key={x.title} className="rounded-3xl border border-slate-200 bg-white p-7">
                  <span className="mb-4 inline-flex h-9 w-9 items-center justify-center rounded-full bg-sky-100 text-sm font-black text-sky-800">{i + 1}</span>
                  <h3 className="mb-2 text-lg font-bold">{x.title}</h3>
                  <p className="text-sm leading-relaxed text-slate-600">{x.body}</p>
                </li>
              ))}
            </ol>
          </div>
        </section>

        <section aria-labelledby="price" className="px-5 py-16 md:px-8 md:py-20">
          <div className="mx-auto max-w-4xl">
            <h2 id="price" className="mb-3 text-2xl font-black tracking-tight md:text-3xl">料金</h2>
            <p className="mb-8 text-sm leading-relaxed text-slate-600">アプリの中で申し込むときの月額（税込）です。使うサービスだけ申し込めます。</p>
            <ul className="m-0 list-none divide-y divide-slate-200 overflow-hidden rounded-3xl border border-slate-200 p-0">
              {APP_SERVICES.map((s) => (
                <li key={s.key} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 bg-white px-6 py-5">
                  <div className="min-w-[180px]">
                    <p className="flex items-center gap-2 font-bold"><span className="h-2 w-2 rounded-full" style={{ background: s.color }} aria-hidden="true" />{s.product}</p>
                    <p className="mt-1 text-[13px] text-slate-500">{s.free ? `無料の範囲：${s.free}` : '有料プランから'}</p>
                  </div>
                  <p className="text-slate-600"><span className="text-xl font-black text-slate-900">{yen(s.from)}</span><span className="ml-1 text-sm">〜 / 月</span></p>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-[13px] leading-relaxed text-slate-500">プランは1か月ごとに自動で更新されます。最新の価格とプランの中身は、アプリの「プランとお支払い」に表示されます。</p>
          </div>
        </section>

        <section aria-labelledby="faq" className="bg-slate-50 px-5 py-16 md:px-8 md:py-20">
          <div className="mx-auto max-w-4xl">
            <h2 id="faq" className="mb-8 text-2xl font-black tracking-tight md:text-3xl">よくあるご質問</h2>
            <dl className="m-0 grid gap-4">
              {FAQ.map((x) => (
                <div key={x.q} className="rounded-3xl border border-slate-200 bg-white px-6 py-5">
                  <dt className="mb-2 font-bold">{x.q}</dt>
                  <dd className="m-0 text-sm leading-relaxed text-slate-600">{x.a}</dd>
                </div>
              ))}
            </dl>
          </div>
        </section>

        <section aria-label="アプリを入手する" className="px-5 py-16 md:px-8 md:py-20">
          <div className="mx-auto flex max-w-4xl flex-col items-start gap-8 rounded-[2rem] bg-[linear-gradient(135deg,#DDF1FE,#F0F9FF)] p-8 md:flex-row md:items-center md:justify-between md:p-12">
            <div>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src="/laru-app/icon-192.png" alt="" width={64} height={64} loading="lazy" className="mb-5 h-16 w-16 rounded-2xl" />
              <p className="mb-6 text-xl font-black leading-snug md:text-2xl">届いた電話も、問い合わせも、<br />手元のアプリで。</p>
              <StoreButtons />
            </div>
            <div className="hidden shrink-0 text-center md:block">
              <div className="rounded-3xl bg-white p-5 shadow-sm"><div className="h-32 w-32 [&>svg]:h-full [&>svg]:w-full" role="img" aria-label="このページを開く QR コード" dangerouslySetInnerHTML={{ __html: qr }} /></div>
              <p className="mt-3 text-[13px] text-slate-600">スマートフォンで読み取る</p>
            </div>
          </div>
        </section>
      </main>

      <CompanyFooter />
    </div>
  );
}
