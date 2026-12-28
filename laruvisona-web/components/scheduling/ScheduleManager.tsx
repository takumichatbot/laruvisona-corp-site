"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import type { DayMeeting } from "@/lib/scheduling/day-meetings";
import { MEETING_WEB } from "@/lib/meetings";
import Link from "next/link";
import { Plus, CalendarDays, Settings2, ArrowLeft } from "lucide-react";
import {
  defaultSchedule,
  defaultWeekly,
  WEEKDAYS,
  clock,
  followHours,
  jstDay,
  dateLabel,
  uuidPattern,
  validDay,
  viaText,
  AFTER_CANCEL,
  type AfterCancel,
  type ScheduleConfig,
  type Weekly,
} from "@/lib/scheduling/config";
import BookingShare from "./BookingShare";
import CalendarPick, { useCalendarMembers } from "./CalendarPick";
import ShopEntry, { type ShopBlock } from "./ShopEntry";
import StartBooking from "./StartBooking";
import TakeFields from "./TakeFields";
import { bookingSite } from "@/lib/scheduling/booking-site";
import { PRESETS, addResource, applyPreset, bookedPrice, presetOf, switchTake, takeBy } from "@/lib/scheduling/seats";
import { bookingPublicUrl } from "@/lib/scheduling/setup";
import { PAYOUT_BOOKING_CLOSED, PAYOUT_BOOKING_READY, PAYOUT_CONNECT, PAYOUT_RESUME, payoutText } from "@/lib/payout-words";
import type { Appointment } from "./PublicBooking";
import s from "./scheduling.module.css";
type Site = {
  id: string;
  name: string;
  slug: string;
  custom_domain?: string;
  published?: boolean;
  /** ホームページは公開せずに、予約のページだけを出している */
  bookingOnly?: boolean;
};
type Event = {
  id: string;
  revision: number;
  appointment_id: string;
  action: string;
  created_at: string;
  notified: boolean;
};
async function api(url: string, init?: RequestInit) {
  const r = await fetch(url, { ...init, cache: "no-store" });
  const d = await r.json();
  if (!r.ok) throw Error(d.error || "読み込みに失敗しました");
  return d;
}
function HoursEditor({
  value,
  onChange,
}: {
  value: Weekly;
  onChange: (w: Weekly) => void;
}) {
  const put = (day: number, items: Weekly[number]) =>
    onChange(value.map((x, i) => (i === day ? items : x)));
  return (
    <div>
      {value.map((items, day) => (
        <div className={s.hours} key={day}>
          <strong>{WEEKDAYS[day]}</strong>
          <div className={s.intervals}>
            {items.map((range, i) => (
              <div key={i} className={s.interval}>
                <input
                  aria-label={`${WEEKDAYS[day]}曜 ${i + 1} 開始`}
                  type="time"
                  value={clock(range.start)}
                  onChange={(e) => {
                    const [h, m] = e.target.value.split(":").map(Number);
                    put(
                      day,
                      items.map((x, j) =>
                        i === j ? { ...x, start: h * 60 + m } : x,
                      ),
                    );
                  }}
                />
                <span>〜</span>
                <input
                  aria-label={`${WEEKDAYS[day]}曜 ${i + 1} 終了`}
                  type="time"
                  value={clock(range.end % 1440)}
                  onChange={(e) => {
                    const [h, m] = e.target.value.split(":").map(Number);
                    put(
                      day,
                      items.map((x, j) =>
                        i === j ? { ...x, end: h * 60 + m || 1440 } : x,
                      ),
                    );
                  }}
                />
                <button
                  type="button"
                  className={s.secondary}
                  onClick={() =>
                    put(
                      day,
                      items.filter((_, j) => j !== i),
                    )
                  }
                >
                  削除
                </button>
              </div>
            ))}
            <button
              type="button"
              className={s.secondary}
              disabled={items.length >= 4}
              onClick={() =>
                put(day, [
                  ...items,
                  {
                    start: items.length
                      ? Math.min(items[items.length - 1].end + 60, 1380)
                      : 540,
                    end: items.length
                      ? Math.min(items[items.length - 1].end + 180, 1440)
                      : 1080,
                  },
                ])
              }
            >
              {items.length ? "時間帯を追加" : "お休み → 時間を入れる"}
            </button>
            {/* 同じ時間の曜日を、1 つずつ入れなくてよいように：この曜日の時間を、ほかの開いている曜日にも入れる */}
            {items.length > 0 && value.some((x, i) => i !== day && x.length && JSON.stringify(x) !== JSON.stringify(items)) && (
              <button
                type="button"
                className={s.secondary}
                onClick={() => onChange(value.map((x) => (x.length ? items.map((h) => ({ ...h })) : x)))}
              >
                {WEEKDAYS[day]}曜の時間を、ほかの営業日にも入れる
              </button>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
function DaysOff({
  days,
  onChange,
}: {
  days: string[];
  onChange: (days: string[]) => void;
}) {
  const [day, setDay] = useState("");
  return (
    <div>
      <label className={s.field}>
        お休みの日（年末年始・臨時の休みなど、日を決めて休むとき）
        <div className={s.row}>
          <input
            type="date"
            value={day}
            onChange={(e) => setDay(e.target.value)}
          />
          <button
            type="button"
            className={s.secondary}
            disabled={!day}
            onClick={() => {
              onChange([...new Set([...days, day])].sort());
              setDay("");
            }}
          >
            追加
          </button>
        </div>
      </label>
      <div className={s.chips}>
        {days.map((x) => (
          <button
            type="button"
            className={s.secondary}
            key={x}
            onClick={() => onChange(days.filter((d) => d !== x))}
          >
            {x} を解除
          </button>
        ))}
      </div>
    </div>
  );
}
const hhmm = (iso: string) => new Date(iso).toLocaleTimeString("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" });
/** solo：ホームページの無い会社に、「予約だけ使う」の入口を出す（app/laruHP/booking/schedule/page.tsx） */
export default function ScheduleManager({ solo = false }: { solo?: boolean }) {
  const [sites, setSites] = useState<Site[]>([]),
    [siteId, setSiteId] = useState(""),
    [config, setConfig] = useState<ScheduleConfig>(defaultSchedule),
    [version, setVersion] = useState(0),
    [day, setDay] = useState(jstDay()),
    [appointments, setAppointments] = useState<Appointment[]>([]),
    [blocks, setBlocks] = useState<ShopBlock[]>([]),
    /** LARUbot の「日程調整」で入った打ち合わせ（この日の分。読むだけ） */
    [meetings, setMeetings] = useState<DayMeeting[]>([]),
    [events, setEvents] = useState<Event[]>([]);
  const [guided, setGuided] = useState(false);
  const [guideStep, setGuideStep] = useState(0);
  const [accessFailed, setAccessFailed] = useState(false);
  const [payments, setPayments] = useState<{available:boolean;connected:boolean;ready:boolean}|null>(null);
  const [tab, setTab] = useState<"agenda" | "settings" | "share">("agenda"),
    [loaded, setLoaded] = useState(false),
    [busy, setBusy] = useState(false),
    [dirty, setDirty] = useState(false),
    [error, setError] = useState(""),
    [message, setMessage] = useState(""),
    [migration, setMigration] = useState(false),
    [hoursFromSite, setHoursFromSite] = useState(false),
    /** 人数・席の数・聞くこと（DB の用意ができていれば、出す） */
    [seats, setSeats] = useState(false),
    /** 前の「固定枠カレンダー」を使っているサイトか（入口を出すのは、そのときだけ） */
    [old, setOld] = useState(false),
    /** 予約のほかに、何も作っていないサイト（lib/scheduling/booking-site.ts の onlyBooking） */
    [soloSite, setSoloSite] = useState(false);
  const steps = ["営業時間", "担当者", seats ? "席・部屋・設備" : "部屋・設備", "メニュー", "受付ルール"];
  /** 順番の設定で、飛ばしてよい手順：担当者を決めないお店の「担当者」・定員で受けるお店の「席・部屋・設備」 */
  const kind = presetOf(config), skips = (i: number) => seats && ((i === 1 && kind !== "staff" && !config.staff.length) || (i === 2 && kind === "class" && !config.resources.length));
  const stepBy = (from: number, by: 1 | -1) => { let i = from + by; while (i > 0 && i < 4 && skips(i)) i += by; return i; };
  // 担当者の予定表（Google・Outlook）を選ぶための、会社の人の一覧
  const members = useCalendarMembers(tab === "settings");
  const [edit, setEdit] = useState<Appointment | null>(null),
    [editDay, setEditDay] = useState(jstDay()),
    [editStaff, setEditStaff] = useState(""),
    [editStart, setEditStart] = useState(""),
    /** 変えたあとの人数（人数を聞くメニューだけ。0 は聞かない） */
    [editParty, setEditParty] = useState(0),
    [editSlots, setEditSlots] = useState<{ startsAt: string }[]>([]);
  // 知らせのメール・LARUbot の画面から 1 件を開いたとき（?id=…）：その予約に印を付けて、見える所まで動かす
  const [focus, setFocus] = useState("");
  const focusRef = useCallback((el: HTMLElement | null) => { el?.scrollIntoView({ block: "center" }); }, []);
  const started = useRef(false),
    generation = useRef(0),
    current = useRef(siteId),
    dayRef = useRef(day),
    slotSequence = useRef(0);
  current.current = siteId;
  dayRef.current = day;
  const load = useCallback(
    async (id: string, date: string, includeConfig: boolean) => {
      const gen = ++generation.current;
      setError("");
      setAccessFailed(false);
      if (includeConfig) setLoaded(false);
      try {
        const d = await api(`/api/sites/${id}/schedule?day=${date}${includeConfig ? "&old=1" : ""}`);
        if (gen !== generation.current || current.current !== id) return;
        if (includeConfig) {
          setSites(prev => prev.map(x => x.id === id ? { ...x, bookingOnly: false, ...d.site } : x));
          setConfig(d.config);
          setVersion(d.version);
          setHoursFromSite(d.hoursFromSite === true);
          setSeats(d.seats === true);
          setOld(d.old === true);
          setSoloSite(d.solo === true);
          setDirty(false);
        }
        setAppointments(d.appointments || []);
        setBlocks(d.blocks || []);
        setMeetings(d.meetings || []);
        setEvents(d.events || []);
        setMigration(false);
      } catch (e) {
        if (gen === generation.current) {
          setError((e as Error).message);
          setAccessFailed(true);
          setMigration((e as Error).message.includes("準備中"));
        }
      } finally {
        if (gen === generation.current) setLoaded(true);
      }
    },
    [],
  );
  useEffect(() => {
    let active = true;
    api("/api/sites")
      .then((d) => {
        if (!active) return;
        setSites(d.sites || []);
        const requested = new URL(window.location.href).searchParams.get("siteId");
        // 知らせのメール・通知から開いたとき：その予約の日を出す
        const date = new URL(window.location.href).searchParams.get("date");
        if (validDay(date)) { setDay(date); dayRef.current = date; }
        const one = new URL(window.location.href).searchParams.get("id");
        if (one && uuidPattern.test(one)) setFocus(one);
        if (requested && !d.sites?.some((x: Site) => x.id === requested)) {
          setError("指定したサイトは見つかりません。サイト一覧から開き直してください。");
          setAccessFailed(true); setLoaded(true); return;
        }
        if (d.sites?.length) setSiteId(requested || d.sites[0].id);
        else setLoaded(true);
      })
      .catch((e) => {
        if (active) {
          setError(e.message);
          setAccessFailed(true);
          setLoaded(true);
        }
      });
    return () => {
      active = false;
    };
  }, []);
  useEffect(() => {
    if (siteId) {
      setLoaded(false);
      slotSequence.current++;
      setEdit(null);
      // 「予約だけ使う」で始めたときは、順番の設定から
      setGuided(started.current); setGuideStep(0);
      started.current = false;
      void load(siteId, dayRef.current, true);
    }
  }, [siteId, load]); // day changes reload only the agenda, preserving unsaved settings
  useEffect(() => {
    if (!siteId) return;
    let active = true;
    // LARU アカウントの形：Stripe の登録の画面から戻ったとき（?connect=returned）は、控えを使わずに読み直す
    const returned = new URL(window.location.href).searchParams.get("connect") === "returned";
    api(`/api/sites/${siteId}/schedule/payments${returned ? "?fresh=1" : ""}`).then(x => { if(active)setPayments(x); }).catch(() => { if(active)setPayments(null); });
    if (returned) {
      const url = new URL(window.location.href); url.searchParams.delete("connect"); window.history.replaceState(null,"",url);
    }
    const result = new URL(window.location.href).searchParams.get("paymentConnect");
    if (result) {
      setMessage(result === "connected" ? "売上を受け取る準備ができました。" : result === "requirements" ? `Stripe での登録が、まだ終わっていません。「${PAYOUT_RESUME}」から進めてください。` : "Stripe の口座をつなげませんでした。もう一度お試しください。");
      const url = new URL(window.location.href); url.searchParams.delete("paymentConnect"); window.history.replaceState(null,"",url);
    }
    return () => { active=false; };
  }, [siteId]);
  async function connectStripe() {
    setBusy(true);setError("");
    try { const d=await api(`/api/sites/${siteId}/schedule/payments`,{method:"POST"}); if(d.url)location.assign(d.url); else throw Error("接続先を開けませんでした"); }
    catch(e){setError((e as Error).message)} finally{setBusy(false)}
  }
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);
  const patch = (x: Partial<ScheduleConfig>) => {
    setConfig((c) => ({ ...c, ...x }));
    setDirty(true);
    setMessage("");
  };
  async function save() {
    setBusy(true);
    setError("");
    try {
      const d = await api(`/api/sites/${siteId}/schedule`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config, version }),
      });
      setConfig(d.config);
      setVersion(d.version);
      setDirty(false);
      setMessage("予約設定を保存しました");
      if (guided) setTab("share");
    } catch (e) {
      setError((e as Error).message);
      setGuided(false);
    } finally {
      setBusy(false);
    }
  }
  async function cancel(a: Appointment) {
    if (!confirm(`${a.name}様の予約をキャンセルしますか？`)) return;
    setBusy(true);
    try {
      await api(`/api/sites/${siteId}/schedule`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: a.id,
          revision: a.revision,
          action: "cancel",
        }),
      });
      await load(siteId, day, false);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function choices(a: Appointment, date: string, staff: string, party = 0) {
    const seq = ++slotSequence.current;
    setEditSlots([]);
    setEditStart("");
    try {
      const d = await api(
        `/api/sites/${siteId}/schedule/slots?day=${date}&serviceId=${a.service_id}&staffId=${staff}&appointmentId=${a.id}${party ? `&party=${party}` : ""}`,
      );
      if (seq === slotSequence.current) setEditSlots(d.slots || []);
    } catch (e) {
      setError((e as Error).message);
    }
  }
  /** その予約のメニューが、人数を聞くなら、何名まで（聞かないなら 0） */
  const partyMax = (a: Appointment) => config.services.find((x) => x.id === a.service_id)?.party ?? 0;
  async function changeParty() {
    if (!edit || !editParty) return;
    setBusy(true);
    setError("");
    try {
      await api(`/api/sites/${siteId}/schedule`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: edit.id, revision: edit.revision, action: "party", party: editParty }),
      });
      setEdit(null);
      await load(siteId, day, false);
      setMessage(`${edit.name} 様の人数を、${editParty} 名に変えました`);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  async function move() {
    if (!edit || !editStart) return;
    setBusy(true);
    try {
      await api(`/api/sites/${siteId}/schedule`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: edit.id,
          revision: edit.revision,
          action: "reschedule",
          startsAt: editStart,
          staffId: editStaff,
          ...(editParty ? { party: editParty } : {}),
        }),
      });
      setEdit(null);
      await load(siteId, day, false);
      setMessage("予約日時を変更しました");
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const site = sites.find((x) => x.id === siteId),
    bookingUrl = site
      ? bookingPublicUrl(site)
      : "";
  return (
    <main className={s.shell}>
      <fieldset
        disabled={busy}
        style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
      >
        <div className={s.container}>
          <header className={s.header}>
            <div>
              <p className={s.eyebrow}>LARU HP / お店の予約</p>
              <h1 className={s.title}>一日の流れを、ひと目で。</h1>
              <p className={s.intro}>
                担当者と席の空きに合わせて、お客さまの予約を受け付けます。
              </p>
            </div>
            <Link href="/laruHP/dashboard">
              <ArrowLeft size={14} /> ダッシュボード
            </Link>
          </header>
          {(!loaded || sites.length > 0) && <div className={s.row}>
            <label className={s.field}>
              管理するサイト
              <select
                value={siteId}
                disabled={busy}
                onChange={(e) => {
                  if (!dirty || confirm("未保存の設定を破棄して切り替えますか？")) {
                    const next = e.target.value;
                    setSiteId(next);
                    const url = new URL(window.location.href);
                    url.searchParams.set("siteId", next);
                    window.history.replaceState(null, "", url);
                  }
                }}
              >
                {sites.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name}
                  </option>
                ))}
              </select>
            </label>
            {bookingUrl && (site?.published || site?.bookingOnly) && loaded && !accessFailed && (
              <a
                href={bookingUrl}
                target="_blank"
                rel="noreferrer"
                className={s.secondary}
              >
                予約ページを見る
              </a>
            )}
          </div>}
          {(!loaded || sites.length > 0) && <nav className={s.tabs} aria-label="予約管理">
            <button
              className={s.tab}
              aria-pressed={tab === "agenda"}
              onClick={() => setTab("agenda")}
            >
              <CalendarDays size={16} /> 予約一覧
            </button>
            <button
              className={s.tab}
              aria-pressed={tab === "settings"}
              onClick={() => setTab("settings")}
            >
              <Settings2 size={16} /> 受付の設定{dirty ? "・未保存" : ""}
            </button>
            <button className={s.tab} aria-pressed={tab === "share"} onClick={() => setTab("share")}>設置・共有</button>
            {old && <Link href="/laruHP/booking" className={s.tab}>
              以前の固定枠
            </Link>}
          </nav>}
          {error && (
            <div role="alert" className={`${s.notice} ${s.error}`}>
              {error}
              <br />
              <button
                className={s.secondary}
                onClick={() => {
                  if (
                    !dirty ||
                    confirm("未保存の設定を破棄して読み直しますか？")
                  )
                    void load(siteId, day, true);
                }}
              >
                読み直す
              </button>
            </div>
          )}
          {message && (
            <p role="status" className={s.notice}>
              {message}
            </p>
          )}
          {loaded && site && !accessFailed && !migration && tab !== "share" && !(guided && tab === "settings") && (
            <section className={s.setupIntro}>
              <div><strong>{version === 0 ? "予約受付を準備しましょう" : "設定からサイトへの設置まで"}</strong><p>{seats ? "営業時間・担当者・席・メニュー・受付のルールを、順番に決めます。使わない所は、飛ばして大丈夫です。" : "営業時間・担当者・設備・メニュー・受付ルールを順番に整えます。設備を使わないお店は登録不要です。"}</p></div>
              <button className={s.button} onClick={() => {setTab("settings");setGuided(true);setGuideStep(0);}}>順番に設定する</button>
            </section>
          )}
          {!loaded ? (
            <div className={s.loading}>予約を読み込んでいます…</div>
          ) : accessFailed && !migration ? (
            <p className={s.notice}>設定を取得できていないため編集はできません。読み直すか、管理するサイトを選び直してください。</p>
          ) : !sites.length && !solo ? (
            <section className={s.card}>
              <h2>まずサイトを作成してください</h2>
              <Link href="/laruHP/studio" className={s.button}>
                制作画面へ
              </Link>
            </section>
          ) : !sites.length ? (
            <div className={s.grid}>
              <section className={s.card}>
                <h2>予約だけ使う</h2>
                <p className={s.small}>ホームページが無くても使えます。お店の名前を入れると、受付の設定へ進みます。</p>
                <StartBooking busy={busy} onStart={async (f) => {
                  setBusy(true);
                  setError("");
                  try {
                    const d = await api("/api/sites", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(bookingSite(f)) });
                    started.current = true;
                    setSites([d.site]);
                    setSiteId(d.site.id);
                    setTab("settings");
                  } catch (e) {
                    setError((e as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }} />
              </section>
              <section className={s.card}>
                <h2>ホームページも作る</h2>
                <p className={s.small}>ホームページを作って、その中に予約の欄を置きます。</p>
                <Link href="/laruHP/studio" className={s.secondary}>
                  制作画面へ
                </Link>
              </section>
            </div>
          ) : migration ? (
            <section className={s.card}>
              <h2>オンライン予約は、いま準備中です</h2>
              <p>
                これまでの予約は、<Link href="/laruHP/booking">以前の固定枠の画面</Link>で確認できます。
              </p>
            </section>
          ) : tab === "share" && site ? (
            <BookingShare key={siteId} siteId={siteId} url={bookingUrl} published={!!site.published} only={!!site.bookingOnly} canOpen={seats} solo={soloSite}
              onPage={async (open) => {
                try {
                  await api(`/api/sites/${siteId}/schedule/page`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ open }) });
                  setSites((prev) => prev.map((x) => (x.id === siteId ? { ...x, bookingOnly: open } : x)));
                  return null;
                } catch (e) { return (e as Error).message; }
              }}
              enabled={config.enabled} version={version} dirty={dirty}
              onSettings={() => {setTab("settings"); setGuided(true); setGuideStep(4);}}
              onRefresh={() => { if (!dirty || confirm("未保存の設定を破棄して読み直しますか？")) void load(siteId, day, true); }}/>
          ) : tab === "agenda" ? (
            <div className={s.grid}>
              <section className={s.card}>
                <div className={s.row}>
                  <h2>予約一覧</h2>
                  <label className={s.field}>
                    日付（日本時間）
                    <input
                      type="date"
                      value={day}
                      onChange={(e) => {
                        if (e.target.value) {
                          setDay(e.target.value);
                          void load(siteId, e.target.value, false);
                        }
                      }}
                    />
                  </label>
                  <button
                    className={s.secondary}
                    disabled={busy}
                    onClick={() => void load(siteId, day, false)}
                  >
                    更新
                  </button>
                </div>
                {!appointments.length ? (
                  <p className={s.empty}>この日の予約はありません。</p>
                ) : (
                  appointments.map((a) => (
                    <article className={`${s.appointment} ${a.id === focus ? s.focus : ""}`} key={a.id} ref={a.id === focus ? focusRef : undefined}>
                      <time>
                        {new Date(a.starts_at).toLocaleTimeString("ja-JP", {
                          timeZone: "Asia/Tokyo",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </time>
                      <div>
                        <strong>{a.name} 様</strong>{" "}
                        <span className={s.status}>
                          {a.status === "canceled" ? "キャンセル" : a.status === "expired" ? "期限切れ" : a.status === "pending_payment" ? "支払い待ち" : "確定"}
                        </span>
                        <p>
                          {a.service_name}{a.party ? `・${a.party} 名` : ""}・{bookedPrice(a, config.services)}
                          {(a.staff_name || a.resource_name) && <br />}
                          {[a.staff_name, a.resource_name].filter(Boolean).join(" ／ ")}
                          {viaText(a.via) && <><br />{viaText(a.via)}が受けました</>}
                        </p>
                        {!!a.answers?.length && <p>{a.answers.map((x, i) => <span key={i}>{i > 0 && <br />}{x.label}：{x.value}</span>)}</p>}
                        {a.payment_status && a.payment_status !== "onsite" && <p>決済：{a.payment_status === "paid" ? "支払い済み" : a.payment_status === "refunded" ? "返金済み" : a.payment_status === "refund_pending" ? "返金処理中" : a.payment_status === "review" ? "Stripeで要確認" : "支払い待ち"}</p>}
                        <p>
                          {a.email && <a href={"mailto:" + a.email}>{a.email}</a>}
                          {a.phone && (
                            <>
                              {a.email ? " ／ " : ""}
                              <a href={"tel:" + a.phone}>{a.phone}</a>
                            </>
                          )}
                        </p>
                        {a.status === "confirmed" && !["refund_pending", "review"].includes(a.payment_status || "") && (
                          <div className={s.row}>
                            <button
                              className={s.secondary}
                              disabled={busy}
                              onClick={() => {
                                setEdit(a);
                                const d = jstDay(new Date(a.starts_at));
                                setEditDay(d);
                                setEditStaff(a.staff_id);
                                setEditParty(partyMax(a) ? a.party ?? 1 : 0);
                                void choices(a, d, a.staff_id, partyMax(a) ? a.party ?? 1 : 0);
                              }}
                            >
                              {partyMax(a) ? "日時・人数の変更" : "日時変更"}
                            </button>
                            <button
                              className={`${s.secondary} ${s.danger}`}
                              disabled={busy}
                              onClick={() => void cancel(a)}
                            >
                              キャンセル
                            </button>
                          </div>
                        )}
                      </div>
                    </article>
                  ))
                )}
                {meetings.length > 0 && (
                  <section aria-label="この日の打ち合わせ" data-meetings>
                    <h3>打ち合わせ</h3>
                    {meetings.map((m) => (
                      <article className={s.appointment} key={m.id}>
                        <time>{hhmm(m.starts_at)}</time>
                        <div>
                          <strong>{m.guest ? `${m.guest} 様` : m.title}</strong>
                          <p>
                            {[m.guest ? m.title : "", `${hhmm(m.starts_at)}〜${hhmm(m.ends_at)}`, m.where].filter(Boolean).join("・")}
                            {m.member && <><br />{m.member}</>}
                            {m.ai && <><br />AI が受けました</>}
                          </p>
                          <p>
                            {m.url && <><a href={m.url} target="_blank" rel="noopener noreferrer">会議を開く</a> ／ </>}
                            <a href={MEETING_WEB} target="_blank" rel="noopener noreferrer">日程調整で見る</a>
                          </p>
                        </div>
                      </article>
                    ))}
                  </section>
                )}
                {version > 0 && (
                  <ShopEntry
                    key={siteId}
                    day={day}
                    config={config}
                    blocks={blocks}
                    busy={busy}
                    call={async (init, query = "") => {
                      setBusy(true);
                      setError("");
                      setMessage("");
                      try {
                        return await api(`/api/sites/${siteId}/schedule${query}`, init);
                      } catch (e) {
                        setError((e as Error).message);
                        return null;
                      } finally {
                        setBusy(false);
                      }
                    }}
                    onDone={(text) => {
                      setMessage(text);
                      void load(siteId, day, false);
                    }}
                  />
                )}
                {edit && (
                  <section
                    className={`${s.section}`}
                    aria-label="予約日時を変更"
                  >
                    <h3>{edit.name} 様の{partyMax(edit) ? "日時・人数の変更" : "日時変更"}</h3>
                    {partyMax(edit) > 0 && (
                      <div className={s.row}>
                        <label className={s.field}>
                          人数
                          <select value={editParty} onChange={(e) => { const n = Number(e.target.value); setEditParty(n); void choices(edit, editDay, editStaff, n); }}>
                            {Array.from({ length: Math.max(partyMax(edit), edit.party ?? 1) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{n} 名</option>)}
                          </select>
                        </label>
                        <button className={s.secondary} disabled={busy || editParty === (edit.party ?? 1)} onClick={() => void changeParty()}>人数だけを変える</button>
                      </div>
                    )}
                    <label className={s.field}>
                      変更先の日付
                      <input
                        type="date"
                        value={editDay}
                        min={jstDay()}
                        onChange={(e) => {
                          setEditDay(e.target.value);
                          if (e.target.value)
                            void choices(edit, e.target.value, editStaff, editParty);
                        }}
                      />
                    </label>
                    {!config.services.find((x) => x.id === edit.service_id)?.seat && <label className={s.field}>
                      担当者
                      <select
                        value={editStaff}
                        onChange={(e) => {
                          setEditStaff(e.target.value);
                          void choices(edit, editDay, e.target.value, editParty);
                        }}
                      >
                        <option value="">指名なし</option>
                        {config.staff
                          .filter((p) =>
                            config.services
                              .find((x) => x.id === edit.service_id)
                              ?.staffIds.includes(p.id),
                          )
                          .map((x) => (
                            <option value={x.id} key={x.id}>
                              {x.name}
                            </option>
                          ))}
                      </select>
                    </label>}
                    <div className={s.slots}>
                      {editSlots.map((x) => (
                        <button
                          key={x.startsAt}
                          className={s.slot}
                          aria-pressed={editStart === x.startsAt}
                          onClick={() => setEditStart(x.startsAt)}
                        >
                          {new Date(x.startsAt).toLocaleTimeString("ja-JP", {
                            timeZone: "Asia/Tokyo",
                            hour: "2-digit",
                            minute: "2-digit",
                          })}
                        </button>
                      ))}
                    </div>
                    {!editSlots.length && (
                      <p className={s.small}>
                        変更できる空き時間がありません。
                      </p>
                    )}
                    <div className={`${s.row} ${s.section}`}>
                      <button
                        className={s.button}
                        disabled={busy || !editStart}
                        onClick={move}
                      >
                        変更を確定
                      </button>
                      <button
                        className={s.secondary}
                        onClick={() => {
                          slotSequence.current++;
                          setEdit(null);
                        }}
                      >
                        閉じる
                      </button>
                    </div>
                  </section>
                )}
              </section>
              <aside className={s.card}>
                <h2>{config.enabled ? "予約を受け付けています" : "予約の受け付けを止めています"}</h2>
                <p className={s.small}>
                  {config.enabled ? (site?.published || site?.bookingOnly ? "お客さまは、予約のページから予約できます。" : "お客さまが予約できるのは、「設置・共有」で、ページを公開してからです。") : "新しい予約は入りません。もう入っている予約は、ここで見たり、キャンセルしたりできます。"}
                </p>
                <button
                  className={s.secondary}
                  onClick={() => setTab("settings")}
                >
                  受付の設定へ
                </button>
                <h3 className={s.section}>最近の変更</h3>
                {events.slice(0, 10).map((e) => (
                  <p className={s.small} key={e.id}>
                    {dateLabel(e.created_at)}
                    <br />
                    {e.action === "created"
                      ? "予約が入りました"
                      : e.action === "entered"
                        ? "お店で予約を入れました"
                        : e.action === "cancel" || e.action === "refund"
                          ? "キャンセルがありました"
                          : e.action === "party"
                            ? "人数が変わりました"
                            : "日時が変わりました"}
                    {!e.notified && (
                      <>
                        <br />
                        <span>お知らせのメールを、まだ送れていません</span>
                        <button
                          className={s.secondary}
                          onClick={async () => {
                            setBusy(true);
                            try {
                              const d = await api(
                                `/api/sites/${siteId}/schedule`,
                                {
                                  method: "PATCH",
                                  headers: {
                                    "Content-Type": "application/json",
                                  },
                                  body: JSON.stringify({
                                    action: "retry-notification",
                                    id: e.appointment_id,
                                    revision: e.revision,
                                  }),
                                },
                              );
                              setMessage(
                                d.notified
                                  ? "メールを送りました。"
                                  : "メールを送れませんでした。サイトの設定で、届け先のメールアドレスを確かめてください（23 時間より前のお知らせは、送り直せません）。",
                              );
                              await load(siteId, day, false);
                            } catch (err) {
                              setError((err as Error).message);
                            } finally {
                              setBusy(false);
                            }
                          }}
                        >
                          メールを送り直す
                        </button>
                      </>
                    )}
                  </p>
                ))}
              </aside>
            </div>
          ) : (
            <>
            {guided && <nav className={s.setupSteps} aria-label="予約受付の設定手順">
              {steps.map((label, i) => <button key={label} aria-current={guideStep === i ? "step" : undefined} onClick={() => setGuideStep(i)}><span>{i+1}</span>{label}</button>)}
              <button onClick={() => setGuided(false)}>すべて表示</button>
            </nav>}
            <div className={guided ? s.guidedGrid : s.grid}>
              <div hidden={guided && guideStep === 4}>
                {seats && version === 0 && (
                  <section className={s.card} hidden={guided && guideStep !== 0}>
                    <h2>どんな受け方のお店ですか</h2>
                    <p className={s.small}>選ぶと、合う設定が入ります。メニューごとに、あとから変えられます。</p>
                    <div className={s.services}>
                      {PRESETS.map((x) => (
                        <button type="button" key={x.value} className={s.choice} aria-pressed={kind === x.value} onClick={() => { if (kind !== x.value) patch(applyPreset(config, x.value, defaultSchedule())); }}>
                          <span><strong>{x.label}</strong><small>{x.help}</small></span>
                        </button>
                      ))}
                    </div>
                  </section>
                )}
                <section className={s.card} hidden={guided && guideStep !== 0}>
                  <h2>営業時間</h2>
                  <p className={s.small}>
                    予約を受け付ける時間です。昼休みがある日は、時間帯を 2 つに分けます。終わりを 00:00 にすると、夜の 12 時までになります。
                  </p>
                  {hoursFromSite && version === 0 && (
                    <p className={s.notice}>サイトに書いてある営業時間を、入れてあります。合っていれば、そのまま保存してください。</p>
                  )}
                  {/* 同じ時間のままの担当者も、一緒に変える（変えないと、予約は前の時間で締め切られる） */}
                  <HoursEditor
                    value={config.weekly}
                    onChange={(weekly) => patch({ weekly, staff: followHours(config.staff, config.weekly, weekly) })}
                  />
                  <div className={s.section}>
                    <DaysOff
                      days={config.daysOff}
                      onChange={(daysOff) => patch({ daysOff })}
                    />
                  </div>
                </section>
                <section className={s.card} hidden={guided && guideStep !== 1}>
                  <h2>担当者</h2>
                  <p className={s.small}>
                    {seats && kind !== "staff" && !config.staff.length ? "席や定員で受けるお店では、担当者は要りません。指名を受けるメニューがあるときだけ、追加してください。" : "お店の営業時間と、担当者の勤務時間の、両方に入っている時間だけ予約できます。"}
                  </p>
                  {config.staff.map((p, i) => (
                    <div key={p.id} className={i ? s.section : undefined}>
                      <label className={s.field}>
                        名前（お客さまに見えます）
                        <input
                          value={p.name}
                          maxLength={80}
                          onChange={(e) =>
                            patch({
                              staff: config.staff.map((x) =>
                                x.id === p.id
                                  ? { ...x, name: e.target.value }
                                  : x,
                              ),
                            })
                          }
                        />
                      </label>
                      <label className={s.field}>
                        読み（ひらがなかカタカナ。AI の電話が読み上げます）
                        <input
                          value={p.kana ?? ""}
                          maxLength={80}
                          placeholder="例：やまだ"
                          onChange={(e) =>
                            patch({
                              staff: config.staff.map((x) =>
                                x.id === p.id
                                  ? { ...x, kana: e.target.value }
                                  : x,
                              ),
                            })
                          }
                        />
                      </label>
                      <CalendarPick
                        person={p}
                        others={config.staff}
                        members={members}
                        onChange={(next) =>
                          patch({
                            staff: config.staff.map((x) => {
                              if (x.id !== p.id) return x;
                              const rest = { ...x };
                              delete rest.member;
                              delete rest.memberName;
                              return { ...rest, ...next };
                            }),
                          })
                        }
                      />
                      <details>
                        <summary className={s.secondary}>
                          勤務時間・お休み
                        </summary>
                        <HoursEditor
                          value={p.weekly}
                          onChange={(weekly) =>
                            patch({
                              staff: config.staff.map((x) =>
                                x.id === p.id ? { ...x, weekly } : x,
                              ),
                            })
                          }
                        />
                        <DaysOff
                          days={p.daysOff}
                          onChange={(daysOff) =>
                            patch({
                              staff: config.staff.map((x) =>
                                x.id === p.id ? { ...x, daysOff } : x,
                              ),
                            })
                          }
                        />
                      </details>
                      <button
                        className={`${s.secondary} ${s.danger}`}
                        style={{ marginTop: 12 }}
                        onClick={() =>
                          patch({
                            staff: config.staff.filter((x) => x.id !== p.id),
                            services: config.services.map((x) => ({
                              ...x,
                              staffIds: x.staffIds.filter((id) => id !== p.id),
                            })),
                          })
                        }
                      >
                        担当者を削除
                      </button>
                    </div>
                  ))}
                  <button
                    className={s.secondary}
                    style={{ marginTop: 20 }}
                    disabled={config.staff.length >= 30}
                    onClick={() =>
                      patch({
                        staff: [
                          ...config.staff,
                          {
                            id: crypto.randomUUID(),
                            name: "",
                            weekly: defaultWeekly(),
                            daysOff: [],
                          },
                        ],
                      })
                    }
                  >
                    <Plus size={16} /> 担当者を追加
                  </button>
                </section>
                <section className={s.card} hidden={guided && guideStep !== 2}>
                  <h2>{steps[2]}</h2>
                  <p className={s.small}>
                    {seats ? "飲食店の席は、同じ大きさのものを 1 つにまとめて、数を入れます（例：4 名席が 3 つ）。施術ベッドや相談室など、席でないものは、人数を空のままにします。" : "施術ベッドや相談室など、同時に使えないものを1つずつ登録します。"}
                  </p>
                  {config.resources.map((p) => (
                    <div className={seats ? s.seat : s.row} key={p.id}>
                      <label className={s.field}>
                        {seats ? "名前" : "設備名"}
                        <input
                          value={p.name}
                          maxLength={80}
                          onChange={(e) =>
                            patch({
                              resources: config.resources.map((x) =>
                                x.id === p.id
                                  ? { ...x, name: e.target.value }
                                  : x,
                              ),
                            })
                          }
                        />
                      </label>
                      {seats && (["seats", "count"] as const).map((key) => (
                        <label className={s.field} key={key}>
                          {key === "seats" ? "何名まで" : "いくつ"}
                          <input
                            type="number"
                            inputMode="numeric"
                            min={1}
                            max={key === "seats" ? 200 : 50}
                            value={p[key] || (key === "count" ? 1 : "")}
                            onChange={(e) => patch({ resources: config.resources.map((x) => (x.id === p.id ? { ...x, [key]: Number(e.target.value) || undefined } : x)) })}
                          />
                        </label>
                      ))}
                      <button
                        className={`${s.secondary} ${s.danger}`}
                        onClick={() =>
                          patch({
                            resources: config.resources.filter(
                              (x) => x.id !== p.id,
                            ),
                            services: config.services.map((x) => ({
                              ...x,
                              resourceIds: x.resourceIds.filter(
                                (id) => id !== p.id,
                              ),
                            })),
                          })
                        }
                      >
                        削除
                      </button>
                    </div>
                  ))}
                  <button
                    className={s.secondary}
                    disabled={config.resources.length >= 30}
                    onClick={() =>
                      patch(addResource(config, { id: crypto.randomUUID(), name: "" }))
                    }
                  >
                    <Plus size={16} /> {seats ? "席・部屋・設備を追加" : "設備を追加"}
                  </button>
                </section>
                <section className={s.card} hidden={guided && guideStep !== 3}>
                  <h2>メニュー</h2>
                  {config.services.map((p, i) => (
                    <div key={p.id} className={i ? s.section : undefined}>
                      <label className={s.field}>
                        メニュー名
                        <input
                          value={p.name}
                          maxLength={80}
                          onChange={(e) =>
                            patch({
                              services: config.services.map((x) =>
                                x.id === p.id
                                  ? { ...x, name: e.target.value }
                                  : x,
                              ),
                            })
                          }
                        />
                      </label>
                      <label className={s.field}>
                        読み（ひらがなかカタカナ。AI の電話が読み上げます）
                        <input
                          value={p.kana ?? ""}
                          maxLength={80}
                          placeholder="例：カット と カラー"
                          onChange={(e) =>
                            patch({
                              services: config.services.map((x) =>
                                x.id === p.id
                                  ? { ...x, kana: e.target.value }
                                  : x,
                              ),
                            })
                          }
                        />
                      </label>
                      <div className={`${s.row} ${s.even}`}>
                        {(["duration", "buffer", "price"] as const).map(
                          (key) => (
                            <label className={s.field} key={key}>
                              {key === "duration"
                                ? "かかる時間（分）"
                                : key === "buffer"
                                  ? "終わったあとの、片付けと準備（分）"
                                  : "料金（円）"}
                              <input
                                type="number"
                                min={key === "duration" ? 5 : 0}
                                max={
                                  key === "duration"
                                    ? 480
                                    : key === "buffer"
                                      ? 180
                                      : 10000000
                                }
                                value={p[key]}
                                onChange={(e) =>
                                  patch({
                                    services: config.services.map((x) =>
                                      x.id === p.id
                                        ? {
                                            ...x,
                                            [key]: Number(e.target.value),
                                          }
                                        : x,
                                    ),
                                  })
                                }
                              />
                            </label>
                          ),
                        )}
                      </div>
                      <TakeFields
                        service={p}
                        config={config}
                        ready={seats}
                        onChange={(next) => patch({ services: config.services.map((x) => (x.id === p.id ? next : x)) })}
                      />
                      <button
                        className={`${s.secondary} ${s.danger}`}
                        style={{ marginTop: 12 }}
                        onClick={() =>
                          patch({
                            services: config.services.filter(
                              (x) => x.id !== p.id,
                            ),
                          })
                        }
                      >
                        メニューを削除
                      </button>
                    </div>
                  ))}
                  <button
                    className={s.secondary}
                    style={{ marginTop: 20 }}
                    disabled={config.services.length >= 50}
                    onClick={() =>
                      patch({
                        services: [
                          ...config.services,
                          // 受け方は、1 つ目のメニューと同じにしておく
                          switchTake(
                            {
                              id: crypto.randomUUID(),
                              name: "",
                              duration: 60,
                              buffer: kind === "staff" ? 15 : 0,
                              price: 0,
                              staffIds: config.staff.map((x) => x.id),
                              resourceIds: [],
                            },
                            seats && config.services[0] ? takeBy(config.services[0]) : "staff",
                            config,
                          ),
                        ],
                      })
                    }
                  >
                    <Plus size={16} /> メニューを追加
                  </button>
                </section>
              </div>
              <aside className={`${s.card} ${s.summary}`} hidden={guided && guideStep !== 4}>
                <h2>受付ルール</h2>
                <label className={s.check}>
                  <input
                    type="checkbox"
                    checked={config.enabled}
                    onChange={(e) => patch({ enabled: e.target.checked })}
                  />
                  オンライン予約を受け付ける
                </label>
                <div className={s.section}>
                  {/* 事前決済が使えない環境では、この欄ごと消えていた。
                      「予約時にStripeで支払う」が存在しないのか、まだ使えないのかが
                      画面から分からず、案内と食い違って見える。欄は出して状態を書く。 */}
                  <fieldset className={s.card}>
                    <legend><strong>お支払い方法</strong></legend>
                    <label className={s.check}><input type="radio" name="paymentMode" value="onsite" checked={(config.paymentMode||"onsite")==="onsite"} onChange={()=>patch({paymentMode:"onsite"})}/>来店のときに支払う</label>
                    <label className={s.check}><input type="radio" name="paymentMode" value="prepay" checked={config.paymentMode==="prepay"} disabled={!payments?.available || !payments?.ready} onChange={()=>patch({paymentMode:"prepay"})}/>予約のときに、カードで支払う</label>
                    {!payments?.available ? <p className={s.small}>{PAYOUT_BOOKING_CLOSED}</p> : payments.ready ? <p className={s.small}>{PAYOUT_BOOKING_READY}</p> : <div><p className={s.small}>{payoutText(payments.connected ? "pending" : "none")}</p><button type="button" className={s.secondary} disabled={busy} onClick={connectStripe}>{payments.connected ? PAYOUT_RESUME : PAYOUT_CONNECT}</button></div>}
                  </fieldset>
                  <label className={s.field}>
                    選べる時刻の間隔
                    <select
                      value={config.step}
                      onChange={(e) => patch({ step: Number(e.target.value) })}
                    >
                      {[5, 10, 15, 20, 30, 60].map((n) => (
                        <option value={n} key={n}>
                          {n}分ごと
                        </option>
                      ))}
                    </select>
                  </label>
                  {(["leadMinutes", "advanceDays", "cancelHours"] as const).map(
                    (key) => (
                      <label className={s.field} key={key}>
                        {key === "leadMinutes"
                          ? "何分前まで予約できるか"
                          : key === "advanceDays"
                            ? "何日先まで予約できるか"
                            : "お客さまが、何時間前まで変更・キャンセルできるか"}
                        <input
                          type="number"
                          min={key === "advanceDays" ? 1 : 0}
                          max={
                            key === "leadMinutes"
                              ? 10080
                              : key === "advanceDays"
                                ? 180
                                : 168
                          }
                          value={config[key]}
                          onChange={(e) =>
                            patch({ [key]: Number(e.target.value) })
                          }
                        />
                      </label>
                    ),
                  )}
                  <label className={s.field}>
                    その期限を過ぎてから、取り消したいと言われたとき
                    <select
                      value={config.afterCancel ?? "call"}
                      onChange={(e) => patch({ afterCancel: e.target.value as AfterCancel })}
                    >
                      {AFTER_CANCEL.map((x) => (
                        <option value={x.value} key={x.value}>{x.label}</option>
                      ))}
                    </select>
                  </label>
                  <label className={s.field}>
                    お客さまへ伝える文（予約のページとメールに出ます。AI の電話も読み上げます）
                    <textarea
                      rows={2}
                      maxLength={200}
                      value={config.cancelNote ?? ""}
                      placeholder="例：前日のキャンセルは料金の 50%、当日は全額をいただきます。"
                      onChange={(e) => patch({ cancelNote: e.target.value })}
                    />
                  </label>
                </div>
                <p className={s.small}>
                  {config.paymentMode === "prepay" ? "有料のメニューは、支払いが済むと予約が決まります。キャンセルのときは、返金が済んでから、その時間をまた予約できるようになります。" : "予約は、その場で決まります。お支払いは、来店のときです。"}設定を変えても、もう入っている予約は変わりません。これからの予約がある担当者・設備・メニューは、削除できません。
                </p>
                <button
                  className={`${s.button} ${s.wide}`}
                  disabled={busy || (!dirty && version > 0)}
                  onClick={save}
                >
                  {busy ? "保存しています…" : "設定を保存"}
                </button>
                <p className={s.small}>
                  {dirty ? "未保存の変更があります" : "保存した設定を表示中"}
                </p>
                <p className={s.small}>
                  {seats && site && !site.published ? "保存したあと、「設置・共有」で、予約のページを出せます。" : "保存したあと、「設置・共有」で、予約ボタンの置き方と公開の状態を確かめられます。"}
                </p>
                <button className={`${s.secondary} ${s.wide}`} disabled={dirty || !version} onClick={() => setTab("share")}>設置・共有へ進む</button>
                <div className={s.section}>
                  <strong>お客さまへのメール</strong>
                  <p className={s.small}>ご予約の確認と、前の日・2 時間前のお知らせは、何もしなくても届きます。来店の次の日のお礼・口コミのお願い・次のご案内も、自動で送れます。</p>
                  <Link className={s.link} href={`/laruHP/sequences?siteId=${site?.id ?? ""}`}>来店のあとのメールを決める</Link>
                </div>
              </aside>
            </div>
            {guided && <div className={s.setupFooter}>
              <button className={s.secondary} disabled={guideStep === 0} onClick={() => setGuideStep(i => stepBy(i, -1))}>戻る</button>
              <span>{guideStep + 1} / {steps.length}・{steps[guideStep]}<small>最後にまとめて保存します</small></span>
              {guideStep < 4 && <button className={s.button} onClick={() => setGuideStep(i => stepBy(i, 1))}>次へ</button>}
            </div>}
            </>
          )}
        </div>
      </fieldset>
    </main>
  );
}
