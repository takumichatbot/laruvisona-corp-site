/*
  エージェンシーの「クライアントの会社」（larubot の「Web の返事 10」の 2 章・2026-12-27）。

  しくみ：
  ・エージェンシーのプランの会社は、お客さま（クライアント）ごとに larubot の会社を作れる。チャット・Q&A・会話・記事・担当者が、その会社だけのものになる
  ・会社の名前・使っている／やめているの正本は larubot。HP は、どのエージェンシーの会社のものかの控えだけを持つ（lib/hp-account/plan.ts の clientLink）
  ・サイトは、その会社へ「移す」（sites.company_public_id を替える）。DB の決まり（RLS）は会社ごとなので、担当者には、その会社のサイトだけが見える
    移すと、チャットの窓の ID も、記事の公開先も、その会社のものに替わる（どちらもサイトの会社の ID で決まる。site-laru.ts・article-target.ts）
  ・契約と AI の量・サイトの数の上限は、いつもエージェンシーの会社で合わせて見る（plan.ts・usage-budget.ts・下の familySiteRoom）
  ・エージェンシーの会社の人は、クライアントの会社にも同じ役割で入れる（larubot の決まり）。Web はタブごとに開き（X-LARU-CLIENT）、アプリは会社を切り替える
*/
import { NextResponse } from 'next/server';
import { revalidatePath } from 'next/cache';
import type { SupabaseClient } from '@supabase/supabase-js';
import { LarubotApiError, type HpServerClient, type RemoteClients } from '@/lib/laru-auth/hp-server-client';
import { larubotEndpoints, OAuthError } from '@/lib/laru-auth/oauth-client';
import { releaseArticleTarget, syncArticleTargetLater, type TargetDeps } from './article-target';
import type { HpContext } from './context';
import { syncSiteFormsLater } from './site-form-sync';
import { remember } from './identity';
import { anyOwnCompany, clientLinksOf, saveClientLink, type ClientLink } from './plan';

export const MAX_CLIENT_NAME = 100;
type Larubot = Pick<HpServerClient, 'clients' | 'createClient' | 'changeClient'>;
export type ClientDeps = { db: SupabaseClient; larubot: Larubot | null };

/* ── 断りの文 ── */
export type ClientFail = { ok: false; status: number; code: string; error: string };
const FAILS: Record<string, [number, string]> = {
  forbidden: [403, 'クライアントの会社を作る・直す・やめるのは、エージェンシーの会社の管理者だけができます'],
  not_agency: [409, 'エージェンシーのプランが有効なときだけ、クライアントの会社を作れます'],
  limit_reached: [409, '使っているクライアントの会社が上限（999）に達しています。使っていない会社を「やめる」と、作れます'],
  not_found: [404, 'クライアントの会社が見つかりません。画面を読み込み直してください'],
  invalid_request: [400, '会社の名前を確認してください（100 字まで）'],
};
export function clientFail(e: unknown): ClientFail {
  const code = e instanceof LarubotApiError ? e.code : 'network';
  const known = FAILS[code];
  if (known) return { ok: false, status: known[0], code, error: known[1] };
  console.error('[client-companies] larubot のクライアントの会社の口が使えません', code, e instanceof LarubotApiError ? e.status : '');
  return { ok: false, status: 503, code: 'larubot_unavailable', error: 'いまは、クライアントの会社の作成・変更ができません。少し時間をおいてもう一度お試しください' };
}
/** 会社の名前（前後の空白・改行を除く） */
export const clientName = (v: unknown): string | null => {
  const s = typeof v === 'string' ? v.replace(/\s+/g, ' ').trim() : '';
  return s && Array.from(s).length <= MAX_CLIENT_NAME ? s : null;
};

