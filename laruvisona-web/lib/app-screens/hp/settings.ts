/*
  HP：設定・外部連携・サイト診断・データの書き出し（Web の /laruHP/settings と、ダッシュボードの道具と同じ仕事）。2026-12-17
  ・設定：週次レポート（メールで受け取る）
  ・ほかのサービス：Instagram（アクセストークンで連携・解除）・Google のお店の口コミ（名前でさがして選ぶ・評価と口コミ・AI で返信の文）
  ・サイト診断：表示の速さ（ページの重さと、Google の PageSpeed）と、AI のサイト診断
  ・データの書き出し：問い合わせ・メールの登録者・会員の CSV、サイト設定と問い合わせの JSON、ページの HTML。本人のメールアドレスへ添付で送る
  契約・LARU アカウント・アカウントの削除は、アプリのアカウントの画面にある（ここには置かない）。
  Google Search Console の連携は、hp.gsc（lib/app-screens/hp/gsc.ts。Google のログインはアプリの中のブラウザで、アプリの札を付けて）。
*/
import type { SpeedScore } from '../../pagespeed';
import { HEAVY, sizeText, type PageWeight } from '@/lib/page-weight';
import { blockLabel } from '@/lib/studio-schema';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { AUDIT_TARGETS, auditPlace, type AuditTarget } from '@/lib/site-audit';
import type { Page } from '@/types/laruHP';
import { csvOf, exportSender, type ExportFile } from '../export-mail';
import { hasBlockType } from '@/lib/site-blocks';
import { canWrite, failFrom, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import {
  AppFail, count, doPath, fieldError, invalid, longDate, oneLine, toScreen, tokyoYmd, vBool, vText,
  type Action, type Block, type Done, type Row, type Screen,
} from '../wire';
import { listSites, loadSite, planOf, siteSummary, sObj, sText, type SiteRow } from './common';
import { contactsOf, STATUS_LABEL, statusOf, type Contact } from './contacts';
import { docOf, type Doc } from './editor';
import { placeNote } from './place';
import { MANAGE_ROW } from './site';

type Profile = { business_name: string | null; gmb_place_id: string | null; instagram_username: string | null };
async function profileOf(e: Env): Promise<Profile> {
  const d = need(await e.api('GET', '/api/account/profile'), '契約と設定を読み込めませんでした');
  return { business_name: d.business_name ?? null, gmb_place_id: d.gmb_place_id ?? null, instagram_username: d.instagram_username ?? null };
}
/** 行き先に付ける、いま見ているサイト（設定は人ごと・会社ごとだが、戻り先とサイト診断のために持ち回る） */
const siteParam = (e: Env): Record<string, string> => (e.params.site ? { site: e.params.site } : {});

const GMB_TITLE = 'Google のお店の口コミ';

/* ── 設定 ── */
async function settingsScreen(e: Env): Promise<Screen> {
  const [digest, me, plan] = await Promise.all([e.api('GET', '/api/digest/settings'), profileOf(e), planOf(e).catch(() => null)]);
  const blocks: Block[] = [];
  blocks.push({
    type: 'form', id: 'digest', title: '1 週間のまとめのメール', help: `訪問の数と、まだ読んでいない問い合わせの数を、週に 1 回メールでお送りします。${plan?.plan === 'free' ? '有料のプランの会社に届きます。' : ''}`,
    fields: [{ key: 'enabled', label: 'メールで受け取る', type: 'toggle', value: digest.ok ? digest.data?.enabled !== false : true, readonly: !digest.ok }],
    ...(digest.ok ? { submit: { label: '保存する', method: 'PATCH' as const, path: doPath('settings.digest') } } : {}),
  });
  if (!digest.ok) blocks.push({ type: 'note', tone: 'warn', text: 'いまの設定を読み込めませんでした。時間をおいて、もう一度開いてください。' });
  const rows: Row[] = [
    { id: 'instagram', title: 'Instagram', sub: me.instagram_username ? `@${me.instagram_username} の投稿を、サイトに出しています` : '新しい投稿を、サイトに自動でならべる',
      ...(me.instagram_username ? { badge: { text: 'つながっています', tone: 'soft' as const } } : {}), open: toScreen('hp.settings.instagram', siteParam(e)) },
    { id: 'gmb', title: GMB_TITLE, sub: me.gmb_place_id ? '評価・新しい口コミ・返信の文を AI で作る' : 'お店を選ぶと、評価と口コミを見られます',
      ...(me.gmb_place_id ? { badge: { text: '選んであります', tone: 'soft' as const } } : {}), open: toScreen('hp.settings.gmb', siteParam(e)) },
    { id: 'gsc', title: 'Google 検索での見つかり方', sub: '検索に出た回数・押された回数・よく検索された言葉（Search Console）', open: toScreen('hp.gsc', siteParam(e)) },
  ];
  blocks.push({ type: 'list', id: 'integrations', title: 'ほかのサービスとつなぐ', items: rows });
  blocks.push({ type: 'list', id: 'tools', title: '道具', items: [
    { id: 'export', title: 'データの書き出し', sub: '問い合わせ・登録者・会員の CSV、サイトのデータをメールで受け取る', open: toScreen('hp.export', siteParam(e)) },
  ] });
  if (e.params.site) {
    blocks.push({ type: 'list', id: 'site', title: 'このサイトの設定', items: [
      { id: 'site', title: 'サイトの設定', sub: '名前・URL・問い合わせの届け先', open: toScreen('hp.site', siteParam(e)) },
      ...(isAdmin(e.ctx) ? [{ id: MANAGE_ROW.id, title: MANAGE_ROW.title, sub: MANAGE_ROW.sub, open: toScreen(MANAGE_ROW.screen, siteParam(e)) }] : []),
    ] });
  }
  blocks.push({ type: 'note', tone: 'info', text: 'ご契約・LARU アカウント・アカウントの削除は、アプリの右上のアカウントの画面で行えます。' });
  return { screen: 'hp.settings', title: 'ほかのサービス・まとめのメール', blocks };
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
  return { screen: 'hp.settings.instagram', title: 'Instagram', blocks };
}

/* ── Googleビジネスプロフィール ── */
type Review = { author_name?: string; rating?: number; text?: string; relative_time_description?: string };
type Hit = { id: string; name: string; address: string };
/** q：さがした言葉・hits：見つかったお店（選ぶと、その場で保存する） */
async function gmbScreen(e: Env, o: { replies?: string[]; replyFor?: number; q?: string; hits?: Hit[] } = {}): Promise<Screen> {
  const write = canWrite(e.ctx);
  const me = await profileOf(e);
  const blocks: Block[] = [];
  const id = me.gmb_place_id ?? '';
  const choosing = !id || e.params.change === '1' || !!o.hits;
  if (choosing) {
    if (!id) blocks.push({ type: 'text', text: 'Google マップに出ているお店の、評価と新しい口コミをここで見られます。返信の文の案も、AI が作ります。' });
    if (!write) { blocks.push({ type: 'note', tone: 'info', text: 'お店を選べるのは、会社の管理者とメンバーです。' }); return { screen: 'hp.settings.gmb', title: GMB_TITLE, blocks }; }
    // 初めの言葉：サイトの名前と、市区町村
    const site = e.params.site ? (await listSites(e)).find((x) => x.id === e.params.site) : undefined;
    const info = sObj(site?.settings_json, 'businessInfo');
    const first = [sText(info, 'name') || site?.name || me.business_name || '', sText(info, 'city')].filter(Boolean).join(' ');
    blocks.push({ type: 'form', id: 'find', fields: [{ key: 'q', label: 'お店の名前と、地域', type: 'text', value: o.q ?? first, required: true, max: 120, placeholder: '例：さくら珈琲店 世田谷区' }],
      submit: { label: 'お店をさがす', method: 'POST', path: doPath('settings.gmb.find', siteParam(e)) } });
    if (o.hits) {
      blocks.push({ type: 'list', id: 'hits', title: '見つかったお店', empty: '見つかりませんでした。Google マップに出ている名前で、もう一度さがしてください。',
        items: o.hits.map((h) => ({ id: h.id.slice(0, 64), title: h.name, sub: h.address || undefined,
          press: { label: 'このお店にする', method: 'PATCH' as const, path: doPath('settings.gmb', { ...siteParam(e), place: h.id }), confirm: { title: 'このお店にしますか？', text: `${h.name}\n${h.address}`, ok: 'このお店にする' } } })) });
    }
    if (id) blocks.push({ type: 'buttons', items: [{ label: '口コミを出すのをやめる', style: 'danger', method: 'PATCH', path: doPath('settings.gmb', { ...siteParam(e), place: '-' }), confirm: { title: 'やめますか？', text: 'この画面に、評価と口コミが出なくなります。Google の口コミは、そのまま残ります。', ok: 'やめる' } }] });
    return { screen: 'hp.settings.gmb', title: GMB_TITLE, blocks };
  }
  const again: Block[] = write ? [{ type: 'buttons', items: [{ label: 'お店を選び直す', open: toScreen('hp.settings.gmb', { ...siteParam(e), change: '1' }) }] }] : [];
  const r = await e.api('GET', `/api/google/reviews?placeId=${encodeURIComponent(id)}`);
  if (!r.ok) {
    blocks.push({ type: 'note', tone: 'warn', text: r.status === 404 ? '選んだお店が、Google マップで見つかりませんでした。もう一度選んでください。' : '口コミを読み込めませんでした。時間をおいて、もう一度開いてください。' }, ...again);
    return { screen: 'hp.settings.gmb', title: GMB_TITLE, blocks };
  }
  const reviews = (Array.isArray(r.data?.reviews) ? r.data.reviews as Review[] : []).filter((x) => x && typeof x === 'object');
  blocks.push({ type: 'stats', items: [
    { label: '評価', value: typeof r.data?.rating === 'number' ? `★ ${r.data.rating}` : '—', hint: typeof r.data?.name === 'string' ? oneLine(r.data.name, 30) : undefined },
    { label: '口コミ', value: typeof r.data?.totalRatings === 'number' ? `${count(r.data.totalRatings)}件` : '—' },
  ] });
  if (o.replies?.length && o.replyFor !== undefined && reviews[o.replyFor]) {
    blocks.push({ type: 'note', tone: 'ok', title: '返信の文の案', text: `「${oneLine(reviews[o.replyFor].text, 40) || `${reviews[o.replyFor].author_name ?? ''} さんの口コミ`}」への返信です。コピーして、Google のお店の画面で貼り付けます。` });
    o.replies.slice(0, 3).forEach((text, i) => blocks.push({ type: 'copy', label: `案 ${i + 1}`, text }));
  }
  blocks.push({
    type: 'list', id: 'reviews', title: '新しい口コミ',
    items: reviews.map((v, i) => ({
      id: `review-${i}`, title: `${'★'.repeat(Math.max(0, Math.min(5, Math.round(v.rating ?? 0))))} ${v.author_name ?? ''}`.trim() || '口コミ',
      sub: [oneLine(v.text, 90) || '（コメントなし）', v.relative_time_description || null].filter(Boolean).join('・'),
      ...(write ? { actions: [{ label: 'AI で返信の文を作る', method: 'POST' as const, path: doPath('settings.gmb.reply', { ...siteParam(e), i: String(i) }), ai: true }] } : {}),
    })),
    empty: '口コミは、まだありません。',
  });
  if (reviews.length && write) blocks.push({ type: 'note', tone: 'info', text: '口コミの「…」から、返信の文を 3 つ作れます。ここに出るのは、Google が返す多くて 5 件です。' });
  blocks.push(...again);
  return { screen: 'hp.settings.gmb', title: GMB_TITLE, blocks };
}

/* ── サイト診断 ── */
const mark = (v: number | null | undefined) => (typeof v === 'number' ? `${v}` : '—');
type Audit = { score?: number; summary?: string; items?: Array<{ category?: string; issue?: string; suggestion?: string; impact?: string; score?: number; target?: string | null }> };
const IMPACT: Record<string, string> = { high: '効果：大', medium: '効果：中', low: '効果：小' };
/** 直す場所（target）の画面。節がサイトにあればその節を、無ければ「ページとデザイン」（足す画面）を開く */
const FIX: Partial<Record<AuditTarget, { label: string; screen: string }>> = {
  text: { label: '文章を直す', screen: 'hp.edit' }, booking: { label: '予約の設定を開く', screen: 'hp.booking' }, bar: { label: '下のボタンを決める', screen: 'hp.edit.bar' }, blog: { label: 'ブログを開く', screen: 'hp.blog' }, seo: { label: 'SEO設定を開く', screen: 'hp.seo' },
  search: { label: '登録のしかたを見る', screen: 'hp.gsc' }, reviews: { label: '口コミを開く', screen: 'hp.settings.gmb' }, chat: { label: 'チャットの設定を開く', screen: 'hp.laru' }, analytics: { label: 'サイトの設定を開く', screen: 'hp.site' }, publish: { label: '公開の準備を見る', screen: 'hp.publish' },
};
function fixAction(target: string | null | undefined, site: string, pages: Doc['pages']): Action | null {
  if (!target || !Object.hasOwn(AUDIT_TARGETS, target)) return null;
  const key = target as AuditTarget, to = FIX[key];
  if (to) return { label: to.label, open: toScreen(to.screen, { site }) };
  const at = auditPlace(pages as unknown as Page[], key);
  return at ? { label: `「${at.label}」を直す`, open: toScreen('hp.edit.block', { site, page: at.page, block: at.block }) } : { label: 'ページとデザインを開く', open: toScreen('hp.edit', { site }) };
}
function auditBlocks(a: Audit, o: { site: string; pages: Doc['pages']; write: boolean }): Block[] {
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
      ...(((act) => (act ? { action: act } : {}))(o.write ? fixAction(x.target, o.site, o.pages) : null)),
    })) });
  }
  return out;
}
type Weight = PageWeight & { count: number };
/** 重い写真が、どのページのどの節にあるか（押すと、その節を開いて入れ替えられる） */
function placeOfPhoto(pages: Doc['pages'], url: string): { where: string; page: string; block: string } | null {
  const name = url.replace(/-\d{3,4}\.webp$/, '.webp').replace(/([?&])w=\d+/, '$1');
  for (const p of pages) for (const b of Array.isArray(p.blocks) ? p.blocks : []) {
    if (JSON.stringify(b?.data ?? {}).replace(/([?&])w=\d+/g, '$1').includes(JSON.stringify(name).slice(1, -1))) return { where: `${pages.length > 1 ? `${p.name || 'ページ'}・` : ''}${blockLabel(b)}`, page: p.id, block: b.id };
  }
  return null;
}
async function weightBlocks(e: Env, w: Weight): Promise<Block[]> {
  const fast = w.seconds <= 2.5, slow = w.seconds > 4;
  const heavy = w.photos.filter((p) => p.bytes >= HEAVY).slice(0, 8);
  const out: Block[] = [
    { type: 'stats', title: 'スマホで開いたとき（電波が弱い所でのめやす）', items: [
      { label: '最初の画面が出るまで', value: `約 ${w.seconds}秒` }, { label: 'ページの重さ', value: sizeText(w.totalBytes), hint: `写真 ${count(w.count)} 枚` }, { label: 'サーバーの返事', value: `${(Math.round(w.ms / 100) / 10).toFixed(1)}秒` },
    ] },
    { type: 'note', tone: fast ? 'ok' : slow ? 'warn' : 'info', text: fast ? '速く開けるページです。' : heavy.length ? `${slow ? '開くまでに時間がかかります。' : 'もう少し速くできます。'}下の写真を入れ直すと、スマホ用の軽い写真も作られて、速くなります。` : slow ? '開くまでに時間がかかります。最初の画面の写真や動画を減らすと、速くなります。' : 'まずまずの速さです。' },
  ];
  if (heavy.length) {
    const { site } = await loadSite(e);
    const pages = docOf(site).pages;
    out.push({ type: 'list', id: 'heavy', title: '重い写真', items: heavy.map((p, i) => {
      const at = placeOfPhoto(pages, p.url);
      return { id: `photo-${i}`, title: at?.where ?? '写真', sub: `${sizeText(p.bytes)}${p.first ? '・最初から読む写真' : ''}`, ...(at ? { open: toScreen('hp.edit.block', { site: site.id, page: at.page, block: at.block }) } : {}) };
    }) });
  }
  return out;
}
async function auditScreen(e: Env, o: { speed?: { mobile: SpeedScore | null; desktop: SpeedScore | null; url?: string }; weight?: Weight | null; speedNote?: string; audit?: Audit; auditNote?: string } = {}): Promise<Screen> {
  const site = await siteSummary(e);
  const write = canWrite(e.ctx);
  const blocks: Block[] = [];
  blocks.push({ type: 'text', text: 'ページの開く速さを測ることと、AI に直すとよい所を見つけてもらうことができます。どちらも、30 秒〜1 分ほどかかります。' });
  blocks.push({ type: 'buttons', items: [
    ...(site.published ? [{ label: '表示の速さを測る', method: 'POST' as const, path: doPath('audit.speed', { site: site.id }) }] : []),
    ...(write ? [{ label: 'AI のサイト診断', style: 'primary' as const, method: 'POST' as const, path: doPath('audit.ai', { site: site.id }), ai: true }] : []),
  ] });
  if (!site.published) blocks.push({ type: 'note', tone: 'info', text: '表示の速さは、公開中のサイトで測れます。', action: { label: '公開の準備を見る', open: toScreen('hp.publish', { site: site.id }) } });
  if (o.speedNote) blocks.push({ type: 'note', tone: 'warn', text: o.speedNote });
  if (o.weight) blocks.push(...await weightBlocks(e, o.weight));
  if (o.speed && (o.speed.mobile || o.speed.desktop)) {
    const row = (label: string, s: SpeedScore | null): Block => (s
      ? { type: 'stats', title: label, items: [{ label: '速さ', value: mark(s.performance) }, { label: 'SEO', value: mark(s.seo) }, { label: '使いやすさ', value: mark(s.accessibility) }, { label: '作りの良さ', value: mark(s.bestPractices) }] }
      : { type: 'note', tone: 'warn', title: label, text: '測れませんでした。' });
    blocks.push(row('Google の点数：スマホ（100 点満点）', o.speed.mobile), row('Google の点数：パソコン（100 点満点）', o.speed.desktop));
    const m = o.speed.mobile?.performance;
    if (typeof m === 'number' && !o.weight) blocks.push({ type: 'note', tone: m >= 90 ? 'ok' : m >= 50 ? 'info' : 'warn', text: m >= 90 ? 'スマホの表示は速い状態です。' : m >= 50 ? 'スマホの表示は、まずまずです。写真を軽くすると、さらに速くなります。' : 'スマホの表示が遅めです。大きな写真を軽いものに替えると、速くなります。' });
  }
  if (o.auditNote) blocks.push({ type: 'note', tone: 'warn', text: o.auditNote });
  if (o.audit) blocks.push(...auditBlocks(o.audit, { site: site.id, pages: docOf((await loadSite(e)).site).pages, write }));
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
    const list = await contactsOf(e, site.id), own = list.some((c) => !c.roster), left = (c: Contact, v: string) => (own ? [c.roster ? '' : v] : []);
    // タグとメモ：お客さまの名簿に移した分は、名簿が正しいので出さない（HP に残っている分があるときだけ、列を付ける）
    const rows: unknown[][] = [['日時', '種別', 'サイト', '名前', 'メール', '電話', '内容', 'ステータス', ...(own || !list.length ? ['タグ', 'メモ'] : [])],
      ...list.map((c) => [jaDateTime(c.created_at), c.type === 'booking' ? '予約' : '問い合わせ', site.name, c.name ?? '', c.email ?? '', c.phone ?? '', (c.message ?? '').replace(/\r?\n/g, ' '),
        STATUS_LABEL[statusOf(c)], ...left(c, (c.crm_tags ?? []).join('|')), ...left(c, (c.crm_note ?? '').replace(/\r?\n/g, ' '))])];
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

/** Google のお店の ID の形 */
const PLACE_ID = /^[A-Za-z0-9_-]{1,200}$/;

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
  'settings.gmb.find': {
    method: 'POST',
    async run(e): Promise<Done> {
      const q = (vText(e.values, 'q') ?? '').trim();
      if (q.length < 2) throw fieldError('q', 'お店の名前を入れてください。');
      if (q.length > 120) throw fieldError('q', '120 字までです。');
      const r = await e.api('GET', `/api/google/places?q=${encodeURIComponent(q)}`);
      if (!r.ok) throw failFrom(r, 'いまは、さがせません。時間をおいて、もう一度お試しください。');
      const hits = (Array.isArray(r.data?.places) ? r.data.places as Hit[] : []).filter((h) => h && PLACE_ID.test(h.id) && typeof h.name === 'string').map((h) => ({ id: h.id, name: oneLine(h.name, 80), address: oneLine(h.address, 120) }));
      return { screen: await gmbScreen(e, { q, hits }) };
    },
  },
  'settings.gmb': {
    method: 'PATCH',
    async run(e): Promise<Done> {
      // place：さがして選んだお店（- は、やめる）。gmb_place_id：以前の画面で入れた ID
      const id = e.params.place !== undefined ? (e.params.place === '-' ? '' : e.params.place) : (vText(e.values, 'gmb_place_id') ?? '').trim();
      if (id && !PLACE_ID.test(id)) throw fieldError('gmb_place_id', 'お店を選び直してください。');
      need(await e.api('PATCH', '/api/account/profile', { gmb_place_id: id }), '保存できませんでした。時間をおいて、もう一度お試しください。');
      return { message: id ? 'このお店の口コミを出します。' : '口コミを出すのをやめました。', screen: await gmbScreen({ ...e, params: siteParam(e) }) };
    },
  },
  'settings.gmb.reply': {
    method: 'POST',
    async run(e): Promise<Done> {
      const me = await profileOf(e);
      if (!me.gmb_place_id) throw invalid('先に、お店を選んでください。');
      const i = Number.parseInt(e.params.i ?? '', 10);
      const r = await e.api('GET', `/api/google/reviews?placeId=${encodeURIComponent(me.gmb_place_id)}`);
      const reviews = (r.ok && Array.isArray(r.data?.reviews) ? r.data.reviews : []) as Review[];
      const v = Number.isInteger(i) ? reviews[i] : undefined;
      if (!v) throw new AppFail(404, 'この口コミは、見つかりませんでした。読み込み直してください。');
      const businessName = me.business_name || (typeof r.data?.name === 'string' ? r.data.name : '') || 'お店';
      const a = await e.api('POST', '/api/ai/review-reply', { reviewText: v.text || '（コメントなし）', reviewerName: v.author_name ?? '', rating: Math.max(1, Math.min(5, Math.round(v.rating ?? 5))), businessName });
      if (!a.ok) throw failFrom(a, '返信の文を作れませんでした。時間をおいて、もう一度お試しください。');
      const replies = (Array.isArray(a.data?.replies) ? a.data.replies : []).filter((x: unknown): x is string => typeof x === 'string' && !!x.trim()).map((x: string) => x.trim().slice(0, 2000));
      if (!replies.length) throw invalid('返信の文を作れませんでした。もう一度お試しください。');
      return { message: '返信の文を作りました。', screen: await gmbScreen(e, { replies, replyFor: i }) };
    },
  },
  'audit.speed': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const r = await e.api('GET', `/api/sites/${site.id}/pagespeed`);
      if (!r.ok) return { screen: await auditScreen(e, { speedNote: r.status === 400 ? '表示の速さは、公開中のサイトで測れます。' : r.data?.busy === true ? 'Google の計測が混み合っています。少し時間をおいて、もう一度お試しください。' : '表示の速さを測れませんでした。時間をおいて、もう一度お試しください。' }) };
      return { message: '測りました。', screen: await auditScreen(e, { speed: { mobile: r.data?.mobile ?? null, desktop: r.data?.desktop ?? null }, weight: r.data?.weight && Array.isArray(r.data.weight.photos) ? r.data.weight as Weight : null }) };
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
