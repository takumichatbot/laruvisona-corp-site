/*
  HP：設定・外部連携・サイト診断・データの書き出し（Web の /laruHP/settings と、ダッシュボードの道具と同じ仕事）。2026-12-17
  ・設定：週次レポート（メールで受け取る）
  ・外部連携：Instagram（アクセストークンで連携・解除）・Googleビジネスプロフィール（Place ID・口コミと評価）・AI口コミ返信文生成
  ・サイト診断：表示の速さ（PageSpeed：スマホ・PC）と、AI のサイト診断
  ・データの書き出し：問い合わせ・メールの登録者・会員の CSV、サイト設定と問い合わせの JSON、ページの HTML。本人のメールアドレスへ添付で送る
  契約・LARU アカウント・アカウントの削除は、アプリのアカウントの画面にある（ここには置かない）。
  Google Search Console の連携は、hp.gsc（lib/app-screens/hp/gsc.ts。Google のログインはアプリの中のブラウザで、アプリの札を付けて）。
*/
import type { SpeedScore } from '../../pagespeed';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { csvOf, exportSender, type ExportFile } from '../export-mail';
import { hasBlockType } from '@/lib/site-blocks';
import { canWrite, failFrom, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import {
  AppFail, count, doPath, fieldError, invalid, longDate, oneLine, toScreen, tokyoYmd, vBool, vText,
  type Block, type Done, type Row, type Screen,
} from '../wire';
import { listSites, loadSite, planOf, siteSummary, type SiteRow } from './common';
import { contactsOf, STATUS_LABEL, statusOf } from './contacts';
import { placeNote } from './place';

type Profile = { business_name: string | null; gmb_place_id: string | null; instagram_username: string | null };
async function profileOf(e: Env): Promise<Profile> {
  const d = need(await e.api('GET', '/api/account/profile'), '契約と設定を読み込めませんでした');
  return { business_name: d.business_name ?? null, gmb_place_id: d.gmb_place_id ?? null, instagram_username: d.instagram_username ?? null };
}
/** 行き先に付ける、いま見ているサイト（設定は人ごと・会社ごとだが、戻り先とサイト診断のために持ち回る） */
const siteParam = (e: Env) => (e.params.site ? { site: e.params.site } : {});

/* ── 設定 ── */
async function settingsScreen(e: Env): Promise<Screen> {
  const [digest, me, plan] = await Promise.all([e.api('GET', '/api/digest/settings'), profileOf(e), planOf(e).catch(() => null)]);
  const blocks: Block[] = [];
  blocks.push({
    type: 'form', id: 'digest', title: '週次レポート', help: `直近7日間の訪問数と未読の問い合わせを、毎週1回メールでお知らせします。${plan?.plan === 'free' ? '有料プランの会社に届きます。' : ''}`,
    fields: [{ key: 'enabled', label: 'メールで受け取る', type: 'toggle', value: digest.ok ? digest.data?.enabled !== false : true, readonly: !digest.ok }],
    ...(digest.ok ? { submit: { label: '保存する', method: 'PATCH' as const, path: doPath('settings.digest') } } : {}),
  });
  if (!digest.ok) blocks.push({ type: 'note', tone: 'warn', text: '設定を取得できません' });
  const rows: Row[] = [
    { id: 'instagram', title: 'Instagram連携', sub: me.instagram_username ? `@${me.instagram_username} と連携中` : '新しい投稿を、サイトに自動でならべる',
      ...(me.instagram_username ? { badge: { text: '連携中', tone: 'soft' as const } } : {}), open: toScreen('hp.settings.instagram', siteParam(e)) },
    { id: 'gmb', title: 'Googleビジネスプロフィール（GMB）連携', sub: me.gmb_place_id ? '口コミ・評価・AI口コミ返信文生成' : 'Google Place IDを入力すると、口コミ・評価を確認できます',
      ...(me.gmb_place_id ? { badge: { text: '設定済み', tone: 'soft' as const } } : {}), open: toScreen('hp.settings.gmb', siteParam(e)) },
    { id: 'gsc', title: 'Google Search Console 連携', sub: '検索での表示回数・クリック・よく検索された言葉', open: toScreen('hp.gsc', siteParam(e)) },
  ];
  blocks.push({ type: 'list', id: 'integrations', title: '外部連携', items: rows });
  blocks.push({ type: 'list', id: 'tools', title: '道具', items: [
    { id: 'export', title: 'データの書き出し', sub: '問い合わせ・登録者・会員の CSV、サイトのデータをメールで受け取る', open: toScreen('hp.export', siteParam(e)) },
  ] });
  blocks.push({ type: 'note', tone: 'info', text: 'ご契約・LARU アカウント・アカウントの削除は、アプリの右上のアカウントの画面で行えます。' });
  return { screen: 'hp.settings', title: '設定', blocks };
}

/* ── Instagram ── */
/** アクセストークンの取り方（Meta の開発者向けの画面。2026-12-22 に資料で確かめた名前） */
const IG_STEPS: Array<{ title: string; text: string }> = [
  { title: 'Instagram を、プロアカウントにする', text: 'Instagram のアプリの設定で、アカウントの種類を「ビジネス」か「クリエイター」にします（無料）。個人のアカウントのままでは、つなげません。' },
  { title: 'パソコンで、Meta の開発者向けの画面を開く', text: 'developers.facebook.com で、種類が「Business（ビジネス）」のアプリを作り、「Instagram」を足します。' },
  { title: 'アクセストークンを作る', text: '「Instagram」→「API setup with Instagram business login」を開き、お店のアカウントの横の「Generate token」を押して、Instagram にログインします。' },
  { title: '下の欄に貼り付ける', text: '出てきた長い文字を、そのまま貼り付けて「連携する」を押します。期限は、こちらで自動で延ばします。' },
];
async function instagramScreen(e: Env): Promise<Screen> {
  // つなぐと公開中のサイトの見え方が変わるので、つなぐのは管理者だけ（/api/instagram と同じ）
  const admin = isAdmin(e.ctx);
  const [me, ig, own] = await Promise.all([profileOf(e), e.api('GET', '/api/instagram'), e.params.site ? loadSite(e) : null]);
  const connected = ig.ok ? ig.data?.connected === true : !!me.instagram_username;
  const site = own?.site ?? null;
  // この会社のサイトに出しているのが、ほかの人のつないだ Instagram のとき
  const link = site?.settings_json?.instagramLink as { by?: unknown; username?: unknown } | undefined;
  const other = link && link.by !== e.ctx.user.id && typeof link.username === 'string' ? oneLine(link.username, 40) : '';
  const blocks: Block[] = [];
  blocks.push({ type: 'text', text: 'つなぐと、サイトの「Instagram」の節に、新しい投稿が自動でならびます。つながないときも、写真を選んでならべられます。' });
  if (ig.ok && ig.data?.expired) blocks.push({ type: 'note', tone: 'warn', text: '連携の期限が切れました。新しいアクセストークンで、もう一度つないでください。' });
  if (!ig.ok) blocks.push({ type: 'note', tone: 'warn', text: 'Instagram の状態を確かめられませんでした。時間をおいて、もう一度お試しください。' });
  if (connected) {
    const media = Array.isArray(ig.data?.media) ? ig.data.media as unknown[] : [];
    blocks.push({ type: 'kv', rows: [
      { label: '状態', value: '連携中', kind: 'badge' },
      ...(me.instagram_username ? [{ label: 'アカウント', value: `@${me.instagram_username}` }] : []),
      ...(ig.ok ? [{ label: '読み込めた投稿', value: `${count(media.length)}件` }] : []),
    ] });
  }
  if (other) blocks.push({ type: 'note', tone: 'info', text: `このサイトには、ほかの方がつないだ @${other} の投稿が出ます。${admin ? 'ここでつなぐと、あなたの Instagram に替わります。' : ''}` });
  if (site) {
    const note = placeNote(e, site, 'instagram');
    if (note.length) blocks.push(...note);
    else if (hasBlockType(site.blocks_json, 'instagram')) {
      blocks.push({ type: 'note', tone: 'ok', text: `サイトに「Instagram」の節があります。${connected || other ? '新しい投稿は、サイトに自動で出ます（反映まで、30 分ほどかかることがあります）。' : ''}`,
        action: { label: 'ページとデザインを開く', open: toScreen('hp.edit', { site: site.id }) } });
    }
  }
  if (admin) {
    if (!connected) blocks.push({ type: 'steps', title: 'アクセストークンの取り方', items: IG_STEPS.map((x) => ({ ...x, done: false })) });
    blocks.push({
      type: 'form', id: 'instagram', title: connected ? 'アクセストークンを入れ替える' : '連携する',
      fields: [{ key: 'access_token', label: 'アクセストークン', type: 'secret', set: connected, placeholder: 'Instagram のアクセストークン',
        help: '入れた値は、あとから表示されません。' }],
      unsaved: 'まだ連携していません。',
      submit: { label: connected ? '入れ替える' : '連携する', method: 'POST', path: doPath('settings.instagram.connect', siteParam(e)) },
    });
  } else if (!connected) blocks.push({ type: 'note', tone: 'info', text: 'Instagram をつなぐのは、会社の管理者だけができます。' });
  if (connected) {
    blocks.push({ type: 'buttons', items: [{ label: '連携を解除する', style: 'danger', method: 'DELETE', path: doPath('settings.instagram.disconnect', siteParam(e)),
      confirm: { title: 'Instagram の連携を解除しますか？', text: 'サイトの「Instagram」の節に、投稿が出なくなります。もう一度つなぐと、また出ます。', ok: '解除する' } }] });
  }
  return { screen: 'hp.settings.instagram', title: 'Instagram連携', blocks };
}

/* ── Googleビジネスプロフィール ── */
type Review = { author_name?: string; rating?: number; text?: string; relative_time_description?: string };
async function gmbScreen(e: Env, o: { replies?: string[]; replyFor?: number; message?: string } = {}): Promise<Screen> {
  const write = canWrite(e.ctx);
  const me = await profileOf(e);
  const blocks: Block[] = [];
  blocks.push({ type: 'text', text: 'Google Place IDを入力すると、口コミ・評価を確認できます。' });
  blocks.push({
    type: 'form', id: 'gmb',
    fields: [{ key: 'gmb_place_id', label: 'Google Place ID', type: 'text', value: me.gmb_place_id ?? '', max: 200, placeholder: 'ChIJ…', readonly: !write,
      help: 'Google マップでお店を検索し、Place ID Finder で調べた ID（ChIJ で始まる文字）を入れます。空にして保存すると、消えます。' }],
    ...(write ? { submit: { label: '保存する', method: 'PATCH' as const, path: doPath('settings.gmb', siteParam(e)) } } : {}),
  });
  if (!me.gmb_place_id) return { screen: 'hp.settings.gmb', title: 'Googleビジネスプロフィール', blocks };
  const r = await e.api('GET', `/api/google/reviews?placeId=${encodeURIComponent(me.gmb_place_id)}`);
  if (!r.ok) {
    blocks.push({ type: 'note', tone: 'warn', text: '口コミを読み込めませんでした。Place ID が合っているか、確かめてください。' });
    return { screen: 'hp.settings.gmb', title: 'Googleビジネスプロフィール', blocks };
  }
  const reviews = (Array.isArray(r.data?.reviews) ? r.data.reviews as Review[] : []).filter((x) => x && typeof x === 'object');
  blocks.push({ type: 'stats', items: [
    { label: '評価', value: typeof r.data?.rating === 'number' ? `★ ${r.data.rating}` : '—', hint: typeof r.data?.name === 'string' ? oneLine(r.data.name, 30) : undefined },
    { label: '口コミ', value: typeof r.data?.totalRatings === 'number' ? `${count(r.data.totalRatings)}件` : '—' },
  ] });
  if (o.replies?.length && o.replyFor !== undefined && reviews[o.replyFor]) {
    blocks.push({ type: 'note', tone: 'ok', title: 'AI口コミ返信文生成', text: `「${oneLine(reviews[o.replyFor].text, 40) || `${reviews[o.replyFor].author_name ?? ''} さんの口コミ`}」への返信案です。コピーして活用してください。` });
    o.replies.slice(0, 3).forEach((text, i) => blocks.push({ type: 'copy', label: `返信案 ${i + 1}`, text }));
  }
  blocks.push({
    type: 'list', id: 'reviews', title: '新しい口コミ',
    items: reviews.map((v, i) => ({
      id: `review-${i}`, title: `${'★'.repeat(Math.max(0, Math.min(5, Math.round(v.rating ?? 0))))} ${v.author_name ?? ''}`.trim() || '口コミ',
      sub: [oneLine(v.text, 90) || '（コメントなし）', v.relative_time_description || null].filter(Boolean).join('・'),
      ...(write ? { actions: [{ label: 'AI で返信案を作る', method: 'POST' as const, path: doPath('settings.gmb.reply', { ...siteParam(e), i: String(i) }), ai: true }] } : {}),
    })),
    empty: '口コミは、まだありません。',
  });
  if (reviews.length && write) blocks.push({ type: 'note', tone: 'info', text: '口コミに対してAIが返信案を3パターン提案します。行の「…」から作れます。' });
  return { screen: 'hp.settings.gmb', title: 'Googleビジネスプロフィール', blocks };
}

/* ── サイト診断 ── */
const mark = (v: number | null | undefined) => (typeof v === 'number' ? `${v}` : '—');
type Audit = { score?: number; summary?: string; items?: Array<{ category?: string; issue?: string; suggestion?: string; impact?: string; score?: number }> };
const IMPACT: Record<string, string> = { high: '効果：大', medium: '効果：中', low: '効果：小' };
function auditBlocks(a: Audit): Block[] {
  const out: Block[] = [];
  out.push({ type: 'stats', items: [{ label: 'AI の総合スコア', value: typeof a.score === 'number' ? `${Math.round(a.score)}点` : '—' }] });
  if (a.summary) out.push({ type: 'text', title: 'AI のサイト診断', text: a.summary });
  const items = (Array.isArray(a.items) ? a.items : []).filter((x) => x && (x.issue || x.suggestion));
  const order = { high: 0, medium: 1, low: 2 } as Record<string, number>;
  items.sort((x, y) => (order[x.impact ?? ''] ?? 3) - (order[y.impact ?? ''] ?? 3));
  if (items.length) {
    out.push({ type: 'steps', marks: 'check', title: '直すとよい所', items: items.slice(0, 12).map((x) => ({
      title: `${x.category ?? '改善'}${typeof x.score === 'number' ? `（${Math.round(x.score)}点）` : ''}${IMPACT[x.impact ?? ''] ? `・${IMPACT[x.impact ?? '']}` : ''}`,
      text: [x.issue, x.suggestion ? `→ ${x.suggestion}` : null].filter(Boolean).join('\n'),
      done: typeof x.score === 'number' && x.score >= 80,
    })) });
  }
  return out;
}
async function auditScreen(e: Env, o: { speed?: { mobile: SpeedScore | null; desktop: SpeedScore | null; url?: string }; speedNote?: string; audit?: Audit; auditNote?: string } = {}): Promise<Screen> {
  const site = await siteSummary(e);
  const write = canWrite(e.ctx);
  const blocks: Block[] = [];
  blocks.push({ type: 'text', text: 'サイトの表示の速さ（Google の PageSpeed）と、AI のサイト診断を行います。どちらも、少し時間がかかります（30 秒〜1 分ほど）。' });
  blocks.push({ type: 'buttons', items: [
    ...(site.published ? [{ label: '表示の速さを測る', method: 'POST' as const, path: doPath('audit.speed', { site: site.id }) }] : []),
    ...(write ? [{ label: 'AI のサイト診断', style: 'primary' as const, method: 'POST' as const, path: doPath('audit.ai', { site: site.id }), ai: true }] : []),
  ] });
  if (!site.published) blocks.push({ type: 'note', tone: 'info', text: '表示の速さは、公開中のサイトで測れます。', action: { label: '公開の準備を見る', open: toScreen('hp.publish', { site: site.id }) } });
  if (o.speedNote) blocks.push({ type: 'note', tone: 'warn', text: o.speedNote });
  if (o.speed) {
    const row = (label: string, s: SpeedScore | null): Block => (s
      ? { type: 'stats', title: label, items: [{ label: '速さ', value: mark(s.performance) }, { label: 'SEO', value: mark(s.seo) }, { label: '使いやすさ', value: mark(s.accessibility) }, { label: '作りの良さ', value: mark(s.bestPractices) }] }
      : { type: 'note', tone: 'warn', title: label, text: '測れませんでした。' });
    blocks.push(row('スマホ（100 点満点）', o.speed.mobile), row('PC（100 点満点）', o.speed.desktop));
    const m = o.speed.mobile?.performance;
    if (typeof m === 'number') blocks.push({ type: 'note', tone: m >= 90 ? 'ok' : m >= 50 ? 'info' : 'warn', text: m >= 90 ? 'スマホの表示は速い状態です。' : m >= 50 ? 'スマホの表示は、まずまずです。写真を軽くすると、さらに速くなります。' : 'スマホの表示が遅めです。大きな写真を軽いものに替えると、速くなります。' });
  }
  if (o.auditNote) blocks.push({ type: 'note', tone: 'warn', text: o.auditNote });
  if (o.audit) blocks.push(...auditBlocks(o.audit));
  return { screen: 'hp.audit', title: 'サイト診断', sub: site.name, blocks };
}

/* ── データの書き出し ── */
const KINDS = [
  { value: 'contacts', label: '問い合わせ（CSV）', needsSite: true },
  { value: 'subscribers', label: 'メールの登録者（CSV・有効な人だけ）', needsSite: true },
  { value: 'members', label: '会員（CSV）', needsSite: true },
  { value: 'html', label: 'ページを HTML で書き出す', needsSite: true },
  { value: 'backup', label: 'サイト設定・問い合わせ履歴（JSON・全部のサイト）', needsSite: false },
];
async function exportScreen(e: Env): Promise<Screen> {
  const sites = await listSites(e);
  const email = e.ctx.user.email ?? '';
  const blocks: Block[] = [];
  blocks.push({ type: 'text', text: 'データをファイルにして、ご自分のメールアドレスへ添付でお送りします。パソコンで開く・バックアップとして保存する、に使えます。' });
  if (!email) {
    blocks.push({ type: 'note', tone: 'warn', text: 'メールアドレスを確かめられないため、いまは送れません。' });
    return { screen: 'hp.export', title: 'データの書き出し', blocks };
  }
  blocks.push({ type: 'kv', rows: [{ label: '送り先', value: email }] });
  if (!sites.length) blocks.push({ type: 'note', tone: 'info', text: 'まだサイトがありません。' });
  const current = sites.find((s) => s.id === e.params.site) ?? sites[0];
  blocks.push({
    type: 'form', id: 'export', unsaved: 'まだ送っていません。',
    fields: [
      { key: 'kind', label: '書き出すもの', type: 'radio', value: 'contacts', required: true, options: KINDS.map((k) => ({ value: k.value, label: k.label })) },
      ...(sites.length > 1 ? [{ key: 'site', label: 'サイト', type: 'select' as const, value: current?.id ?? null, required: true, options: sites.map((s) => ({ value: s.id, label: s.name })),
        show_if: { key: 'kind', in: KINDS.filter((k) => k.needsSite).map((k) => k.value) } }] : []),
    ],
    ...(sites.length ? { submit: { label: 'メールで受け取る', method: 'POST' as const, path: doPath('export.send', sites.length === 1 ? { site: sites[0].id } : {}),
      confirm: { title: 'メールで送りますか？', text: `${email} 宛てに、ファイルを添付して送ります。`, ok: '送る' } } } : {}),
  });
  blocks.push({ type: 'note', tone: 'info', text: 'お客さまの個人情報が入ります。届いたファイルの取り扱いに、ご注意ください。' });
  return { screen: 'hp.export', title: 'データの書き出し', blocks };
}

const jaDateTime = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo' }) : '');
async function buildExport(e: OpEnv, kind: string, site: SiteRow | null): Promise<{ file: ExportFile; subject: string; count: number }> {
  const day = tokyoYmd(e.now);
  if (kind === 'backup') {
    const sites = need(await e.api('GET', '/api/sites'), 'サイトを読み込めませんでした。').sites ?? [];
    const contacts = need(await e.api('GET', '/api/contacts?limit=1000'), '問い合わせを読み込めませんでした。').contacts ?? [];
    return { file: { name: `laruHP_export_${day}.json`, mime: 'application/json', content: JSON.stringify({ exported_at: e.now.toISOString(), sites, contacts }, null, 2) },
      subject: 'サイト設定・問い合わせ履歴', count: Array.isArray(contacts) ? contacts.length : 0 };
  }
  if (!site) throw fieldError('site', 'サイトを選んでください。');
  if (kind === 'contacts') {
    const list = await contactsOf(e, site.id);
    const rows: unknown[][] = [['日時', '種別', 'サイト', '名前', 'メール', '電話', '内容', 'ステータス', 'タグ', 'メモ'],
      ...list.map((c) => [jaDateTime(c.created_at), c.type === 'booking' ? '予約' : '問い合わせ', site.name, c.name ?? '', c.email ?? '', c.phone ?? '', (c.message ?? '').replace(/\r?\n/g, ' '),
        STATUS_LABEL[statusOf(c)], (c.crm_tags ?? []).join('|'), (c.crm_note ?? '').replace(/\r?\n/g, ' ')])];
    return { file: { name: `contacts_${day}.csv`, mime: 'text/csv', content: csvOf(rows) }, subject: `問い合わせ（${site.name}）`, count: list.length };
  }
  if (kind === 'subscribers') {
    const d = need(await e.api('GET', `/api/newsletter/${site.id}/subscribers`), '登録者を読み込めませんでした');
    const list = (Array.isArray(d.subscribers) ? d.subscribers : []).filter((s: { unsubscribed_at?: string | null }) => !s.unsubscribed_at) as Array<{ email: string; name: string | null; subscribed_at: string }>;
    const rows: unknown[][] = [['メール', 'お名前', '登録日'], ...list.map((s) => [s.email, s.name ?? '', longDate(s.subscribed_at)])];
    return { file: { name: `subscribers_${day}.csv`, mime: 'text/csv', content: csvOf(rows) }, subject: `メールの登録者（${site.name}）`, count: list.length };
  }
  if (kind === 'members') {
    const d = need(await e.api('GET', `/api/hp/members/manage?siteId=${site.id}`), '会員を読み込めませんでした');
    const list = (Array.isArray(d.members) ? d.members : []) as Array<{ email: string; name: string | null; plan: string | null; status: string | null; created_at: string | null }>;
    const rows: unknown[][] = [['メール', '名前', 'プラン', '状態', '登録日'], ...list.map((m) => [m.email, m.name ?? '', m.plan === 'paid' ? '有料' : '無料', m.status ?? '', longDate(m.created_at)])];
    return { file: { name: `members_${day}.csv`, mime: 'text/csv', content: csvOf(rows) }, subject: `会員（${site.name}）`, count: list.length };
  }
  if (kind === 'html') {
    const r = await e.api('GET', `/api/sites/${site.id}/export-html`);
    const html = typeof r.text === 'string' ? r.text : '';
    if (!r.ok || !html) throw failFrom(r.ok ? { status: 503, ok: false, data: {} } : r, 'ページを書き出せませんでした。');
    return { file: { name: `${site.slug || 'site'}_${day}.html`, mime: 'text/html', content: html }, subject: `ページの HTML（${site.name}）`, count: 1 };
  }
  throw fieldError('kind', '書き出すものを選んでください。');
}

/* ── 操作 ── */
const ops: Module['ops'] = {
  'settings.digest': {
    method: 'PATCH',
    async run(e) {
      const enabled = vBool(e.values, 'enabled');
      if (enabled === undefined) throw invalid('変更内容がありません。');
      need(await e.api('PATCH', '/api/digest/settings', { enabled }), '保存できませんでした。もう一度お試しください。');
      return { message: '保存しました。' };
    },
  },
  'settings.instagram.connect': {
    method: 'POST',
    async run(e) {
      const token = (vText(e.values, 'access_token') ?? '').trim();
      if (token.length < 16 || token.length > 4096) throw fieldError('access_token', 'アクセストークンを確かめてください。');
      const r = await e.api('POST', '/api/instagram', { access_token: token });
      if (r.status === 400) throw fieldError('access_token', 'このアクセストークンでは、つなげませんでした。プロアカウントか・期限が切れていないか・貼り付けた文字が全部入っているかを、確かめてください。');
      const d = need(r, 'Instagram と連携できませんでした。時間をおいて、もう一度お試しください。');
      return { message: d.username ? `@${oneLine(d.username, 40)} と連携しました。` : '連携しました。' };
    },
  },
  'settings.instagram.disconnect': {
    method: 'DELETE',
    async run(e) {
      need(await e.api('DELETE', '/api/instagram'), '解除できませんでした。もう一度お試しください。');
      return { message: '連携を解除しました。' };
    },
  },
  'settings.gmb': {
    method: 'PATCH',
    async run(e) {
      const id = (vText(e.values, 'gmb_place_id') ?? '').trim();
      if (id && !/^[A-Za-z0-9_-]{1,200}$/.test(id)) throw fieldError('gmb_place_id', 'Google のお店の ID を確認してください');
      need(await e.api('PATCH', '/api/account/profile', { gmb_place_id: id }), '保存できませんでした');
      return { message: id ? '保存しました。' : 'Place ID を消しました。' };
    },
  },
  'settings.gmb.reply': {
    method: 'POST',
    async run(e): Promise<Done> {
      const me = await profileOf(e);
      if (!me.gmb_place_id) throw invalid('先に、Google Place ID を保存してください。');
      const i = Number.parseInt(e.params.i ?? '', 10);
      const r = await e.api('GET', `/api/google/reviews?placeId=${encodeURIComponent(me.gmb_place_id)}`);
      const reviews = (r.ok && Array.isArray(r.data?.reviews) ? r.data.reviews : []) as Review[];
      const v = Number.isInteger(i) ? reviews[i] : undefined;
      if (!v) throw new AppFail(404, 'この口コミは、見つかりませんでした。読み込み直してください。');
      const businessName = me.business_name || (typeof r.data?.name === 'string' ? r.data.name : '') || 'お店';
      const a = await e.api('POST', '/api/ai/review-reply', { reviewText: v.text || '（コメントなし）', reviewerName: v.author_name ?? '', rating: Math.max(1, Math.min(5, Math.round(v.rating ?? 5))), businessName });
      if (!a.ok) throw failFrom(a, '返信案を作れませんでした。時間をおいて、もう一度お試しください。');
      const replies = (Array.isArray(a.data?.replies) ? a.data.replies : []).filter((x: unknown): x is string => typeof x === 'string' && !!x.trim()).map((x: string) => x.trim().slice(0, 2000));
      if (!replies.length) throw invalid('返信案を作れませんでした。');
      return { message: '返信案を作りました。', screen: await gmbScreen(e, { replies, replyFor: i }) };
    },
  },
  'audit.speed': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const r = await e.api('GET', `/api/sites/${site.id}/pagespeed`);
      if (!r.ok) return { screen: await auditScreen(e, { speedNote: r.status === 400 ? '表示の速さは、公開中のサイトで測れます。' : r.data?.busy === true ? 'Google の計測が混み合っています。少し時間をおいて、もう一度お試しください。' : '表示の速さを測れませんでした。時間をおいて、もう一度お試しください。' }) };
      return { message: '測りました。', screen: await auditScreen(e, { speed: { mobile: r.data?.mobile ?? null, desktop: r.data?.desktop ?? null } }) };
    },
  },
  'audit.ai': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const r = await e.api('POST', '/api/ai/site-audit', { siteId: site.id });
      if (!r.ok) throw failFrom(r, 'サイト診断に失敗しました。時間をおいて、もう一度お試しください。');
      const audit = r.data?.audit && typeof r.data.audit === 'object' ? r.data.audit as Audit : null;
      return audit ? { message: '診断しました。', screen: await auditScreen(e, { audit }) } : { screen: await auditScreen(e, { auditNote: '診断の結果を読み取れませんでした。もう一度お試しください。' }) };
    },
  },
  'export.send': {
    method: 'POST',
    async run(e) {
      const email = e.ctx.user.email ?? '';
      if (!email) throw invalid('メールアドレスを確かめられないため、いまは送れません。');
      const kind = vText(e.values, 'kind') ?? '';
      const meta = KINDS.find((k) => k.value === kind);
      if (!meta) throw fieldError('kind', '書き出すものを選んでください。');
      let site: SiteRow | null = null;
      if (meta.needsSite) {
        const id = vText(e.values, 'site') ?? e.params.site ?? '';
        site = (await listSites(e)).find((s) => s.id === id) ?? null;
        if (!site) throw fieldError('site', 'サイトを選んでください。');
      }
      // 人ごとに 1 時間 10 回まで（数えられないときは、送らない）
      const rate = await claimPublicRate(e.ctx.service() as never, 'app-export', e.ctx.user.id, 10, 3600).catch(() => 'unavailable' as const);
      if (rate === 'limited') throw new AppFail(429, '書き出しの回数が多すぎます。1 時間ほどおいて、もう一度お試しください。');
      if (rate === 'unavailable') throw new AppFail(503, 'いまは、書き出しを受け付けられません。時間をおいて、もう一度お試しください。');
      const built = await buildExport(e, kind, site);
      const sent = await exportSender()({
        to: email, subject: `【LARU HP】データの書き出し：${built.subject}`,
        text: `LARU HP のアプリから、データの書き出しを受け付けました。\n添付のファイルをご確認ください。\n\n・内容：${built.subject}\n・ファイル：${built.file.name}\n・日時：${jaDateTime(e.now.toISOString())}\n\nこのメールに心当たりがないときは、LARU アカウントのパスワードを変更してください。\n\n株式会社LaruVisona`,
        file: built.file,
      });
      if (!sent.ok) {
        throw new AppFail(503, sent.reason === 'not_configured' ? 'メール送信が設定されていません' : sent.reason === 'too_large' ? 'データが大きすぎて、メールで送れませんでした。' : 'メールを送れませんでした。時間をおいて、もう一度お試しください。');
      }
      return { message: `${email} 宛てに送りました（${meta.label.replace(/（.*$/, '')}${kind === 'html' || kind === 'backup' ? '' : `・${count(built.count)}件`}）。`, back: true };
    },
  },
};

export const settingsModule: Module = {
  screens: {
    'hp.settings': settingsScreen, 'hp.settings.instagram': instagramScreen, 'hp.settings.gmb': (e) => gmbScreen(e),
    'hp.audit': (e) => auditScreen(e), 'hp.export': exportScreen,
  },
  ops,
};
