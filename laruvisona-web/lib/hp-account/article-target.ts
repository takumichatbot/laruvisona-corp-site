/*
  LARU SEO の記事を、どのサイトのページとして公開するか（LARU アカウントの形）。2026-12-23
  larubot の 41 回目の 2 章の決まり：
    POST {LARU}/api/hp/seo/publication-target   ヘッダー x-laru-secret
      登録       … { cid, site_id, canonical_base, article_path }（action は要らない。同じものを何度送ってもよい）
      非公開の前 … action: deactivate・reason: site_unpublished
      削除・解約の前 … action: retire・reason: site_deleted か plan_cancelled
    ・cid は、この会社の ID（サイトの表の company_public_id）。画面で入れた値は使わない
    ・LARU SEO がまだ無い会社でも登録しておく。付いた時点で、larubot が記事の正規の住所をこのサイトに替える（外れたら戻す）
    ・ほかのサイトで公開している会社は 409 other_site_active。替えるときは replace: true

  HP の側の決まり（1 つの会社で、サイトを 2 つ以上持てる）：
    ・記事を公開するのは、1 つの会社で 1 つのサイトだけ。先に登録したサイトのまま（印：settings_json.laruseoTarget）
    ・替わるのは、画面で「このサイトに替える」を選んだとき・そのサイトが公開をやめた／消された／記事を切ったとき（残りのうち、いちばん前に作ったサイトへ）
    ・どのサイトかは HP が 1 つに決めて送るので、登録にはいつも replace: true を付ける（消えたサイトの登録が残っていても、置き換わる）
    ・公開先にできるのは：公開中・記事を切っていない・検索結果に出す・閲覧パスワードの無いサイト
      （検索に出さないサイトへ正規の住所を移すと、記事が検索から消えてしまうため）

  順番：サイトのページが消える前に、公開先を移すか止める（larubot が、無いページへ人を送り続けないように）。
  larubot に届かず（つながらない・5xx）状態が分からないときは、LARU SEO を使っている会社だけ、消すほうを待ってもらう。
  使っていない会社と、larubot が断ったとき（4xx。こちらの設定の誤りなど）は待たせない：自分のサイトをしまえないほうが困るため。
  そのときは記録に残し、1 日 1 回の合わせ直し（app/api/cron/company-sites）で直す

  運営の会社（会社のサイト・LARU HP の案内サイトに出している LARUbot の ID）は登録しない：
  その記事は会社のサイトのブログで公開している。HP のサイトを公開先にすると、同じ記事が 2 か所で「正規」になってしまう
  審査用の見本の会社（LARUHP_STORE_SANDBOX_CIDS）も登録しない：審査の人の前で、サイトの動きを今までと変えない（記事の一覧は、今までどおり出る）
*/
import { revalidatePath } from 'next/cache';
import { after } from 'next/server';
import { canonicalBase } from '@/lib/public-site-url';
import { forgetContent, HP_ARTICLE_PATH } from '@/lib/hp-seo-content';
import { laruEntitlement } from '@/lib/laru-entitlement';
import { PUBLIC_ID_PATTERN } from '@/lib/larubot-public-id';
import { PT_EXCLUDED_PUBLIC_IDS, PT_EXCLUDED_SITE_IDS } from '@/lib/publication-target-sync';
import { markOf, TARGET_KEY, type TargetMark } from './article-mark';
import { companyPlanForSite } from './plan';

type Settings = Record<string, unknown>;
/** サービスの権限の DB（supabase-js・PostgREST のどちらの窓口でも） */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Db = { from: (table: string) => any };
export type TargetSite = { id: string; slug: string | null; custom_domain: string | null; published: boolean; settings_json: unknown; created_at?: string | null; updated_at?: string | null };

export type TargetDeps = {
  fetch?: typeof fetch; sleep?: (ms: number) => Promise<void>; now?: () => Date; revalidate?: (path: string) => void;
  log?: (level: 'info' | 'error', line: Record<string, unknown>) => void;
};
export type RemovalReason = 'site_unpublished' | 'site_deleted' | 'plan_cancelled' | 'seo_disabled';
export type SyncResult = { kind: 'none' | 'done' | 'not_ready' | 'failed' | 'unavailable' | 'not_configured'; siteId: string | null; redirects: boolean | null; code?: string | null };

