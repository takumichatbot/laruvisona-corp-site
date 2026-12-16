/*
  今の形（Supabase）のお客さまのサイトを、LARU アカウントの会社へ引き継ぐ（運営だけ）。2026-12-16
  ・オーナーの方針：今の Web の利用者は数人以内。LARU アカウントへ切り替えたあと、運営が 1 人ずつ確かめて引き継ぐ
  ・並べるもの：Supabase の利用者（メール・サイトの数・契約）と、LARU アカウントで HP に入った人（新しい DB の profiles。
    メールは larubot で確かめたもの）。同じメールを組にして出す（違うメールでも、運営が選べば引き継げる）
  ・引き継ぐもの：その人の Supabase のサイト（同じ ID のまま）と、サイトに付いた表の行、人の設定（店名など）。
    サイトは会社のもの（company_public_id）、作った人は LARU アカウントの人（user_id）にする
    書かないもの：お知らせの送り先の端末・AI の使った量・メールの配信の記録・サイトごとの招待（LARU では会社の人で代わる）
  ・新しい DB に同じ ID の行があれば書かない（2 回押しても同じ）。dryRun は数えるだけ
  ・Supabase の側は変えない（消さない）。画像は Supabase の置き場所のまま（URL は変わらない）
  ・契約（Stripe）は写さない（有料の契約は 0 件・2026-12-14 に確かめた）。運営が「手動の契約として写す」を選んだときだけ、
    使える契約を会社の手動の契約にする（会社に使える契約が無いときだけ）
*/
import { companyStripeRow, saveCompanyPlan } from '@/lib/hp-account/plan';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type OldAdmin = { auth: { admin: { listUsers: (p: { page: number; perPage: number }) => Promise<any> } } };

/** サイトに付いた表（写す順：先に親）。site_id で引く */
export const SITE_TABLES_FIRST = [
  'contacts', 'daily_views', 'heatmap_events', 'hp_appointments', 'hp_booking_calendars', 'hp_members', 'hp_orders',
  'hp_reservations', 'larubot_conversations', 'loyalty_cards', 'news_posts', 'newsletter_campaigns', 'newsletter_subscribers',
  'site_domains', 'site_versions', 'hp_sequences',
] as const;
export const SITE_TABLES_SECOND = ['hp_booking_allocations', 'hp_booking_events', 'hp_booking_payments', 'hp_booking_reminders', 'hp_sequence_enrollments'] as const;
/** 主キーが id でない表（同じ行は書かないための、重なりの見方） */
const CONFLICT: Record<string, string> = {
  hp_booking_calendars: 'site_id', hp_sequences: 'site_id,id', hp_booking_allocations: 'appointment_id,kind', hp_booking_payments: 'appointment_id',
};
/** 行に user_id を持ち、LARU アカウントの人へ付け替える表 */
const USER_COLUMN_TABLES = new Set(['news_posts', 'newsletter_campaigns', 'hp_sequences']);
/** 人の設定で写す列（新しい側が空のときだけ） */
const PERSON_COLUMNS = ['business_name', 'gmb_place_id', 'instagram_username', 'instagram_access_token', 'digest_enabled', 'search_console_site_url', 'google_refresh_token'] as const;
const PLANS = new Set(['hp', 'lite', 'hp-bot', 'hp-bot-seo', 'agency']);

const PAGE = 500;

async function readAll(db: Db, table: string, column: string, values: string[]): Promise<Record<string, unknown>[]> {
  const out: Record<string, unknown>[] = [];
  for (let i = 0; i < values.length; i += 100) {
    const chunk = values.slice(i, i + 100);
    for (let from = 0; ; from += PAGE) {
      const { data, error } = await db.from(table).select('*').in(column, chunk).range(from, from + PAGE - 1);
      if (error) throw new Error(`read_${table}`);
      out.push(...((data ?? []) as Record<string, unknown>[]));
      if (!data || data.length < PAGE) break;
    }
  }
  return out;
}

/** 新しい DB にある ID（同じ ID は書かない） */
async function existingIds(db: Db, table: string, ids: string[]): Promise<Set<string>> {
  const got = new Set<string>();
  for (let i = 0; i < ids.length; i += 100) {
    const { data, error } = await db.from(table).select('id').in('id', ids.slice(i, i + 100));
    if (error) throw new Error(`read_new_${table}`);
    for (const r of (data ?? []) as { id: string }[]) got.add(String(r.id));
  }
  return got;
}

