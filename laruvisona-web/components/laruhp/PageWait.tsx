'use client';
/*
  管理画面の、読み込み中と読み込めなかったときの面。2026-12-31
  前は、この間だけメニューが消えて、画面が一度まっさらになっていた。枠（AppShell）は出したままにする
*/
import AppShell from './AppShell';

export function PageWait({ title }: { title: string }) {
  return <AppShell title={title}><p className="py-24 text-center text-sm text-gray-600" role="status">読み込んでいます…</p></AppShell>;
}

export function PageFail({ title, text }: { title: string; text: string }) {
  return (
    <AppShell title={title}>
      <div role="alert" className="mx-auto mt-10 max-w-sm rounded-2xl border border-red-200 bg-red-50 p-6 text-center">
        <p className="mb-4 text-sm font-semibold leading-relaxed text-red-800">{text}</p>
        <button type="button" onClick={() => window.location.reload()} className="min-h-[44px] rounded-xl border border-red-300 bg-white px-5 text-sm font-bold text-red-800 hover:bg-red-100">もう一度読み込む</button>
      </div>
    </AppShell>
  );
}
