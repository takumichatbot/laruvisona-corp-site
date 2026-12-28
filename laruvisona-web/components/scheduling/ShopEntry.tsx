"use client";
import { useState } from "react";
import { jstDay, type ScheduleConfig } from "@/lib/scheduling/config";
import { partyPrice } from "@/lib/scheduling/seats";
import s from "./scheduling.module.css";
export type ShopBlock = { id: string; staff_name: string; starts_at: string; ends_at: string; note: string };
const time = (iso: string) =>
  new Date(iso).toLocaleTimeString("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" });
/** 日付と時刻（日本の時刻）→ ISO。終わりの 00:00 は、その日の夜の 12 時 */
const iso = (day: string, t: string, end = false) => {
  const at = Date.parse(`${day}T${t}:00+09:00`);
  return Number.isFinite(at) ? new Date(at + (end && t === "00:00" ? 86400000 : 0)).toISOString() : "";
};
/**
 * お店の人が入れるもの：電話や店頭で受けた予約と、受け付けない時間（lib/scheduling/shop-booking.ts）。
 * 決まりと断りの文は、サーバーが返すものをそのまま出す。
 */
export default function ShopEntry({ day, config, blocks, busy, call, onDone }: {
  day: string; config: ScheduleConfig; blocks: ShopBlock[]; busy: boolean;
  /** 通信して、終わったら読み直す（失敗は親が画面に出す） */
  call: (init: RequestInit, query?: string) => Promise<Record<string, unknown> | null>;
  onDone: (message: string) => void;
}) {
  const [mode, setMode] = useState<"" | "booking" | "block">("");
  const empty = { time: "", serviceId: "", staffId: "", name: "", phone: "", email: "", start: "", end: "", note: "", party: "1" };
  const [f, setF] = useState(empty);
  /** 予約のときに聞くことの答え（聞いていなければ、空のままでよい） */
  const [told, setTold] = useState<Record<string, string>>({});
  const menu = config.services.find((x) => x.id === f.serviceId);
  const put = (k: keyof typeof empty) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  const open = (m: "booking" | "block") => { setF({ ...empty, serviceId: config.services[0]?.id ?? "" }); setTold({}); setMode(m); };
  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    const body = mode === "booking"
      ? { action: "create", startsAt: iso(day, f.time), serviceId: f.serviceId, staffId: menu?.seat ? "" : f.staffId, name: f.name, phone: f.phone, email: f.email,
        ...(menu?.party ? { party: Number(f.party) || 1 } : {}), ...(menu?.ask ? { answers: told } : {}) }
      : { action: "block", startsAt: iso(day, f.start), endsAt: iso(day, f.end, true), staffId: f.staffId, note: f.note };
    const d = await call({ method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    if (!d) return;
    const mail = mode === "booking" && f.email ? (d.notified === false ? "お客さまへの確認のメールは、送れませんでした。" : "お客さまへ、確認のメールを送りました。") : "";
    onDone(mode === "booking" ? `${f.name} 様の予約を入れました。${d.outside === true ? "営業時間か勤務時間の外の時間です。" : ""}${d.busy === true ? "担当者の予定表に、ほかの予定も入っています。" : ""}${mail}` : `受け付けない時間を入れました。${typeof d.kept === "number" ? `この時間に、もう入っている予約が ${d.kept} 件あります。その予約は、そのまま残ります。` : ""}`);
    setMode("");
  };
  const past = day < jstDay();
  if (!config.services.length) return null;
  const staff = (all: string) => (
    <select value={f.staffId} onChange={put("staffId")}>
      <option value="">{all}</option>
      {config.staff.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
  return (
    <section className={s.section} aria-label="お店で入れる">
      {blocks.length > 0 && <>
        <h3>受け付けない時間</h3>
        {blocks.map((b) => (
          <div className={s.row} key={b.id} style={{ marginBottom: 8 }}>
            <span>{time(b.starts_at)}〜{time(b.ends_at)}　{b.staff_name}{b.note && `・${b.note}`}</span>
            <button type="button" className={s.secondary} disabled={busy} onClick={async () => {
              if (confirm("この時間を、また受け付けますか？") && await call({ method: "DELETE" }, `?block=${b.id}`)) onDone("この時間を、また受け付けます。");
            }}>消す</button>
          </div>
        ))}
      </>}
      {!past && !mode && <div className={s.row}>
        <button type="button" className={s.button} disabled={busy} onClick={() => open("booking")}>予約を入れる（電話・店頭）</button>
        <button type="button" className={s.secondary} disabled={busy} onClick={() => open("block")}>受け付けない時間を入れる</button>
      </div>}
      {mode && <form onSubmit={send}>
        <h3>{mode === "booking" ? "電話や店頭で受けた予約を入れる" : "受け付けない時間を入れる"}</h3>
        {mode === "booking" ? <>
          <div className={s.row}>
            <label className={s.field}>始まりの時刻<input type="time" required value={f.time} onChange={put("time")} /></label>
            <label className={s.field}>メニュー<select value={f.serviceId} onChange={(e) => { setTold({}); setF({ ...f, serviceId: e.target.value, party: "1" }); }}>{config.services.map((x) => <option key={x.id} value={x.id}>{x.name}（{x.duration}分）</option>)}</select></label>
            {menu?.party && <label className={s.field}>人数<select value={f.party} onChange={put("party")}>{Array.from({ length: menu.party }, (_, i) => String(i + 1)).map((n) => <option key={n} value={n}>{n} 名</option>)}</select></label>}
            {!menu?.seat && <label className={s.field}>担当者{staff("おまかせ（空いている人）")}</label>}
          </div>
          {menu?.per && menu.price > 0 && <p className={s.small}>料金：{partyPrice(menu, Number(f.party))}</p>}
          <div className={s.row}>
            <label className={s.field}>お客さまのお名前<input required maxLength={100} value={f.name} onChange={put("name")} /></label>
            <label className={s.field}>電話番号<input type="tel" maxLength={40} value={f.phone} onChange={put("phone")} /></label>
          </div>
          <label className={s.field}>メールアドレス（入れると、確認と前日のお知らせをメールで送ります）<input type="email" maxLength={254} value={f.email} onChange={put("email")} /></label>
          {menu?.ask?.map((q) => (
            <label className={s.field} key={q.key}>
              {q.label}（聞いていなければ、空のまま）
              {q.options ? <select value={told[q.key] ?? ""} onChange={(e) => setTold({ ...told, [q.key]: e.target.value })}><option value="">選んでください</option>{q.options.map((o) => <option key={o} value={o}>{o}</option>)}</select>
                : <input maxLength={500} value={told[q.key] ?? ""} onChange={(e) => setTold({ ...told, [q.key]: e.target.value })} />}
            </label>
          ))}
          <p className={s.small}>営業時間の外の時間にも入れられます。ほかの予約と重なる時間には入りません。</p>
        </> : <>
          <div className={s.row}>
            <label className={s.field}>始まり<input type="time" required value={f.start} onChange={put("start")} /></label>
            <label className={s.field}>終わり<input type="time" required value={f.end} onChange={put("end")} /></label>
            {config.staff.length > 0 && <label className={s.field}>だれの時間{staff(config.services.some((x) => x.seat) ? "お店全体" : "お店全体（担当者の全員）")}</label>}
          </div>
          <label className={s.field}>メモ（お客さまには見えません）<input maxLength={100} placeholder="例：昼休み・仕入れ" value={f.note} onChange={put("note")} /></label>
        </>}
        <div className={s.row}>
          <button className={s.button} disabled={busy}>{mode === "booking" ? "予約を入れる" : "この時間は受け付けない"}</button>
          <button type="button" className={s.secondary} onClick={() => setMode("")}>やめる</button>
        </div>
      </form>}
    </section>
  );
}
