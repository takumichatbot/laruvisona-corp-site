'use client';
/**
 * LARUbot で決めた「料金を変える日」の知らせ（決まりと文は lib/price-day.ts。アプリと同じ）。2026-12-31
 *   usePriceDay … 読む。保存・公開のあと（again が変わったとき）は、出ている知らせがまだ要るかだけを見直す
 *   PriceDayBar … 制作スタジオの、上の帯　／　PriceDayHint … 料金の節の案内　／　PriceDayCards … ダッシュボードのカード
 */
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { actingClient } from '@/lib/hp-account/web-client';
import { PRICE_HINT, priceDayWeb, type PriceDayState, type PricePlace } from '@/lib/price-day';

const NONE: PriceDayState = { note: null, use: false, write: false };
const read = async (siteId: string, fresh: boolean): Promise<PriceDayState | null> => {
  try { const r = await fetch(`/api/sites/${siteId}/price-day${fresh ? '?fresh=1' : ''}`, { cache: 'no-store' }); return r.ok ? await r.json() as PriceDayState : null; } catch { return null; }   // 読めなければ、何も出さない
};
const done = async (siteId: string): Promise<boolean> => { try { return (await fetch(`/api/sites/${siteId}/price-day`, { method: 'POST' })).ok; } catch { return false; } };
const bookingHref = (siteId: string) => `/laruHP/booking/schedule?siteId=${encodeURIComponent(siteId)}`;

export type PriceDay = PriceDayState & { fixed: () => Promise<boolean> };
export function usePriceDay(siteId: string | null | undefined, again: string): PriceDay {
  const [got, setGot] = useState<{ id: string; again: string; d: PriceDayState }>({ id: '', again: '', d: NONE }), now = useRef(got);
  useEffect(() => { now.current = got; }, [got]);
  useEffect(() => {
    const had = now.current, first = !!siteId && had.id !== siteId;
    if (!siteId || (!first && (had.again === again || !had.d.note))) return;
    let alive = true;
    void read(siteId, first).then((d) => { if (alive && (d || first)) setGot({ id: siteId, again, d: d ? { ...d, use: first ? d.use : had.d.use } : NONE }); });
    return () => { alive = false; };
  }, [siteId, again]);
  const fixed = useCallback(async () => { const ok = !!siteId && await done(siteId); if (ok) setGot((x) => ({ ...x, d: { ...x.d, note: null } })); return ok; }, [siteId]);
  return { ...(siteId && got.id === siteId ? got.d : NONE), fixed };
}

/** onPlace：金額の書いてある節を開く（無ければ false）・onReady：公開の準備を開く・onSay：下の 1 行に出す */
export function PriceDayBar({ siteId, state, onPlace, onReady, onSay, leave }: { siteId: string; state: PriceDay; onPlace: (places: PricePlace[]) => boolean; onReady: () => void; onSay: (text: string) => void; leave: (e: React.MouseEvent) => void }) {
  const { note } = state, [shut, setShut] = useState(''), [busy, setBusy] = useState(false);
  if (!note || shut === note.title) return null;
  const after = note.when === 'after';
  return (
    <div className="se-booking-setup se-price-day" role="region" aria-label="料金が変わる日" data-price-day={note.when}>
      <div><strong>{note.title}</strong><p>{note.text}</p></div>
      {note.menuOnly ? <Link className="go" href={bookingHref(siteId)} onClick={leave}>予約のメニューを開く</Link>
        : note.saved && after ? <button type="button" onClick={onReady}>公開の準備を開く</button>
          : note.places.length > 0 && <button type="button" onClick={() => { if (!onPlace(note.places)) onSay('金額の書いてある所は、いまの内容には見つかりませんでした。'); }}>金額の所を開く</button>}
      {after && state.write && <button type="button" className="quiet" disabled={busy} onClick={() => { setBusy(true); void state.fixed().then((ok) => { setBusy(false); if (!ok) onSay('記録できませんでした。少し時間をおいて、もう一度お試しください。'); }); }}>もう直しました</button>}
      <a href={priceDayWeb(actingClient())} target="_blank" rel="noopener noreferrer">LARUbot で見る ↗</a>
      <button type="button" className="shut" aria-label="この知らせを閉じる" onClick={() => setShut(note.title)}>×</button>
    </div>
  );
}

export function PriceDayHint() {
  return <div className="se-booking-note" data-price-hint><p>{PRICE_HINT.text}</p><a href={priceDayWeb(actingClient())} target="_blank" rel="noopener noreferrer">{PRICE_HINT.label}（LARUbot）↗</a></div>;
}

/** サイトがいくつもあるときは、5 つまで */
export function PriceDayCards({ sites }: { sites: Array<{ id: string; name: string }> }) {
  const ids = sites.slice(0, 5).map((s) => s.id).join(','), [got, setGot] = useState<Record<string, PriceDayState>>({});
  useEffect(() => {
    if (!ids) return;
    let alive = true;
    void Promise.all(ids.split(',').map(async (id) => [id, await read(id, false)] as const)).then((all) => { if (alive) setGot(Object.fromEntries(all.flatMap(([id, d]) => (d?.note ? [[id, d]] : [])))); });
    return () => { alive = false; };
  }, [ids]);
  const shown = sites.filter((s) => got[s.id]?.note);
  if (!shown.length) return null;
  return (
    <div className="mb-6 space-y-3">
      {shown.map((s) => {
        const { note, write } = got[s.id], after = note!.when === 'after';
        return (
          <div key={s.id} role="region" aria-label="料金が変わる日" data-price-day={note!.when} className={`flex flex-wrap items-start gap-3 rounded-xl border px-4 py-3.5 ${after ? 'border-amber-200 bg-amber-50' : 'border-sky-200 bg-sky-50'}`}>
            <div className="min-w-0 flex-1 basis-60">
              <div className="mb-0.5 text-sm font-bold text-gray-900">{note!.title}{sites.length > 1 && `（${s.name}）`}</div>
              <p className="whitespace-pre-line text-xs leading-relaxed text-gray-700">{note!.text}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Link href={note!.menuOnly ? bookingHref(s.id) : `/laruHP/studio?siteId=${s.id}`} className="inline-flex min-h-11 items-center rounded-lg bg-sky-700 px-4 text-xs font-bold text-white hover:bg-sky-800">{note!.menuOnly ? '予約のメニューを開く' : '編集する'}</Link>
              {after && write && <button type="button" onClick={() => void done(s.id).then((ok) => { if (ok) setGot((x) => { const { [s.id]: _, ...rest } = x; void _; return rest; }); })} className="min-h-11 rounded-lg border border-amber-300 bg-white px-4 text-xs font-bold text-amber-900">もう直しました</button>}
            </div>
          </div>
        );
      })}
    </div>
  );
}
