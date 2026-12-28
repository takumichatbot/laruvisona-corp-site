'use client';

import { useEffect, useState } from 'react';
import { bookingState, type BookingState } from '@/lib/publish-readiness';

/**
 * 「空いている時間から選んでもらう」予約の、受け付けの様子（公開の準備で使う）。2026-12-28
 * wanted：その形の予約の欄が、サイトにあるか。予約管理から戻ってきたときは、読み直す。読めないときは null（何も言わない）
 */
export function useBookingState(siteId: string | null, wanted: boolean): BookingState | null {
  const [state, setState] = useState<{ id: string; value: BookingState | null } | null>(null);
  useEffect(() => {
    if (!siteId || !wanted) return;
    let live = true;
    const read = () => {
      if (document.visibilityState === 'hidden') return;
      void fetch(`/api/sites/${siteId}/schedule`, { cache: 'no-store' }).then((r) => (r.ok ? r.json() : null)).catch(() => null)
        .then((d) => { if (live) setState({ id: siteId, value: bookingState(d) }); });
    };
    read();
    document.addEventListener('visibilitychange', read);
    return () => { live = false; document.removeEventListener('visibilitychange', read); };
  }, [siteId, wanted]);
  if (!wanted) return null;
  return siteId ? (state?.id === siteId ? state.value : null) : 'none';   // まだ保存していないサイトは、予約の設定もまだ
}
