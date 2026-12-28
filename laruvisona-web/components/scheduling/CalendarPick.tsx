"use client";
/**
 * 予約管理：担当者の予定表（Google・Outlook）を選ぶ。2026-12-28（larubot の「Web の返事 20」）
 * 会社の人の一覧は /api/hp/calendar-members。決まりと文は lib/scheduling/calendar-choice.ts（アプリと同じ）
 */
import { useEffect, useState } from "react";
import { MEETING_WEB } from "@/lib/meetings";
import type { Person } from "@/lib/scheduling/config";
import { CALENDAR_WORDS, memberChoices, memberNote, memberValue, type CalendarMembers } from "@/lib/scheduling/calendar-choice";
import s from "./scheduling.module.css";

/** 会社の人の一覧（受付の設定を開いたときに、はじめて読む）。読めなければ down */
export function useCalendarMembers(want: boolean): CalendarMembers | null {
  const [members, setMembers] = useState<CalendarMembers | null>(null);
  useEffect(() => {
    if (!want || members) return;
    let alive = true;
    void (async () => {
      let r: CalendarMembers = { state: "down", items: [] };
      try { const res = await fetch("/api/hp/calendar-members", { cache: "no-store" }); if (res.ok) r = await res.json() as CalendarMembers; } catch { /* 読めない：いま選んである人だけを出す */ }
      if (alive) setMembers(r);
    })();
    return () => { alive = false; };
  }, [want, members]);
  return members;
}

export default function CalendarPick({ person, others, members, onChange }: { person: Person; others: Person[]; members: CalendarMembers | null; onChange: (next: { member?: number; memberName?: string }) => void }) {
  const choices = memberChoices(members, person), note = members ? memberNote(members, person) : null;
  // まだ誰も使っていない会社・LARU アカウントでない形には、出さない
  if (choices.length < 2) return null;
  const used = (value: string) => others.some((x) => x.id !== person.id && x.member && String(x.member) === value);
  return (
    <>
      <label className={s.field}>
        {CALENDAR_WORDS.label}
        <select
          data-calendar-pick
          value={person.member ? String(person.member) : ""}
          onChange={(e) => { const next = memberValue(members, person, e.target.value); if (next) onChange(next); }}
        >
          {choices.map((o) => <option key={o.value} value={o.value} disabled={used(o.value)}>{o.label}{used(o.value) ? "：ほかの担当者につないでいます" : ""}</option>)}
        </select>
      </label>
      <p className={s.small}>{CALENDAR_WORDS.hint}</p>
      {note && (
        <p className={s.notice} role="status">
          {note.text}{" "}
          <a href={MEETING_WEB} target="_blank" rel="noopener noreferrer">{CALENDAR_WORDS.open} ↗</a>
        </p>
      )}
    </>
  );
}
