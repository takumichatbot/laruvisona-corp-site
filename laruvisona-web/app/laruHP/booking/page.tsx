'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { createClient } from '@/lib/supabase/client';
import { readContacts, readSites, sendJson } from '@/lib/hp-account/web-data';
import { Globe2 } from 'lucide-react';
import { useRouter } from 'next/navigation';
import AppShell from '@/components/laruhp/AppShell';

interface Slot {
  id: string;
  datetime: string; // ISO string
  duration: number; // minutes
  label: string;
  available: boolean;
}

interface BookingConfig {
  slots: Slot[];
  bufferMinutes: number;
  maxAdvanceDays: number;
  prepayEnabled?: boolean;
  prepayAmount?: number;
}

interface Site { id: string; name: string; data: { bookingConfig?: BookingConfig } }
interface Booking { id: string; name: string; email: string; phone: string | null; extra_fields: Record<string, string> | null; created_at: string }

const DEFAULT_CONFIG: BookingConfig = { slots: [], bufferMinutes: 15, maxAdvanceDays: 30 };

function pad(n: number) { return String(n).padStart(2, '0'); }

function formatDt(iso: string) {
  const d = new Date(iso);
  const days = ['日', '月', '火', '水', '木', '金', '土'];
  return `${d.getFullYear()}/${pad(d.getMonth() + 1)}/${pad(d.getDate())}(${days[d.getDay()]}) ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatDtLocal(iso: string) {
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const jst = Intl.DateTimeFormat().resolvedOptions().timeZone;
  if (tz === 'Asia/Tokyo' || jst === tz) return null;
  return new Date(iso).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', timeZone: tz, timeZoneName: 'short' });
}

function newId() { return crypto.randomUUID(); }

export default function BookingPage() {
  const supabase = createClient();
  const router = useRouter();
  const [sites, setSites] = useState<Site[]>([]);
  const [siteId, setSiteId] = useState('');
  const [config, setConfig] = useState<BookingConfig>(DEFAULT_CONFIG);
  const [bookings, setBookings] = useState<Booking[]>([]);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState('');
  const [showAdd, setShowAdd] = useState(false);
  const [newSlot, setNewSlot] = useState({ date: '', time: '10:00', duration: 60, label: '相談・カウンセリング' });
  const [detailBooking, setDetailBooking] = useState<Booking | null>(null);
  const [newBooking, setNewBooking] = useState<Booking | null>(null);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState('');

  const load = useCallback(async () => {
    try {
      const { data: { user } } = await supabase.auth.getUser();
      if (!user) { router.replace('/laruHP/auth/login?redirectTo=/laruHP/booking'); return; }
      // サイトと予約の枠（data）は /api/sites（LARU アカウントの形では、いま開いている会社のサイト）
      const data: Site[] = (await readSites(true)).map((s) => ({ id: s.id, name: s.name, data: (s.data ?? {}) as Site['data'] }));
      setSites(data);
      if (data.length > 0 && !siteId) setSiteId(data[0].id);
    } catch (e) {
      setLoadError((e as Error)?.message || '読み込めませんでした。通信を確かめて、もう一度お試しください');
    } finally {
      setLoaded(true);
    }
  }, [router, supabase, siteId]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (!siteId) return;
    const site = sites.find(s => s.id === siteId);
    setConfig(site?.data?.bookingConfig ?? DEFAULT_CONFIG);
    readContacts<Booking>({ siteId, type: 'booking', limit: 1000 })
      .then(setBookings)
      .catch(() => setLoadError('予約を読み込めませんでした。時間をおいて読み込み直してください。'));
  }, [siteId, sites]);

  const save = async (cfg: BookingConfig) => {
    if (!siteId) return;
    setSaving(true);
    const site = sites.find(s => s.id === siteId);
    let newData: Site['data'] = { ...(site?.data ?? {}), bookingConfig: cfg };
    // 予約の枠だけをサーバーで置き換える（data のほかの項目は、サーバーにある値のまま）
    const error = await sendJson<{ data?: Site['data'] }>(`/api/sites/${siteId}`, 'PATCH', { booking_config: cfg })
      .then((r) => { if (r.data) newData = r.data; return null; }, (e: Error) => e);
    if (error) {
      // 保存できていないのに、枠が増えたように見せない
      setSaveError('予約枠を保存できませんでした。通信状況を確かめて、もう一度お試しください。');
      setSaving(false);
      return;
    }
    setSaveError('');
    setSites(prev => prev.map(s => s.id === siteId ? { ...s, data: newData } : s));
    setConfig(cfg);
    setSaving(false);
  };

  const addSlot = () => {
    if (!newSlot.date) return;
    // Parse as JST (UTC+9) and store as UTC ISO string, consistent with addBulk
    const [h, m] = newSlot.time.split(':').map(Number);
    const [y, mo, d] = newSlot.date.split('-').map(Number);
    const dt = new Date(Date.UTC(y, mo - 1, d, h - 9, m)); // subtract 9h to convert JST→UTC
    const slot: Slot = { id: newId(), datetime: dt.toISOString(), duration: newSlot.duration, label: newSlot.label, available: true };
    const updated = { ...config, slots: [...config.slots, slot].sort((a, b) => a.datetime.localeCompare(b.datetime)) };
    save(updated);
    setShowAdd(false);
  };

  const addBulk = (startDate: string, endDate: string, times: string[], duration: number, label: string, excludeWeekends: boolean) => {
    const slots: Slot[] = [];
    const cur = new Date(startDate);
    const end = new Date(endDate);
    while (cur <= end) {
      const dow = cur.getDay();
      if (!excludeWeekends || (dow !== 0 && dow !== 6)) {
        for (const t of times) {
          const [h, m] = t.split(':').map(Number);
          const dt = new Date(cur);
          dt.setHours(h, m, 0, 0);
          slots.push({ id: newId(), datetime: dt.toISOString(), duration, label, available: true });
        }
      }
      cur.setDate(cur.getDate() + 1);
    }
    const updated = { ...config, slots: [...config.slots, ...slots].sort((a, b) => a.datetime.localeCompare(b.datetime)) };
    save(updated);
  };

  const toggleSlot = (id: string) => {
    const updated = { ...config, slots: config.slots.map(s => s.id === id ? { ...s, available: !s.available } : s) };
    save(updated);
  };

  const deleteSlot = (id: string) => {
    const updated = { ...config, slots: config.slots.filter(s => s.id !== id) };
    save(updated);
  };

  // Supabase Realtime: 新着予約をリアルタイム反映
  useEffect(() => {
    if (!siteId) return;
    const channel = supabase
      .channel('bookings-live')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'contacts', filter: `site_id=eq.${siteId}` }, (payload) => {
        const b = payload.new as Booking & { type?: string };
        if (b.type !== 'booking') return;
        setBookings(prev => [b, ...prev]);
        setNewBooking(b);
        setTimeout(() => setNewBooking(null), 5000);
      })
      .subscribe();
    return () => { supabase.removeChannel(channel); };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [siteId]);

  const takenSlotIds = new Set(bookings.map(b => b.extra_fields?.slot_id).filter(Boolean));

  const today = new Date();
  const upcoming = config.slots.filter(s => new Date(s.datetime) >= today);
  const past = config.slots.filter(s => new Date(s.datetime) < today);

  // 読み込み完了まで（エラー時も無限ローディングにしない）
  if (!loaded) {
    return (
      <div className="min-h-screen bg-transparent flex items-center justify-center">
        <div className="text-gray-500 text-sm">読み込んでいます…</div>
      </div>
    );
  }
  if (loadError) {
    return (
      <div className="min-h-screen bg-transparent flex items-center justify-center p-6">
        <div className="text-center max-w-sm">
          <p className="text-red-600 text-sm font-semibold mb-3">読み込めませんでした</p>
          <p className="text-gray-500 text-xs mb-4 break-all">{loadError}</p>
          <button onClick={() => { setLoadError(''); setLoaded(false); load(); }} className="text-xs bg-gray-100 hover:bg-gray-200 text-gray-900 px-4 py-2 rounded-lg">再読み込み</button>
        </div>
      </div>
    );
  }
  if (sites.length === 0) {
    return (
      <div className="min-h-screen bg-transparent flex items-center justify-center p-6">
        <div className="text-center max-w-sm">
          <p className="text-gray-600 text-sm font-semibold mb-2">まだサイトがありません</p>
          <p className="text-gray-500 text-xs mb-4">先に、制作スタジオでサイトを作って公開してください。</p>
          <Link href="/laruHP/dashboard" className="text-xs bg-gray-100 hover:bg-gray-200 text-gray-900 px-4 py-2 rounded-lg">ホームへ</Link>
        </div>
      </div>
    );
  }

  return (
    <AppShell
      title="予約枠管理"
      lead="お客様が選べる日時を、ここで決めます。"
      actions={
        <>
          {saving && <span className="text-gray-500 text-xs">保存中…</span>}
          <select value={siteId} onChange={e => setSiteId(e.target.value)}
            className="max-w-[34vw] bg-white border border-gray-300 rounded-lg px-3 py-1.5 text-sm text-gray-900 outline-none sm:max-w-none">
            {sites.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </>
      }
    >
      <p className="mb-5 text-sm">
        <Link href="/laruHP/booking/schedule" className="text-sky-700 underline">空いている時間から選んでもらう予約（担当者・設備つき）は、こちら</Link>
      </p>
      {saveError && (
        <div role="alert" className="fixed bottom-4 right-4 z-[200] max-w-sm rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700 shadow-lg">
          {saveError}
          <button onClick={() => setSaveError('')} className="ml-3 underline opacity-70">閉じる</button>
        </div>
      )}
      {/* Realtime new booking toast — aria-live for screen readers */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {newBooking ? `${newBooking.name}さんから予約が届きました` : ''}
      </div>
      {newBooking && (
        <div className="fixed top-4 right-4 z-50 flex items-center gap-2.5 bg-white border border-sky-200 text-gray-900 text-sm font-medium px-4 py-3 rounded-xl shadow-2xl">
          <span className="w-2 h-2 bg-green-400 rounded-full animate-pulse flex-shrink-0" />
          {newBooking.name}さんから予約が届きました
          <button onClick={() => setNewBooking(null)} aria-label="通知を閉じる" className="ml-2 text-gray-500 hover:text-gray-900 text-base leading-none">×</button>
        </div>
      )}

      <div className="max-w-screen-xl mx-auto px-4 py-6 flex flex-wrap gap-6">
        {/* Main: slot list */}
        <div className="flex-1 min-w-0">
          <div className="flex flex-wrap items-center gap-3 mb-4">
            <h2 className="font-semibold text-gray-900">予約枠一覧</h2>
            <span className="text-gray-500 text-sm">{upcoming.length}件（今後）</span>
            <div className="ml-auto flex gap-2">
              <button onClick={() => setShowAdd(v => !v)}
                className="text-sm px-4 py-2.5 min-h-[44px] bg-sky-700 hover:bg-sky-600 text-white rounded-lg font-bold transition-all flex items-center gap-1.5">
                ＋ 枠を足す
              </button>
              <BulkAddButton onAdd={addBulk} />
            </div>
          </div>

          {showAdd && (
            <div className="bg-white border border-gray-200 rounded-xl p-4 mb-4">
              <div className="text-sm font-semibold mb-3 text-gray-900">新しい予約枠</div>
              <div className="grid grid-cols-2 gap-3 mb-3">
                <div>
                  <label htmlFor="slot-date" className="text-gray-500 text-xs block mb-1">日付</label>
                  <input id="slot-date" type="date" value={newSlot.date} onChange={e => setNewSlot(v => ({ ...v, date: e.target.value }))}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none" />
                </div>
                <div>
                  <label htmlFor="slot-time" className="text-gray-500 text-xs block mb-1">時刻</label>
                  <input id="slot-time" type="time" value={newSlot.time} onChange={e => setNewSlot(v => ({ ...v, time: e.target.value }))}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none" />
                </div>
                <div>
                  <label htmlFor="booking-f1" className="text-gray-500 text-xs block mb-1">所要時間（分）</label>
                  <select id="booking-f1" value={newSlot.duration} onChange={e => setNewSlot(v => ({ ...v, duration: Number(e.target.value) }))}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none">
                    {[30, 45, 60, 90, 120].map(d => <option key={d} value={d}>{d}分</option>)}
                  </select>
                </div>
                <div>
                  <label htmlFor="booking-f2" className="text-gray-500 text-xs block mb-1">ラベル</label>
                  <input id="booking-f2" type="text" value={newSlot.label} onChange={e => setNewSlot(v => ({ ...v, label: e.target.value }))}
                    className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none" />
                </div>
              </div>
              <div className="flex gap-2">
                <button onClick={addSlot} className="px-4 py-2 bg-sky-700 hover:bg-sky-600 text-white rounded-lg text-sm font-bold transition-all">足す</button>
                <button onClick={() => setShowAdd(false)} className="px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg text-sm transition-all">キャンセル</button>
              </div>
            </div>
          )}

          {/* Upcoming slots */}
          <div className="space-y-2 mb-6">
            {upcoming.length === 0 && (
              <div className="text-center py-12 border border-dashed border-gray-200 rounded-xl flex flex-col items-center gap-3">
                <svg width="36" height="36" viewBox="0 0 24 24" fill="none" stroke="#475569" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="4" width="18" height="18" rx="2"/><line x1="16" y1="2" x2="16" y2="6"/><line x1="8" y1="2" x2="8" y2="6"/><line x1="3" y1="10" x2="21" y2="10"/></svg>
                <div>
                  <p className="text-gray-500 text-sm font-semibold">予約枠がありません</p>
                  <p className="text-gray-500 text-xs mt-1">上の「枠を足す」から作れます</p>
                </div>
              </div>
            )}
            {upcoming.map(slot => {
              const taken = takenSlotIds.has(slot.id);
              const booking = bookings.find(b => b.extra_fields?.slot_id === slot.id);
              return (
                <div key={slot.id} className={`flex items-center gap-3 p-4 rounded-xl border transition-all
                  ${taken ? 'bg-sky-50 border-sky-200' : slot.available ? 'bg-gray-50 border-gray-200' : 'bg-gray-50 border-gray-200 opacity-50'}`}>
                  <div className="w-3 h-3 rounded-full flex-shrink-0 border border-gray-300" style={{ background: taken ? '#3b82f6' : slot.available ? '#22c55e' : '#6b7280' }} title={taken ? '予約済み' : slot.available ? '空き' : '締切'} />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-semibold text-gray-900 text-sm">{formatDt(slot.datetime)}</span>
                      {formatDtLocal(slot.datetime) && (
                        <span className="inline-flex items-center gap-1 text-sky-700 text-[11px] bg-sky-50 border border-sky-200 px-1.5 py-0.5 rounded-full font-semibold"><Globe2 size={11} aria-hidden="true" />{formatDtLocal(slot.datetime)}</span>
                      )}
                      <span className="text-gray-500 text-xs">{slot.duration}分</span>
                      <span className="text-gray-500 text-xs">{slot.label}</span>
                    </div>
                    {taken && booking && (
                      <button onClick={() => setDetailBooking(booking)} className="text-sky-700 text-xs hover:underline mt-0.5">
                        {booking.name} が予約済み →
                      </button>
                    )}
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    {!taken && (
                      <button onClick={() => toggleSlot(slot.id)}
                        className={`text-xs px-2.5 py-1 rounded-lg border font-semibold transition-all flex items-center gap-1 ${slot.available ? 'border-red-200 text-red-600 bg-red-50 hover:bg-red-50' : 'border-green-200 text-emerald-600 bg-emerald-50 hover:bg-green-50'}`}>
                        {slot.available ? '受けない' : '受ける'}
                      </button>
                    )}
                    {!taken && (
                      <button onClick={() => deleteSlot(slot.id)} aria-label={`${slot.datetime} の枠を削除`} className="text-red-500 hover:text-red-600 min-h-[44px] min-w-[44px] flex items-center justify-center transition-all">✕</button>
                    )}
                    {taken && <span className="text-xs text-sky-700 font-bold bg-sky-100 px-2.5 py-1 rounded-lg border border-sky-200">予約済</span>}
                  </div>
                </div>
              );
            })}
          </div>

          {/* Past slots */}
          {past.length > 0 && (
            <details className="group">
              <summary className="cursor-pointer text-gray-500 text-sm mb-2 hover:text-gray-700">
                過去の枠 ({past.length}件)
              </summary>
              <div className="space-y-1 mt-2">
                {past.slice(-10).map(slot => {
                  const taken = takenSlotIds.has(slot.id);
                  const booking = bookings.find(b => b.extra_fields?.slot_id === slot.id);
                  return (
                    <div key={slot.id} className="flex items-center gap-3 p-3 rounded-xl border border-gray-200 bg-white/[0.06] opacity-80">
                      <div className="w-3 h-3 rounded-full flex-shrink-0 border border-gray-300" style={{ background: taken ? '#3b82f6' : '#374151' }} title={taken ? '予約済み' : '空き'} />
                      <span className="text-gray-500 text-sm">{formatDt(slot.datetime)}</span>
                      <span className="text-gray-500 text-xs">{slot.duration}分</span>
                      {taken && booking && <span className="text-sky-700 text-xs">{booking.name}</span>}
                    </div>
                  );
                })}
              </div>
            </details>
          )}
        </div>

        {/* Sidebar: settings + bookings */}
        <div className="w-full sm:w-72 flex-shrink-0 space-y-4">
          {/* Settings */}
          <div className="bg-white border border-gray-200 rounded-xl p-4">
            <div className="font-semibold text-sm mb-3 text-gray-900">設定</div>
            <div className="space-y-3">
              <div>
                <label htmlFor="booking-f3" className="text-gray-500 text-xs block mb-1">予約と予約のあいだに空ける時間</label>
                <select id="booking-f3" value={config.bufferMinutes}
                  onChange={e => { const c = { ...config, bufferMinutes: Number(e.target.value) }; setConfig(c); save(c); }}
                  className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none">
                  {[0, 10, 15, 30, 60].map(m => <option key={m} value={m}>{m}分</option>)}
                </select>
              </div>
              <div>
                <label htmlFor="booking-f4" className="text-gray-500 text-xs block mb-1">何日先まで受けるか</label>
                <select id="booking-f4" value={config.maxAdvanceDays}
                  onChange={e => { const c = { ...config, maxAdvanceDays: Number(e.target.value) }; setConfig(c); save(c); }}
                  className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none">
                  {[7, 14, 30, 60, 90].map(d => <option key={d} value={d}>{d}日</option>)}
                </select>
              </div>
              {/* 店舗ごとの入金先を持つ、新しい予約へ移ってもらう */}
              <div className="pt-3 border-t border-gray-200">
                <div className="text-gray-900 text-sm font-semibold">担当者・席・先払い</div>
                <p className="text-gray-500 text-[11px] mt-1.5 leading-relaxed">お支払いを先にもらう・担当者や席を選んでもらう予約は、新しい予約管理で決めます。</p>
                <Link href={`/laruHP/booking/schedule${siteId ? `?siteId=${encodeURIComponent(siteId)}` : ''}`}
                  className="mt-3 inline-flex min-h-10 items-center rounded-lg border border-sky-300 bg-sky-50 px-3 text-xs font-semibold text-sky-700 hover:bg-sky-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-sky-300">
                  新しい予約管理を開く
                </Link>
                <p className="text-gray-500 text-[11px] mt-2 leading-relaxed">※ サイトで予約を受けるには、制作スタジオで「予約」の節を置いて、公開してください。</p>
              </div>
            </div>
          </div>

          {/* Recent bookings */}
          <div className="bg-white border border-gray-200 rounded-xl p-4">
            <div className="font-semibold text-sm mb-3 text-gray-900">予約リスト</div>
            {bookings.length === 0 ? (
              <div className="text-gray-500 text-xs text-center py-4">まだ予約はありません</div>
            ) : (
              <div className="space-y-2">
                {bookings.slice(0, 10).map(b => {
                  const slotId = b.extra_fields?.slot_id;
                  const slot = config.slots.find(s => s.id === slotId);
                  return (
                    <button key={b.id} onClick={() => setDetailBooking(b)}
                      className="w-full text-left p-3 rounded-xl bg-gray-50 hover:bg-gray-100 border border-gray-100 transition-all">
                      <div className="font-semibold text-gray-900 text-sm truncate">{b.name}</div>
                      {slot && <div className="text-sky-700 text-xs">{formatDt(slot.datetime)}</div>}
                      <div className="text-gray-500 text-xs">{b.email}</div>
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Booking detail modal */}
      {detailBooking && (
        <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setDetailBooking(null)}>
          <div className="bg-white border border-gray-200 rounded-2xl p-6 w-full max-w-md shadow-2xl max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between mb-4">
              <h2 className="font-bold text-gray-900">{detailBooking.name}</h2>
              <button onClick={() => setDetailBooking(null)} aria-label="予約詳細を閉じる" className="text-gray-500 hover:text-gray-900 text-xl">×</button>
            </div>
            <div className="space-y-2 text-sm mb-4">
              <div className="flex gap-2"><span className="text-gray-500 w-20">メール</span><a href={`mailto:${detailBooking.email}`} className="text-sky-700 hover:underline">{detailBooking.email}</a></div>
              {detailBooking.phone && <div className="flex gap-2"><span className="text-gray-500 w-20">電話</span><span>{detailBooking.phone}</span></div>}
              {detailBooking.extra_fields?.slot_id && (() => {
                const slot = config.slots.find(s => s.id === detailBooking.extra_fields?.slot_id);
                return slot ? <div className="flex gap-2"><span className="text-gray-500 w-20">予約枠</span><span className="text-sky-700">{formatDt(slot.datetime)} ({slot.duration}分)</span></div> : null;
              })()}
              {detailBooking.extra_fields?.message && <div className="flex gap-2"><span className="text-gray-500 w-20">メッセージ</span><span className="text-gray-600 flex-1">{detailBooking.extra_fields.message}</span></div>}
              <div className="flex gap-2"><span className="text-gray-500 w-20">受付日時</span><span className="text-gray-500 text-xs">{new Date(detailBooking.created_at).toLocaleString('ja-JP')}</span></div>
            </div>
            <a href={`mailto:${detailBooking.email}?subject=ご予約確定のお知らせ`}
              className="w-full block text-center bg-sky-700 hover:bg-sky-600 text-white font-bold py-2.5 rounded-xl text-sm transition-all">
              メールで返信する →
            </a>
          </div>
        </div>
      )}
    </AppShell>
  );
}

function BulkAddButton({ onAdd }: { onAdd: (s: string, e: string, t: string[], d: number, l: string, ex: boolean) => void }) {
  const [open, setOpen] = useState(false);
  const [form, setForm] = useState({
    startDate: '', endDate: '', times: '09:00,10:00,11:00,14:00,15:00,16:00',
    duration: 60, label: '相談・カウンセリング', excludeWeekends: true,
  });

  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [open]);

  const handleAdd = () => {
    if (!form.startDate || !form.endDate) return;
    onAdd(form.startDate, form.endDate, form.times.split(',').map(t => t.trim()).filter(Boolean), form.duration, form.label, form.excludeWeekends);
    setOpen(false);
  };

  if (!open) return (
    <button onClick={() => setOpen(true)} className="text-sm px-4 py-2 bg-gray-100 hover:bg-gray-200 rounded-lg transition-all">まとめて足す</button>
  );

  return (
    <div className="fixed inset-0 bg-black/40 z-50 flex items-center justify-center p-4" onClick={() => setOpen(false)}>
      <div className="bg-white border border-gray-200 rounded-2xl p-6 w-full max-w-md shadow-2xl" onClick={e => e.stopPropagation()}>
        <h3 className="font-bold text-gray-900 mb-4">まとめて足す</h3>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="booking-f5" className="text-gray-500 text-xs block mb-1">開始日</label>
              <input id="booking-f5" type="date" value={form.startDate} onChange={e => setForm(f => ({ ...f, startDate: e.target.value }))}
                className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none" />
            </div>
            <div>
              <label htmlFor="booking-f6" className="text-gray-500 text-xs block mb-1">終了日</label>
              <input id="booking-f6" type="date" value={form.endDate} onChange={e => setForm(f => ({ ...f, endDate: e.target.value }))}
                className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none" />
            </div>
          </div>
          <div>
            <label className="text-gray-500 text-xs block mb-1.5">時刻を選択</label>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {['09:00','10:00','11:00','12:00','13:00','14:00','15:00','16:00','17:00','18:00','19:00','20:00'].map(t => {
                const selected = form.times.split(',').map(x => x.trim()).includes(t);
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => {
                      const current = form.times.split(',').map(x => x.trim()).filter(Boolean);
                      const next = selected ? current.filter(x => x !== t) : [...current, t].sort();
                      setForm(f => ({ ...f, times: next.join(',') }));
                    }}
                    className={`text-xs px-2 py-1 rounded-lg border transition-all ${selected ? 'bg-sky-700 text-white border-sky-500' : 'bg-gray-100 text-gray-600 border-gray-200 hover:border-gray-400'}`}
                  >{t}</button>
                );
              })}
            </div>
            <p className="text-[11px] text-gray-500">選択中: {form.times.split(',').filter(Boolean).length}件</p>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="booking-f7" className="text-gray-500 text-xs block mb-1">所要時間</label>
              <select id="booking-f7" value={form.duration} onChange={e => setForm(f => ({ ...f, duration: Number(e.target.value) }))}
                className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none">
                {[30, 45, 60, 90, 120].map(d => <option key={d} value={d}>{d}分</option>)}
              </select>
            </div>
            <div>
              <label htmlFor="booking-f8" className="text-gray-500 text-xs block mb-1">ラベル</label>
              <input id="booking-f8" type="text" value={form.label} onChange={e => setForm(f => ({ ...f, label: e.target.value }))}
                className="w-full bg-gray-100 border border-gray-300 rounded-lg px-3 py-2 text-gray-900 text-sm outline-none" />
            </div>
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input type="checkbox" checked={form.excludeWeekends} onChange={e => setForm(f => ({ ...f, excludeWeekends: e.target.checked }))}
              className="w-4 h-4 rounded accent-sky-600" />
            <span className="text-gray-500 text-sm">土日を除く</span>
          </label>
        </div>
        <div className="flex gap-2 mt-4">
          <button onClick={handleAdd} className="flex-1 bg-sky-700 hover:bg-sky-600 text-white font-bold py-2.5 rounded-xl text-sm transition-all">まとめて足す</button>
          <button onClick={() => setOpen(false)} className="flex-1 bg-gray-100 hover:bg-gray-200 text-gray-900 py-2.5 rounded-xl text-sm transition-all">キャンセル</button>
        </div>
      </div>
    </div>
  );
}