/** 新しい DB に無い列は落とす（columns が無い表は、そのまま） */
function fit(row: Record<string, unknown>, columns: Set<string> | undefined): Record<string, unknown> {
  if (!columns) return row;
  return Object.fromEntries(Object.entries(row).filter(([k]) => columns.has(k)));
}

export type LegacyUser = { id: string; email: string | null; createdAt: string | null; sites: number; plan: string | null; status: string | null };
export type LaruPerson = { sub: string; email: string | null; cid: string | null };

/** 並べる：Supabase の利用者（サイトのある人と契約のある人）と、LARU アカウントで入った人 */
export async function legacyOverview(oldDb: Db, oldAdmin: OldAdmin, newDb: Db): Promise<{ users: LegacyUser[]; people: LaruPerson[]; pairs: Array<{ old: string; sub: string; cid: string | null; email: string }> }> {
  const authUsers: Array<{ id: string; email?: string | null; created_at?: string | null }> = [];
  for (let page = 1; page <= 20; page++) {
    const r = await oldAdmin.auth.admin.listUsers({ page, perPage: 1000 });
    if (r?.error) throw new Error('read_old_users');
    const list = (r?.data?.users ?? []) as Array<{ id: string; email?: string | null; created_at?: string | null }>;
    authUsers.push(...list);
    if (list.length < 1000) break;
  }
  const ids = authUsers.map((u) => u.id);
  const sites = ids.length ? await readAll(oldDb, 'sites', 'user_id', ids) : [];
  const count = new Map<string, number>();
  for (const s of sites) count.set(String(s.user_id), (count.get(String(s.user_id)) ?? 0) + 1);
  const profiles = ids.length ? await readAll(oldDb, 'profiles', 'id', ids) : [];
  const prof = new Map(profiles.map((p) => [String(p.id), p]));
  const users: LegacyUser[] = authUsers.map((u) => ({
    id: u.id, email: u.email ? u.email.toLowerCase() : null, createdAt: u.created_at ?? null, sites: count.get(u.id) ?? 0,
    plan: (prof.get(u.id)?.plan as string | null) ?? null, status: (prof.get(u.id)?.subscription_status as string | null) ?? null,
  })).filter((u) => u.sites > 0 || (u.plan && u.status && u.status !== 'inactive'));

  const { data, error } = await newDb.from('profiles').select('id, email, larubot_company_public_id').not('larubot_user_id', 'is', null).limit(5000);
  if (error) throw new Error('read_new_people');
  const people: LaruPerson[] = ((data ?? []) as Array<{ id: string; email: string | null; larubot_company_public_id: string | null }>)
    .map((p) => ({ sub: p.id, email: p.email ? p.email.toLowerCase() : null, cid: p.larubot_company_public_id }));
  const byEmail = new Map(people.filter((p) => p.email).map((p) => [p.email!, p]));
  const pairs = users.flatMap((u) => {
    const p = u.email ? byEmail.get(u.email) : undefined;
    return p ? [{ old: u.id, sub: p.sub, cid: p.cid, email: u.email! }] : [];
  });
  return { users, people, pairs };
}

export type TransferResult = { dryRun: boolean; sites: number; skipped: number; rows: Record<string, number>; person: boolean; plan: 'copied' | 'kept' | 'none' };

/**
 * 1 人分を引き継ぐ。cid はその人の会社（LARU アカウント）、sub はその人（新しい DB の profiles.id）。
 * columns：新しい DB の表ごとの列（PostgREST の説明から。無い表はそのまま書く）
 */