const settingsOf = (v: unknown): Settings => (v && typeof v === 'object' && !Array.isArray(v) ? v as Settings : {});
/** 記事を出さないと決めたサイトか。プランに LARU SEO が含まれる会社は、ふつうの入切。含まれない会社は「この会社の記事を出す」を切ったときだけ（作ったときの切は、決めたことにしない） */
export const articlesOff = (settings: Settings, planSeo: boolean): boolean => (planSeo ? settings.laruseo === false : settings.laruseoOwn === false);
/** 記事の公開先にできるサイトか */
export function canHold(site: Pick<TargetSite, 'id' | 'published' | 'settings_json'>, planSeo: boolean): boolean {
  const s = settingsOf(site.settings_json);
  return site.published === true && !PT_EXCLUDED_SITE_IDS.has(site.id) && !articlesOff(s, planSeo) && s.noIndex !== true
    && !(typeof s.sitePassword === 'string' && s.sitePassword.trim());
}
/** どのサイトで公開するか：選んだサイト → 印のあるサイト → いちばん前に作ったサイト。無ければ null */
export function pickTarget<T extends TargetSite>(sites: T[], planSeo: boolean, prefer?: string | null): T | null {
  const ok = sites.filter((s) => canHold(s, planSeo));
  const oldest = [...ok].sort((a, b) => String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')) || a.id.localeCompare(b.id));
  return ok.find((s) => s.id === prefer) ?? oldest.find((s) => markOf(s.settings_json)) ?? oldest[0] ?? null;
}

/** このサイトを記事の公開先に選べないわけ（選べるときは null）。画面と口の両方で、同じ文を出す */
export function holdRefusal(site: Pick<TargetSite, 'id' | 'published' | 'settings_json'>, planSeo: boolean): string | null {
  const s = settingsOf(site.settings_json);
  if (!site.published) return 'このサイトはまだ非公開です。公開すると、記事の公開先に選べます。';
  if (s.noIndex === true) return '「検索結果に出さない」にしているサイトは、記事の公開先に選べません。';
  if (typeof s.sitePassword === 'string' && s.sitePassword.trim()) return '閲覧パスワードを付けているサイトは、記事の公開先に選べません。';
  if (articlesOff(s, planSeo)) return '記事の一覧を出す設定にすると、記事の公開先に選べます。';
  return canHold(site, planSeo) ? null : 'このサイトは、記事の公開先に選べません。';
}
export type TargetView = { here: boolean; holder: { id: string; name: string }; refusal: string | null };
/** 記事は、いまどのサイトのページとして公開しているか・このサイトに替えられるか。HP のサイトでは公開していない（まだ LARU SEO が無い、など）ときは null */
export function targetView(sites: Array<Pick<TargetSite, 'id' | 'published' | 'settings_json'> & { name: string }>, siteId: string, planSeo: boolean): TargetView | null {
  const holder = sites.find((s) => markOf(s.settings_json)?.redirects === true);
  const site = sites.find((s) => s.id === siteId);
  if (!holder || !site) return null;
  return { here: holder.id === siteId, holder: { id: holder.id, name: holder.name }, refusal: holdRefusal(site, planSeo) };
}

/* ── larubot の口 ── */
/** 待ち方：後ろの仕事はゆっくり 4 回・人が画面で待っているときは短く 3 回・使っていない会社の念のためは 1 回だけ */
type Patience = { tries: number; timeout: number };
const LATER: Patience = { tries: 4, timeout: 8000 }, WAITING: Patience = { tries: 3, timeout: 5000 }, ONCE: Patience = { tries: 1, timeout: 4000 };
const BACKOFF_MS = [300, 900, 2700];
const apiBase = () => (process.env.LARUBOT_API_URL || 'https://larubot.tokyo').replace(/\/+$/, '');
const defaultLog: NonNullable<TargetDeps['log']> = (level, line) => { const text = `[article-target] ${JSON.stringify(line)}`; if (level === 'error') console.error(text); else console.info(text); };
type Sent = { ok: true; body: Record<string, unknown> } | { ok: false; status: number | null; code: string | null };
/** つながらない・5xx だけやり直す（4xx は 1 回だけ）。鍵・人の名前は記録しない */
async function send(json: Record<string, unknown>, event: string, deps: TargetDeps, p: Patience): Promise<Sent> {
  const log = deps.log ?? defaultLog;
  const base = { event, cid: json.cid, site_id: json.site_id, action: json.action ?? 'register', ...(json.reason ? { reason: json.reason } : {}) };
  let last: { status: number | null; code: string | null } = { status: null, code: null };
  for (let i = 0; i < p.tries; i++) {
    if (i) await (deps.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms))))(BACKOFF_MS[i - 1] ?? 2700);
    try {
      const res = await (deps.fetch ?? fetch)(`${apiBase()}/api/hp/seo/publication-target`, {
        method: 'POST', headers: { 'Content-Type': 'application/json', 'x-laru-secret': process.env.LARU_HP_API_SECRET ?? '' },
        body: JSON.stringify(json), signal: AbortSignal.timeout(p.timeout), cache: 'no-store',
      });
      const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.ok && body && body.ok !== false) {
        const reg = settingsOf(body.registration);
        log('info', { ...base, status: res.status, changed: body.changed ?? null, seo_enabled: body.seo_enabled ?? null, state: reg.state ?? null, redirects_to_hp: reg.redirects_to_hp ?? null, final: 'done' });
        return { ok: true, body };
      }
      last = { status: res.status, code: typeof body?.code === 'string' ? body.code : typeof body?.error === 'string' ? body.error : null };
      if (res.status < 500) break;
    } catch { last = { status: null, code: 'unreachable' }; }
  }
  log('error', { ...base, status: last.status, code: last.code, final: 'failed' });
  return { ok: false, ...last };
}
/** いまの登録の様子を聞く（登録の答えに、正規の住所がこのサイトかが入っていなかったときだけ）。聞けなければ null */
async function status(cid: string, deps: TargetDeps): Promise<Record<string, unknown> | null> {
  try {
    const res = await (deps.fetch ?? fetch)(`${apiBase()}/api/hp/seo/publication-target?cid=${encodeURIComponent(cid)}`, {
      headers: { 'x-laru-secret': process.env.LARU_HP_API_SECRET ?? '', Accept: 'application/json' }, signal: AbortSignal.timeout(5000), cache: 'no-store',
    });
    const body = res.ok ? (await res.json().catch(() => null)) as Record<string, unknown> | null : null;
    return body && typeof body === 'object' ? body : null;
  } catch { return null; }
}
/** 止める呼び出しの答えで、もう記事がこのサイトへ送られないと分かるもの：この会社が無い（404）・このサイトの登録ではない（409） */
const already = (r: Sent) => !r.ok && (r.status === 404 || r.status === 409);
/** larubot に届かず、いまの状態が分からない */
const unknown = (r: Sent) => !r.ok && (r.status === null || r.status >= 500);

