/*
  担当者の予定表（Google・Outlook）を選ぶときの、選び先と文（Web の予約管理とアプリで同じ）。2026-12-28（larubot の「Web の返事 20」）
  予定表をつなぐのは、larubot の「日程調整」で、その人が 1 回だけ。ここでは、担当者が larubot のどの人かを選ぶ
*/
export type CalendarMembers = { state: 'ok' | 'down' | 'off'; items: Array<{ id: number; name: string; state: string }> };
type Chosen = { name?: string; member?: number; memberName?: string } | null | undefined;

export const CALENDAR_WORDS = {
  label: '予定表（Google・Outlook）',
  hint: 'つなぐと、その人の予定が入っている時間は、予約に出なくなります。入った予約は、その人の予定表にも入ります。予定の中身は読みません',
  none: 'つながない',
  open: '日程調整の画面を開く',
} as const;
const STATE: Record<string, string> = { ok: '', not_connected: '（予定表を、まだつないでいません）', reconnect: '（つなぎ直しが要ります）', unreadable: '（いま、読めません）' };

/** 選ぶもの。いま選んである人は、一覧を読めなくても残す（保存しただけで、外れないように） */
export function memberChoices(m: CalendarMembers | null, p: Chosen): Array<{ value: string; label: string }> {
  const items = m?.items ?? [], out = [{ value: '', label: CALENDAR_WORDS.none as string }, ...items.map((x) => ({ value: String(x.id), label: `${x.name || `会社の人 ${x.id}`}${STATE[x.state] ?? STATE.not_connected}` }))];
  return p?.member && !items.some((x) => x.id === p.member) ? [...out, { value: String(p.member), label: `${p.memberName || '選んである人'}（いま選んでいます）` }] : out;
}
/** 選んだ人のことで、知らせること。無ければ null */
export function memberNote(m: CalendarMembers | null, p: Chosen): { tone: 'info' | 'warn'; text: string } | null {
  if (!p?.member) return null;
  const on = m?.items.find((x) => x.id === p.member), who = on?.name || p.memberName || 'この方';
  if (!m || m.state !== 'ok') return { tone: 'info', text: 'いま、予定表のつながりを確かめられません。選んである人は、そのままです。' };
  if (!on) return { tone: 'warn', text: `${who}さんが、会社の人の中に見つかりません。予定表の人を選び直してください。` };
  if (on.state === 'ok') return null;
  return { tone: 'warn', text: on.state === 'reconnect' ? `${who}さんの予定表は、つなぎ直しが要ります。「日程調整」の画面で、ご本人がつなぎ直すと、また効きます。それまでは、ここの予約だけで空きを決めます。`
    : on.state === 'unreadable' ? `${who}さんの予定表を、いま読めません。それまでは、ここの予約だけで空きを決めます。`
      : `${who}さんは、まだ予定表をつないでいません。「日程調整」の画面で、ご本人が Google か Outlook をつなぐと、効きはじめます。` };
}
/** 画面の値（番号の文字）から、担当者に入れる物。いま選んである人は、一覧に無くてもそのまま。知らない番号は null */
export function memberValue(m: CalendarMembers | null, p: Chosen, value: string): { member?: number; memberName?: string } | null {
  if (!value) return {};
  const id = Number(value), on = m?.items.find((x) => x.id === id);
  if (on) return { member: id, ...(on.name ? { memberName: on.name } : {}) };
  return p?.member === id ? { member: id, ...(p.memberName ? { memberName: p.memberName } : {}) } : null;
}
