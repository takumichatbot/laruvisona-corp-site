"use client";
import { Plus } from "lucide-react";
import type { ScheduleConfig, Service } from "@/lib/scheduling/config";
import { ASK_MAX, GROUP_MAX, PARTY_MAX, TAKE_BY, resourceText, switchTake, takeBy, type AskItem } from "@/lib/scheduling/seats";
import s from "./scheduling.module.css";

/** 数の欄。消している途中（空）でも打ち直せるように、0 は空で出す */
function Count({ label, value, max, onChange }: { label: string; value: number; max: number; onChange: (n: number) => void }) {
  return (
    <label className={s.field}>
      {label}
      <input type="number" inputMode="numeric" min={1} max={max} value={value || ""} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  );
}
function Picks({ items, chosen, onChange }: { items: { id: string; name: string; note?: string }[]; chosen: string[]; onChange: (ids: string[]) => void }) {
  return (
    <div className={s.chips}>
      {items.map((x) => (
        <label className={s.check} key={x.id}>
          <input type="checkbox" checked={chosen.includes(x.id)} onChange={(e) => onChange(e.target.checked ? [...chosen, x.id] : chosen.filter((id) => id !== x.id))} />
          {x.name || "未入力"}{x.note ? `（${x.note}）` : ""}
        </label>
      ))}
    </div>
  );
}
/** メニュー 1 つの、受け方（担当者ごと・席の数・組の数・定員）と、人数・予約のときに聞くこと。ready：DB の用意ができているか（まだなら、担当者と設備だけ） */
export default function TakeFields({ service: p, config, ready, onChange }: { service: Service; config: ScheduleConfig; ready: boolean; onChange: (next: Service) => void }) {
  const by = takeBy(p), ask = p.ask ?? [];
  const put = (x: Partial<Service>) => onChange({ ...p, ...x });
  const putAsk = (list: AskItem[]) => put({ ask: list });
  const resources = config.resources.map((r) => ({ id: r.id, name: r.name, note: resourceText(r) }));
  return (
    <>
      {p.price === 0 && (
        <label className={s.check}>
          <input type="checkbox" checked={!!p.later} onChange={(e) => put({ later: e.target.checked ? true : undefined })} />
          <span>「無料」と出さずに、「お代は当日」と出す（飲食店など、当日に決まるお店）</span>
        </label>
      )}
      {ready && (
        <fieldset className={s.take}>
          <legend>予約の受け方</legend>
          {TAKE_BY.map((x) => (
            <label className={s.check} key={x.value}>
              <input type="radio" name={`take-${p.id}`} checked={by === x.value} onChange={() => onChange(switchTake(p, x.value, config))} />
              <span>{x.label}<small>{x.help}</small></span>
            </label>
          ))}
        </fieldset>
      )}
      {by === "staff" && (
        <>
          <p className={s.small}>対応できる担当者（1人以上）</p>
          <Picks items={config.staff} chosen={p.staffIds} onChange={(staffIds) => put({ staffIds })} />
        </>
      )}
      {by === "group" && <Count label="同じ時間に、何組まで" value={p.seat?.max ?? 0} max={GROUP_MAX} onChange={(max) => put({ seat: { by, max } })} />}
      {by === "people" && <Count label="定員（同じ時間に、合わせて何名まで）" value={p.seat?.max ?? 0} max={PARTY_MAX} onChange={(max) => put({ seat: { by, max } })} />}
      {(by === "staff" || by === "resource") && (
        <>
          <p className={s.small}>
            {by === "resource" ? "使う席・部屋（人数に合う、いちばん小さい席から使います）" : "使う部屋・設備（選んだ中から、空いている 1 つを使います。使わないメニューは、選ばなくて大丈夫です）"}
          </p>
          {by === "resource" && !resources.length ? <p className={s.notice}>先に、「席・部屋・設備」で、席を登録してください。</p> : <Picks items={resources} chosen={p.resourceIds} onChange={(resourceIds) => put({ resourceIds })} />}
        </>
      )}
      {ready && (
        <>
          <div className={s.section}>
            <label className={s.check}>
              <input type="checkbox" checked={!!p.party} onChange={(e) => put(e.target.checked ? { party: by === "people" ? Math.max(2, Math.min(4, p.seat?.max || 4)) : 4 } : { party: undefined, per: undefined })} />
              予約のときに、人数を聞く
            </label>
            {!!p.party && (
              <div className={s.row}>
                <Count label="1 回の予約で、何名まで" value={p.party} max={PARTY_MAX} onChange={(party) => put({ party })} />
                {p.price > 0 && (
                  <label className={s.check}>
                    <input type="checkbox" checked={p.per === "person"} onChange={(e) => put({ per: e.target.checked ? "person" : undefined })} />
                    料金は、1 名あたり
                  </label>
                )}
              </div>
            )}
          </div>
          <div className={s.section}>
            <p className={s.small}>予約のときに聞くこと（{ASK_MAX} つまで。例：アレルギーはありますか）</p>
            {ask.map((q, i) => (
              <div key={q.key} className={s.ask}>
                <label className={s.field}>
                  聞くこと
                  <input value={q.label} maxLength={60} onChange={(e) => putAsk(ask.map((x, j) => (j === i ? { ...x, label: e.target.value } : x)))} />
                </label>
                <label className={s.field}>
                  選ぶ答え（「、」で区切ります。書いてもらうなら、空のまま）
                  <AnswerList key={q.key} value={q.options ?? []} onChange={(options) => putAsk(ask.map((x, j) => (j === i ? { ...x, options: options.length ? options : undefined } : x)))} />
                </label>
                <div className={s.row}>
                  <label className={s.check}>
                    <input type="checkbox" checked={!!q.required} onChange={(e) => putAsk(ask.map((x, j) => (j === i ? { ...x, required: e.target.checked ? true : undefined } : x)))} />
                    必ず答えてもらう
                  </label>
                  <button type="button" className={`${s.secondary} ${s.danger}`} onClick={() => putAsk(ask.filter((_, j) => j !== i))}>削除</button>
                </div>
              </div>
            ))}
            {ask.length < ASK_MAX && (
              <button type="button" className={s.secondary} onClick={() => { let n = ask.length + 1; while (ask.some((x) => x.key === `q${n}`)) n++; putAsk([...ask, { key: `q${n}`, label: "" }]); }}>
                <Plus size={16} /> 聞くことを追加
              </button>
            )}
          </div>
        </>
      )}
    </>
  );
}
/** 打っている途中の「、」を消さないように、入れた文のまま持つ */
function AnswerList({ value, onChange }: { value: string[]; onChange: (list: string[]) => void }) {
  return <input defaultValue={value.join("、")} maxLength={400} placeholder="例：なし、ある（当日お伝えします）" onChange={(e) => onChange([...new Set(e.target.value.split(/[、,\n]/).map((x) => x.trim()).filter(Boolean))])} />;
}
