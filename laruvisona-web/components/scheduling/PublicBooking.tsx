"use client";
import { useEffect, useRef, useState } from "react";
import { CalendarDays, Check } from "lucide-react";
import {
  dateLabel,
  jstDay,
  tokenPattern,
  uuidPattern,
  type Service,
} from "@/lib/scheduling/config";
import type { OpenDay } from "@/lib/scheduling/open-day";
import { bookedPrice, menuPrice, partyPrice } from "@/lib/scheduling/seats";
import WeekPick from "./WeekPick";
import { weekOf } from "./week-days";
import s from "./scheduling.module.css";
type Config = {
  version: number;
  services: Service[];
  staff: { id: string; name: string }[];
  advanceDays: number;
  cancelHours: number;
  /** 期限を過ぎた取り消しの決まり（お店が決めた文） */
  cancelNote?: string;
  paymentMode?: "onsite" | "prepay";
};
export type Appointment = {
  /** どこから入ったか（お店の画面だけ。AI の電話・チャットのとき） */
  via?: string;
  /** 予約のときに伺ったこと（お店の画面だけ） */
  answers?: { label: string; value: string }[];
  id: string;
  /** 人数（人数を聞くメニューだけ） */
  party?: number | null;
  service_id: string;
  service_name: string;
  staff_id: string;
  staff_name: string;
  resource_name: string | null;
  starts_at: string;
  ends_at: string;
  price: number;
  name: string;
  email: string;
  phone: string;
  status: string;
  revision: number;
  payment_status?: "onsite" | "pending" | "paid" | "refund_pending" | "refunded" | "review";
  hold_until?: string | null;
};
type Result = {
  notified?: boolean;
  config?: Config;
  /** 1 週間の空き */
  days?: OpenDay[];
  /** 空きの無い週に付く、次に空いている日（無ければ null） */
  nextDay?: string | null;
  appointment?: Appointment;
  url?: string | null;
  error?: string;
};
/** はじめに出す人数：席で受けるお店は 2 名・ほかは 1 名（人数を聞かないメニューも 1） */
const firstParty = (x?: Service) => (x?.party && x.seat?.by === "resource" ? Math.min(2, x.party) : 1);
const dayText = (day: string) =>
  new Date(day + "T00:00:00+09:00").toLocaleDateString("ja-JP", {
    timeZone: "Asia/Tokyo",
    month: "long",
    day: "numeric",
    weekday: "short",
  });
