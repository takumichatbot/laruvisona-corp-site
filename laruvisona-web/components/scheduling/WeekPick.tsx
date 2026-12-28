"use client";
/*
  お客さまの予約のページ：1 週間の空きを見て、日と時間を選ぶ。2026-12-28
  前は、日付の欄で 1 日ずつ選んで、空いているかを確かめていた。
  ・○ 空きあり／△ 残りわずか／× 空きなし。お休みと、まだ受けていない日は選べない
  ・曜日と日付は、開いているページの言葉で書く（訳したサイトから来た人。lib/site-words.ts は、日本語の言葉だけを替える）
*/
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { OpenDay } from "@/lib/scheduling/open-day";
import { jstDay } from "@/lib/scheduling/config";
import s from "./scheduling.module.css";

/** あと何枠で「残りわずか」にするか */
const FEW = 2;
export const markOf = (d: OpenDay): { mark: string; word: string } =>
  d.state === "closed" ? { mark: "休", word: "お休み" }
  : d.state === "out" ? { mark: "−", word: "受付の期間外" }
  : !d.slots.length ? { mark: "×", word: "空きなし" }
  : d.slots.length <= FEW ? { mark: "△", word: "残りわずか" }
  : { mark: "○", word: "空きあり" };
const noon = (day: string) => new Date(`${day}T12:00:00+09:00`);
const add = (day: string, n: number) => jstDay(new Date(noon(day).getTime() + n * 86_400_000));
/** 今日から 7 日ずつに分けたとき、その日が入る週のはじめの日 */
export const weekOf = (day: string, today = jstDay()): string => add(today, Math.max(0, Math.floor((noon(day).getTime() - noon(today).getTime()) / 604_800_000)) * 7);
const pageLang = () => new URLSearchParams(location.search).get("lang") || "ja-JP";
const fmt = (o: Intl.DateTimeFormatOptions, lang = pageLang()) => new Intl.DateTimeFormat(lang, { timeZone: "Asia/Tokyo", ...o });
/** 「12月28日〜1月3日」。年をまたいでも、月と日だけで書く（formatRange は、年をまたぐと 2026/12/28 の形になる） */
const rangeText = (a: string, b: string, lang = pageLang()) => { const f = fmt({ month: "long", day: "numeric" }, lang); return [f.format(noon(a)), f.format(noon(b))].join(lang.startsWith("ja") ? "〜" : lang.startsWith("ko") ? " ~ " : " – "); };
const hourOf = (iso: string) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Tokyo", hour: "2-digit", hourCycle: "h23" }).format(new Date(iso)));
const PARTS: Array<[string, (h: number) => boolean]> = [["午前", (h) => h < 12], ["午後", (h) => h >= 12 && h < 17], ["夕方から", (h) => h >= 17]];

export default function WeekPick({ days, day, selected, lastDay, busy, loading, onDay, onWeek, onTime }: {
  days: OpenDay[];
  /** いま見ている日 */
  day: string;
  /** 選んだ時間 */
  selected: string;
  /** 受け付けている、いちばん先の日 */
  lastDay: string;
  busy: boolean;
  loading: boolean;
  onDay: (day: string) => void;
  /** 週を動かす・日付を指定する */
  onWeek: (first: string, day?: string) => void;
  onTime: (startsAt: string) => void;
}) {
  if (!days.length) return null;
  const today = jstDay(), first = days[0].day, last = days[days.length - 1].day, now = days.find((d) => d.day === day);
  const parts = PARTS.map(([name, inside]) => ({ name, list: (now?.slots ?? []).filter((x) => inside(hourOf(x.startsAt))) })).filter((p) => p.list.length);
  return (
    <div className={s.week} aria-busy={loading}>
      <div className={s.weekHead}>
        <button type="button" className={s.turn} aria-label="前の週" disabled={busy || loading || first <= today} onClick={() => onWeek(add(first, -7) < today ? today : add(first, -7))}><ChevronLeft size={20} aria-hidden="true" /></button>
        <strong aria-live="polite">{rangeText(first, last)}</strong>
        <button type="button" className={s.turn} aria-label="次の週" disabled={busy || loading || last >= lastDay} onClick={() => onWeek(add(first, 7))}><ChevronRight size={20} aria-hidden="true" /></button>
      </div>
      <div className={s.days} role="group" aria-label="日付">
        {days.map((d) => {
          const { mark, word } = markOf(d), dow = noon(d.day).getUTCDay();
          return (
            <button type="button" key={d.day} className={s.day} data-dow={dow} data-mark={mark} data-day={d.day} aria-pressed={d.day === day} disabled={busy || loading || !d.slots.length} onClick={() => onDay(d.day)}>
              <span className={s.sr}>{fmt({ month: "long", day: "numeric", weekday: "long" }).format(noon(d.day))}</span>
              <span className={s.sr}>{word}</span>
              <small aria-hidden="true">{fmt({ weekday: "short" }).format(noon(d.day))}</small>
              <b aria-hidden="true">{noon(d.day).getUTCDate()}</b>
              <i aria-hidden="true">{mark}</i>
            </button>
          );
        })}
      </div>
      <div className={s.weekFoot}>
        <p className={s.legend} aria-hidden="true"><span>○ 空きあり</span><span>△ 残りわずか</span><span>× 空きなし</span></p>
        <label className={s.jump}>
          <span>日付を選ぶ</span>
          <input type="date" value={day || first} min={today} max={lastDay} disabled={busy} onChange={(e) => { const v = e.target.value; if (v && v >= today && v <= lastDay) onWeek(weekOf(v), v); }} />
        </label>
      </div>
      {parts.map((p) => (
        <div key={p.name} role="group" aria-label={p.name}>
          {parts.length > 1 && <p className={s.part}>{p.name}</p>}
          <div className={s.slots}>
            {p.list.map((x) => (
              <button type="button" key={x.startsAt} className={s.slot} disabled={busy || loading} aria-pressed={selected === x.startsAt} onClick={() => onTime(x.startsAt)}>
                {new Date(x.startsAt).toLocaleTimeString("ja-JP", { timeZone: "Asia/Tokyo", hour: "2-digit", minute: "2-digit" })}
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
