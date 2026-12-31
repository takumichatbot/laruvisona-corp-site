"use client";
import { useEffect, useRef, useState } from 'react';
import { parseCompositionTransfer } from '@/lib/composition-transfer';
import { storeComposition } from '@/lib/studio-composition';
import LaruHpLogo from '@/components/laruhp/LaruHpLogo';
export default function ContinueCreation() {
  const started = useRef(false);
  const [error, setError] = useState('');
  useEffect(() => {
    const timer = window.setTimeout(() => {
    if (started.current) return;
    started.current = true;
    const choice = parseCompositionTransfer(window.location.hash);
    history.replaceState(history.state, '', window.location.pathname);
    if (!choice) { setError('引き継ぐ内容が見つかりません。案内のページで、もう一度選んでください。'); return; }
    const id = storeComposition(choice);
    if (!id) { setError('ブラウザが、内容を保存できない設定になっています。設定を確かめて、もう一度お試しください。'); return; }
    window.location.replace(`/laruHP/studio?creation=${encodeURIComponent(id)}`);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <main className="flex min-h-screen items-center justify-center bg-sky-50 p-4">
      <div className="w-full max-w-md rounded-2xl border border-gray-200 bg-white p-8 text-center shadow-sm">
        <div className="mb-5 flex justify-center"><LaruHpLogo size={26} /></div>
        <h1 className="mb-2 text-lg font-bold text-gray-900">{error ? '内容を引き継げませんでした' : '制作スタジオを開いています'}</h1>
        <p role="status" className="text-sm leading-relaxed text-gray-600">{error || '選んだ写真・文章・見せ方を引き継いでいます…'}</p>
        {error && <a href="https://laruhp.com/#experience" className="mt-6 inline-flex min-h-[44px] items-center justify-center rounded-xl bg-sky-700 px-5 text-sm font-bold text-white hover:bg-sky-600">案内のページに戻る</a>}
      </div>
    </main>
  );
}