export async function transferLegacyUser(oldDb: Db, newDb: Db, q: {
  oldUserId: string; sub: string; cid: string; withPlan: boolean; dryRun: boolean; columns?: Map<string, Set<string>>;
}): Promise<TransferResult> {
  const rows: Record<string, number> = {};
  const sitesOld = await readAll(oldDb, 'sites', 'user_id', [q.oldUserId]);
  const siteIds = sitesOld.map((s) => String(s.id));
  const already = await existingIds(newDb, 'sites', siteIds);
  const newSites = sitesOld.filter((s) => !already.has(String(s.id)));
  rows.sites = newSites.length;

  // サイトに付いた表。途中で止まったときに続きから写せるよう、すでに写したサイトの分も見る（同じ行は書かない）
  const children: Array<[string, Record<string, unknown>[]]> = [];
  for (const table of [...SITE_TABLES_FIRST, ...SITE_TABLES_SECOND]) {
    const got = siteIds.length ? await readAll(oldDb, table, 'site_id', siteIds) : [];
    rows[table] = got.length;
    children.push([table, got]);
  }

  // 人の設定（新しい側が空の列だけ）
  const oldProfile = (await readAll(oldDb, 'profiles', 'id', [q.oldUserId]))[0] ?? null;
  const { data: me, error: meError } = await newDb.from('profiles').select(['id', ...PERSON_COLUMNS].join(',')).eq('id', q.sub).maybeSingle();
  if (meError || !me) throw new Error('new_person_missing');
  const personPatch: Record<string, unknown> = {};
  for (const c of PERSON_COLUMNS) {
    const v = oldProfile?.[c];
    const cur = (me as Record<string, unknown>)[c];
    if (v !== undefined && v !== null && v !== '' && (cur === null || cur === undefined || cur === '' || (c === 'digest_enabled' && cur === true))) personPatch[c] = v;
  }

  // 契約（運営が選んだときだけ・手動の契約として）
  let plan: TransferResult['plan'] = 'none';
  const oldPlan = oldProfile?.plan as string | null | undefined;
  const oldStatus = oldProfile?.subscription_status as string | null | undefined;
  const usableOld = !!oldPlan && PLANS.has(oldPlan) && (oldStatus === 'active' || oldStatus === 'trialing');
  let planRowExists = false;
  if (q.withPlan && usableOld) {
    const cp = await companyStripeRow(newDb as Parameters<typeof companyStripeRow>[0], q.cid);
    if (!cp.ok) throw new Error('read_company_plan');
    planRowExists = !!cp.row;
    plan = cp.row && ['active', 'trialing'].includes(String(cp.row.subscription_status)) ? 'kept' : 'copied';
  }

  if (q.dryRun) return { dryRun: true, sites: newSites.length, skipped: already.size, rows, person: Object.keys(personPatch).length > 0, plan };

  // 書く：サイト → 先の表 → あとの表 → 人の設定 → 契約
  const put = async (table: string, list: Record<string, unknown>[]) => {
    for (let i = 0; i < list.length; i += 200) {
      const chunk = list.slice(i, i + 200).map((r) => fit(r, q.columns?.get(table)));
      const { error } = await newDb.from(table).upsert(chunk, { onConflict: CONFLICT[table] ?? 'id', ignoreDuplicates: true });
      if (error) throw new Error(`write_${table}`);
    }
  };
  await put('sites', newSites.map((s) => ({ ...s, user_id: q.sub, company_public_id: q.cid })));
  for (const [table, list] of children) {
    await put(table, USER_COLUMN_TABLES.has(table) ? list.map((r) => ({ ...r, user_id: q.sub })) : list);
  }
  if (Object.keys(personPatch).length) {
    const { error } = await newDb.from('profiles').update(personPatch).eq('id', q.sub);
    if (error) throw new Error('write_person');
  }
  if (plan === 'copied') {
    const values = { plan: oldPlan, subscription_status: 'active', billing_source: 'manual', store_ref: null, contract_starts_at: (oldProfile?.contract_starts_at as string | null) ?? null, contract_ends_at: null };
    if (!(await saveCompanyPlan(newDb as Parameters<typeof saveCompanyPlan>[0], q.cid, values, planRowExists))) throw new Error('write_company_plan');
  }
  return { dryRun: false, sites: newSites.length, skipped: already.size, rows, person: Object.keys(personPatch).length > 0, plan };
}

/** 新しい DB の表ごとの列（PostgREST の説明 /）。読めなければ空（列を落とさずに書く） */
export async function newDbColumns(url: string, token: string, fetchImpl: typeof fetch = fetch): Promise<Map<string, Set<string>>> {
  const out = new Map<string, Set<string>>();
  try {
    const r = await fetchImpl(`${url.replace(/\/$/, '')}/`, { headers: { Authorization: `Bearer ${token}`, Accept: 'application/openapi+json' } });
    if (!r.ok) return out;
    const j = (await r.json()) as { definitions?: Record<string, { properties?: Record<string, unknown> }> };
    for (const [table, def] of Object.entries(j.definitions ?? {})) out.set(table, new Set(Object.keys(def.properties ?? {})));
  } catch { /* 列が分からなければ、そのまま書く */ }
  return out;
}