/* ── 会社のサイト ── */
const COLUMNS = 'id, slug, custom_domain, published, settings_json, created_at, updated_at';
type Company = { sites: TargetSite[]; planSeo: boolean };
async function companyState(db: Db, cid: string): Promise<Company | null> {
  const [read, plan] = await Promise.all([db.from('sites').select(COLUMNS).eq('company_public_id', cid), companyPlanForSite(db, cid)]);
  if (read.error || !plan.ok) return null;
  return { sites: (read.data ?? []) as TargetSite[], planSeo: laruEntitlement(plan.plan, plan.status).seo };
}
/** いま記事を出しているサイト（larubot に正規の公開先として登録できているもの）。無ければ null。読むだけ */
export async function articleHolder(db: Db, cid: string): Promise<TargetSite | null> {
  const r = await db.from('sites').select(COLUMNS).eq('company_public_id', cid).eq('published', true);
  return ((r.data ?? []) as TargetSite[]).find((s) => markOf(s.settings_json)?.redirects === true) ?? null;
}
/** 会社が LARU SEO を使っているか（使っている会社だけ、消すほうを待ってもらう） */
const usesSeo = (c: Company) => c.planSeo || c.sites.some((s) => { const m = markOf(s.settings_json); return m?.redirects === true || m?.seo === true || settingsOf(s.settings_json).laruseoOwn === true; });

