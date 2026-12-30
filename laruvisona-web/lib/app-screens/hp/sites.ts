/* HP の画面の記述：サイトの一覧（HP のタブの最初の画面）と、サイトを追加。2026-12-30

  オーナーの希望：「エージェンシーの場合、今の最初の画面は、サイトを押したときに出る詳細の役割にして、最初のページは、サイトを選べて、追加もできるとよい」。
  ・エージェンシー … lib/app-screens/hp/agency.ts の agencyTop（預かっているサイトの全部・クライアントの会社）
  ・サイトが 2 つ以上の会社 … ここの sitesTop
  ・サイトが 1 つの会社は、今までどおり、いきなりそのサイトのホーム（一覧をはさむと、毎日 1 回多く押すことになるため）
  どれも、画面の記述の版 8 からのアプリだけ（戻る先＝Screen.up を分かる版。前の版は、今までどおりサイトのホームが先）。
*/
import { getSiteLimit } from '@/lib/plan-limits';
import { appOrigin } from '@/lib/public-site-url';
import { isBookingOnly } from '@/lib/scheduling/booking-only';
import { isAdmin, type Env, type Module } from '../registry';
import { AppFail, CARD_VER, count, toScreen, type Action, type Block, type Row, type Screen } from '../wire';
import { whoseSite } from './agency';
import { bareUrl, planHas, planOf, publicUrl, type SiteRow } from './common';
import { contactCounts } from './contacts';

type Plan = { plan: string | null; status: string | null };
export const listFirst = (e: Pick<Env, 'ver'>): boolean => (e.ver ?? 1) >= CARD_VER;
/** サイトのホームから、一覧へ戻る先 */
export const UP = { label: 'サイトの一覧', open: toScreen('hp.home') };

/**
 * 個人の方の入口：お店・会社のサイトとは枠を分けて、ブログ・アフィリエイトのサイトの始め方へ（オーナーの希望 2026-12-30：
 * 「個人の方が、会社や店舗しかできないのでは、と考えてしまう」）。Web の同じ所は components/affiliate/Entry.tsx
 */
export const blogCard = (): Block => ({
  type: 'card', id: 'aff', eyebrow: 'お店や会社ではない方へ', heading: '好きな物の話を、ブログにする',
  text: '使っている物の話を書いて、記事に広告のリンクを貼ります。読んだ人がそのリンクから買うと、広告の会社から報酬が入ります（アフィリエイト）。',
  points: ['一人でも、本名を出さなくても始められます', '記事の下書きは、AI が話から作ります', '見た目は 10 種類。「PR」は自動で付きます'],
  images: ['magazine', 'soft', 'night'].map((x) => `${appOrigin()}/studio/blog-looks/${x}.webp`),
  action: { label: 'ブログを作る', open: toScreen('hp.aff.make') },
  note: '無料で作れます。報酬は人によって大きく違い、はじめの数か月は 0 円のことも多いです。',
});

const stateOf = (s: SiteRow): { text: string; tone: 'soft' | 'line' } =>
  (s.published ? { text: '公開中', tone: 'soft' } : isBookingOnly(s.settings_json) ? { text: '予約のページだけ公開中', tone: 'soft' } : { text: '非公開', tone: 'line' });

/** サイトが 2 つ以上の会社の、最初の画面 */
export async function sitesTop(e: Env, sites: SiteRow[], plan: Plan, planRows: Block[]): Promise<Screen> {
  const admin = isAdmin(e.ctx), limit = getSiteLimit(plan.plan);
  // 数（7 日の訪問・未読）。読めないときは、数を出さないだけ（一覧は出す）。サイトがとても多い会社では、未読は開いてから
  const [views, unread] = await Promise.all([
    e.api('GET', '/api/sites/analytics?days=7').then((r) => (r.ok && r.data?.data && typeof r.data.data === 'object' ? r.data.data as Record<string, Array<{ views?: unknown }>> : null)).catch(() => null),
    sites.length > 8 ? null : Promise.all(sites.map((s) => contactCounts(e, s.id).then((c) => c.unread).catch(() => null))),
  ]);
  const week = (id: string): number | null => (views ? (Array.isArray(views[id]) ? views[id] : []).reduce((n, v) => n + (Number(v?.views) || 0), 0) : null);
  const items = sites.map((s, i): Row => {
    const url = publicUrl(s), fresh = unread?.[i] ?? 0, w = week(s.id);
    return {
      id: s.id, title: s.name, badge: stateOf(s), ...(fresh ? { unread: true } : {}),
      // 住所は長いので最後（折り返しても、数の言葉が途中で切れない）
      sub: [fresh ? `未読 ${count(fresh)}` : null, w === null ? null : `7 日の訪問 ${count(w)}`, url && s.published ? bareUrl(url) : null].filter(Boolean).join('・') || undefined,
      open: toScreen('hp.home', { site: s.id }),
    };
  });
  const total = (xs: Array<number | null>) => (xs.some((x) => x === null) ? null : (xs as number[]).reduce((n, x) => n + x, 0));
  const visits = total(sites.map((s) => week(s.id))), waiting = unread ? total(unread) : null;
  const blocks: Block[] = [];
  if (admin && sites.length < limit) blocks.push({ type: 'buttons', items: [{ label: 'サイトを追加', style: 'primary', open: toScreen('hp.sites.add') }] });
  blocks.push({ type: 'stats', items: [
    { label: '公開中', value: count(sites.filter((s) => s.published).length), hint: `${count(sites.length)} サイトのうち` },
    ...(visits === null ? [] : [{ label: '訪問（7日）', value: count(visits) }]),
    ...(waiting === null ? [] : [{ label: '未読', value: count(waiting), hint: '問い合わせ' }]),
  ] });
  blocks.push({ type: 'list', id: 'clients', title: 'サイト', items });
  if (admin && sites.length >= limit) blocks.push({ type: 'note', tone: 'info', text: `いまのプランで作れるサイトは、${count(limit)} つまでです。`, action: { label: 'プランを見る', open: { plans: 'hp' } } });
  return { screen: 'hp.sites', title: 'LARU HP', sub: `${count(sites.length)} サイト`, blocks: [...blocks, ...planRows] };
}

/** サイトを追加：何のサイトか（エージェンシーは、だれのサイトかも） */
async function addScreen(e: Env): Promise<Screen> {
  if (!isAdmin(e.ctx)) throw new AppFail(403, 'サイトを作れるのは、会社の管理者です。');
  const plan = await planOf(e), client = e.ctx.scope.mode === 'larubot' && !!e.ctx.scope.agency;
  const whose = !client && planHas(plan, 'whitelabel') ? await whoseSite(e) : null;
  const make: Action = { label: '作りはじめる', style: 'primary', open: { native: 'hp.new-site', id: 'new' } };
  return { screen: 'hp.sites.add', title: 'サイトを追加', blocks: [
    ...(whose ? [whose] : [{ type: 'card' as const, id: 'shop', eyebrow: 'お店・会社・団体・お仕事のサイト', heading: '質問に答えて、下書きから始める',
      text: '業種・名前・してほしいことを選ぶと、その仕事に合う構成の下書きができます。いまのホームページから取り込むこともできます。', action: make }]),
    blogCard(),
  ] };
}

export const sitesModule: Module = { screens: { 'hp.sites.add': addScreen } };
