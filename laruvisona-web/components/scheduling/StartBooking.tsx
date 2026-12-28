"use client";
import { useState } from "react";
import { BOOKING_INDUSTRIES, type BookingStart } from "@/lib/scheduling/booking-site";
import s from "./scheduling.module.css";
/** ホームページの無い会社が、予約だけ使いはじめるとき：お店の名前と連絡先（予約のページとメールに出る） */
export default function StartBooking({ busy, onStart }: { busy: boolean; onStart: (f: BookingStart) => Promise<void> }) {
  const [f, setF] = useState<BookingStart>({ name: "", industry: "", phone: "", address: "" });
  const put = (k: keyof BookingStart) => (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setF({ ...f, [k]: e.target.value });
  return (
    <form onSubmit={(e) => { e.preventDefault(); void onStart(f); }}>
      <label className={s.field}>お店の名前（お客さまに見えます）<input required maxLength={120} value={f.name} onChange={put("name")} placeholder="例：喫茶 余白" /></label>
      <label className={s.field}>業種<select value={f.industry} onChange={put("industry")}><option value="">選んでください</option>{BOOKING_INDUSTRIES.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></label>
      <label className={s.field}>電話番号（予約のページとメールに出ます）<input type="tel" maxLength={40} value={f.phone} onChange={put("phone")} /></label>
      <label className={s.field}>住所<input maxLength={200} value={f.address} onChange={put("address")} /></label>
      <button className={s.button} disabled={busy}>{busy ? "用意しています…" : "受付の設定へ進む"}</button>
    </form>
  );
}