/** サイトの設定の一部だけを書く（読んでから書くまでに保存が入っていたら、読み直して 3 回まで。編集を上書きしない）。null の値は消す */
export async function patchSettings(db: Db, site: TargetSite, patch: Settings): Promise<boolean> {
  let s = site;
  for (let i = 0; i < 3; i++) {
    const next: Settings = { ...settingsOf(s.settings_json), ...patch };
    for (const [k, v] of Object.entries(patch)) if (v === null) delete next[k];
    let q = db.from('sites').update({ settings_json: next }).eq('id', s.id);
    if (s.updated_at) q = q.eq('updated_at', s.updated_at);
    const { data, error } = await q.select('id');
    if (error) return false;
    if (data?.length) { site.settings_json = next; return true; }
    const again = await db.from('sites').select(COLUMNS).eq('id', s.id).maybeSingle();
    if (again.error || !again.data) return false;
    s = again.data as TargetSite;
  }
  return false;
}
function refresh(site: TargetSite, deps: TargetDeps) {
  if (!site.slug) return;
  try { (deps.revalidate ?? ((p: string) => revalidatePath(p)))(`/hp/${site.slug}`); } catch { /* 作り置きは、次の公開・時間切れで替わる */ }
}
async function clearMark(db: Db, site: TargetSite, deps: TargetDeps): Promise<void> {
  if (markOf(site.settings_json) && await patchSettings(db, site, { [TARGET_KEY]: null })) refresh(site, deps);
}

/** そのサイトが、いま開けるか（独自ドメインの証明書がまだ、などのときは登録しない。1 日 1 回の合わせ直しが拾う） */
async function reachable(site: TargetSite, base: string, deps: TargetDeps, p: Patience): Promise<boolean> {
  const origin = process.env.HP_ARTICLES_READY_ORIGIN;   // 手元の確認だけ、同じサーバーのパスの形で確かめる
  const url = origin && site.slug ? `${origin.replace(/\/+$/, '')}/hp/${encodeURIComponent(site.slug)}` : base;
  try { return (await (deps.fetch ?? fetch)(url, { method: 'GET', redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(p.timeout) })).status === 200; } catch { return false; }
}