async function request(url: string, options?: RequestInit): Promise<Result> {
  const r = await fetch(url, { ...options, cache: "no-store" });
  const d = await r.json();
  if (!r.ok) {
    const e = new Error(d.error || "通信できませんでした") as Error & {
      definite?: boolean;
    };
    e.definite =
      r.status === 400 ||
      r.status === 404 ||
      r.status === 409 ||
      r.status === 429;
    throw e;
  }
  return d;
}
/** いまのページの URL（# から後は除く）。訳したサイトから来ていれば、その言葉（?lang=）を残す */
const here = () => {
  const lang = new URLSearchParams(location.search).get("lang");
  return location.pathname + (lang ? `?lang=${encodeURIComponent(lang)}` : "");
};
/** 押す前の確かめ。ページの中で聞く（アプリの中のブラウザでは、端末の確かめの小窓が出ないことがある） */
function Ask({ label, question, className, disabled, onYes }: { label: string; question: string; className: string; disabled: boolean; onYes: () => void }) {
  const [open, setOpen] = useState(false);
  if (!open) return <button type="button" className={className} disabled={disabled} onClick={() => setOpen(true)}>{label}</button>;
  return (
    <div role="group" aria-label={question} className={s.notice} style={{ margin: 0, flexBasis: "100%" }}>
      <p style={{ margin: "0 0 12px" }}>{question}</p>
      <div className={s.row}>
        <button type="button" className={`${s.secondary} ${s.danger}`} disabled={disabled} onClick={() => { setOpen(false); onYes(); }}>{label}</button>
        <button type="button" className={s.secondary} onClick={() => setOpen(false)}>やめる</button>
      </div>
    </div>
  );
}
export default function PublicBooking({ siteId }: { siteId: string }) {
  const [config, setConfig] = useState<Config | null>(null),
    [error, setError] = useState(""),
    [loading, setLoading] = useState(true),
    [busy, setBusy] = useState(false);
  const [serviceId, setServiceId] = useState(""),
    [staffId, setStaffId] = useState(""),
    /** 人数（人数を聞くメニューだけ） */
    [party, setParty] = useState(1),
    /** 予約のときに聞くことの答え */
    [told, setTold] = useState<Record<string, string>>({}),
    [week, setWeek] = useState(jstDay()),
    [day, setDay] = useState(""),
    [nextDay, setNextDay] = useState<string | null>(null),
    [table, setTable] = useState<OpenDay[]>([]),
    [again, setAgain] = useState(0),
    [selected, setSelected] = useState("");
  const [uncertain, setUncertain] = useState(false),
    [notifyFailed, setNotifyFailed] = useState(false);
  /** 空きを読めなかったわけ（予約そのもののわけは error。押したボタンのすぐ上に出す） */
  const [slotError, setSlotError] = useState("");
  const pickBox = useRef<HTMLElement>(null);
  const [slotLoading, setSlotLoading] = useState(false),
    [form, setForm] = useState({ name: "", email: "", phone: "" }),
    [appointment, setAppointment] = useState<Appointment | null>(null),
    [changing, setChanging] = useState(false),
    [manage, setManage] = useState<{ id: string; token: string } | null>(null),
    [copied, setCopied] = useState(false);
  const intent = useRef<{
      fingerprint: string;
      clientKey: string;
      token: string;
    } | null>(null),
    sent = useRef(false),
    sequence = useRef(0);
  const base = "/api/hp/scheduling",
    storageKey = "laruhp-booking-pending:" + siteId;
  const pending = useRef(false);
  // 日付を自分で選んだか。選ぶ前は、いちばん早く空いている日から見せる（今日に空きが無いと、空きの無い日から始まっていた）
  const picked = useRef(false);
  /** 空いている週まで、自動で進めてよいか（開いたとき・メニューや担当者を替えたとき。自分で週を動かしているときは、動かさない） */
  const auto = useRef(true);
  useEffect(() => {
    let active = true;
    const hash = new URLSearchParams(location.hash.slice(1));
    const id = hash.get("booking") || "",
      token = hash.get("key") || "";
    const boot = async () => {
      try {
        let saved = null;
        try {
          saved = JSON.parse(sessionStorage.getItem(storageKey) || "null");
        } catch {}
        if (
          !id &&
          saved &&
          tokenPattern.test(saved.token) &&
          uuidPattern.test(saved.clientKey)
        ) {
          // Recover a response lost in transit before allowing another reservation.
          intent.current = saved;
          pending.current = true;
          setUncertain(true);
          const restored = await request(base, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              siteId,
              action: "recover",
              clientKey: saved.clientKey,
              token: saved.token,
            }),
          });
          if (restored.appointment) {
            const key = { id: restored.appointment.id, token: saved.token };
            if (active) {
              setAppointment(restored.appointment);
              setManage(key);
              history.replaceState(
                null,
                "",
                here() +
                  "#" +
                  new URLSearchParams({ booking: key.id, key: key.token }),
              );
              setUncertain(false);
              pending.current = false;
            }
            if (restored.appointment.status !== "pending_payment") sessionStorage.removeItem(storageKey);
          } else {
            const f = JSON.parse(saved.fingerprint);
            if (active) {
              setForm({ name: f.name, email: f.email, phone: f.phone });
              setServiceId(f.serviceId);
              setStaffId(f.staffId);
              setParty(f.party ?? 1);
              setTold(f.answers ?? {});
              setSelected(f.startsAt);
              picked.current = true;
              setDay(jstDay(new Date(f.startsAt)));
              setWeek(weekOf(jstDay(new Date(f.startsAt))));
            }
          }
        }

        if (uuidPattern.test(id) && tokenPattern.test(token)) {
          const d = await request(base, {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              Authorization: "Bearer " + token,
            },
            body: JSON.stringify({ siteId, id, action: "lookup" }),
          });
          if (active) {
            setAppointment(d.appointment!);
            setManage({ id, token });
            setServiceId(d.appointment!.service_id);
          }
        }
        const d = await request(base + "?siteId=" + siteId);
        if (active) {
          setConfig(d.config!);
          if (!id && !pending.current) {
            setServiceId(d.config!.services[0]?.id || "");
            setParty(firstParty(d.config!.services[0]));
          }
        }
      } catch (e) {
        if (active) setError((e as Error).message);
      } finally {
        if (active) setLoading(false);
      }
    };
    void boot();
    return () => {
      active = false;
    };
  }, [siteId, storageKey]);
  // もう開いているページで、メールの確認リンクを開いたとき（# から後だけが変わり、読み直されない）も、その予約を出す
  useEffect(() => {
    const again = () => { if (location.hash.includes("booking=")) location.reload(); };
    addEventListener("hashchange", again);
    return () => removeEventListener("hashchange", again);
  }, []);
  useEffect(() => {
    if (!config || !serviceId || uncertain || (appointment && !changing))
      return;
    let active = true;
    const seq = ++sequence.current;
    setSelected("");
    setNextDay(null);
    setSlotLoading(true);
    setSlotError("");
    let moving = false;
    const q = new URLSearchParams({ siteId, from: week, days: "7", serviceId, staffId });
    if (config.services.find((x) => x.id === serviceId)?.party) q.set("party", String(party));
    if (manage) q.set("appointmentId", manage.id);
    request(base + "?" + q, {
      headers: manage ? { Authorization: "Bearer " + manage.token } : undefined,
    })
      .then((d) => {
        if (!active || seq !== sequence.current) return;
        const list = d.days || [], open = list.filter((x) => x.slots.length);
        if (!open.length && d.nextDay && auto.current && !picked.current) {
          moving = true;
          setWeek(weekOf(d.nextDay));
          return;
        }
        const stay = picked.current;
        setTable(list);
        setNextDay(open.length ? null : d.nextDay || null);
        setDay((now) => (stay && list.some((x) => x.day === now) ? now : open[0]?.day || ""));
      })
      .catch((e) => {
        if (active && seq === sequence.current) setSlotError(e.message);
      })
      .finally(() => {
        if (active && !moving) setSlotLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    siteId,
    config,
    serviceId,
    staffId,
    party,
    week,
    again,
    appointment,
    changing,
    manage,
    uncertain,
  ]);
  const service = config?.services.find((x) => x.id === serviceId);
  const people = config?.staff.filter((x) => service?.staffIds.includes(x.id)) || [];
  const slots = table.find((x) => x.day === day)?.slots || [];
  /** これから入れる（変える）予約の料金。日時だけを変えるときは、いまの予約の料金のまま */
  const price = appointment && party === (appointment.party ?? 1) ? appointment.price : (service?.price ?? 0);
  const priceLine = appointment && party === (appointment.party ?? 1) ? bookedPrice(appointment, config?.services ?? []) : service ? partyPrice(service, service.party ? party : null) : '';
  /** もう終わった予約（取り消した・支払いの期限が切れた）。返金の確かめが残っている間は、まだ終わっていない */
  const over = !!appointment && ["canceled", "expired"].includes(appointment.status) && !["refund_pending", "review"].includes(appointment.payment_status || "");
  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (sent.current || !selected) return;
    sent.current = true;
    setBusy(true);
    setError("");
    try {
      let data: Result;
      if (changing && manage && appointment) {
        data = await request(base, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: "Bearer " + manage.token,
          },
          body: JSON.stringify({
            siteId,
            id: manage.id,
            action: "reschedule",
            revision: appointment.revision,
            startsAt: selected,
            staffId,
            ...(service?.party ? { party } : {}),
          }),
        });
      } else {
        const input =
            uncertain && intent.current
              ? JSON.parse(intent.current.fingerprint)
              : {
                  ...form,
                  serviceId,
                  staffId,
                  startsAt: selected,
                  configVersion: config!.version,
                  ...(service?.party ? { party } : {}),
                  ...(service?.ask ? { answers: told } : {}),
                },
          fingerprint = JSON.stringify(input);
        if (!intent.current || intent.current.fingerprint !== fingerprint)
          intent.current = {
            fingerprint,
            clientKey: crypto.randomUUID(),
            token: Array.from(crypto.getRandomValues(new Uint8Array(32)), (x) =>
              x.toString(16).padStart(2, "0"),
            ).join(""),
          };
        try {
          sessionStorage.setItem(storageKey, JSON.stringify(intent.current));
        } catch {
          throw Object.assign(
            new Error(
              "予約結果を保護するため、ブラウザのサイトデータ保存を許可してからお試しください",
            ),
            { definite: true },
          );
        }
        pending.current = true;
        data = await request(base, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            siteId,
            action: "reserve",
            ...input,
            clientKey: intent.current.clientKey,
            token: intent.current.token,
          }),
        });
        const key = { id: data.appointment!.id, token: intent.current.token };
        setManage(key);
        history.replaceState(
          null,
          "",
          here() +
            "#" +
            new URLSearchParams({ booking: key.id, key: key.token }),
        );
      }
      if (data.appointment?.status === "pending_payment" && intent.current) {
        const paid = await request(base, {
          method: "POST",
          headers: { "Content-Type": "application/json", Authorization: "Bearer " + intent.current.token },
          body: JSON.stringify({ siteId, id: data.appointment.id, action: "checkout" }),
        });
        if (paid.url) { location.assign(paid.url); return; }
      }
      sessionStorage.removeItem(storageKey);
      pending.current = false;
      setAppointment(data.appointment!);
      setChanging(false);
      setUncertain(false);
      setNotifyFailed(data.notified === false);
      window.scrollTo({ top: 0, behavior: "instant" });
    } catch (e) {
      const known = (e as Error & { definite?: boolean }).definite;
      setUncertain(!known);
      if (known) {
        sessionStorage.removeItem(storageKey);
        pending.current = false;
        // 埋まった時間が、選べるまま残らないように、空きを読み直す
        setAgain((n) => n + 1);
      }
      setError(
        known
          ? (e as Error).message
          : "予約結果を確認できません。入力を変えずに、同じ内容で再確認してください。二重には作成しません。",
      );
    } finally {
      sent.current = false;
      setBusy(false);
    }
  }
  async function cancel() {
    if (
      !manage ||
      !appointment ||
      busy
    )
      return;
    setBusy(true);
    setError("");
    try {
      const d = await request(base, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer " + manage.token,
        },
        body: JSON.stringify({
          siteId,
          id: manage.id,
          action: "cancel",
          revision: appointment.revision,
        }),
      });
      setAppointment(d.appointment!);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <main className={`${s.shell} ${s.public}`}>
      <div className={s.container}>
        <header className={s.header}>
          <div>
            <h1 className={s.title}>ご予約</h1>
            {(!appointment || changing) && <p className={s.intro}>
              メニューと空き時間を選んで、ご予約いただけます。
            </p>}
          </div>
        </header>
        {/* 予約の画面では、わけを、押したボタンのすぐ上に出す（スマホで、上に出ても気づけなかった） */}
        {error && (loading || !config || (appointment && !changing)) && (
          <div role="alert" className={`${s.notice} ${s.error}`}>
            {error}
          </div>
        )}
        {loading ? (
          <div className={s.loading}>空き状況を確認しています…</div>
        ) : appointment && !changing ? (
          <section className={`${s.card} ${s.success}`}>
            <Check size={32} />
            <h2>
              {appointment.payment_status === "review"
                ? "決済状況をお店で確認しています"
                : appointment.status === "pending_payment"
                ? "お支払いを完了してください"
                : appointment.status === "expired"
                  ? "支払い期限が切れました"
                : appointment.status === "canceled"
                ? "キャンセルしました"
                : "ご予約が確定しています"}
            </h2>
            <p>{dateLabel(appointment.starts_at)}</p>
            <p>
              {appointment.service_name}
              {appointment.party ? <> ／ <span>{`${appointment.party} 名`}</span></> : null}
              {appointment.staff_name ? <> ／ {appointment.staff_name}</> : null}
            </p>
            <p>{appointment.name} 様</p>
            {/* 取り消した予約は、支払いか返金があったときだけ、お金のことを書く */}
            {!(over && !["paid", "refunded"].includes(appointment.payment_status || "")) && <p className={s.small}>
              料金 {bookedPrice(appointment, config?.services ?? [])}
              {appointment.price > 0 && "・"}
              {!(appointment.price > 0) ? "" : appointment.payment_status === "paid" ? "お支払い済みです。" : appointment.payment_status === "refund_pending" ? "返金を確認しています。予約枠は確認完了まで保持します。" : appointment.payment_status === "refunded" ? "返金が完了しました。" : appointment.payment_status === "review" ? "返金状況をお店で確認しています。" : appointment.status === "pending_payment" ? "お支払い完了後に予約が確定します。" : "お支払いはご来店時です。"}
            </p>}
            {appointment.status === "pending_payment" && appointment.payment_status !== "review" && manage && <div className={s.section}>
              <button className={`${s.button} ${s.wide}`} disabled={busy} onClick={async()=>{
                setBusy(true);setError("");
                try { const d=await request(base,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+manage.token},body:JSON.stringify({siteId,id:manage.id,action:"checkout"})}); if(d.url)location.assign(d.url); else { const r=await request(base,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+manage.token},body:JSON.stringify({siteId,id:manage.id,action:"payment-refresh"})}); setAppointment(r.appointment!); } } catch(e){setError((e as Error).message)} finally{setBusy(false)}
              }}>カードで支払う</button>
              <div style={{marginTop:12}}><Ask label="支払い待ちを取り消す" question="支払い待ちを取り消して、この時間を空き枠に戻しますか？" className={`${s.secondary} ${s.wide}`} disabled={busy} onYes={async()=>{
                setBusy(true);try{const d=await request(base,{method:"POST",headers:{"Content-Type":"application/json",Authorization:"Bearer "+manage.token},body:JSON.stringify({siteId,id:manage.id,action:"payment-cancel"})});setAppointment(d.appointment!);sessionStorage.removeItem(storageKey)}catch(e){setError((e as Error).message)}finally{setBusy(false)}
              }}/></div>
              <p className={s.small}>支払い画面を閉じた場合も、ここから同じ決済を再開できます。二重には作成しません。</p>
            </div>}
            {notifyFailed && (
              <p role="status" className={s.notice}>
                予約は確定しましたが、確認メールの送信は確認できていません。この確認リンクを必ず保存してください。
              </p>
            )}
            {over ? (
              <button className={s.button} style={{ marginTop: 20 }} onClick={() => location.assign(here())}>
                別の日時で予約する
              </button>
            ) : (<>
            <div className={s.notice}>
              {/* 電話・チャットの AI で入れた予約など、メールを伺っていない方には、メールのことを書かない（larubot の「Web の返事 22」の 5 章） */}
              {appointment.email
                ? "予約の確認・日時の変更・キャンセルは、このページと、お送りするメールのリンクからできます。リンクを知っている方は予約を変更できるため、他の方へ共有しないでください。"
                : "予約の確認・日時の変更・キャンセルは、このページからできます。リンクを知っている方は予約を変更できるため、他の方へ共有しないでください。"}
            </div>
            <button
              className={s.secondary}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(location.href);
                  setCopied(true);
                } catch {
                  setError(
                    "ブラウザの共有機能で、このページのURLを保存してください",
                  );
                }
              }}
            >
              {copied ? "コピーしました" : "確認リンクをコピー"}
            </button>
            {appointment.status === "confirmed" && !["refund_pending", "review"].includes(appointment.payment_status || "") && (
              <div className={`${s.row} ${s.section}`}>
                <button
                  className={s.button}
                  disabled={busy || !config}
                  onClick={() => {
                    setServiceId(appointment.service_id);
                    setStaffId(appointment.staff_id);
                    setParty(appointment.party ?? 1);
                    picked.current = true;
                    setDay(jstDay(new Date(appointment.starts_at)));
                    setWeek(weekOf(jstDay(new Date(appointment.starts_at))));
                    setChanging(true);
                  }}
                >
                  {config?.services.find((x) => x.id === appointment.service_id)?.party ? "日時・人数を変更する" : "日時を変更する"}
                </button>
                <Ask
                  label="キャンセルする"
                  question="この予約をキャンセルしますか？"
                  className={`${s.secondary} ${s.danger}`}
                  disabled={busy}
                  onYes={cancel}
                />
              </div>
            )}
            <p className={s.small}>
              オンライン変更・キャンセルは開始{config?.cancelHours ?? 24}
              時間前まで。期限後はお店へ直接ご連絡ください。
              {config?.cancelNote && <><br />{config.cancelNote}</>}
            </p>
            </>)}
          </section>
        ) : config ? (
          <form onSubmit={submit} className={s.grid}>
            <div>
              <section className={s.card}>
                <h2>1. メニューを選ぶ</h2>
                <div className={s.services}>
                  {config.services
                    .filter(
                      (x) => !changing || x.id === appointment?.service_id,
                    )
                    .map((x) => (
                      <button
                        type="button"
                        key={x.id}
                        className={s.choice}
                        disabled={busy || uncertain}
                        aria-pressed={serviceId === x.id}
                        onClick={() => {
                          auto.current = true;
                          setError("");
                          setServiceId(x.id);
                          setStaffId("");
                          if (x.id !== serviceId) { setParty(firstParty(x)); setTold({}); }
                        }}
                      >
                        <span>
                          <strong>{x.name}</strong>
                          <small>{x.duration}分</small>
                        </span>
                        <span>{menuPrice(x)}</span>
                      </button>
                    ))}
                </div>
              </section>
              <section className={s.card} ref={pickBox}>
                {/* 見出しは、まるごと 1 つの文にしておく（訳したページで、言葉の表から引けるように） */}
                <h2>{service?.party ? (people.length > 1 ? "2. 人数・担当者と日時" : "2. 人数と日時") : people.length > 1 ? "2. 担当者と日時" : "2. 日時"}</h2>
                {!!service?.party && <label className={s.field}>
                  人数
                  <select
                    value={party}
                    disabled={busy || uncertain}
                    onChange={(e) => { auto.current = true; setError(""); setParty(Number(e.target.value)); }}
                  >
                    {Array.from({ length: Math.max(service.party, party) }, (_, i) => i + 1).map((n) => <option key={n} value={n}>{`${n} 名`}</option>)}
                  </select>
                </label>}
                {/* 一人でしているお店では、選ぶ人がいないので出さない */}
                {people.length > 1 && <label className={s.field}>
                  担当者
                  <select
                    value={staffId}
                    disabled={busy || uncertain}
                    onChange={(e) => { auto.current = true; setError(""); setStaffId(e.target.value); }}
                  >
                    <option value="">指名なし（空いている担当者）</option>
                    {people.map((x) => (
                        <option key={x.id} value={x.id}>
                          {x.name}
                        </option>
                      ))}
                  </select>
                </label>}
                <WeekPick
                  days={table}
                  day={day}
                  selected={selected}
                  lastDay={jstDay(new Date(Date.now() + config.advanceDays * 86400000))}
                  busy={busy || uncertain}
                  loading={slotLoading}
                  onDay={(d) => { picked.current = true; setSelected(""); setError(""); setDay(d); }}
                  onWeek={(first, d) => { auto.current = false; picked.current = !!d; if (d) { setSelected(""); setDay(d); } setWeek(first); }}
                  onTime={(t) => { setError(""); setSelected(t); }}
                />
                {slotError && <div role="alert" className={`${s.notice} ${s.error}`}>
                  {slotError}
                  <button type="button" className={s.again} onClick={() => setAgain((n) => n + 1)}>もう一度読む</button>
                </div>}
                <div aria-live="polite">
                  {slotLoading && !table.length ? (
                    <p className={s.empty}>空き時間を確認しています…</p>
                  ) : !slotLoading && table.length > 0 && !slots.length ? (
                    <div className={s.empty}>
                      <p>
                        {table.some((x) => x.slots.length) ? "この日の空き枠はありません。" : "この週の空き枠はありません。"}
                        {!nextDay && !table.some((x) => x.slots.length) && (
                          <>
                            <br />
                            {service?.party && party > 1 ? "別の日付か人数をお選びください。" : people.length > 1 ? "別の日付・担当者をお選びください。" : "別の日付をお選びください。"}
                          </>
                        )}
                      </p>
                      {nextDay && (
                        <button
                          type="button"
                          className={s.secondary}
                          onClick={() => { picked.current = true; setDay(nextDay); setWeek(weekOf(nextDay)); }}
                        >
                          次に空いている日：{dayText(nextDay)}
                        </button>
                      )}
                    </div>
                  ) : null}
                </div>
              </section>
              {!changing && (
                <section className={s.card}>
                  <h2>3. お客様情報</h2>
                  <label className={s.field}>
                    お名前（必須）
                    <input
                      required
                      autoComplete="name"
                      maxLength={100}
                      disabled={busy || uncertain}
                      value={form.name}
                      onChange={(e) =>
                        setForm({ ...form, name: e.target.value })
                      }
                    />
                  </label>
                  <label className={s.field}>
                    メールアドレス（必須）
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      maxLength={254}
                      disabled={busy || uncertain}
                      value={form.email}
                      onChange={(e) =>
                        setForm({ ...form, email: e.target.value })
                      }
                    />
                  </label>
                  <label className={s.field}>
                    電話番号（任意）
                    <input
                      type="tel"
                      autoComplete="tel"
                      maxLength={40}
                      disabled={busy || uncertain}
                      value={form.phone}
                      onChange={(e) =>
                        setForm({ ...form, phone: e.target.value })
                      }
                    />
                  </label>
                  {service?.ask?.map((q) => (
                    <label className={s.field} key={q.key}>
                      <span>{q.label}<span>{q.required ? "（必須）" : "（任意）"}</span></span>
                      {q.options ? (
                        <select required={q.required} disabled={busy || uncertain} value={told[q.key] ?? ""} onChange={(e) => setTold({ ...told, [q.key]: e.target.value })}>
                          <option value="">選んでください</option>
                          {q.options.map((o) => <option key={o} value={o}>{o}</option>)}
                        </select>
                      ) : (
                        <input required={q.required} maxLength={500} disabled={busy || uncertain} value={told[q.key] ?? ""} onChange={(e) => setTold({ ...told, [q.key]: e.target.value })} />
                      )}
                    </label>
                  ))}
                </section>
              )}
            </div>
            <aside className={`${s.card} ${s.summary}`}>
              <CalendarDays size={22} />
              <h2 style={{ marginTop: 16 }}>ご予約内容</h2>
              <dl>
                <dt>メニュー</dt>
                <dd>{service?.name || "未選択"}</dd>
                {!!service?.party && <><dt>人数</dt><dd>{`${party} 名`}</dd></>}
                <dt>日時</dt>
                <dd>
                  {selected ? dateLabel(selected) : "空き時間を選んでください"}
                </dd>
                <dt>料金</dt>
                <dd>
                  {priceLine}
                  {price > 0 && <><br /><small>{config.paymentMode === "prepay" ? "予約のときに、カードでお支払い" : "来店のときにお支払い"}</small></>}
                </dd>
              </dl>
              <p className={s.small}>
                変更・キャンセルは開始{config.cancelHours}
                時間前まで。
                {config.cancelNote && <><br />{config.cancelNote}</>}
              </p>
              {error && <div role="alert" className={`${s.notice} ${s.error}`}>
                {error}
                {!uncertain && !selected && <button type="button" className={s.again} onClick={() => pickBox.current?.scrollIntoView({ block: "start", behavior: "smooth" })}>時間を選び直す</button>}
              </div>}
              <button
                className={`${s.button} ${s.wide}`}
                disabled={busy || !selected || slotLoading}
              >
                {busy
                  ? "予約を確認しています…"
                  : uncertain
                    ? "同じ内容で予約結果を確認"
                    : changing
                      ? "この日時に変更する"
                      : config.paymentMode === "prepay" && (service?.price||0)>0
                        ? "この時間を確保して支払いへ"
                        : "この内容で予約を確定"}
              </button>
              {changing && (
                <button
                  type="button"
                  className={`${s.secondary} ${s.wide}`}
                  style={{ marginTop: 12 }}
                  disabled={busy}
                  onClick={() => setChanging(false)}
                >
                  変更せず戻る
                </button>
              )}
            </aside>
          </form>
        ) : null}
      </div>
    </main>
  );
}
