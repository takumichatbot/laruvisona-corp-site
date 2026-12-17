/* HP の画面の記述：代理店（エージェンシーのプラン）。2026-12-17

  Web の /laruHP/agency と同じ仕事（/api/agency・/api/agency/clients/[id]・/api/agency/admin-domain をそのまま使う）。
  ・hp.agency        … 預かっているサイト（クライアント）の一覧。公開の状態・並べ方・さがす。数字（サイト・公開中・訪問・問い合わせ）
  ・hp.agency.client … 1 つのサイトの、クライアントの情報（名前・メール・電話・メモ）と数字。サイトのホーム・問い合わせ・編集へ
  ・hp.agency.brand  … ブランド（屋号・ロゴ・色・編集の画面のロゴ）と、管理画面の独自ドメイン（DNS の向け先）
  LARU アカウントでは会社ごと：ブランドと管理ドメインは会社の admin、クライアントの情報は admin と member が変えられる。
  エージェンシーのプランでないときは、プランの案内を出す（隠さない）。
*/
import { appOrigin } from '@/lib/public-site-url';
import { canWrite, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import { count, doPath, isUuid, longDate, notFound, shortTime, toScreen, vText, type Block, type Field, type Row, type Screen } from '../wire';
import { bareUrl, publicUrl } from './common';

type Client = { name: string; email: string; phone: string; note: string };
type AgencySite = {
  id: string; name: string; slug: string | null; published: boolean; view_count: number; updated_at: string; created_at: string;
  custom_domain: string | null; client: Client; larubot: { on: boolean; plan: string | null; public_id: string | null };
  contacts: { total: number; unread: number };
};
type Brand = { brand_name: string | null; logo_url: string | null; accent: string | null; builder_logo_url: string | null; admin_domain: string | null };
type Agency = { allowed: false } | {
  allowed: true; mode: 'supabase' | 'larubot'; canEdit: boolean; canEditClients: boolean;
  brand: Brand; brandReady: boolean; domainAvailable: boolean; cnameTarget: string; sites: AgencySite[];
};

async function agencyOf(e: Env): Promise<Agency> {
  return need(await e.api('GET', '/api/agency'), '代理店の画面を読み込めませんでした。') as Agency;
}
function planNote(screen: string): Screen {
  return {
    screen, title: 'クライアント管理',
    blocks: [{ type: 'note', tone: 'info', title: 'エージェンシープランの機能です',
      text: '預かっているクライアントのサイトを、1 つのアカウントでまとめて持つための画面です（999 サイトまで・クライアントの情報・ブランドの差し替え・管理画面の独自ドメイン）。',
      action: { label: 'プランを見る', open: { plans: 'hp' } } }],
  };
}
const imageUrl = (u: string | null) => (u && /^https:\/\//.test(u) ? u : u && /^\/[^/]/.test(u) ? `${appOrigin()}${u}` : null);

/* ── 一覧 ── */
const SORTS: Record<string, { label: string; by: (a: AgencySite, b: AgencySite) => number }> = {
  updated: { label: '最後に直した順', by: (a, b) => Date.parse(b.updated_at) - Date.parse(a.updated_at) },
  name: { label: 'クライアント名', by: (a, b) => (a.client.name || a.name).localeCompare(b.client.name || b.name, 'ja') },
  views: { label: '訪問の多い順', by: (a, b) => b.view_count - a.view_count },
  contacts: { label: '問い合わせの多い順', by: (a, b) => b.contacts.total - a.contacts.total },
};

async function agencyScreen(e: Env): Promise<Screen> {
  const a = await agencyOf(e);
  if (!a.allowed) return planNote('hp.agency');
  const status = e.params.status === 'published' || e.params.status === 'draft' ? e.params.status : '';
  const sort = SORTS[e.params.sort ?? ''] ? e.params.sort! : 'updated';
  const q = (e.params.q ?? '').trim().toLowerCase();
  const all = a.sites;
  const shown = all
    .filter((s) => (status === 'published' ? s.published : status === 'draft' ? !s.published : true))
    .filter((s) => !q || [s.name, s.client.name, s.client.email, s.custom_domain ?? '', s.slug ?? ''].some((x) => x.toLowerCase().includes(q)))
    .sort(SORTS[sort].by);
  const unread = all.reduce((n, s) => n + s.contacts.unread, 0);
  const blocks: Block[] = [];
  blocks.push({ type: 'stats', items: [
    { label: 'クライアント', value: count(all.length) },
    { label: '公開中', value: count(all.filter((s) => s.published).length) },
    { label: '累計の訪問', value: count(all.reduce((n, s) => n + s.view_count, 0)) },
    { label: '問い合わせ', value: count(all.reduce((n, s) => n + s.contacts.total, 0)), ...(unread ? { hint: `未読 ${count(unread)}` } : {}) },
  ] });
  const items: Row[] = shown.map((s) => {
    const url = publicUrl(s);
    // 2 行目：サイト（クライアント名があるとき）か公開の URL と、数字。右の小さな字：最後に直した日（アプリの行の右は短い字だけ）
    return {
      id: s.id,
      title: s.client.name || s.name,
      sub: [s.client.name ? s.name : url ? bareUrl(url) : null, `訪問 ${count(s.view_count)}`, `問い合わせ ${count(s.contacts.total)}${s.contacts.unread ? `（未読 ${count(s.contacts.unread)}）` : ''}`].filter(Boolean).join('・'),
      meta: shortTime(s.updated_at).split(' ')[0],
      badge: { text: s.published ? '公開中' : '下書き', tone: s.published ? 'soft' : 'line' },
      ...(s.contacts.unread ? { unread: true } : {}),
      open: toScreen('hp.agency.client', { site: s.id }),
    };
  });
  blocks.push({
    type: 'list', id: 'clients', title: 'クライアントのサイト', items,
    counts: { all: all.length, shown: shown.length },
    search: { key: 'q', placeholder: 'クライアント名・サイト名・メールでさがす', value: e.params.q ?? '' },
    filters: [
      { key: 'status', label: '公開', value: status, options: [{ value: '', label: 'すべて' }, { value: 'published', label: '公開中' }, { value: 'draft', label: '下書き' }] },
      { key: 'sort', label: '並べ方', value: sort, options: Object.entries(SORTS).map(([value, s]) => ({ value, label: s.label })) },
    ],
    empty: all.length ? '条件に合うサイトは、ありません。' : 'まだクライアントのサイトがありません。「新しいクライアントのサイトを作る」から作れます。',
  });
  const buttons = [
    { label: 'ブランドと管理画面のドメイン', open: toScreen('hp.agency.brand') },
    ...(isAdmin(e.ctx) ? [{ label: '新しいクライアントのサイトを作る', open: { native: 'hp.new-site' as const, id: 'new' } }] : []),
  ];
  blocks.push({ type: 'buttons', items: buttons });
  return { screen: 'hp.agency', title: 'クライアント管理', sub: `${count(all.length)} サイト`, blocks };
}

/* ── クライアント 1 つ ── */
async function clientScreen(e: Env): Promise<Screen> {
  const id = e.params.site;
  if (!isUuid(id)) throw notFound('サイトが見つかりませんでした。');
  const a = await agencyOf(e);
  if (!a.allowed) return planNote('hp.agency.client');
  const s = a.sites.find((x) => x.id === id);
  if (!s) throw notFound('サイトが見つかりませんでした。');
  const url = publicUrl(s);
  const blocks: Block[] = [];
  blocks.push({ type: 'kv', rows: [
    { label: 'サイト', value: s.name },
    { label: '状態', value: s.published ? '公開中' : '下書き', kind: 'badge' },
    ...(url ? [{ label: s.published ? 'URL' : '公開したときの URL', value: url, kind: (s.published ? 'url' : 'text') as 'url' | 'text' }] : []),
    { label: '累計の訪問', value: count(s.view_count) },
    { label: '問い合わせ', value: `${count(s.contacts.total)} 件${s.contacts.unread ? `（未読 ${count(s.contacts.unread)}）` : ''}` },
    { label: '作った日', value: longDate(s.created_at) },
  ] });
  const ro = !a.canEditClients;
  const fields: Field[] = [
    { key: 'clientName', label: 'クライアント名', type: 'text', value: s.client.name, max: 100, placeholder: '例：山田商店', readonly: ro },
    { key: 'clientEmail', label: 'メール', type: 'text', input: 'email', value: s.client.email, max: 254, placeholder: 'client@example.com', readonly: ro },
    { key: 'clientPhone', label: '電話', type: 'text', input: 'tel', value: s.client.phone, max: 40, placeholder: '090-0000-0000', readonly: ro },
    { key: 'clientNote', label: 'メモ', type: 'textarea', value: s.client.note, max: 2000, placeholder: '契約の内容・気をつけることなど', readonly: ro },
  ];
  blocks.push({
    type: 'form', id: 'client', title: 'クライアントの情報', help: 'この会社の中だけで使うメモです。サイトには出ません。', fields,
    ...(ro ? {} : { submit: { label: '保存', method: 'PATCH' as const, path: doPath('agency.client', { site: s.id }) } }),
  });
  if (s.client.email || s.client.phone) {
    blocks.push({ type: 'kv', title: 'クライアントへの連絡', rows: [
      ...(s.client.email ? [{ label: 'メール', value: s.client.email, kind: 'email' as const }] : []),
      ...(s.client.phone ? [{ label: '電話', value: s.client.phone, kind: 'tel' as const }] : []),
    ] });
  }
  if (a.mode === 'larubot') {
    blocks.push({ type: 'note', tone: 'info', title: 'チャット（LARUbot）',
      text: 'LARU アカウントでは、チャットは会社ごとの契約です。このクライアント専用のチャットを置くときは、LARU アカウントでクライアントの会社を作り、その会社で LARUbot を契約します。' });
  }
  blocks.push({ type: 'buttons', items: [
    { label: 'このサイトのホーム', style: 'primary', open: toScreen('hp.home', { site: s.id }) },
    { label: '問い合わせ', open: toScreen('hp.contacts', { site: s.id }) },
    ...(canWrite(e.ctx) ? [{ label: '編集する', open: { native: 'hp.editor' as const, id: s.id } }] : []),
    ...(s.published && url ? [{ label: 'サイトを見る', open: { url } }] : []),
  ] });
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
const ops: Module['ops'] = {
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

export const agencyModule: Module = { screens: { 'hp.agency': agencyScreen, 'hp.agency.client': clientScreen, 'hp.agency.brand': brandScreen }, ops };