/* ── 一覧 ── */
export type ClientList = {
  ok: true;
  links: ClientLink[];
  /** larubot の一覧（今月の数・担当者の数つき）。聞けなかったときは null（控えだけで出す） */
  remote: RemoteClients | null;
};
/** エージェンシーの会社の、クライアントの会社。larubot に聞けたら、控えもそろえる */
export async function listClients(d: ClientDeps, agency: string): Promise<ClientList | { ok: false }> {
  const links = await clientLinksOf(d.db, agency);
  if (!links) return { ok: false };
  if (!d.larubot) return { ok: true, links, remote: null };
  let remote: RemoteClients;
  try { remote = await d.larubot.clients(agency); }
  catch (e) {
    console.error('[client-companies] larubot のクライアントの会社の一覧を読めません（控えで出します）', e instanceof LarubotApiError ? `${e.status} ${e.code}` : 'network');
    return { ok: true, links, remote: null };
  }
  const known = new Map(links.map((l) => [l.cid, l]));
  const now: ClientLink[] = [];
  for (const c of remote.clients) {
    const before = known.get(c.cid);
    known.delete(c.cid);
    const link: ClientLink = { cid: c.cid, agency, name: c.name || before?.name || '', ref: c.ref || before?.ref || '', state: c.state };
    now.push(link);
    // 変わっていない控えは読み書きしない（会社が多いと、画面を開くたびに重くなる）
    if (before && before.name === link.name && before.ref === link.ref && before.state === link.state) continue;
    if (!(await saveClientLink(d.db, link))) console.error('[client-companies] クライアントの会社の控えを書けません', c.cid);
    else if (before && before.state !== link.state) await refreshSites(d.db, link.cid);
  }
  // larubot の一覧に無い会社：消えた知らせ（company-deleted）が届くまでは、控えのまま出す（サイトが画面から見えなくならないように）
  now.push(...known.values());
  now.sort((a, b) => a.name.localeCompare(b.name, 'ja') || a.cid.localeCompare(b.cid));
  return { ok: true, links: now, remote };
}
/**
 * 定期の確かめ（/api/cron/config-check）：クライアントの会社の口（scope は hp.clients.write）に、いまの鍵で入れるか。
 * どれか 1 つの会社の一覧を読むだけで、何も作らない・変えない。エージェンシーのプランではない会社でも、larubot は「available: false」か 409 で答える＝口には入れている
 */
export async function clientsLinkState(d: ClientDeps): Promise<'ok' | 'refused' | 'unavailable' | 'not_used'> {
  if (!d.larubot) return 'not_used';
  const cid = await anyOwnCompany(d.db);
  if (!cid) return cid === null ? 'unavailable' : 'not_used';
  try { await d.larubot.clients(cid); return 'ok'; }
  catch (e) {
    if (!(e instanceof OAuthError)) return 'unavailable';
    if (e.code === 'not_agency' || e.code === 'not_found') return 'ok';
    return [400, 401, 403].includes(e.status) ? 'refused' : 'unavailable';
  }
}

/* ── 作る・名前を直す・やめる・また使う ── */
export async function addClient(d: ClientDeps, agency: string, q: { sub: string; name: string; ref: string }): Promise<{ ok: true; link: ClientLink } | ClientFail> {
  if (!d.larubot) return clientFail(new LarubotApiError('not_configured', 0));
  try {
    const c = await d.larubot.createClient(agency, q);
    const link: ClientLink = { cid: c.cid, agency, name: c.name || q.name, ref: c.ref || q.ref, state: c.state };
    // 控えを書けなくても、larubot には出来ている。一覧を開くとそろう（同じ ref で、もう一度作るを押しても、二重にはならない）
    if (!(await saveClientLink(d.db, link))) return { ok: false, status: 503, code: 'client_not_saved', error: '会社は作れましたが、控えを保存できませんでした。画面を読み込み直してください' };
    return { ok: true, link };
  } catch (e) { return clientFail(e); }
}
export async function changeClient(d: ClientDeps, link: ClientLink, q: { sub: string; name?: string; state?: 'active' | 'stopped' }): Promise<{ ok: true; link: ClientLink } | ClientFail> {
  if (!d.larubot) return clientFail(new LarubotApiError('not_configured', 0));
  try {
    const c = await d.larubot.changeClient(link.agency, link.cid, q);
    const next: ClientLink = { ...link, name: c.name || link.name, state: c.state };
    if (!(await saveClientLink(d.db, next))) return { ok: false, status: 503, code: 'client_not_saved', error: '変えましたが、控えを保存できませんでした。画面を読み込み直してください' };
    // 使っている・やめたが変わると、公開ページのチャットの窓が出る・消える
    if (next.state !== link.state) await refreshSites(d.db, link.cid);
    return { ok: true, link: next };
  } catch (e) { return clientFail(e); }
}

