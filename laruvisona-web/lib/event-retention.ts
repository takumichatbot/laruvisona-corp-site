/*
  見られた記録（heatmap_events：開いた・押した・どこまで読んだ）の、古い分を毎晩消す。2026-12-28
  公開ページが 1 回見られるたびに数行ふえ、消すものが無かった（DB のディスクは 1GB。いっぱいになると、サイトもアプリも止まる）。
    押した場所・読まれた深さ … 60 日（ヒートマップの画面は、この 30 日だけを読む）
    ページごとの数・電話などが押された数・広告のリンクの数 … 200 日（アクセスの画面は、90 日を、その前の 90 日と比べる）
  日ごとの訪問の数（daily_views）は、別の表。消さない
*/
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = any;
export const PLACE_DAYS = 60, COUNT_DAYS = 200;
export async function dropOldEvents(db: Db, now = new Date()): Promise<{ removed: number } | { error: string }> {
  const before = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();
  const old = (days: number) => db.from('heatmap_events').delete({ count: 'exact' }).lt('created_at', before(days));
  let removed = 0;
  // 順に：深さ（開いた印の 0 は残す）→ 押した場所（「act:」「aff:」で始まる数は残す）→ 残りの全部
  for (const run of [() => old(PLACE_DAYS).eq('event_type', 'scroll').gt('scroll_depth', 0), () => old(PLACE_DAYS).eq('event_type', 'click').like('path', '/%'), () => old(COUNT_DAYS)]) {
    const r = await run();
    if (r.error) return { error: String(r.error.code ?? r.error.message ?? 'error') };
    removed += r.count ?? 0;
  }
  return { removed };
}
