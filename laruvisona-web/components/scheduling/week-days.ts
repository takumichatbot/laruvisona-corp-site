/* 予約のページの、週の表の計算（印・週の区切り）。画面は WeekPick.tsx。2026-12-28 */
import { jstDay } from "@/lib/scheduling/config";
import type { OpenDay } from "@/lib/scheduling/open-day";

/** あと何枠で「残りわずか」にするか */
const FEW = 2;
export const markOf = (d: OpenDay): { mark: string; word: string } =>
  d.state === "closed" ? { mark: "休", word: "お休み" }
  : d.state === "out" ? { mark: "−", word: "受付の期間外" }
  : !d.slots.length ? { mark: "×", word: "空きなし" }
  : d.slots.length <= FEW ? { mark: "△", word: "残りわずか" }
  : { mark: "○", word: "空きあり" };
export const noon = (day: string) => new Date(`${day}T12:00:00+09:00`);
export const add = (day: string, n: number) => jstDay(new Date(noon(day).getTime() + n * 86_400_000));
/** 今日から 7 日ずつに分けたとき、その日が入る週のはじめの日 */
export const weekOf = (day: string, today = jstDay()): string => add(today, Math.max(0, Math.floor((noon(day).getTime() - noon(today).getTime()) / 604_800_000)) * 7);
