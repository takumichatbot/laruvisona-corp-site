/* 試験のための、ごく小さな表（PostgREST の書き方のうち、使っている分だけ）。2026-12-22 */
export type MemRow = Record<string, unknown>;
/** 列の値。a->b->>c の形は JSON の中を、a.b の形は、つないだ表の行をたどる */
const valueAt = (r: MemRow, k: string): unknown => (/->|\./.test(k)
  ? k.split(/->>?|\./).reduce<unknown>((v, x) => (v && typeof v === 'object' ? (v as MemRow)[x] : undefined), r) : r[k]);
export function memDb(tables: Record<string, MemRow[]>, o: { fail?: (table: string, op: string) => boolean } = {}) {
  const log: string[] = [];
  const from = (table: string) => {
    const where: Array<(r: MemRow) => boolean> = [], alias: Array<[string, string]> = [];
    let op: 'select' | 'update' | 'insert' | 'upsert' | 'delete' = 'select';
    let patch: MemRow | MemRow[] = {}; let conflict: string[] = []; let order: { key: string; asc: boolean } | null = null; let max = Infinity; let skip = 0; let head = false; let wantCount = false; let keepOld = false;
    const run = () => {
      log.push(`${op} ${table}`);
      if (o.fail?.(table, op)) return { data: null, error: { message: `${op}_failed` }, count: null };
      const all = (tables[table] ??= []);
      if (op === 'insert' || op === 'upsert') {
        const rows = [patch].flat() as MemRow[], made = [...rows];
        for (const r of rows) {
          const old = op === 'upsert' ? all.find((x) => conflict.length > 0 && conflict.every((k) => x[k] === r[k])) : undefined;
          if (old && keepOld) { made.splice(made.indexOf(r), 1); continue; }
          if (old) Object.assign(old, r); else all.push({ ...r });
        }
        return { data: made, error: null, count: made.length };
      }
      let hit = all.filter((r) => where.every((f) => f(r)));
      if (op === 'update') { hit.forEach((r) => Object.assign(r, patch)); return { data: hit.map((r) => ({ ...r })), error: null, count: hit.length }; }
      if (op === 'delete') { tables[table] = all.filter((r) => !hit.includes(r)); return { data: hit, error: null, count: hit.length }; }
      if (order) { const { key, asc } = order; hit = [...hit].sort((a, b) => { const x = a[key], y = b[key]; if (x == null || y == null) return x == null ? (y == null ? 0 : 1) : -1; return (x < y ? -1 : x > y ? 1 : 0) * (asc ? 1 : -1); }); }
      return { data: head ? null : hit.slice(skip, skip + max).map((r) => ({ ...r, ...Object.fromEntries(alias.map(([k, path]) => [k, valueAt(r, path) ?? r[k] ?? null])) })), error: null, count: wantCount ? hit.length : null };
    };
    const q = {
      // 「名前:data->a->>b」の形は、その名前でも読めるようにする
      select: (c?: string, so?: { count?: string; head?: boolean }) => { for (const m of (c ?? '').matchAll(/(\w+):([\w]+(?:->>?[\w]+)+)/g)) alias.push([m[1], m[2]]); if (so?.head) head = true; if (so?.count) wantCount = true; return q; },
      eq: (k: string, v: unknown) => { where.push((r) => valueAt(r, k) === v); return q; },
      gt: (k: string, v: string) => { where.push((r) => String(r[k]) > v); return q; },
      neq: (k: string, v: unknown) => { where.push((r) => r[k] !== v); return q; },
      in: (k: string, v: unknown[]) => { where.push((r) => v.includes(valueAt(r, k))); return q; },
      is: (k: string, v: unknown) => { where.push((r) => (valueAt(r, k) ?? null) === v); return q; },
      gte: (k: string, v: string) => { where.push((r) => String(r[k]) >= v); return q; },
      lte: (k: string, v: string) => { where.push((r) => String(r[k]) <= v); return q; },
      lt: (k: string, v: string) => { where.push((r) => String(r[k]) < v); return q; },
      not: (k: string, _op: string, v: unknown) => { where.push((r) => (valueAt(r, k) ?? null) !== v); return q; },
      like: (k: string, v: string) => { const re = new RegExp(`^${v.split('%').map((x) => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.*')}$`, 's'); where.push((r) => re.test(String(r[k] ?? ''))); return q; },
      ilike: (k: string, v: string) => { where.push((r) => String(r[k] ?? '').toLowerCase() === v.replace(/\\(.)/g, '$1').toLowerCase()); return q; },
      contains: (k: string, v: unknown[]) => { where.push((r) => Array.isArray(r[k]) && v.every((x) => (r[k] as unknown[]).includes(x))); return q; },
      order: (key: string, oo?: { ascending?: boolean }) => { order = { key, asc: oo?.ascending !== false }; return q; },
      limit: (n: number) => { max = n; return q; },
      range: (a: number, b: number) => { skip = a; max = b - a + 1; return q; },
      update: (p: MemRow) => { op = 'update'; patch = p; return q; },
      insert: (p: MemRow | MemRow[]) => { op = 'insert'; patch = p; return q; },
      upsert: (p: MemRow | MemRow[], uo?: { onConflict?: string; ignoreDuplicates?: boolean }) => { op = 'upsert'; patch = p; keepOld = !!uo?.ignoreDuplicates; conflict = (uo?.onConflict ?? '').split(',').map((s) => s.trim()).filter(Boolean); return q; },
      delete: () => { op = 'delete'; return q; },
      maybeSingle: async () => { const r = run(); return r.error ? r : { data: (r.data as MemRow[] | null)?.[0] ?? null, error: null }; },
      single: async () => { const r = run(); if (r.error) return r; const d = (r.data as MemRow[] | null)?.[0]; return d ? { data: d, error: null } : { data: null, error: { code: 'PGRST116', message: 'no rows' } }; },
      then: (done: (v: unknown) => unknown, bad?: (e: unknown) => unknown) => Promise.resolve().then(run).then(done, bad),
    };
    return q;
  };
  const rpcs: Array<{ fn: string; args: unknown }> = [];
  return {
    tables, log, rpcs, from,
    rpc: async (fn: string, args: unknown) => { rpcs.push({ fn, args }); return { data: null, error: null }; },
    auth: { admin: { getUserById: async (id: string) => { const p = (tables.profiles ?? []).find((r) => r.id === id); return { data: { user: p ? { id, email: p.email } : null }, error: null }; } } },
  };
}
/** 環境変数を替えて動かし、元に戻す */
export async function withEnv<T>(env: Record<string, string | undefined>, fn: () => Promise<T>): Promise<T> {
  const before = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  const set = (e: Record<string, string | undefined>) => { for (const [k, v] of Object.entries(e)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } };
  set(env);
  try { return await fn(); } finally { set(before); }
}
/** LARU アカウントの形（つながない値） */
export const LARU_ENV = { LARUHP_ACCOUNTS: 'larubot', LARUBOT_ISSUER: 'https://larubot.tokyo', LARUHP_PGRST_URL: 'http://127.0.0.1:1', LARUHP_PGRST_JWT_SECRET: 'x'.repeat(40) };