/** このサイトを、会社の記事の公開先として登録する。base：これから使う住所（独自ドメインを外す前など）。書かなければ、いまの住所 */
async function register(db: Db, cid: string, all: Company, site: TargetSite, event: string, deps: TargetDeps, o: { base?: string; patience?: Patience; seenHere?: boolean } = {}): Promise<SyncResult & { unknown?: boolean }> {
  const base = (o.base ?? canonicalBase(site)).replace(/\/+$/, '');
  const p = o.patience ?? LATER;
  if (!(await reachable(site, base, deps, p))) {
    (deps.log ?? defaultLog)('error', { event, cid, site_id: site.id, final: 'not_ready' });
    return { kind: 'not_ready', siteId: site.id, redirects: null };
  }
  const json = { cid, site_id: site.id, canonical_base: base, article_path: HP_ARTICLE_PATH };
  let r = await send({ ...json, replace: true }, event, deps, p);
  if (!r.ok) {
    if (r.code === 'hp_cancelled') await clearMark(db, site, deps);   // larubot の側では、もうこの会社の公開先は止まっている
    return { kind: 'failed', siteId: site.id, redirects: null, code: r.code, unknown: unknown(r) };
  }
  // 前に止めた登録（inactive・retired）が、止まったままで返ってきたら、戻す
  if (['inactive', 'retired'].includes(String(settingsOf(r.body.registration).state)) && r.body.seo_enabled !== false) {
    const back = await send({ ...json, action: 'reactivate' }, event, deps, p);
    if (back.ok) r = back;
  }
  forgetContent(cid);
  let reg = settingsOf(r.body.registration);
  let top = r.body;
  if (typeof reg.redirects_to_hp !== 'boolean') {
    const now = await status(cid, deps);
    const regNow = settingsOf(now?.registration);
    if (now && String(regNow.site_id ?? site.id) === site.id) { reg = { ...reg, ...regNow }; top = { ...now, ...top }; }
  }
  // 答えに無くても、記事を読む口が「正規の公開先はこのサイト」と言っていたなら、そう書く（seenHere）
  const redirects = typeof reg.redirects_to_hp === 'boolean' ? reg.redirects_to_hp : o.seenHere ? true : null;
  const seoRaw = top.seo_enabled ?? reg.seo_enabled;
  const seo = typeof seoRaw === 'boolean' ? seoRaw : redirects === true ? true : null;
  const s = settingsOf(site.settings_json);
  const old = markOf(s);
  // LARU SEO を別に契約している会社：記事の一覧（コラム）も、はじめて分かったときに出す（自分で切ったサイトには出さない）
  const showList = seo === true && !all.planSeo && s.laruseoOwn === undefined;
  let marked = !!old;
  if (!old || old.base !== base || old.redirects !== redirects || old.seo !== seo || showList) {
    const mark: TargetMark = { base, redirects, seo, at: (deps.now?.() ?? new Date()).toISOString() };
    if (await patchSettings(db, site, { [TARGET_KEY]: mark, ...(showList ? { laruseoOwn: true } : {}) })) { marked = true; refresh(site, deps); }
  }
  // ほかのサイトの印を消すのは、このサイトに印があるときだけ（書けなかったのに消すと、次の合わせ直しで、別のサイトへ移ってしまう）
  if (marked) for (const other of all.sites) if (other.id !== site.id) await clearMark(db, other, deps);
  return { kind: 'done', siteId: site.id, redirects };
}

/** 運営の会社（記事は会社のサイトのブログで公開している） */
export const operatorCompany = (cid: string | null | undefined): boolean => !!cid && (PT_EXCLUDED_PUBLIC_IDS.has(cid)
  || [process.env.NEXT_PUBLIC_LARUBOT_PUBLIC_ID, process.env.NEXT_PUBLIC_LARUHP_BOT_PUBLIC_ID].some((v) => !!v && v.trim() === cid));
/** 審査用の見本の会社（LARUHP_STORE_SANDBOX_CIDS） */
export const trialCompany = (cid: string | null | undefined): boolean => !!cid && (process.env.LARUHP_STORE_SANDBOX_CIDS ?? '').split(',').some((v) => v.trim() === cid);
const usable = (cid: string) => PUBLIC_ID_PATTERN.test(cid) && !operatorCompany(cid) && !trialCompany(cid);
/** 鍵の無い HP からは登録もできない＝送られて来る記事は無い */
const configured = () => !!process.env.LARU_HP_API_SECRET;

/**
 * 会社の公開先を、いまのサイトの様子に合わせる（公開・ドメイン・URL・入切が変わったあと・1 日 1 回）。何度呼んでもよい。
 * prefer：画面で選んだサイト（公開先にできるときだけ）。waiting：人が画面で待っている
 */