const plain = (e: unknown) => (e instanceof Error ? e.message : String((e as { message?: unknown } | null)?.message ?? e)).slice(0, 160);
function refreshPage(slug: string | null | undefined, revalidate: (path: string) => void = (p) => revalidatePath(p)) {
  if (!slug) return;
  try { revalidate(`/hp/${slug}`); } catch (e) { console.error('[client-companies] 公開ページを作り直せません', plain(e)); }
}
async function refreshSites(db: SupabaseClient, cid: string): Promise<void> {
  const { data } = await db.from('sites').select('slug').eq('company_public_id', cid).eq('published', true).limit(1000);
  for (const s of (data ?? []) as Array<{ slug: string | null }>) refreshPage(s.slug);
}

/* ── サイトを移す ── */
export type MoveResult = { ok: true } | { ok: false; code: 'not_found' | 'unavailable' | 'target_hold' };
/**
 * サイトを、エージェンシーの会社とクライアントの会社の間で移す。中身・URL・独自ドメイン・予約・問い合わせは、そのまま付いてくる。
 * 記事の公開先は、移す前に前の会社の分を片付け（前の会社にほかのサイトがあれば、そこへ替わる）、移したあとで新しい会社の分として登録する。
 * どちらの会社も、同じエージェンシーのものであることは、呼ぶ側で確かめておく
 */
export async function moveSite(db: SupabaseClient, q: { siteId: string; from: string; to: string }, deps: TargetDeps = {}): Promise<MoveResult> {
  if (q.from === q.to) return { ok: true };
  if (!(await releaseArticleTarget(db, q.from, q.siteId, 'site_unpublished', 'site_moved', deps))) return { ok: false, code: 'target_hold' };
  const { data, error } = await db.from('sites').update({ company_public_id: q.to }).eq('id', q.siteId).eq('company_public_id', q.from).select('id, slug, published').maybeSingle();
  if (error) {
    console.error('[client-companies] サイトを移せません', q.siteId, plain(error));
    await syncArticleTargetLater(db, q.from, 'site_move_failed', deps);
    return { ok: false, code: 'unavailable' };
  }
  if (!data) return { ok: false, code: 'not_found' };
  refreshPage((data as { slug: string | null }).slug, deps.revalidate);
  if ((data as { published: boolean }).published) await syncArticleTargetLater(db, q.to, 'site_moved', deps);
  // LARUbot とつないだ問い合わせの欄は、直した項目ごと、移した先の会社で作り直す（それまでは、HP の欄が出る）
  await syncSiteFormsLater(db, q.to, q.siteId, 'site_moved');
  console.info('[client-companies] サイトを移しました', q.siteId);
  return { ok: true };
}

/* ── 会社の集まり（エージェンシーの会社＋クライアントの会社） ── */
/** その会社が入る集まりの会社（いちばん前がエージェンシーの会社）。ふつうの会社は、その会社だけ。読めなければ null */
export async function familyCids(db: SupabaseClient, scope: { cid: string; agency?: string }): Promise<string[] | null> {
  const head = scope.agency ?? scope.cid;
  const links = await clientLinksOf(db, head);
  return links ? [head, ...links.map((l) => l.cid)] : null;
}
/** URL の長さに気をつけて、まとまりごとに読む */
export const chunks = <T,>(all: readonly T[], size = 150): T[][] => Array.from({ length: Math.ceil(all.length / size) }, (_, i) => all.slice(i * size, (i + 1) * size));

