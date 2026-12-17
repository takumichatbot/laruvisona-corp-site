/*
  LARU アカウントの形の Web の管理画面：新着の知らせ（Supabase の Realtime の代わり）。2026-12-17
  ・新しい DB には Realtime が無い。画面は今まで「新着の問い合わせ・予約」「見た数」を Realtime で受けていたが、
    LARU アカウントの形では何も届かず、読み込み直すまで新着が出なかった
  ・ここでは、画面が開いている間（タブが見えているときだけ）、一定の間隔でサーバーの API を読み直し、
    前に読んだときと比べて「新しく来た行」「変わった行」を、Realtime と同じ形（payload.new）で画面に渡す。
    画面の側（channel().on('postgres_changes', …).subscribe()）は書き換えずに済む
  ・読む先：問い合わせ・予約（contacts）は /api/contacts?limit=50（新しい順）、サイト（sites）は /api/sites。
    どちらも会社の権限はサーバーが決める（ほかの会社の行は来ない）
  ・最初の 1 回は「今ある行」を覚えるだけで、知らせない（開いた画面がすでに読んでいるため）
*/
export type LiveRow = Record<string, unknown>;
export type LivePayload = { eventType: 'INSERT' | 'UPDATE'; new: LiveRow; old: LiveRow | null; table: string; schema: 'public' };
type Handler = { event: string; table: string; filter?: string; cb: (p: LivePayload) => void };

const SOURCES: Record<string, string> = { contacts: '/api/contacts?limit=50', sites: '/api/sites' };
export const LIVE_INTERVAL_MS = 15_000;

/** filter は「列=eq.値」の形だけを見る（ほかの形は通す。会社の範囲はサーバーが決めている） */
export function matchesFilter(row: LiveRow, filter?: string): boolean {
  if (!filter) return true;
  const m = /^([a-z_]+)=eq\.(.+)$/.exec(filter);
  if (!m) return true;
  return String(row[m[1]] ?? '') === m[2];
}

/** 前に読んだ行（id → 中身）と比べる。新しい行は古い順（画面が先頭に足していくと、新しい順になる） */
export function diffRows(prev: Map<string, string>, rows: LiveRow[]): { inserted: LiveRow[]; updated: Array<{ row: LiveRow; old: LiveRow | null }>; next: Map<string, string> } {
  const next = new Map<string, string>();
  const inserted: LiveRow[] = [];
  const updated: Array<{ row: LiveRow; old: LiveRow | null }> = [];
  for (const row of rows) {
    const id = typeof row?.id === 'string' || typeof row?.id === 'number' ? String(row.id) : null;
    if (!id) continue;
    const print = JSON.stringify(row);
    next.set(id, print);
    const before = prev.get(id);
    if (before === undefined) inserted.push(row);
    else if (before !== print) {
      let old: LiveRow | null = null;
      try { old = JSON.parse(before) as LiveRow; } catch { old = null; }
      updated.push({ row, old });
    }
  }
  return { inserted: inserted.reverse(), updated, next };
}

type Deps = {
  fetchJson: (url: string) => Promise<unknown>;
  every: (fn: () => void, ms: number) => () => void;
  visible: () => boolean;
  onVisible: (fn: () => void) => () => void;
};

const browserDeps = (): Deps => ({
  fetchJson: async (url) => {
    const r = await fetch(url, { cache: 'no-store', credentials: 'same-origin' });
    if (!r.ok) throw new Error(String(r.status));
    return r.json();
  },
  every: (fn, ms) => { const t = setInterval(fn, ms); return () => clearInterval(t); },
  visible: () => typeof document === 'undefined' || document.visibilityState !== 'hidden',
  onVisible: (fn) => {
    if (typeof document === 'undefined') return () => {};
    const h = () => { if (document.visibilityState !== 'hidden') fn(); };
    document.addEventListener('visibilitychange', h);
    return () => document.removeEventListener('visibilitychange', h);
  },
});

/** Supabase の channel と同じ呼び方（on・subscribe・unsubscribe）で使える、読み直しの知らせ */
export function liveChannel(deps: Deps = browserDeps()) {
  const handlers: Handler[] = [];
  const seen = new Map<string, Map<string, string> | null>(); // 表 → 前に読んだ行（null はまだ読んでいない）
  const stops: Array<() => void> = [];
  let running = false;
  let inflight: Promise<void> | null = null;

  const pollTable = async (table: string) => {
    const url = SOURCES[table];
    if (!url) return;
    let rows: LiveRow[];
    try {
      const body = await deps.fetchJson(url) as Record<string, unknown>;
      const list = body?.[table];
      if (!Array.isArray(list)) return;
      rows = list as LiveRow[];
    } catch { return; }
    if (!running) return;
    const prev = seen.get(table) ?? null;
    const d = diffRows(prev ?? new Map(), rows);
    seen.set(table, d.next);
    if (!prev) return; // 最初の 1 回は覚えるだけ
    for (const h of handlers.filter((x) => x.table === table)) {
      if (h.event === 'INSERT' || h.event === '*') {
        for (const row of d.inserted) if (matchesFilter(row, h.filter)) h.cb({ eventType: 'INSERT', new: row, old: null, table, schema: 'public' });
      }
      if (h.event === 'UPDATE' || h.event === '*') {
        for (const u of d.updated) if (matchesFilter(u.row, h.filter)) h.cb({ eventType: 'UPDATE', new: u.row, old: u.old, table, schema: 'public' });
      }
    }
  };

  // 読んでいる途中に呼ばれたら、その読み終わりを待つ（同じ表を同時に 2 回読まない）
  const poll = (): Promise<void> => {
    if (!running || !deps.visible()) return Promise.resolve();
    if (inflight) return inflight;
    inflight = (async () => {
      try { for (const t of new Set(handlers.map((h) => h.table))) await pollTable(t); }
      finally { inflight = null; }
    })();
    return inflight;
  };

  const ch = {
    on(type: string, opts: { event?: string; table?: string; filter?: string }, cb: (p: LivePayload) => void) {
      if (type === 'postgres_changes' && opts?.table && SOURCES[opts.table]) {
        handlers.push({ event: opts.event ?? '*', table: opts.table, filter: opts.filter, cb });
        if (!seen.has(opts.table)) seen.set(opts.table, null);
      }
      return ch;
    },
    subscribe() {
      if (running || !handlers.length) return ch;
      running = true;
      stops.push(deps.every(() => { void poll(); }, LIVE_INTERVAL_MS));
      stops.push(deps.onVisible(() => { void poll(); }));
      void poll();
      return ch;
    },
    async unsubscribe() {
      running = false;
      while (stops.length) stops.pop()?.();
      return 'ok' as const;
    },
    /** 試験用：今すぐ読み直す */
    _poll: poll,
  };
  return ch;
}