export async function syncArticleTarget(db: Db, cid: string, event: string, deps: TargetDeps & { prefer?: string | null; waiting?: boolean; seenHere?: boolean } = {}): Promise<SyncResult> {
  if (!usable(cid)) return { kind: 'none', siteId: null, redirects: null };
  if (!configured()) return { kind: 'not_configured', siteId: null, redirects: null };
  const all = await companyState(db, cid);
  if (!all) return { kind: 'unavailable', siteId: null, redirects: null };
  const target = pickTarget(all.sites, all.planSeo, deps.prefer);
  if (target) return register(db, cid, all, target, event, deps, { patience: deps.waiting ? WAITING : LATER, seenHere: deps.seenHere === true && target.id === deps.prefer });
  // 公開先にできるサイトが無いのに、印が残っている（前に止められなかった）：止める
  for (const s of all.sites.filter((x) => markOf(x.settings_json))) {
    const r = await send({ cid, site_id: s.id, action: 'deactivate', reason: s.published ? 'seo_disabled' : 'site_unpublished' }, event, deps, LATER);
    if (r.ok || already(r)) { forgetContent(cid); await clearMark(db, s, deps); }
  }
  return { kind: 'none', siteId: null, redirects: null };
}

/**
 * サイトのページが消える前に：公開先がこのサイトなら、ほかのサイトへ移す（無ければ止める）。true：消してよい。
 * whole：会社のサイトを全部しまうとき（契約の終わり）。ほかのサイトへは移さない
 */
export async function releaseArticleTarget(db: Db, cid: string, siteId: string, reason: RemovalReason, event: string, deps: TargetDeps & { whole?: boolean } = {}): Promise<boolean> {
  if (!usable(cid) || !configured()) return true;
  const all = await companyState(db, cid);
  const site = all?.sites.find((s) => s.id === siteId);
  if (!all || !site) return true;   // 読めないときは、呼ぶ側の処理（同じ DB）に任せる
  const others = all.sites.filter((s) => s.id !== siteId);
  const uses = usesSeo(all);
  // 印が無くても、LARU SEO を使っている会社の公開中のサイトは念のため止める（印を書く前に登録した分・印を書けなかった分）。ほかのサイトに印があれば、このサイトではない
  if (!markOf(site.settings_json) && (!uses || !site.published || others.some((s) => markOf(s.settings_json)))) return true;
  const patience = uses ? WAITING : ONCE;
  const next = deps.whole ? null : pickTarget(others, all.planSeo);
  if (next) {
    const moved = await register(db, cid, all, next, event, deps, { patience });
    if (moved.kind === 'done') return true;
    if (moved.unknown) return !uses;
  }
  const r = await send({ cid, site_id: siteId, action: reason === 'site_deleted' || reason === 'plan_cancelled' ? 'retire' : 'deactivate', reason }, event, deps, patience);
  if (r.ok || already(r)) {
    forgetContent(cid);
    if (reason !== 'site_deleted') await clearMark(db, site, deps);
    return true;
  }
  return !(uses && unknown(r));
}

/** 主な公開 URL（独自ドメイン）を外す前に：外したあとの住所で登録し直す。true：外してよい */
export async function moveBaseBeforeDomainRelease(db: Db, cid: string, siteId: string, host: string | null, deps: TargetDeps = {}): Promise<boolean> {
  if (!usable(cid) || !configured()) return true;
  const all = await companyState(db, cid);
  const site = all?.sites.find((s) => s.id === siteId);
  const h = (host ?? '').trim().toLowerCase().replace(/\.$/, '');
  if (!all || !site || !markOf(site.settings_json) || !h || (site.custom_domain ?? '').toLowerCase() !== h) return true;
  const uses = usesSeo(all);
  const r = await register(db, cid, all, site, 'domain_released', deps, { base: canonicalBase({ slug: site.slug, custom_domain: null }), patience: uses ? WAITING : ONCE });
  return r.kind === 'done' || !(uses && (r.unknown === true || r.kind === 'not_ready'));
}

/** 公開先にできるかに関わる設定（記事の入切・検索に出すか・閲覧パスワード） */
export const TARGET_SETTING_KEYS = ['laruseo', 'laruseoOwn', 'noIndex', 'sitePassword'] as const;
/** 設定の保存で、公開先にできるかが変わるか。off：できなくなる・on：できるようになる・same：変わらない */
export async function settingsEffect(db: Db, cid: string, site: Pick<TargetSite, 'id' | 'published'>, before: unknown, now: unknown): Promise<'off' | 'on' | 'same'> {
  const a = settingsOf(before), b = settingsOf(now);
  if (!site.published || TARGET_SETTING_KEYS.every((k) => a[k] === b[k])) return 'same';
  const plan = await companyPlanForSite(db, cid);
  if (!plan.ok) return 'same';
  const seo = laruEntitlement(plan.plan, plan.status).seo;
  const was = canHold({ ...site, settings_json: a }, seo), is = canHold({ ...site, settings_json: b }, seo);
  return was === is ? 'same' : is ? 'on' : 'off';
}

