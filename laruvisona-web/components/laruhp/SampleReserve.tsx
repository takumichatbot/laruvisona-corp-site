'use client';

import { useLayoutEffect } from 'react';
import PublicBooking from '@/components/scheduling/PublicBooking';
import { answerSampleBooking, type SampleBooking, type Shelf } from '@/lib/samples/booking';
import { SAMPLE_API_HOOK, SAMPLE_SENT_EVENT } from '@/lib/samples/stub';

/*
  見本のお店の、予約のページ（/demo/<slug>/reserve）。2026-12-28
  画面は、お客さまのサイトの予約のページと同じ部品。サーバーへの問い合わせだけを、見本の中身で答える（lib/samples/booking.ts・stub.ts）
*/
const SITE = '00000000-0000-4000-8000-0000000000da';
export default function SampleReserve({ slug, booking }: { slug: string; booking: SampleBooking }) {
  // 予約の画面が動きだす前に入れる（子の useEffect より先に動く）
  useLayoutEffect(() => {
    const key = `laru-sample-booking:${slug}`, w = window as unknown as Record<string, unknown>;
    const shelf: Shelf = {
      read: () => { try { return JSON.parse(sessionStorage.getItem(key) ?? '[]'); } catch { return []; } },
      write: (list) => { try { sessionStorage.setItem(key, JSON.stringify(list.slice(-20))); } catch { /* 残せなくても、その場の画面は動く */ } },
    };
    function reply(to: URL, init?: RequestInit): Promise<Response> | null {
      if (to.pathname !== '/api/hp/scheduling') return null;
      let body: unknown = null; try { body = init?.body ? JSON.parse(String(init.body)) : null; } catch { /* 下で「入力を確認してください」になる */ }
      const token = /^Bearer ([0-9a-f]+)$/.exec(new Headers(init?.headers).get('Authorization') ?? '')?.[1];
      const answer = answerSampleBooking(booking, shelf, to, { method: init?.method, body, token });
      if (init?.method === 'POST' && answer.status === 200 && ['reserve', 'reschedule', 'cancel'].includes(String((body as { action?: string } | null)?.action))) window.setTimeout(() => window.dispatchEvent(new Event(SAMPLE_SENT_EVENT)), 700);
      return new Promise((ok) => window.setTimeout(() => ok(new Response(JSON.stringify(answer.body), { status: answer.status, headers: { 'Content-Type': 'application/json' } })), init?.method === 'POST' ? 450 : 120));
    }
    w[SAMPLE_API_HOOK] = reply;
    return () => { delete w[SAMPLE_API_HOOK]; };
  }, [slug, booking]);
  return <PublicBooking siteId={SITE} />;
}
