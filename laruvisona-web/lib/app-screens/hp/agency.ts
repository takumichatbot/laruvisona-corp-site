/* HP の画面の記述：代理店（エージェンシーのプラン）。2026-12-17・12-27（クライアントの会社）

  Web の /laruHP/agency と同じ仕事（/api/agency・/api/agency/clients/[id]・/api/agency/companies・/api/agency/sites/[id]・/api/agency/admin-domain をそのまま使う）。
  ・hp.agency         … クライアントの会社（今月の数・未読）・まだ分けていないサイト・まだ見ていない問い合わせ
  ・版 8 からのアプリでは、これが HP のタブの最初の画面（agencyTop）：預かっているサイトの全部・サイトを追加・クライアントを追加。サイトを押すと、そのサイトのホーム
  ・hp.agency.company … クライアントの会社 1 つ（開く・サイト・担当者・名前を直す・やめる）
  ・hp.agency.client  … 1 つのサイトの、クライアントの情報（名前・メール・電話・メモ）と数字。会社を分ける・移す。サイトのホーム・問い合わせ・編集へ
  ・hp.agency.brand   … ブランド（屋号・ロゴ・色・編集の画面のロゴ）と、管理画面の独自ドメイン（DNS の向け先）
  LARU アカウントでは会社ごと：ブランドと管理ドメイン・クライアントの会社は会社の admin、クライアントの情報は admin と member が変えられる。
  クライアントの会社の中（サイト・チャット・記事）は、アプリがその会社に切り替えて開く（行き先の company。画面の記述の版 6 から。前の版には、切り替え方を書く）。
  エージェンシーのプランでないときは、プランの案内を出す（隠さない）。
*/
import { randomUUID } from 'node:crypto';
import { appOrigin } from '@/lib/public-site-url';
import { canWrite, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import { CARD_VER, COMPANY_VER, count, doPath, fieldError, isUuid, longDate, notFound, shortTime, toScreen, vText, type Action, type Block, type Field, type Ref, type Row, type Screen } from '../wire';
import { bareUrl, publicUrl } from './common';

type Client = { name: string; email: string; phone: string; note: string };
type AgencySite = {
  id: string; name: string; slug: string | null; published: boolean; view_count: number; updated_at: string; created_at: string;
  custom_domain: string | null; client: Client; larubot: { on: boolean; plan: string | null; public_id: string | null };
  contacts: { total: number; unread: number };
  /** どの会社のサイトか（LARU アカウントの形だけ） */
  company?: string;
};
/** クライアントの会社（数は、larubot に聞けなかったときは null） */
type Company = {
  cid: string; name: string; state: 'active' | 'stopped'; members: number | null; ai_replies: number | null; articles: number | null;
  created_at: string | null; stopped_at: string | null; sites: number; unread: number;
};
type Meter = { used: number; included: number | null; left: number | null; resets_on: string | null } | null;
type Brand = { brand_name: string | null; logo_url: string | null; accent: string | null; builder_logo_url: string | null; admin_domain: string | null };
type Agency = { allowed: false } | {
  allowed: true; mode: 'supabase' | 'larubot'; canEdit: boolean; canEditClients: boolean;
  brand: Brand; brandReady: boolean; domainAvailable: boolean; cnameTarget: string; sites: AgencySite[];
  self?: string; clients?: Company[]; clientsLive?: boolean; canAddClients?: boolean;
  usage?: { ai_replies: Meter; articles: Meter };
  inbox?: Array<{ id: string; site_id: string; company: string; name: string; type: 'contact' | 'booking'; created_at: string }>;
};

async function agencyOf(e: Env): Promise<Agency> {
  return need(await e.api('GET', '/api/agency'), '代理店の画面を読み込めませんでした。') as Agency;
}
function planNote(screen: string): Screen {
  return {
    screen, title: 'クライアント管理',
    blocks: [{ type: 'note', tone: 'info', title: 'エージェンシープランの機能です',
      text: '預かっているクライアントのサイトを、1 つのアカウントでまとめて持つための画面です（999 サイトまで・クライアントごとの会社・ブランドの差し替え・管理画面の独自ドメイン）。',
      action: { label: 'プランを見る', open: { plans: 'hp' } } }],
  };
}
const imageUrl = (u: string | null) => (u && /^https:\/\//.test(u) ? u : u && /^\/[^/]/.test(u) ? `${appOrigin()}${u}` : null);

/* ── 会社を切り替えて開く ── */
const canSwitch = (e: Env) => (e.ver ?? 1) >= COMPANY_VER;
/** その会社の画面を開く行き先。自分の会社なら、そのまま。切り替えられない前の版のアプリでは null */
function inCompany(e: Env, a: { self?: string }, company: string | undefined, then: Exclude<Ref, { company: string }>): Ref | null {
  if (!company || company === a.self) return then;
  return canSwitch(e) ? { company, then } : null;
}
const HOW_TO_SWITCH = '右上のアカウント →「会社の切り替え」で、この会社を選ぶと開けます（アプリを新しい版にすると、ここから 1 回で開けます）。';
const nameField = (value = ''): Field => ({ key: 'name', label: '会社の名前', type: 'text', value, max: 100, required: true, placeholder: '例：見本設備 株式会社' });
const MOVE_NOTES = 'サイトの内容・URL・独自ドメイン・予約・問い合わせは、そのまま移ります。サイトのチャットは、移した先の会社のものに替わります（はじめは答えが空なので、移したあとに入れてください）。ショップ・予約の事前決済を使っているサイトは、移した先の会社で入金先の登録が済むまで、販売と事前決済が止まります。';

/* ── 一覧 ── */
const SORTS: Record<string, { label: string; by: (a: AgencySite, b: AgencySite) => number }> = {
  updated: { label: '最後に直した順', by: (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) },
  name: { label: 'クライアント名', by: (a, b) => (a.client.name || a.name).localeCompare(b.client.name || b.name, 'ja') },
  views: { label: '訪問の多い順', by: (a, b) => b.view_count - a.view_count },
  contacts: { label: '問い合わせの多い順', by: (a, b) => b.contacts.total - a.contacts.total },
};
const meter = (m: Meter | undefined, unit: string) => (m ? { value: count(m.used), ...(m.included === null ? {} : { hint: `今月・${count(m.included)} ${unit}まで` }) } : { value: '—' });
const siteRow = (s: AgencySite, open: Ref): Row => {
  const url = publicUrl(s);
  // 2 行目：サイト（クライアント名があるとき）か公開の URL と、数字。右の小さな字：最後に直した日（アプリの行の右は短い字だけ）
  return {
    id: s.id,
    title: s.client.name || s.name,
    sub: [s.client.name ? s.name : url ? bareUrl(url) : null, `訪問 ${count(s.view_count)}`, `問い合わせ ${count(s.contacts.total)}${s.contacts.unread ? `（未読 ${count(s.contacts.unread)}）` : ''}`].filter(Boolean).join('・'),
    meta: shortTime(s.updated_at).split(' ')[0],
    badge: { text: s.published ? '公開中' : '下書き', tone: s.published ? 'soft' : 'line' },
    ...(s.contacts.unread ? { unread: true } : {}),
    open,
  };
};
const companyRow = (c: Company): Row => ({
  id: c.cid, title: c.name || '名前のない会社',
  sub: c.state === 'stopped' ? 'やめています（内容は残っています）'
    : [`サイト ${count(c.sites)}`, c.ai_replies === null ? null : `AI の返事 ${count(c.ai_replies)}`, c.articles === null ? null : `記事 ${count(c.articles)}`, c.unread ? `未読 ${count(c.unread)}` : null].filter(Boolean).join('・'),
  ...(c.state === 'stopped' ? { badge: { text: 'やめています', tone: 'line' as const } } : {}),
  ...(c.unread ? { unread: true } : {}),
  open: toScreen('hp.agency.company', { cid: c.cid }),
});

/** クライアントの会社を作る（名前を聞く）。then=site：続けて、その会社のサイトを作る */
const addCompany = (label: string, then?: 'site'): Action => ({ label, method: 'POST', path: doPath('agency.company.add', then ? { then } : {}), body: { requestId: randomUUID() }, input: [nameField()] });
/** まだ見ていない問い合わせ・予約（全部の会社から）。押すと、その会社に切り替えて、その 1 件を開く */
function inboxList(e: Env, a: Extract<Agency, { allowed: true }>, max = 8): Block | null {
  if (!a.inbox?.length) return null;
  const name = (cid: string) => (cid === a.self ? null : (a.clients ?? []).find((c) => c.cid === cid)?.name ?? null);
  return { type: 'list', id: 'inbox', title: 'まだ見ていない問い合わせ・予約', items: a.inbox.slice(0, max).map((i) => ({
    id: i.id, title: i.name || '名前なし', unread: true, meta: shortTime(i.created_at).split(' ')[0],
    sub: [i.type === 'booking' ? '予約' : '問い合わせ', name(i.company), a.sites.find((s) => s.id === i.site_id)?.name].filter(Boolean).join('・'),
    open: inCompany(e, a, i.company, toScreen('hp.contact', { site: i.site_id, id: i.id }) as Exclude<Ref, { company: string }>) ?? toScreen('hp.agency.company', { cid: i.company }),
  })) };
}

/**
 * HP のタブの最初の画面（エージェンシーのプラン・版 8 から）。2026-12-30
 * オーナーの希望：最初のページはサイトを選べて、サイトを追加できる。今までの最初の画面は、サイトを押したときに出る。
 * クライアント管理の画面と同じ仕事なので、2 つに分けずに、ここを 1 つの入口にする
 */
export async function agencyTop(e: Env): Promise<Screen> {
  const a = await agencyOf(e);
  if (!a.allowed) return planNote('hp.home');
  const clients = a.clients ?? [], active = clients.filter((c) => c.state === 'active'), admin = isAdmin(e.ctx);
  const nameOf = (cid: string | undefined) => (!cid || cid === a.self ? '' : clients.find((c) => c.cid === cid)?.name ?? '');
  const q = (e.params.q ?? '').trim().toLowerCase(), sort = SORTS[e.params.sort ?? ''] ? e.params.sort! : 'updated';
  const status = e.params.status === 'published' || e.params.status === 'draft' ? e.params.status : '';
  const who = e.params.who === 'self' || clients.some((c) => c.cid === e.params.who) ? e.params.who! : '';
  const shown = a.sites
    .filter((s) => (status === 'published' ? s.published : status === 'draft' ? !s.published : true))
    .filter((s) => (who === 'self' ? !s.company || s.company === a.self : who ? s.company === who : true))
    .filter((s) => !q || [s.name, s.client.name, s.client.email, s.custom_domain ?? '', s.slug ?? '', nameOf(s.company)].some((x) => x.toLowerCase().includes(q)))
    .sort(SORTS[sort].by);
  const unread = a.sites.reduce((n, s) => n + s.contacts.unread, 0), live = a.sites.filter((s) => s.published).length;
  const blocks: Block[] = [];
  const top: Action[] = [
    ...(admin ? [{ label: 'サイトを追加', style: 'primary' as const, open: toScreen('hp.sites.add') }] : []),
    ...(a.mode === 'larubot' && a.canEdit && a.canAddClients ? [addCompany('クライアントを追加')] : []),
  ];
  if (top.length) blocks.push({ type: 'buttons', items: top });
  blocks.push({ type: 'stats', items: [
    { label: '公開中', value: count(live), hint: `${count(a.sites.length)} サイトのうち` },
    { label: '未読の問い合わせ', value: count(unread) },
    ...(a.mode === 'larubot' ? [{ label: 'AI の返事', ...meter(a.usage?.ai_replies, '回') }, { label: '記事', ...meter(a.usage?.articles, '本') }] : [{ label: '累計の訪問', value: count(a.sites.reduce((n, s) => n + s.view_count, 0)) }]),
  ] });
  if (a.clientsLive === false && clients.length) blocks.push({ type: 'note', tone: 'warn', text: 'いまは、今月の数（AI の返事・記事・担当者）を読み込めません。サイトの編集や問い合わせの確認は、ふだんどおり使えます。' });
  const inbox = inboxList(e, a, 5);
  if (inbox) blocks.push(inbox);
  blocks.push({
    type: 'list', id: 'clients', title: 'サイト',
    items: shown.map((s): Row => {
      const url = publicUrl(s), home = toScreen('hp.home', { site: s.id }) as Exclude<Ref, { company: string }>;
      return {
        id: s.id, title: s.name,
        sub: [nameOf(s.company) || s.client.name || (url ? bareUrl(url) : null), `訪問 ${count(s.view_count)}`, `問い合わせ ${count(s.contacts.total)}${s.contacts.unread ? `（未読 ${count(s.contacts.unread)}）` : ''}`].filter(Boolean).join('・'),
        meta: shortTime(s.updated_at).split(' ')[0], badge: { text: s.published ? '公開中' : '下書き', tone: s.published ? 'soft' : 'line' },
        ...(s.contacts.unread ? { unread: true } : {}),
        open: inCompany(e, a, s.company, home) ?? toScreen('hp.agency.client', { site: s.id }),
      };
    }),
    counts: { all: a.sites.length, shown: shown.length },
    ...(a.sites.length > 6 ? {
      search: { key: 'q', placeholder: 'サイト・クライアントの名前でさがす', value: e.params.q ?? '' },
      filters: [
        { key: 'status', label: '公開', value: status, options: [{ value: '', label: 'すべて' }, { value: 'published', label: '公開中' }, { value: 'draft', label: '下書き' }] },
        ...(clients.length ? [{ key: 'who', label: 'クライアント', value: who, options: [{ value: '', label: 'すべて' }, { value: 'self', label: '自分の会社' }, ...clients.map((c) => ({ value: c.cid, label: c.name || '名前のない会社' }))] }] : []),
        { key: 'sort', label: '並べ方', value: sort, options: Object.entries(SORTS).map(([value, x]) => ({ value, label: x.label })) },
      ],
    } : {}),
    empty: a.sites.length ? '条件に合うサイトは、ありません。' : 'まだサイトがありません。「サイトを追加」から作れます。',
  });
  if (a.mode === 'larubot') blocks.push({
    type: 'list', id: 'companies', title: 'クライアントの会社',
    items: [...clients].sort((x, y) => Number(x.state === 'stopped') - Number(y.state === 'stopped')).map(companyRow),
    empty: 'お客さまごとに会社を分けると、チャットの答え・会話・記事・担当者が、そのお客さまだけのものになります。追加の料金はかかりません。',
  });
  blocks.push({ type: 'list', id: 'agency-more', title: '代理店の設定', items: [
    { id: 'brand', title: 'ブランドと管理画面のドメイン', sub: '屋号・ロゴ・色を、あなたのものにする', open: toScreen('hp.agency.brand') },
    { id: 'plan', title: 'プラン：エージェンシー', sub: '変更・解約・購入の復元', open: { plans: 'hp' } },
  ] });
  return { screen: 'hp.sites', title: 'LARU HP', sub: [clients.length ? `${count(active.length)} 社` : '', `${count(a.sites.length)} サイト`].filter(Boolean).join('・'), blocks };
}
/** サイトを追加：だれのサイトか（自分の会社・クライアントの会社・新しいクライアント） */
export async function whoseSite(e: Env): Promise<Block | null> {
  const a = await agencyOf(e);
  if (!a.allowed || a.mode !== 'larubot') return null;
  const make = { native: 'hp.new-site' as const, id: 'new' }, clients = (a.clients ?? []).filter((c) => c.state === 'active');
  return { type: 'list', id: 'whose', title: 'だれのサイトですか', items: [
    { id: 'self', title: '自分の会社', sub: clients.length ? '自分たちのサイト・まだ会社を分けていないクライアントのサイト' : 'あとで、クライアントごとの会社に分けられます', open: make },
    ...clients.map((c): Row => ({ id: c.cid, title: c.name || '名前のない会社', sub: c.sites ? `いまのサイト ${count(c.sites)}` : 'まだサイトがありません', open: { company: c.cid, then: make } })),
  ], ...(a.canEdit && a.canAddClients ? { add: addCompany('新しいクライアントのサイト', 'site') } : {}) };
}

async function agencyScreen(e: Env): Promise<Screen> {
  // 版 8 からのアプリでは、HP のタブの最初の画面と同じもの（同じ仕事の画面を 2 つ出さない）
  if ((e.ver ?? 1) >= CARD_VER) return agencyTop(e);
  const a = await agencyOf(e);
  if (!a.allowed) return planNote('hp.agency');
  const status = e.params.status === 'published' || e.params.status === 'draft' ? e.params.status : '';
  const sort = SORTS[e.params.sort ?? ''] ? e.params.sort! : 'updated';
  const q = (e.params.q ?? '').trim().toLowerCase();
  const clients = a.clients ?? [];
  const mine = (s: AgencySite) => !s.company || s.company === a.self;
  const all = a.sites.filter(mine);
  const hit = (s: AgencySite) => !q || [s.name, s.client.name, s.client.email, s.custom_domain ?? '', s.slug ?? ''].some((x) => x.toLowerCase().includes(q));
  const shown = all
    .filter((s) => (status === 'published' ? s.published : status === 'draft' ? !s.published : true))
    .filter(hit)
    .sort(SORTS[sort].by);
  const unread = a.sites.reduce((n, s) => n + s.contacts.unread, 0);
  const active = clients.filter((c) => c.state === 'active');
  const blocks: Block[] = [];
  blocks.push({ type: 'stats', items: clients.length ? [
    { label: 'クライアントの会社', value: count(active.length) },
    { label: '未読の問い合わせ', value: count(unread) },
    { label: 'AI の返事', ...meter(a.usage?.ai_replies, '回') },
    { label: '記事', ...meter(a.usage?.articles, '本') },
  ] : [
    { label: 'クライアント', value: count(all.length) },
    { label: '公開中', value: count(all.filter((s) => s.published).length) },
    { label: '累計の訪問', value: count(all.reduce((n, s) => n + s.view_count, 0)) },
    { label: '問い合わせ', value: count(all.reduce((n, s) => n + s.contacts.total, 0)), ...(unread ? { hint: `未読 ${count(unread)}` } : {}) },
  ] });
  if (a.clientsLive === false && clients.length) blocks.push({ type: 'note', tone: 'warn', text: 'いまは、今月の数（AI の返事・記事・担当者）を読み込めません。サイトの編集や問い合わせの確認は、ふだんどおり使えます。' });

  // まだ見ていない問い合わせ・予約（全部の会社から）。押すと、その会社に切り替えて、その 1 件を開く
  const companyName = (cid: string) => clients.find((c) => c.cid === cid)?.name ?? '';
  if (a.inbox?.length && clients.length) {
    blocks.push({ type: 'list', id: 'inbox', title: 'まだ見ていない問い合わせ・予約', items: a.inbox.map((i) => ({
      id: i.id, title: i.name || '名前なし', unread: true, meta: shortTime(i.created_at).split(' ')[0],
      sub: [i.type === 'booking' ? '予約' : '問い合わせ', companyName(i.company), a.sites.find((s) => s.id === i.site_id)?.name].filter(Boolean).join('・'),
      open: inCompany(e, a, i.company, toScreen('hp.contact', { site: i.site_id, id: i.id }) as Exclude<Ref, { company: string }>) ?? toScreen('hp.agency.company', { cid: i.company }),
    })) });
  }

  const companies = a.mode === 'larubot';
  const companyList: Block | null = !companies ? null : {
    type: 'list', id: 'companies', title: 'クライアントの会社',
    items: clients.filter((c) => !q || c.name.toLowerCase().includes(q) || a.sites.some((s) => s.company === c.cid && hit(s)))
      .sort((x, y) => Number(x.state === 'stopped') - Number(y.state === 'stopped')).map(companyRow),
    ...(clients.length > 6 ? { search: { key: 'q', placeholder: '会社・サイトの名前でさがす', value: e.params.q ?? '' } } : {}),
    empty: clients.length ? '当てはまる会社は、ありません。'
      : 'お客さまごとに会社を分けると、チャットの答え・会話・記事・担当者が、そのお客さまだけのものになります。追加の料金はかかりません。',
    ...(a.canEdit && a.canAddClients ? { add: { label: 'クライアントを追加', method: 'POST' as const, path: doPath('agency.company.add'), body: { requestId: randomUUID() }, input: [nameField()] } } : {}),
  };
  // 会社に分けてあるサイトは、会社の行から開く。ここに並ぶのは、自分の会社のサイト
  const siteList: Block | null = clients.length && !all.length ? null : {
    type: 'list', id: 'clients', title: clients.length ? 'まだ分けていないサイト' : 'クライアントのサイト', items: shown.map((s) => siteRow(s, toScreen('hp.agency.client', { site: s.id }))),
    counts: { all: all.length, shown: shown.length },
    ...(clients.length > 6 ? {} : { search: { key: 'q', placeholder: 'クライアント名・サイト名・メールでさがす', value: e.params.q ?? '' } }),
    filters: [
      { key: 'status', label: '公開', value: status, options: [{ value: '', label: 'すべて' }, { value: 'published', label: '公開中' }, { value: 'draft', label: '下書き' }] },
      { key: 'sort', label: '並べ方', value: sort, options: Object.entries(SORTS).map(([value, x]) => ({ value, label: x.label })) },
    ],
    empty: all.length ? '条件に合うサイトは、ありません。' : 'まだクライアントのサイトがありません。「新しいクライアントのサイトを作る」から作れます。',
  };
  // 会社を分けている代理店では会社が先。まだ分けていないうちは、今までどおりサイトが先
  for (const b of clients.length ? [companyList, siteList] : [siteList, companyList]) if (b) blocks.push(b);
  const buttons = [
    { label: 'ブランドと管理画面のドメイン', open: toScreen('hp.agency.brand') },
    ...(isAdmin(e.ctx) ? [{ label: '新しいクライアントのサイトを作る', open: { native: 'hp.new-site' as const, id: 'new' } }] : []),
  ];
  blocks.push({ type: 'buttons', items: buttons });
  return { screen: 'hp.agency', title: 'クライアント管理', sub: clients.length ? `${count(active.length)} 社・${count(a.sites.length)} サイト` : `${count(all.length)} サイト`, blocks };
}

/* ── クライアントの会社 1 つ ── */
const larubotUrl = (path: string, cid: string) => `https://larubot.tokyo${path}?laru_co=${encodeURIComponent(cid)}`;
async function companyScreen(e: Env): Promise<Screen> {
  const a = await agencyOf(e);
  if (!a.allowed) return planNote('hp.agency.company');
  const c = (a.clients ?? []).find((x) => x.cid === e.params.cid);
  if (!c) throw notFound('クライアントの会社が見つかりませんでした。');
  const sites = a.sites.filter((s) => s.company === c.cid);
  const active = c.state === 'active';
  const sw = canSwitch(e);
  const blocks: Block[] = [];
  if (!active) blocks.push({ type: 'note', tone: 'info', title: 'やめている会社です', text: 'チャットと、記事の自動の作成は止まっています。サイト・教えた答え・会話・記事は残っています。「また使う」で元に戻せます。' });
  blocks.push({ type: 'stats', items: [
    { label: 'サイト', value: count(sites.length) },
    { label: '未読の問い合わせ', value: count(c.unread) },
    { label: 'AI の返事（今月）', value: c.ai_replies === null ? '—' : count(c.ai_replies) },
    { label: '記事（今月）', value: c.articles === null ? '—' : count(c.articles) },
  ] });
  // この会社の中を開く（アプリが会社を切り替える。チャット・SEO のタブも、この会社のものになる）
  if (sw) {
    blocks.push({ type: 'buttons', items: [
      { label: 'この会社を開く', style: 'primary', open: { company: c.cid } },
      ...(isAdmin(e.ctx) && active ? [{ label: '担当者を招待', open: { company: c.cid, then: { laru: { service: 'account' as const, screen: 'account.team' } } } }] : []),
    ] });
  } else {
    blocks.push({ type: 'note', tone: 'info', title: 'この会社を開くには', text: HOW_TO_SWITCH });
    if (isAdmin(e.ctx) && active) blocks.push({ type: 'buttons', items: [{ label: '担当者を招待（larubot.tokyo）', open: { url: larubotUrl('/settings/team', c.cid) } }] });
  }
  blocks.push({ type: 'list', id: 'sites', title: 'この会社のサイト', items: sites.map((s) => siteRow({ ...s, client: { ...s.client, name: '' } }, toScreen('hp.agency.client', { site: s.id }))),
    empty: 'サイトはまだありません。「この会社を開く」から作るか、「まだ分けていないサイト」から移せます。' });
  blocks.push({ type: 'kv', rows: [
    { label: '担当者', value: c.members === null ? '—' : c.members ? `${count(c.members)} 人` : 'まだいません' },
    ...(c.created_at ? [{ label: '作った日', value: longDate(c.created_at) }] : []),
    ...(c.stopped_at && !active ? [{ label: 'やめた日', value: longDate(c.stopped_at) }] : []),
  ] });
  if (a.canEdit) {
    blocks.push({ type: 'form', id: 'company', title: '会社の名前', help: '通知や、会社の切り替えの一覧に出る名前です。', fields: [nameField(c.name)],
      submit: { label: '保存', method: 'PATCH', path: doPath('agency.company.rename', { cid: c.cid }) } });
    blocks.push({ type: 'buttons', items: [active
      ? { label: 'この会社をやめる', style: 'danger', method: 'PATCH', path: doPath('agency.company.state', { cid: c.cid }), body: { state: 'stopped' },
        confirm: { title: `「${c.name}」をやめますか？`, text: 'この会社のチャットと、記事の自動の作成が止まります。サイトの公開は続き、教えた答え・会話・記事も残ります。「また使う」で、いつでも元に戻せます。', ok: 'やめる' } }
      : { label: 'また使う', style: 'primary', method: 'PATCH', path: doPath('agency.company.state', { cid: c.cid }), body: { state: 'active' },
        confirm: { title: `「${c.name}」をまた使いますか？`, text: 'チャットと記事の作成を、また使えるようにします。', ok: 'また使う' } }] });
  }
  return { screen: 'hp.agency.company', title: c.name || 'クライアントの会社', sub: active ? '使っています' : 'やめています', blocks };
}

/* ── クライアントのサイト 1 つ ── */
async function clientScreen(e: Env): Promise<Screen> {
  const id = e.params.site;
  if (!isUuid(id)) throw notFound('サイトが見つかりませんでした。');
  const a = await agencyOf(e);
  if (!a.allowed) return planNote('hp.agency.client');
  const s = a.sites.find((x) => x.id === id);
  if (!s) throw notFound('サイトが見つかりませんでした。');
  const url = publicUrl(s);
  const company = (a.clients ?? []).find((c) => c.cid === s.company) ?? null;
  const blocks: Block[] = [];
  blocks.push({ type: 'kv', rows: [
    { label: 'サイト', value: s.name },
    ...(company ? [{ label: '会社', value: company.name || '名前のない会社' }] : []),
    { label: '状態', value: s.published ? '公開中' : '下書き', kind: 'badge' },
    ...(url ? [{ label: s.published ? 'URL' : '公開したときの URL', value: url, kind: (s.published ? 'url' : 'text') as 'url' | 'text' }] : []),
    { label: '累計の訪問', value: count(s.view_count) },
    { label: '問い合わせ', value: `${count(s.contacts.total)} 件${s.contacts.unread ? `（未読 ${count(s.contacts.unread)}）` : ''}` },
    { label: '作った日', value: longDate(s.created_at) },
  ] });
  // 中を開くボタン：クライアントの会社のサイトは、その会社に切り替えてから
  const go = (then: Exclude<Ref, { company: string }>) => inCompany(e, a, s.company, then);
  const inside: Action[] = [
    { label: 'このサイトのホーム', style: 'primary' as const, open: go(toScreen('hp.home', { site: s.id }) as Exclude<Ref, { company: string }>) ?? undefined },
    { label: '問い合わせ', open: go(toScreen('hp.contacts', { site: s.id }) as Exclude<Ref, { company: string }>) ?? undefined },
    ...(canWrite(e.ctx) ? [{ label: '編集する', open: go({ native: 'hp.editor' as const, id: s.id }) ?? undefined }] : []),
  ].filter((x) => x.open);
  const buttons: Action[] = [...inside, ...(s.published && url ? [{ label: 'サイトを見る', open: { url } }] : [])];
  if (buttons.length) blocks.push({ type: 'buttons', items: buttons });
  if (!inside.length) blocks.push({ type: 'note', tone: 'info', title: 'このサイトを開くには', text: HOW_TO_SWITCH.replace('この会社', `「${company?.name ?? 'この会社'}」`) });

  const ro = !a.canEditClients;
  const fields: Field[] = [
    { key: 'clientName', label: 'クライアント名', type: 'text', value: s.client.name, max: 100, placeholder: '例：山田商店', readonly: ro },
    { key: 'clientEmail', label: 'メール', type: 'text', input: 'email', value: s.client.email, max: 254, placeholder: 'client@example.com', readonly: ro },
    { key: 'clientPhone', label: '電話', type: 'text', input: 'tel', value: s.client.phone, max: 40, placeholder: '090-0000-0000', readonly: ro },
    { key: 'clientNote', label: 'メモ', type: 'textarea', value: s.client.note, max: 2000, placeholder: '契約の内容・気をつけることなど', readonly: ro },
  ];
  blocks.push({
    type: 'form', id: 'client', title: 'クライアントの情報', help: '代理店の中だけで使うメモです。サイトにも、クライアントの会社の担当者にも出ません。', fields,
    ...(ro ? {} : { submit: { label: '保存', method: 'PATCH' as const, path: doPath('agency.client', { site: s.id }) } }),
  });
  if (s.client.email || s.client.phone) {
    blocks.push({ type: 'kv', title: 'クライアントへの連絡', rows: [
      ...(s.client.email ? [{ label: 'メール', value: s.client.email, kind: 'email' as const }] : []),
      ...(s.client.phone ? [{ label: '電話', value: s.client.phone, kind: 'tel' as const }] : []),
    ] });
  }
  if (a.mode === 'larubot') {
    if (!company) blocks.push({ type: 'note', tone: 'info', title: '会社を分ける',
      text: 'このサイト専用の会社を作って、サイトを移します。チャットの答え・会話・記事・担当者が、このクライアントだけのものになります。追加の料金はかかりません。' });
    const others = (a.clients ?? []).filter((c) => c.state === 'active' && c.cid !== s.company);
    const move: Action[] = !a.canEdit ? [] : [
      ...(!company && a.canAddClients ? [{ label: '会社を分ける', style: 'primary' as const, method: 'POST' as const, path: doPath('agency.company.split', { site: s.id }), input: [{ ...nameField(s.client.name || s.name), help: MOVE_NOTES }] }] : []),
      ...(company || others.length ? [{ label: company ? 'ほかの会社へ移す' : '今ある会社へ移す', method: 'PUT' as const, path: doPath('agency.site.move', { site: s.id }),
        input: [{ key: 'company', label: '移す先', type: 'select' as const, required: true, value: null, help: MOVE_NOTES,
          options: [...(company ? [{ value: 'self', label: '代理店の会社（分けていない形に戻す）' }] : []), ...others.map((c) => ({ value: c.cid, label: c.name || c.cid }))] }] }] : []),
    ];
    if (move.length) blocks.push({ type: 'buttons', items: move });
  }
  return { screen: 'hp.agency.client', title: s.client.name || s.name, ...(s.client.name ? { sub: s.name } : {}), blocks };
}

/* ── ブランドと管理画面のドメイン ── */
async function brandScreen(e: Env): Promise<Screen> {
  const a = await agencyOf(e);
  if (!a.allowed) return planNote('hp.agency.brand');
  const b = a.brand;
  const ro = !a.canEdit || !a.brandReady;
  const blocks: Block[] = [];
  if (!a.brandReady) blocks.push({ type: 'note', tone: 'warn', text: 'ブランドと管理画面のドメインの保存を準備しています。少し時間をおいてから、もう一度開いてください。' });
  else if (!a.canEdit) blocks.push({ type: 'note', tone: 'info', text: 'ブランドと管理画面のドメインを変えられるのは、会社の管理者です。' });
  const logo = imageUrl(b.logo_url);
  const builderLogo = imageUrl(b.builder_logo_url);
  blocks.push({
    type: 'form', id: 'brand', title: 'ブランド（ホワイトラベル）',
    help: 'Web の管理画面の左上と色を、あなたのブランドに差し替えます。LARU アプリの見た目は変わりません。',
    fields: [
      { key: 'brand_name', label: '屋号・ブランド名', type: 'text', value: b.brand_name ?? '', max: 80, placeholder: '例：〇〇制作所', readonly: ro },
      { key: 'logo_url', label: 'ロゴ', type: 'image', file_id: b.logo_url, url: logo, accept: 'image/*', max_mb: 5, readonly: ro },
      { key: 'accent', label: 'アクセント色', type: 'color', value: b.accent ?? '#0369a1', readonly: ro },
      { key: 'builder_logo_url', label: '編集の画面のロゴ', help: 'Web の編集の画面の左上に出すロゴです。', type: 'image', file_id: b.builder_logo_url, url: builderLogo, accept: 'image/*', max_mb: 5, readonly: ro },
    ],
    ...(ro ? {} : { submit: { label: 'ブランドを保存', method: 'PATCH' as const, path: doPath('agency.brand') } }),
  });
  blocks.push({
    type: 'form', id: 'domain', title: '管理画面の独自ドメイン',
    help: a.mode === 'larubot'
      ? 'このドメインで開いた Web の管理画面は、LARU アカウントでログインします（ログインの画面は LARU のものです）。入ったあとは、この会社のサイトだけを扱えます。空にして保存すると外します。'
      : '空にして保存すると外します。',
    fields: [{ key: 'domain', label: 'ドメイン', type: 'text', input: 'url', value: b.admin_domain ?? '', max: 253, placeholder: 'admin.example.com', readonly: ro || !a.domainAvailable }],
    ...(ro || !a.domainAvailable ? {} : { submit: { label: 'ドメインを保存', method: 'PUT' as const, path: doPath('agency.domain') } }),
  });
  if (!a.domainAvailable) blocks.push({ type: 'note', tone: 'info', text: 'いまは独自ドメインをつなげません。時間をおいてから、もう一度お試しください。' });
  if (a.cnameTarget) blocks.push({ type: 'copy', label: 'DNS の CNAME の向け先', text: a.cnameTarget, help: '保存したあと、ドメインの DNS に CNAME を設定してください（反映まで数分〜数時間かかることがあります）。' });
  if (b.admin_domain) blocks.push({ type: 'buttons', items: [{ label: '管理画面を開く', open: { url: `https://${b.admin_domain}/` } }] });
  return { screen: 'hp.agency.brand', title: 'ブランドと管理画面のドメイン', blocks };
}

/* ── 操作 ── */
/** 会社の名前（空なら、欄の下に断りを出す） */
function nameOf(e: OpEnv): string {
  const name = (vText(e.values, 'name') ?? '').trim();
  if (!name) throw fieldError('name', '会社の名前を入れてください。');
  return name;
}
const cidOf = (e: OpEnv): string => { const c = e.params.cid; if (!c || c.length > 200) throw notFound('クライアントの会社が見つかりませんでした。'); return encodeURIComponent(c); };
const ops: Module['ops'] = {
  'agency.company.add': {
    method: 'POST',
    async run(e: OpEnv) {
      const name = nameOf(e);
      const r = need(await e.api('POST', '/api/agency/companies', { name, requestId: e.body.requestId }), 'クライアントの会社を作れませんでした。') as { client: { cid: string; name: string } };
      if (e.params.then === 'site') return { message: `「${r.client.name}」の会社ができました。続けて、サイトを作ります。`, open: { company: r.client.cid, then: { native: 'hp.new-site', id: 'new' } } };
      return { message: `「${r.client.name}」の会社ができました。次は、チャットの答えと担当者の招待です。`, open: toScreen('hp.agency.company', { cid: r.client.cid }) };
    },
  },
  'agency.company.split': {
    method: 'POST',
    async run(e: OpEnv) {
      const id = e.params.site;
      if (!isUuid(id)) throw notFound('サイトが見つかりませんでした。');
      const name = nameOf(e);
      const r = need(await e.api('POST', '/api/agency/companies', { name, siteId: id }), '会社を分けられませんでした。') as { client: { cid: string; name: string } };
      return { message: `「${r.client.name}」の会社を作って、サイトを移しました。次は、チャットの答えと担当者の招待です。`, open: toScreen('hp.agency.company', { cid: r.client.cid }) };
    },
  },
  'agency.company.rename': {
    method: 'PATCH',
    async run(e: OpEnv) {
      const name = nameOf(e);
      need(await e.api('PATCH', `/api/agency/companies/${cidOf(e)}`, { name }), '会社の名前を保存できませんでした。');
      return { message: '会社の名前を保存しました。' };
    },
  },
  'agency.company.state': {
    method: 'PATCH',
    async run(e: OpEnv) {
      const state = e.body.state === 'active' ? 'active' : 'stopped';
      need(await e.api('PATCH', `/api/agency/companies/${cidOf(e)}`, { state }), state === 'active' ? 'また使えるようにできませんでした。' : '会社をやめられませんでした。');
      return { message: state === 'active' ? 'また使えるようにしました。' : 'やめました。内容は残っています。' };
    },
  },
  'agency.site.move': {
    method: 'PUT',
    async run(e: OpEnv) {
      const id = e.params.site;
      if (!isUuid(id)) throw notFound('サイトが見つかりませんでした。');
      const to = vText(e.values, 'company') ?? '';
      if (!to) throw fieldError('company', '移す先を選んでください。');
      need(await e.api('PUT', `/api/agency/sites/${id}`, { company: to === 'self' ? null : to }), 'サイトを移せませんでした。');
      return { message: to === 'self' ? 'サイトを、代理店の会社に戻しました。' : 'サイトを移しました。', open: to === 'self' ? toScreen('hp.agency') : toScreen('hp.agency.company', { cid: to }) };
    },
  },
  'agency.client': {
    method: 'PATCH',
    async run(e: OpEnv) {
      const id = e.params.site;
      if (!isUuid(id)) throw notFound('サイトが見つかりませんでした。');
      const body: Record<string, string> = {};
      for (const k of ['clientName', 'clientEmail', 'clientPhone', 'clientNote'] as const) {
        const v = vText(e.values, k);
        if (v !== undefined) body[k] = v;
      }
      need(await e.api('PATCH', `/api/agency/clients/${id}`, body), 'クライアントの情報を保存できませんでした。');
      return { message: 'クライアントの情報を保存しました。' };
    },
  },
  'agency.brand': {
    method: 'PATCH',
    async run(e: OpEnv) {
      const body: Record<string, string> = {};
      for (const k of ['brand_name', 'logo_url', 'accent', 'builder_logo_url'] as const) {
        const v = e.values[k];
        if (v === null) body[k] = '';
        else if (typeof v === 'string') body[k] = v;
      }
      need(await e.api('PATCH', '/api/agency', body), 'ブランドを保存できませんでした。');
      return { message: 'ブランドを保存しました。Web の管理画面に出ます。' };
    },
  },
  'agency.domain': {
    method: 'PUT',
    async run(e: OpEnv) {
      const d = (vText(e.values, 'domain') ?? '').trim();
      const r = need(await e.api('PUT', '/api/agency/admin-domain', { domain: d || null }), '管理画面のドメインを保存できませんでした。') as { domain?: string | null };
      return { message: r.domain ? `${r.domain} を保存しました。DNS に CNAME を設定してください。` : '管理画面のドメインを外しました。' };
    },
  },
};

export const agencyModule: Module = { screens: { 'hp.agency': agencyScreen, 'hp.agency.company': companyScreen, 'hp.agency.client': clientScreen, 'hp.agency.brand': brandScreen }, ops };