/** 公開先が関わる会社：公開中のサイトか、印の残ったサイトがある会社（1 日 1 回の合わせ直し）。読めなければ null */
export async function companiesWithTargets(db: Db, limit = 5000): Promise<string[] | null> {
  const [live, marked] = await Promise.all([
    db.from('sites').select('company_public_id').eq('published', true).limit(limit),
    db.from('sites').select('company_public_id').not(`settings_json->${TARGET_KEY}`, 'is', null).limit(limit),
  ]);
  if (live.error || marked.error) return null;
  return Array.from(new Set([...(live.data ?? []), ...(marked.data ?? [])].map((r) => String((r as { company_public_id: unknown }).company_public_id ?? '')).filter(usable)));
}

/** 答えを返したあとで合わせる（公開・保存を待たせない）。要求の外から呼ばれたときは、その場で動かす */
export async function syncArticleTargetLater(db: Db, cid: string | null | undefined, event: string, deps: TargetDeps & { prefer?: string | null; seenHere?: boolean } = {}): Promise<void> {
  if (!cid) return;
  const run = async () => {
    try { await syncArticleTarget(db, cid, event, deps); }
    catch (e) { console.error('[article-target] 公開先を合わせられません:', cid, event, (e instanceof Error ? e.message : String(e)).slice(0, 160)); }
  };
  try { after(run); } catch { await run(); }
}
/** 公開先を切り替えられず、しまう・消すのを待ってもらうときの文（何を保留したか） */
export const targetHold = (what: string) => `記事の公開先の切り替えができなかったため、${what}を保留しました。少し時間をおいてもう一度お試しください`;

/**
 * larubot の側で変わった（LARU SEO が付いた・外れた）のに、サイトの印がまだ前のままだと気づいたときに、合わせ直す
 * （記事のページ・画面を開いたとき）。同じ会社は 1 分に 1 回まで
 */
const noticed = new Map<string, number>();
export async function syncArticleTargetSoon(db: Db, cid: string | null | undefined, event: string, deps: { prefer?: string | null; seenHere?: boolean } = {}): Promise<void> {
  if (!cid || !usable(cid) || !configured()) return;
  const t = Date.now();
  if (t - (noticed.get(cid) ?? 0) < 60_000) return;
  if (noticed.size > 2000) noticed.clear();
  noticed.set(cid, t);
  await syncArticleTargetLater(db, cid, event, deps);
}
/** 記事のページで larubot の答えを見たとき：正規の公開先がこのサイトか（here）が、サイトの印と食い違っていたら合わせ直す */
export async function noteArticleTarget(db: Db, cid: string | null | undefined, site: { id: string; settings_json: unknown }, here: boolean): Promise<void> {
  const mark = markOf(site.settings_json);
  if ((mark?.redirects === true) === here) return;
  if (!here && !mark) return;
  // larubot がこのサイトを公開先にしているなら、そのサイトのまま（ほかのサイトへ移さない）
  await syncArticleTargetSoon(db, cid, 'article_seen', here ? { prefer: site.id, seenHere: true } : {});
}
/** 画面で、この会社が LARU SEO を使っていると分かったとき：どのサイトの印にも、それが入っていなければ合わせ直す */
export async function noteSeoInUse(db: Db, cid: string | null | undefined, sites: Array<{ published: boolean; settings_json: unknown }>): Promise<void> {
  if (!sites.some((s) => s.published) || sites.some((s) => markOf(s.settings_json)?.seo === true)) return;
  await syncArticleTargetSoon(db, cid, 'screen_opened');
}