/**
 * サイトを増やせるか：上限（999）は、エージェンシーの会社とクライアントの会社を合わせて数える。
 * DB の関数（laruhp_create_site）は 1 つの会社の数だけを数えるので、ほかの会社の分を引いた上限を渡す。ふつうの会社では、上限のまま。
 * 読めなければ null
 */
export async function familySiteRoom(ctx: HpContext, limit: number): Promise<{ limit: number; full: false } | { full: true; count: number } | null> {
  if (ctx.scope.mode !== 'larubot' || !ctx.scope.cid) return { limit, full: false };
  const db = ctx.service() as unknown as SupabaseClient;
  const cids = await familyCids(db, { cid: ctx.scope.cid, agency: ctx.scope.agency });
  if (!cids) return null;
  if (cids.length === 1) return { limit, full: false };
  let others = 0, own = 0;
  for (const part of chunks(cids)) {
    const { data, error } = await db.from('sites').select('company_public_id').in('company_public_id', part).limit(5000);
    if (error) return null;
    for (const s of (data ?? []) as Array<{ company_public_id: string }>) if (s.company_public_id === ctx.scope.cid) own++; else others++;
  }
  return others + own >= limit ? { full: true, count: others + own } : { limit: limit - others, full: false };
}

/* ── その人は、エージェンシーの会社の人か（クライアントの会社だけに入っている担当者か） ── */
/** larubot の「わたしの会社」。parent_cid が付くのは、その親の会社にも入っている人だけ（「Web の返事 10」の 2-4・2-6） */
async function askParent(issuer: string, token: string, cid: string, fetchImpl: typeof fetch): Promise<boolean> {
  const res = await fetchImpl(`${larubotEndpoints(issuer).issuer}/api/v1/me/companies`, {
    headers: { authorization: `Bearer ${token}`, accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(5_000),
  });
  const body = res.ok ? await res.json().catch(() => null) as { companies?: unknown } | null : null;
  if (!Array.isArray(body?.companies)) throw new Error('me_companies');
  const mine = (body.companies as Array<Record<string, unknown>>).find((c) => c.cid === cid);
  return typeof mine?.parent_cid === 'string' && !!mine.parent_cid;
}
type Ask = { issuer: string; token: string; fetchImpl: typeof fetch };
const agencyPerson = remember(5 * 60_000, (sub: string, cid: string, _ask: Ask) => { void _ask; return `${sub}|${cid}`; },
  (_sub: string, cid: string, ask: Ask) => askParent(ask.issuer, ask.token, cid, ask.fetchImpl));

/**
 * クライアントの会社に入っている担当者（エージェンシーの会社の人ではない）か。
 * サイトを増やす操作は、エージェンシーの会社の上限を使うので、担当者にはさせない。ふつうの会社では、いつも false。確かめられなければ null
 */
export async function isClientStaff(ctx: HpContext, deps: { issuer?: string; fetchImpl?: typeof fetch } = {}): Promise<boolean | null> {
  const s = ctx.scope;
  if (s.mode !== 'larubot' || !s.agency || !s.cid || s.viaAgency) return false;
  const issuer = deps.issuer ?? process.env.LARUBOT_ISSUER;
  if (!issuer || !ctx.larubotToken) return null;
  try { return !(await agencyPerson(s.userId, s.cid, { issuer, token: ctx.larubotToken.value, fetchImpl: deps.fetchImpl ?? fetch })); }
  catch { return null; }
}

/** クライアントの会社の担当者が、サイトを増やそうとしたとき（増やせるのはエージェンシーの会社の人だけ）。増やしてよければ null */
export async function staffAddRefusal(ctx: HpContext, what = 'サイトを増やす'): Promise<Response | null> {
  const staff = await isClientStaff(ctx);
  if (staff === false) return null;
  if (staff === null) return NextResponse.json({ error: '権限を確認できませんでした。少し時間をおいてもう一度お試しください', code: 'staff_unknown' }, { status: 503 });
  return NextResponse.json({ error: `${what}のは、サイトを預かっている代理店の方だけができます。代理店の方にお願いしてください`, code: 'client_staff' }, { status: 403 });
}
