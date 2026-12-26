'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';

/** お客さまのポイントカード：お店がスタンプを押したら、開いたままの画面に出る。見ている間だけ 8 秒ごと（10 分まで）・画面に戻ったときにも読み直す */
export default function CardAutoRefresh() {
  const router = useRouter();
  useEffect(() => {
    const end = Date.now() + 10 * 60_000;
    const again = () => { if (document.visibilityState === 'visible') router.refresh(); };
    const t = setInterval(() => { if (Date.now() > end) clearInterval(t); else again(); }, 8000);
    document.addEventListener('visibilitychange', again);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', again); };
  }, [router]);
  return null;
}
