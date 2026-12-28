'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import SiteNotFound from '@/components/SiteNotFound';
import { isOwnPage } from '@/lib/own-pages';
import { useHydrated } from '@/lib/use-hydrated';

/** どこで迷ったかで、行き先を変える。会社のページで迷った方に、LARU HP の管理画面を勧めない（2026-12-28） */
const NEXT: Record<'admin' | 'laruhp' | 'company', Array<[string, string]>> = {
  admin: [['/laruHP/dashboard', 'ダッシュボードへ'], ['https://laruhp.com/', 'LARU HP のトップへ']],
  laruhp: [['https://laruhp.com/', 'LARU HP のトップへ'], ['https://laruhp.com/faq', 'よくある質問']],
  company: [['/', 'トップページへ'], ['/services', 'できることと料金']],
};

export default function NotFound() {
  const path = usePathname(), ready = useHydrated();
  // お客さまのサイトの、奥の無いページ（/a/b/c など）でも、会社のページにしない
  if (!isOwnPage(path, typeof window === 'undefined' ? null : window.location.hostname)) return <SiteNotFound />;
  const at = ready && /(?:^|\.)laruhp\.com$/i.test(window.location.hostname) ? 'laruhp' : /^\/laruHP(?:\/|$)/.test(path ?? '') ? 'admin' : 'company';
  return (
    <div className="min-h-screen bg-[#030712] text-white flex items-center justify-center p-6">
      <div className="text-center max-w-md">
        <div className="text-8xl font-black text-white/5 mb-2 leading-none select-none" aria-hidden="true">404</div>
        <h1 className="text-2xl font-bold mb-3">ページが見つかりません</h1>
        <p className="text-slate-400 text-sm leading-relaxed mb-8">
          お探しのページは削除されたか、URLが変更された可能性があります。
        </p>
        <div className="flex flex-col sm:flex-row gap-3 justify-center">
          {NEXT[at].map(([href, label], i) => (
            <Link key={href} href={href} className={`${i === 0 ? 'bg-blue-600 hover:bg-blue-500 text-white' : 'bg-white/5 hover:bg-white/10 border border-white/10 text-slate-300'} font-bold py-3 px-8 rounded-xl transition-colors text-sm`}>{label}</Link>
          ))}
        </div>
      </div>
    </div>
  );
}
