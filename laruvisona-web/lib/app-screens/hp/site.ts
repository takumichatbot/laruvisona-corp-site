/*
  HP：サイトのホーム・公開・サイトの設定・保存の履歴・共有（Web のダッシュボードと制作スタジオの「公開の準備」と同じ仕事）。2026-12-17
  読み書きは、今ある API（/api/sites…）をそのまま使う。言葉は Web の画面と同じ。
*/
import { isBookingOnly, takesBookings } from '@/lib/scheduling/booking-only';
import { blockingItems, bookingState, checkPublishReadiness, openFirst, placeholderPlaces, placesText, readyLabel, type BookingState, type ReadyItem } from '@/lib/publish-readiness';
import type { PriceDayState, PriceNote } from '@/lib/price-day';
import { hasSchedule } from '@/lib/scheduling/setup';
import { getSiteLimit } from '@/lib/plan-limits';
import { linkedInbox } from '@/lib/site-form';
import { hasServiceAccess } from '@/lib/subscription-access';
import { SITE_SLUG_RULE, siteSlugProblem } from '@/lib/site-slug';
import { pagesFromBlocksJson } from '@/lib/site-export';
import type { Page } from '@/types/laruHP';
import { canWrite, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import {
  AppFail, count, doPath, fieldError, invalid, isUuid, notFound, shortTime, toScreen, vText,
  type Action, type Block, type Done, type Row, type Screen,
} from '../wire';
import { AFF_VER } from './affiliate';
import { agencyTop } from './agency';
import { blogCard, listFirst, sitesTop, UP } from './sites';
import { bareUrl, listSites, loadSite, planHas, planOf, publicUrl, sBool, sText, siteIdOf, type PlanNow, type SiteRow } from './common';
import { PARTNER_ROW, partnerShown } from './partner';
import { MORE_ROW, moreLink } from './site-more';
import { contactCounts } from './contacts';
import { ROSTER_NAME, rosterApp } from '@/lib/roster';
import { AFTER_CONTACTS, isFresh } from '@/lib/site-home';
import { siteNotifyEmail } from '@/lib/site-notify';
import { verificationCode } from '@/lib/google-verification';
import { isClientStaff } from '@/lib/hp-account/client-companies';
import type { SupabaseClient } from '@supabase/supabase-js';

/** サイトの複製・削除への入口（メニュー・「サイトの設定」・「ほかのサービス」の 3 か所から行ける。消したい人は「設定」を探すため） */
export const MANAGE_ROW = { id: 'manage', title: 'サイトの複製・削除', sub: '同じ内容でもう 1 つ作る・このサイトを消す', screen: 'hp.site.manage' };

/** 公開できないプラン（無料）の会社への知らせ。ホームと「公開」の画面の、いちばん上に出す（2026-12-25） */
const planNote = (): Block => ({
  type: 'note', tone: 'info', title: '公開は、有料プランで使えます',
  text: '作る・直す・プレビューは、このまま無料でお使いいただけます。',
  action: { label: 'プランを見る', style: 'primary', open: { plans: 'hp' } },
});
/** カードが通っていない契約の会社：新しく申し込む案内（planNote）は出さない（二重の契約になる） */
const dueNote = (admin: boolean): Block => ({
  type: 'note', tone: 'warn', title: 'お支払いの確認ができていません', text: `登録のカードで、LARU HP の料金をお支払いいただけませんでした。直るまでのあいだ、公開中のサイトが止まることがあります。${admin ? '' : '会社の管理者にお知らせください。'}`,
  ...(admin ? { action: { label: 'ご契約を見る', style: 'primary' as const, open: toScreen('hp.contract') } } : {}),
});
/** LARU HP のプランの名前（アプリのプランの画面と同じ呼び名。mobile/src/billing-catalog.ts） */
const HP_PLAN_NAMES: Record<string, string> = { hp: 'HP単体', lite: 'Lite', 'hp-bot': 'HP + Bot', 'hp-bot-seo': 'HP + Bot + SEO', agency: 'エージェンシー' };
export const hpPlanName = (plan: string | null): string => (plan && HP_PLAN_NAMES[plan]) || 'ご契約中';
/** ご契約中の会社：いまのプランと、プランの画面への入口（1 行。変更・解約・購入の復元は、プランの画面で） */
/** 公開中のサイトで、保存した内容が、公開したときの内容と違う（公開し直すまで、訪問者には出ない）。確かめられたときだけ出す（lib/unpublished-changes.ts） */
const CHANGES_TITLE = '保存した変更が、まだ公開されていません';
const CHANGES_TEXT = '公開中のサイトは、前に公開したときの内容のままです。';
const AGENCY_ROW = { id: 'agency', title: 'クライアント管理', sub: 'クライアントの会社とサイト・未読の問い合わせ・担当者', open: toScreen('hp.agency') };
/** set：法人向けのセットの名前（Web だけの契約。アプリでは替えられないので、中身だけを添える）。card：Web で、カードで申し込んだ契約（管理者には、更新日・領収書・解約の画面へ） */
const planRow = ({ plan, set, card }: PlanNow, top = false, admin = false): Block => ({
  type: 'list', id: 'plan', items: [{ id: 'plan', title: `プラン：${set ?? hpPlanName(plan)}`, ...(card && admin ? { sub: '次の更新日・領収書・解約', open: toScreen('hp.contract') } : { sub: set ? '電話・チャット・記事も入っています' : '変更・解約・購入の復元', open: { plans: 'hp' as const } }) },
    // エージェンシー：毎日使う画面なので、いちばん上からも行けるように（下の「代理店」にもある）
    // （版 8 からのアプリでは、サイトの一覧がその画面。戻ると行けるので、ここには置かない）
    ...(plan === 'agency' && !top ? [AGENCY_ROW] : [])],
});
/** クライアントの会社（エージェンシーが、お客さまごとに作った会社）：契約はエージェンシーの会社のもの。買う・変えるの案内は出さない */
const clientPlan = (usable: boolean): Block => (usable
  ? { type: 'list', id: 'plan', items: [{ id: 'plan', title: 'ご契約：エージェンシー（代理店）', sub: 'この会社での契約・お支払いはありません' }] }
  : { type: 'note', tone: 'warn', title: 'いまは公開できません', text: 'エージェンシー（代理店）のご契約が、いまは使えない状態です。サイトの内容は残っています。代理店の方にご確認ください。' });

/** LARUbot で決めた「料金を変える日」の知らせ（文は Web と同じ。lib/price-day.ts） */
function priceBlocks(e: Env, site: string, n: PriceNote, publish: Action['open']): Block[] {
  const after = n.when === 'after', action: Action = n.menuOnly ? { label: '予約のメニューを開く', open: toScreen('hp.booking', { site, tab: 'settings' }) } : n.saved && after ? { label: '公開し直す', style: 'primary', open: publish } : { label: '編集する', open: { native: 'hp.editor', id: site } };
  return [{ type: 'note', tone: after ? 'warn' : 'info', title: n.title, text: n.text, action },
    ...(after && canWrite(e.ctx) ? [{ type: 'buttons', items: [{ label: '料金は、もう直しました', style: 'secondary', method: 'POST', path: doPath('site.price-day', { site }) }] } satisfies Block] : [])];
}

/* ── ホーム ── */
type MenuRow = { id: string; title: string; sub?: string; screen: string; /** HP の画面ではなく、ほかのサービスの画面を開くとき */ open?: Row['open']; badge?: number; paid?: string };
/** サイトのメニュー（Web の道しるべ lib/laruhp-nav.ts と同じ束ね方。アプリに入れた画面だけを出す） */
function menuGroups(site: SiteRow, o: { unread: number; laru: boolean; admin: boolean; client: boolean; ver?: number; partner?: boolean; /** お客さまの名簿を使える会社 */ roster?: boolean; /** サイトの一覧が先のエージェンシー（クライアント管理は、その一覧と同じ画面） */ agency?: boolean }): Array<{ title: string; rows: MenuRow[] }> {
  return [
    { title: '応対', rows: [
      { id: 'contacts', title: '問い合わせ', sub: 'フォームから届いた問い合わせ・予約への対応', screen: 'hp.contacts', badge: o.unread },
      { id: 'booking', title: '予約管理', sub: '予約の一覧・日時変更・営業時間・担当者・メニュー', screen: 'hp.booking' },
      // LARU アカウントの形では、会話は「チャット」のタブ（larubot）にある
      ...(o.laru ? [] : [{ id: 'chatlogs', title: '会話ログ', sub: 'サイトに置いた LARUbot の会話・AI分析', screen: 'hp.chatlogs' }]),
    ] },
    { title: '集客', rows: [
      { id: 'blog', title: 'ブログ', sub: 'お知らせ・記事を書いて、サイトに出す', screen: 'hp.blog' },
      ...((o.ver ?? 1) >= AFF_VER ? [{ id: 'aff', title: 'アフィリエイト', sub: '使った物の話を書いて、広告の会社から報酬を受け取る', screen: 'hp.aff' }] : []),
      { id: 'seo', title: 'SEO設定', sub: '検索に出す店名・説明文・住所・営業時間', screen: 'hp.seo' },
      { id: 'calendar', title: '記事の予定', sub: '記事を公開する日・これから公開する記事', screen: 'hp.calendar' },
      { id: 'translate', title: '多言語翻訳', sub: '英語・中国語・韓国語のページを AI で作る', screen: 'hp.translate' },
      { id: 'popups', title: 'ポップアップ', sub: 'サイトを見ている人に出す、催しなどのお知らせ', screen: 'hp.popups' },
      { id: 'abtest', title: 'A/Bテスト', sub: '2 つの案を半分ずつ見せて、問い合わせが多い方を選ぶ', screen: 'hp.abtest' },
    ] },
    { title: '販売', rows: [
      { id: 'shop', title: 'ショップ', sub: '商品の登録・販売の停止と再開・売上の入金先', screen: 'hp.shop' },
      { id: 'orders', title: '注文管理', sub: '注文の一覧・発送済と完了への変更・返金', screen: 'hp.orders' },
      { id: 'loyalty', title: 'ポイントカード', sub: 'スタンプカードの発行・スタンプを押す', screen: 'hp.loyalty' },
    ] },
    { title: '顧客', rows: [
      // お客さまの名簿は、電話・チャット・ホームページで 1 つ（チャットのメニューの「お客さま」と同じ画面）。使えない会社では、問い合わせを段階で見る前の画面（lib/roster.ts）
      o.roster ? { id: 'crm', title: ROSTER_NAME, sub: '来た方の名簿。段階・タグ・メモ・次に連絡する日', screen: 'hp.crm', ...((o.ver ?? 1) >= 4 ? { open: rosterApp() } : {}) }
        : { id: 'crm', title: ROSTER_NAME, sub: '問い合わせの段階（未対応・対応中・成約）・今月の成約率・次に連絡する日', screen: 'hp.crm' },
      { id: 'newsletter', title: 'メール', sub: '登録者への一斉送信・開封率・配信の停止', screen: 'hp.newsletter' },
      { id: 'sequences', title: '自動で送るメール', sub: '来店のお礼・予約や問い合わせのあとのご案内', screen: 'hp.sequences' },
      { id: 'members', title: '会員管理', sub: '会員限定ページの会員', screen: 'hp.members' },
    ] },
    { title: 'サイト', rows: [
      { id: 'publish', title: '公開', sub: site.published ? '公開の準備・公開し直す・非公開にする' : '公開の準備・公開する', screen: 'hp.publish' },
      { id: 'site', title: 'サイトの設定', sub: '名前・URL・問い合わせの届け先・アクセス解析の測定 ID', screen: 'hp.site' },
      MORE_ROW,
      { id: 'laru', title: 'チャットと SEO の記事', sub: 'サイトに、LARUbot のチャットの窓と LARU SEO の記事を出す', screen: 'hp.laru' },
      { id: 'domain', title: '独自ドメイン', sub: site.custom_domain ? site.custom_domain : 'お持ちのドメインを、公開の URL にする', screen: 'hp.domain' },
      { id: 'share', title: 'QR コード・共有', sub: 'お店に置く QR コード・URL のコピー', screen: 'hp.share' },
      { id: 'versions', title: '保存の履歴', sub: '前の内容に戻す', screen: 'hp.versions' },
      ...(o.admin ? [MANAGE_ROW] : []),
    ] },
    { title: '分析', rows: [
      { id: 'analytics', title: 'アクセス', sub: '日ごとの訪問数', screen: 'hp.analytics' },
      { id: 'heatmap', title: 'ヒートマップ', sub: '押された所・どこまで読まれたか', screen: 'hp.heatmap' },
      { id: 'audit', title: 'サイト診断', sub: '表示の速さ・AI による改善の提案', screen: 'hp.audit' },
    ] },
    // クライアントの会社の下に、会社は作れない（クライアント管理は、エージェンシーの会社の画面）
    ...(o.client ? [] : [{ title: '代理店', rows: [
      ...(o.agency ? [{ id: 'client', title: 'クライアントの情報', sub: '連絡先・メモ・このサイトの会社を分ける', screen: 'hp.agency.client' }]
        : [{ id: 'agency', title: 'クライアント管理', sub: 'クライアントの会社・預かっているサイト・ブランド・管理画面のドメイン', screen: 'hp.agency', paid: 'whitelabel' }]),
    ] }]),
    { title: 'つなぐ・受け取る', rows: [
      { id: 'settings', title: 'ほかのサービス・まとめのメール', sub: 'Instagram・Google のお店の口コミ・検索での見つかり方', screen: 'hp.settings' },
      { id: 'export', title: 'データの書き出し', sub: '問い合わせ・登録者・会員の CSV をメールで受け取る', screen: 'hp.export' },
    ] },
    ...(o.partner ? [{ title: 'LARU の紹介', rows: [PARTNER_ROW] }] : []),
  ];
}

async function viewsOf(e: Env, site: string, days: 7 | 30 | 90): Promise<Array<{ date: string; views: number }>> {
  const r = await e.api('GET', `/api/sites/analytics?days=${days}`);
  const rows = r.ok && r.data?.data ? r.data.data[site] : null;
  return Array.isArray(rows) ? rows.filter((x: unknown): x is { date: string; views: number } => !!x && typeof (x as { date?: unknown }).date === 'string').map((x: { date: string; views: number }) => ({ date: x.date, views: Number(x.views) || 0 })) : [];
}

/**
 * 公開までの手順（例文を自分の言葉に → 写真 → 公開）。済んだものには印が付く。
 * 中身（ページ）は一覧には入っていないので、公開していないサイトのときだけ読む
 */
async function firstSteps(e: Env, site: SiteRow): Promise<Block[]> {
  const publish: Action = { label: '公開の準備を見る', open: toScreen('hp.publish', { site: site.id }) };
  const full = await loadSite({ ...e, params: { ...e.params, site: site.id } }).catch(() => null);
  if (!full) return [{ type: 'note', tone: 'warn', title: 'サイトを公開しましょう', text: `「${site.name}」がまだ非公開です。公開すると、訪問者が見られる状態になりアクセスの記録も始まります。`, action: publish }];
  const items = readinessOf(full.site, null);
  const words = items.find((i) => i.id === 'placeholder');
  const photo = items.find((i) => i.id === 'hero-photo');
  const places = words && !words.ok ? placeholderPlaces(pagesOf(full.site)) : [];
  const write = canWrite(e.ctx);
  const steps: Extract<Block, { type: 'steps' }>['items'] = [
    { title: 'サイトの下書きを作る', done: true },
    { title: '例文を、自分の言葉にする', done: !!words?.ok, ...(words?.ok ? {} : { text: `例文のままの所：${placesText(places, 5)}`,
      ...(write ? { action: { label: 'AI で文章をまとめて作る', style: 'primary' as const, open: toScreen('hp.fill', { site: site.id }) } } : {}) }) },
    { title: '最初の画面の写真を替える', done: !!photo?.ok, ...(photo?.ok ? {} : { text: photo?.detail.startsWith('見本') ? 'いまは、見本の写真です。' : 'まだ写真がありません。',
      ...(write ? { action: { label: '写真を選ぶ', open: { native: 'hp.editor' as const, id: site.id, focus: 'photo' } } } : {}) }) },
    { title: '公開する', done: false, text: '公開すると、だれでも見られるようになり、アクセスの記録も始まります。', action: publish },
  ];
  return [{ type: 'steps', title: '公開までにすること', items: steps }];
}

/**
 * 公開したばかりのサイト：次にすること（自分で 1 通送って確かめる・URL を知らせる・Google に見つけてもらう）。2026-12-23
 * 公開した日は控えていないので、まだあまり見られていない・問い合わせもほとんど無いあいだだけ出す（50 回見られるか、問い合わせが 3 件になったら出さない）
 */
const justPublished = (site: SiteRow, total: number) => !!site.published && !!publicUrl(site) && isFresh(site.view_count, total);
/** site：中身（ページ）まで読んだもの。total：これまでの問い合わせの数 */
async function afterSteps(e: Env, site: SiteRow, total: number): Promise<Block[]> {
  const url = publicUrl(site);
  if (!url || !justPublished(site, total)) return [];
  const hasForm = pagesOf(site).some((p) => (p.blocks ?? []).some((b) => b.type === 'contact' || b.type === 'booking'));
  const to = sText(site.settings_json, 'notifyEmail') || await fallbackAddress(e, site);
  const registered = !!verificationCode(site.settings_json?.googleSiteVerification);
  const see: Action = { label: 'サイトを見る', open: { url } };
  const items: Extract<Block, { type: 'steps' }>['items'] = [
    hasForm
      ? { title: '自分で 1 通送って、届くか確かめる', text: `公開したサイトを開いて、お問い合わせか予約を 1 通送ってみてください。${to ? `知らせは ${to} へ届きます。` : ''}`, done: total > 0, ...(total > 0 ? {} : { action: see }) }
      : { title: '公開したサイトを見てみる', text: '写真や文字の大きさを、スマートフォンで確かめてください。', done: false, action: see },
    { title: 'お店の人やお客さまに知らせる', text: 'URL は、そのまま送れます。QR コードは、レジや名刺に使えます。', done: false, action: { label: 'URL と QR コード', open: toScreen('hp.share', { site: site.id }) } },
    sBool(site.settings_json, 'noIndex')
      ? { title: '検索結果に出す', text: 'いまは、検索結果に出ない設定です。集客に使うときは「検索に出す」に替えてください。', done: false, action: { label: '検索の設定を見る', open: toScreen('hp.seo', { site: site.id }) } }
      : { title: 'Google に見つけてもらう', text: '検索に出るまで、数日から数週間かかることがあります。Google に登録すると、見つけてもらいやすくなります。', done: registered, ...(registered ? {} : { action: { label: '登録のしかたを見る', open: toScreen('hp.gsc', { site: site.id }) } }) },
  ];
  return [{ type: 'steps', title: '公開したら、次にすること', items }];
}

/** 「LARU を紹介する」だけの一覧（サイトを開く前の画面で使う） */
const PARTNER_LIST = (): Block => ({ type: 'list', id: 'partner', items: [{ id: PARTNER_ROW.id, title: PARTNER_ROW.title, sub: PARTNER_ROW.sub, open: toScreen(PARTNER_ROW.screen) }] });

async function homeScreen(e: Env): Promise<Screen> {
  const admin = isAdmin(e.ctx);
  const client = e.ctx.scope.mode === 'larubot' && !!e.ctx.scope.agency;
  const [sites, plan] = await Promise.all([listSites(e), planOf(e)]);
  // 版 8 からのアプリ：エージェンシーと、サイトが 2 つ以上の会社は、サイトの一覧が先（lib/app-screens/hp/sites.ts）。押すと、そのサイトのホーム（下）
  const agencyPlan = !client && plan.plan === 'agency', many = listFirst(e) && (agencyPlan || sites.length > 1);
  if (many && !sites.some((s) => s.id === e.params.site)) {
    const top = await (agencyPlan ? agencyTop(e) : sitesTop(e, sites, plan, e.ctx.scope.mode !== 'larubot' ? [] : [client ? clientPlan(planHas(plan, 'publish') && hasServiceAccess(plan.status)) : planRow(plan, false, admin)]));
    return partnerShown(e) ? { ...top, blocks: [...top.blocks, PARTNER_LIST()] } : top;   // サイトのホームのいちばん下と同じ入口を、一覧の下にも
  }
  // クライアントの会社の担当者：サイトを増やすのは、エージェンシーの会社の人（確かめられないときは、出しておいて、作るときに確かめる）
  const staff = client && admin ? (await isClientStaff(e.ctx)) === true : false;
  if (!sites.length) {
    return {
      screen: 'hp.home', title: 'LARU HP',
      blocks: [...(agencyPlan ? [{ type: 'list' as const, id: 'plan', items: [AGENCY_ROW] }] : []),
        staff ? { type: 'note', tone: 'info', text: 'まだサイトがありません。サイトを作るのは、サイトを預かっている代理店の方です。できあがると、ここに出ます。' } : admin
        ? { type: 'note', tone: 'info', text: 'まだサイトがありません。いくつかの質問に答えると、業種に合う構成でサイトの下書きを作れます。', action: { label: 'サイトを作る', style: 'primary', open: { native: 'hp.new-site', id: 'new' } } }
        : { type: 'note', tone: 'info', text: 'まだサイトがありません。サイトを作れるのは、会社の管理者です。' },
        // お店ではなく、ブログで紹介したい人の入口
        // 版 8 から：枠を分けた、専用の入口のカード（オーナーの希望 2026-12-30）
        ...(admin && !staff && listFirst(e) ? [blogCard(), ...(partnerShown(e) ? [PARTNER_LIST()] : [])]
        : admin && !staff && (e.ver ?? 1) >= AFF_VER ? [{ type: 'list' as const, id: 'aff', items: [
          { id: 'aff', title: 'アフィリエイトのサイトを作る', sub: '使っている物の話を書いて、広告の会社から報酬を受け取る', open: toScreen('hp.aff.make') },
          ...(partnerShown(e) ? [{ id: PARTNER_ROW.id, title: PARTNER_ROW.title, sub: PARTNER_ROW.sub, open: toScreen(PARTNER_ROW.screen) }] : []),
        ] }] : [])],
    };
  }
  const site = (isUuid(e.params.site) ? sites.find((s) => s.id === e.params.site) : null) ?? sites[0];
  const [contacts, views, full, price] = await Promise.all([
    contactCounts({ ...e, params: { ...e.params, site: site.id } }, site.id).catch(() => ({ total: 0, unread: 0, due: 0, roster: false })),
    viewsOf(e, site.id, 7).catch(() => []),
    // 公開中のサイト：中身ごと読んで、保存した変更がまだ出ていないかを確かめる（読めなければ、知らせを出さないだけ）
    site.published ? loadSite({ ...e, params: { ...e.params, site: site.id } }, { changes: true }).catch(() => null) : null,
    // LARUbot で決めた「料金を変える日」が近い・来ている（lib/price-day.ts。読めなければ、出さないだけ）
    e.ctx.scope.mode === 'larubot' && takesBookings(site) ? e.api('GET', `/api/sites/${site.id}/price-day`).then((r) => (r.ok ? (r.data as PriceDayState).note : null), () => null) : null,
  ]);
  // 料金の知らせが「あとは公開し直すだけ」のときは、下の「保存した変更が、まだ公開されていません」と重ねない
  const changed = full?.changes === true, priceNow = price?.when === 'after' ? price : null;
  const url = publicUrl(site);
  const week = views.reduce((n, v) => n + v.views, 0);
  const blocks: Block[] = [];
  /*
    上のボタン（2026-12-25・オーナーの希望：公開を、もっと目立つ分かりやすい所に）。
    ・まだ公開していないサイト：いちばん上に「公開する」（公開の準備の画面へ。足りない所と、公開のボタンがある）
    ・公開中のサイト：いちばん上は「編集する」。そのすぐ下に「サイトを見る」と「公開し直す」
    いちばん上の 1 つだけを画面のボタン（actions）にして、残りはすぐ下のボタンのまとまりに入れる
    （アプリは、画面のボタンを 4 つまでしか出さない。まとまりは 6 つまで。短い名前を secondary と書くと、2 つずつ横に並ぶ）
  */
  const publishRef = toScreen('hp.publish', { site: site.id });
  const edit = { native: 'hp.editor' as const, id: site.id };
  const preview: Action = { label: 'プレビュー', style: 'secondary', open: { native: 'hp.preview', id: site.id } };
  const design: Action = { label: 'ページとデザイン', style: 'secondary', open: toScreen('hp.edit', { site: site.id }) };
  const actions: Action[] = site.published
    ? [{ label: '編集する', style: 'primary', open: edit }]
    : [{ label: '公開する', style: 'primary', open: publishRef }];
  // 保存した変更が、まだ公開されていない：いちばん上で知らせて、「公開し直す」を目立たせる（下のまとまりからは外す。同じボタンを 2 つ並べない）
  if (priceNow) blocks.push(...priceBlocks(e, site.id, priceNow, publishRef));
  if (changed && !priceNow?.saved) blocks.push({ type: 'note', tone: 'warn', title: CHANGES_TITLE, text: CHANGES_TEXT, action: { label: '公開し直す', style: 'primary', open: publishRef } });
  blocks.push({ type: 'buttons', items: site.published
    ? [...(url ? [{ label: 'サイトを見る', style: 'secondary', open: { url } } satisfies Action] : []), ...(changed ? [] : [{ label: '公開し直す', style: 'secondary', open: publishRef } satisfies Action]), design, preview]
    : [{ label: '編集する', style: 'secondary', open: edit }, preview, design] });
  // ご契約（LARU アカウントの形）：いつも、ボタンのすぐ下（いちばん上）に置く。
  // 公開できないプラン（無料）の会社には「公開は、有料プランで使えます」と知らせ、ご契約中の会社には、いまのプランと、変える入口を出す
  const laru = e.ctx.scope.mode === 'larubot';
  const canPublish = planHas(plan, 'publish') && hasServiceAccess(plan.status);
  if (laru) blocks.push(client ? clientPlan(canPublish) : canPublish ? planRow(plan, many, admin) : plan.card === 'due' ? dueNote(admin) : planNote());

  // まだ公開していないサイト：公開までに、次にすること（中身を読めないときは、公開の準備への入口だけ）
  if (!site.published) blocks.push(...await firstSteps(e, site));
  // 公開したばかりのサイト：公開したら、次にすること
  const after = full && justPublished(site, contacts.total) ? await afterSteps(e, full.site, contacts.total).catch(() => []) : [];
  blocks.push(...after);

  if (price?.when === 'before') blocks.push(...priceBlocks(e, site.id, price, publishRef));
  // 今週のアドバイス（Web のダッシュボードと同じ出し分け・同じ文。上から 2 つ）
  const tips: Block[] = [];
  if (contacts.unread > 0) {
    tips.push({ type: 'note', tone: 'info', title: `未読のお問い合わせが${contacts.unread}件あります`, text: '内容と希望日時を確認し、対応状況を更新すると未対応のまま残るのを防げます。',
      action: { label: '確認する', open: toScreen('hp.contacts', { site: site.id }) } });
  }
  if (contacts.due > 0) {
    tips.push({ type: 'note', tone: 'warn', title: `フォローの期限が来ている問い合わせが${contacts.due}件あります`, text: '期限を過ぎた問い合わせを確認し、対応状況を更新しましょう。',
      action: { label: '確認する', open: toScreen('hp.contacts', { site: site.id, follow: 'due' }) } });
  }
  if (site.published && contacts.total === 0 && !after.length) {
    tips.push({ type: 'note', tone: 'info', title: 'ボタンの言葉を見直す', text: '「予約する」「見積もりをたのむ」のように、押したあとに何が起きるかが分かる言葉だと、押してもらいやすくなります。',
      action: { label: '編集する', open: { native: 'hp.editor', id: site.id } } });
  }
  blocks.push(...tips.slice(0, 2));

  blocks.push({ type: 'stats', items: [
    { label: '訪問（7日）', value: count(week), open: toScreen('hp.analytics', { site: site.id }) },
    { label: '未読', value: count(contacts.unread), hint: '問い合わせ', open: toScreen('hp.contacts', { site: site.id }) },
    { label: '累計の訪問', value: count(site.view_count ?? 0), open: toScreen('hp.analytics', { site: site.id }) },
  ] });
  if (views.length && week > 0) {
    blocks.push({ type: 'chart', title: 'この 7 日の訪問', kind: 'bar', unit: '回', labels: views.map((v) => `${Number(v.date.slice(5, 7))}/${Number(v.date.slice(8, 10))}`), series: [{ label: '訪問', values: views.map((v) => v.views) }] });
  }

  for (const g of menuGroups(site, { unread: contacts.unread, laru, admin, client, ver: e.ver, partner: partnerShown(e), roster: contacts.roster, agency: agencyPlan && many })) {
    const items: Row[] = g.rows.map((r) => {
      const locked = !!r.paid && !planHas(plan, r.paid);
      return {
        id: r.id, title: r.title, sub: locked ? (r.paid === 'whitelabel' ? 'エージェンシープランで使えます' : '有料プランで使えます') : r.sub,
        ...(locked ? { badge: { text: 'プラン', tone: 'line' as const } } : r.badge ? { badge: { text: String(r.badge), tone: 'solid' as const } } : {}),
        open: locked ? { plans: 'hp' as const } : r.open ?? toScreen(r.screen, { site: site.id }),
      };
    });
    blocks.push({ type: 'list', id: `menu-${g.rows[0].id}`, title: g.title, items });
  }

  // ほかのサイト・新しいサイト
  const others = sites.filter((s) => s.id !== site.id).slice(0, many ? 8 : undefined);   // 一覧が先のアプリでは、題を押したときの切り替え用に、新しい順の 8 つまで
  const limit = getSiteLimit(plan.plan);
  if (others.length) {
    blocks.push({ type: 'list', id: 'sites', title: 'ほかのサイト', items: others.map((s) => ({
      id: s.id, title: s.name, sub: publicUrl(s) ? bareUrl(publicUrl(s)!) : undefined,
      badge: { text: s.published ? '公開中' : isBookingOnly(s.settings_json) ? '予約のページだけ公開中' : '非公開', tone: s.published || isBookingOnly(s.settings_json) ? 'soft' : 'line' },
      open: toScreen('hp.home', { site: s.id }),
    })) });
  }
  if (admin && !staff && sites.length < limit && !many) {
    blocks.push({ type: 'buttons', items: [{ label: '新しいサイトを作る', open: { native: 'hp.new-site', id: 'new' } }] });
  }
  return {
    screen: 'hp.home', title: site.name, ...(many ? { up: UP } : {}),
    sub: site.published && url ? `公開中・${bareUrl(url)}` : isBookingOnly(site.settings_json) ? 'ホームページは非公開（予約のページだけ公開中）' : '非公開（まだ、だれにも見えていません）',
    blocks, actions,
  };
}

/* ── 公開 ── */
const pagesOf = (site: SiteRow): Page[] => pagesFromBlocksJson(site.blocks_json as never, (site.seo_json ?? undefined) as never) as unknown as Page[];
function readinessOf(site: SiteRow, ownerEmail: string | null, booking: BookingState | null = null): ReadyItem[] {
  return checkPublishReadiness({ name: site.name, pages: pagesOf(site), notifyEmail: sText(site.settings_json, 'notifyEmail') || null, ownerEmail, booking });
}
/** 空いている時間から選んでもらう予約の、受け付けの様子。その形の欄が無い・読めないときは null（何も言わない） */
async function bookingOf(e: Env, site: SiteRow): Promise<BookingState | null> {
  if (!hasSchedule(pagesOf(site))) return null;
  const r = await e.api('GET', `/api/sites/${site.id}/schedule`).catch(() => null);
  return r?.ok ? bookingState(r.data as { version?: unknown; config?: unknown }) : null;
}

/** 「問い合わせの届け先」が空のときに届く人（公開の受付 app/api/contact と同じ決まり。lib/site-notify.ts）。読めない・居ないときは null */
async function fallbackAddress(e: Env, site: SiteRow): Promise<string | null> {
  if (e.ctx.scope.mode !== 'larubot') return e.ctx.user.email;
  const row = site as SiteRow & { user_id?: string | null };
  return siteNotifyEmail(e.ctx.service() as unknown as SupabaseClient, { id: site.id, name: site.name, user_id: row.user_id ?? null, company_public_id: e.ctx.scope.cid, settings_json: {} }).catch(() => null);
}

async function publishScreen(e: Env, o: { message?: string } = {}): Promise<Screen> {
  const { site, version, changes } = await loadSite(e, { changes: true });
  const plan = await planOf(e);
  const admin = isAdmin(e.ctx);
  const url = publicUrl(site);
  const items = readinessOf(site, await fallbackAddress(e, site), await bookingOf(e, site));
  const blocking = blockingItems(items);
  const must = openFirst(items.filter((i) => i.level === 'must'));
  const better = openFirst(items.filter((i) => i.level === 'better'));
  const canPublish = planHas(plan, 'publish') && hasServiceAccess(plan.status);
  const blocks: Block[] = [];
  if (o.message) blocks.push({ type: 'note', tone: 'ok', text: o.message });
  if (!canPublish) blocks.push(e.ctx.scope.mode === 'larubot' && e.ctx.scope.agency ? clientPlan(false) : planNote());
  // 公開中のサイトで、保存した変更がまだ出ていない：いちばん上で知らせる（すぐ上の「この内容で公開し直す」で出る）
  if (site.published && changes === true) blocks.push({ type: 'note', tone: 'warn', title: CHANGES_TITLE, text: CHANGES_TEXT });
  blocks.push({ type: 'kv', rows: [
    { label: '状態', value: site.published ? '公開中' : isBookingOnly(site.settings_json) ? '予約のページだけ公開中' : '非公開', kind: 'badge' },
    ...(url ? [{ label: site.published ? 'URL' : '公開したときの URL', value: url, kind: (site.published ? 'url' : 'text') as 'url' | 'text' }] : []),
    ...(site.updated_at ? [{ label: '最後の保存', value: shortTime(site.updated_at) }] : []),
    // 確かめられたときだけ出す（分からないときは、行ごと出さない）
    ...(site.published && changes !== null ? [{ label: '公開中の内容', value: changes ? '未公開の変更があります' : '保存した内容と同じです' }] : []),
  ] });
  if (justPublished(site, 0)) blocks.push(...await afterSteps(e, site, (await contactCounts(e, site.id).catch(() => ({ total: AFTER_CONTACTS }))).total));
  blocks.push({ type: 'note', tone: blocking.length ? 'warn' : 'ok', title: '公開の準備',
    text: blocking.length === 0 ? '公開して困ることは見つかりませんでした。' : `このまま公開すると困ることが ${blocking.length} 件あります。` });
  const write = canWrite(e.ctx);
  const editor = (focus?: string) => ({ native: 'hp.editor' as const, id: site.id, ...(focus ? { focus } : {}) });
  const fixOf = (i: ReadyItem): Action | null => {
    if (i.ok || !write) return null;
    if (i.id === 'placeholder') return { label: 'AI で文章をまとめて作る', style: 'primary', open: toScreen('hp.fill', { site: site.id }) };
    if (i.id === 'hero-photo') return { label: '写真を選ぶ', open: editor('photo') };
    if (i.id === 'name' || i.id === 'notify' || i.id === 'description') return { label: 'サイトの設定で直す', open: toScreen('hp.site', { site: site.id }) };
    if (i.id === 'booking') return { label: '予約管理を開く', open: toScreen('hp.booking', { site: site.id, tab: 'share' }) };
    if (i.id === 'form') return { label: '節を足す', open: toScreen('hp.edit', { site: site.id }) };
    return { label: '編集で直す', open: editor() };
  };
  const stepOf = (i: ReadyItem) => {
    const places = i.id === 'placeholder' && !i.ok ? placeholderPlaces(pagesOf(site)) : [];
    // 例文・最初の写真は、節の名前だけで足りる（欄ごとの並びは出さない）。ほかの写真は、場所を並べる
    const where = i.id === 'sample-photos' ? (i.targets ?? []).slice(0, 4).map((t) => `・${t.section} → ${t.fieldLabel}`) : [];
    const text = places.length ? `残っている所：${placesText(places)}` : [i.detail, ...where].join('\n');
    const action = fixOf(i);
    return { title: readyLabel(i), text, done: i.ok, ...(action ? { action } : {}) };
  };
  if (must.length) blocks.push({ type: 'steps', marks: 'check', title: '直さないと、来た人に影響が出ること', items: must.map(stepOf) });
  // 例文：自分で直す・使わない所をまとめて外す
  if (write && must.some((i) => i.id === 'placeholder' && !i.ok)) {
    const names = placeholderPlaces(pagesOf(site));
    blocks.push({ type: 'buttons', title: '例文の、ほかの直し方', items: [
      { label: '自分で直す', open: editor('example') },
      { label: '使わない所を外す', method: 'POST', path: doPath('fill.clear', { site: site.id }), then: 'reload',
        confirm: { title: '例文のままの所を、サイトから外しますか？', text: `外す所：${pagesOf(site).length > 1 ? '\n' : ''}${placesText(names, 12, pagesOf(site).map((p) => p.name))}\nあとから「ページとデザイン」の「節を足す」で、また足せます。`, ok: '外す' } },
    ] });
  }
  if (better.length) blocks.push({ type: 'steps', marks: 'check', title: '直したほうが良いこと', items: better.map(stepOf) });

  const acts: Action[] = [];
  if (!canPublish) {
    // 上の知らせ（planNote）に入口がある。ここには、もう出さない
  } else if (!admin) {
    blocks.push({ type: 'note', tone: 'info', text: '公開・非公開は、会社の管理者だけができます。' });
  } else {
    acts.push({
      label: site.published ? 'この内容で公開し直す' : '公開する', style: 'primary', method: 'POST', path: doPath('site.publish', { site: site.id, version }),
      ...(blocking.length ? { confirm: { title: 'このまま公開しますか？', text: `直さないと来た人に影響が出ることが ${blocking.length} 件あります。あとからでも直せます。`, ok: '公開する' } } : {}),
    });
    if (site.published) {
      const views = site.view_count ?? 0;
      acts.push({ label: '非公開にする', style: 'danger', method: 'POST', path: doPath('site.unpublish', { site: site.id }),
        confirm: { title: '本当に非公開にしますか？', ok: '非公開にする',
          text: views > 0 ? `このサイトはこれまでに ${count(views)} 回アクセスされています。非公開にすると Google の評価が失われることがあります。` : '非公開にすると Google に認識されなくなります。' } });
    }
  }
  blocks.push({ type: 'buttons', items: [
    { label: 'プレビュー', open: { native: 'hp.preview', id: site.id } },
    ...(site.published && url ? [{ label: 'サイトを見る', open: { url } } satisfies Action] : []),
  ] });
  return { screen: 'hp.publish', title: '公開', sub: site.name, blocks, actions: acts };
}

/* ── サイトの設定 ── */
async function siteScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const write = canWrite(e.ctx);
  const admin = isAdmin(e.ctx);
  const st = site.settings_json ?? {};
  const seo = (site.seo_json ?? {}) as Record<string, unknown>;
  const fallback = await fallbackAddress(e, site);
  const blocks: Block[] = [];
  blocks.push({
    type: 'form', id: 'basic', title: 'サイト',
    fields: [
      { key: 'name', label: 'サイト名', type: 'text', value: site.name, required: true, max: 120, readonly: !write },
      { key: 'description', label: '検索結果に出る説明文', type: 'textarea', value: sText(seo, 'description'), max: 200, readonly: !write, help: '110文字くらいまで。何の店で、どこにあるかを書きます' },
      { key: 'notifyEmail', label: '問い合わせの届け先（メール）', type: 'text', input: 'email', value: sText(st, 'notifyEmail'), max: 254, readonly: !write,
        help: `${fallback ? `問い合わせ・予約・注文のお知らせが届きます。空のときは ${fallback} へ届きます。` : '問い合わせ・予約・注文のお知らせが届きます。空のままだと、どこにも届きません。メールアドレスを入れてください。'}${linkedInbox(st) ? 'LARUbot とつないだお問い合わせのお知らせ先も、一緒に替わります。' : ''}` },
      { key: 'gaTrackingId', label: 'アクセス解析の測定ID（任意）', type: 'text', value: sText(st, 'gaTrackingId'), max: 32, placeholder: 'G-XXXXXXXXXX', readonly: !write,
        help: 'Google アナリティクスの G- から始まるID。入れると公開したページの閲覧数が測れます' },
    ],
    ...(write ? { submit: { label: '保存する', method: 'PUT' as const, path: doPath('site.update', { site: site.id }) } } : {}),
  });
  blocks.push({
    type: 'form', id: 'slug', title: '公開の URL',
    help: site.custom_domain ? `独自ドメイン（${site.custom_domain}）をお使いです。下の URL は、独自ドメインを外したときに使われます。` : undefined,
    fields: [
      { key: 'slug', label: 'URL の末尾', type: 'text', value: site.slug ?? '', required: true, max: 60, readonly: !admin,
        help: `${SITE_SLUG_RULE}。変えると、前の URL では開けなくなります（配った QR コード・名刺の URL も変わります）。` },
    ],
    ...(admin ? { submit: { label: 'URL を変える', method: 'PATCH' as const, path: doPath('site.slug', { site: site.id }) } } : {}),
  });
  blocks.push({ type: 'list', id: 'more', items: [
    { id: MORE_ROW.id, title: MORE_ROW.title, sub: MORE_ROW.sub, open: moreLink(site.id) },
    ...(admin ? [{ id: MANAGE_ROW.id, title: MANAGE_ROW.title, sub: MANAGE_ROW.sub, open: toScreen(MANAGE_ROW.screen, { site: site.id }) }] : []),
  ] });
  return { screen: 'hp.site', title: 'サイトの設定', sub: site.name, blocks };
}

/* ── サイトの複製・削除（2026-12-23） ── */
const DELETE_WORD = '削除';
/** 消すと戻せないので、公開中のサイトと、問い合わせの届いたサイトでは、「削除」と打ってから消す */
const needsWord = (site: SiteRow, contacts: number) => !!site.published || contacts > 0;
async function manageScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const screen = { screen: 'hp.site.manage', title: 'サイトの複製・削除', sub: site.name };
  if (!isAdmin(e.ctx)) return { ...screen, blocks: [{ type: 'note', tone: 'info', text: 'サイトの複製・削除は、会社の管理者だけができます。' }] };
  const contacts = await contactCounts(e, site.id).then((x) => x.total, () => 0);
  const blocks: Block[] = [
    { type: 'text', title: '複製する', text: '同じ内容の、非公開のサイトをもう 1 つ作ります。' },
    { type: 'buttons', items: [{ label: 'このサイトを複製する', method: 'POST', path: doPath('site.duplicate', { site: site.id }), then: 'back',
      confirm: { title: 'サイトを複製しますか？', text: '同じ内容の、非公開のサイトをもう 1 つ作ります。', ok: '複製する' } }] },
    { type: 'text', title: '削除する', text: 'サイトの内容と、このサイトに届いた問い合わせ・予約・注文・登録者・会員・ブログ・保存の履歴が消えます。元に戻せません。LARU HP のご契約は、そのまま続きます。' },
  ];
  // 独自ドメインをつないだまま消すと、そのドメインを、あとでほかのサイトにつなげなくなることがある
  if (site.custom_domain) {
    blocks.push({ type: 'note', tone: 'warn', text: `独自ドメイン（${site.custom_domain}）をつないでいます。先に外してから、削除してください。`, action: { label: '独自ドメインを外す', open: toScreen('hp.domain', { site: site.id }) } });
    return { ...screen, blocks };
  }
  if (site.published) blocks.push({ type: 'note', tone: 'warn', text: '公開中です。削除すると、その場で見られなくなります（名刺や QR コードの URL も開けなくなります）。しばらく止めるだけなら、「非公開にする」で足ります。', action: { label: '非公開にする画面へ', open: toScreen('hp.publish', { site: site.id }) } });
  if (contacts > 0) blocks.push({ type: 'note', tone: 'info', text: `問い合わせが ${count(contacts)} 件あります。残したいときは、先に「データの書き出し」で受け取ってください。`, action: { label: 'データの書き出し', open: toScreen('hp.export', { site: site.id }) } });
  const confirm = { title: `「${site.name}」を削除しますか？`, text: '元に戻せません。', ok: '削除する' };
  blocks.push({ type: 'buttons', items: [needsWord(site, contacts)
    ? { label: 'このサイトを削除する', style: 'danger', method: 'POST', path: doPath('site.remove', { site: site.id }), confirm,
      input: [{ key: 'word', label: `確かめのため、「${DELETE_WORD}」と入れてください`, type: 'text', required: true, max: 20 }] }
    : { label: 'このサイトを削除する', style: 'danger', method: 'DELETE', path: doPath('site.delete', { site: site.id }), confirm }] });
  return { ...screen, blocks };
}

/* ── 保存の履歴 ── */
async function versionsScreen(e: Env): Promise<Screen> {
  const id = siteIdOf(e);
  const d = need(await e.api('GET', `/api/sites/${id}/versions`), '履歴を読み込めませんでした。');
  const versions = (Array.isArray(d.versions) ? d.versions : []) as Array<{ id: string; label: string | null; created_at: string | null }>;
  const write = canWrite(e.ctx);
  return {
    screen: 'hp.versions', title: '保存の履歴', sub: '公開したときの内容を、20 件まで残しています。',
    blocks: [{
      type: 'list', id: 'versions', empty: '公開すると、そのときの内容がここに残ります。',
      items: versions.map((v) => {
        // 名前は、付けないと公開した日時の文字（2026/12/22 14:31:34）が入っている。日時を 2 回ならべない
        const own = v.label?.trim() && !/^\d{4}[/-]\d{1,2}[/-]\d{1,2}\s+\d{1,2}:\d{2}(?::\d{2})?$/.test(v.label.trim()) ? v.label.trim() : '';
        const label = own || `${shortTime(v.created_at)} に公開した内容`;
        return {
          id: v.id, title: label, ...(own ? { meta: shortTime(v.created_at) } : {}),
          ...(write ? { actions: [{ label: 'この内容に戻す', method: 'POST' as const, path: doPath('site.restore', { site: id, version: v.id }),
            confirm: { title: `「${label}」に戻しますか？`, text: 'いま編集している内容は、この内容に置き換わります。公開中のサイトは、公開し直すまで変わりません。', ok: '戻す' } }] } : {}),
        };
      }),
    }],
  };
}

/* ── QR コード・共有 ── */
async function shareScreen(e: Env): Promise<Screen> {
  const id = siteIdOf(e);
  const site = (await listSites(e)).find((s) => s.id === id);
  if (!site) throw notFound('サイトが見つかりませんでした。');
  const url = publicUrl(site);
  if (!url) return { screen: 'hp.share', title: 'QR コード・共有', blocks: [{ type: 'note', tone: 'info', text: 'URL がまだ決まっていません。' }] };
  const blocks: Block[] = [];
  if (!site.published) blocks.push({ type: 'note', tone: 'warn', text: 'このサイトは、まだ非公開です。公開すると、下の URL と QR コードで開けるようになります。', action: { label: '公開の準備を見る', open: toScreen('hp.publish', { site: id }) } });
  blocks.push({ type: 'qr', title: 'QR コード', text: url, caption: 'お店のレジ・名刺・チラシに置くと、スマートフォンで読み取ってサイトを開けます。' });
  blocks.push({ type: 'copy', title: 'URL', label: 'サイトの URL', text: url, share: true });
  if (site.published) blocks.push({ type: 'buttons', items: [{ label: 'サイトを見る', open: { url } }] });
  return { screen: 'hp.share', title: 'QR コード・共有', sub: site.name, blocks };
}

/* ── 操作 ── */
async function removeSite(e: OpEnv): Promise<Done> {
  const { site } = await loadSite(e);
  if (site.custom_domain) throw invalid(`独自ドメイン（${site.custom_domain}）をつないでいます。先に外してから、削除してください。`);
  need(await e.api('DELETE', `/api/sites/${site.id}`), 'サイトを削除できませんでした');
  return { message: 'サイトを削除しました。', open: toScreen('hp.home') };
}
const VERSION = /^[0-9a-f]{32}$/;
const ops: Module['ops'] = {
  'site.publish': {
    method: 'POST',
    async run(e: OpEnv) {
      const id = siteIdOf(e);
      const body = VERSION.test(e.params.version ?? '') ? { expected_version: e.params.version } : {};
      const r = await e.api('POST', `/api/sites/${id}/publish`, body);
      if (r.status === 403 && r.data?.error === 'subscription_required') throw new AppFail(403, 'サイトの公開は、有料プランで使えます。プランは、アカウントの画面から申し込めます。', { code: 'subscription_required' });
      const d = need(r, 'サイトを公開できませんでした。');
      const warning = typeof d.warning === 'string' ? d.warning : '';
      return { screen: await publishScreen(e, { message: warning || '公開しました。' }), message: '公開しました。' };
    },
  },
  /** 料金を変える日の知らせの「もう直しました」 */
  'site.price-day': {
    method: 'POST',
    async run(e: OpEnv) {
      need(await e.api('POST', `/api/sites/${siteIdOf(e)}/price-day`), '記録できませんでした');
      return { screen: await homeScreen(e), message: 'この知らせを消しました。' };
    },
  },
  'site.unpublish': {
    method: 'POST',
    async run(e: OpEnv) {
      const id = siteIdOf(e);
      need(await e.api('DELETE', `/api/sites/${id}/publish`), 'サイトを非公開にできませんでした');
      return { screen: await publishScreen(e), message: '非公開にしました。' };
    },
  },
  'site.update': {
    method: 'PUT',
    async run(e: OpEnv) {
      const { site, version } = await loadSite(e);
      const put: Record<string, unknown> = {};
      const name = vText(e.values, 'name');
      if (name !== undefined) {
        const n = name.trim();
        if (!n) throw fieldError('name', 'サイト名を入れてください。');
        if (n.length > 120) throw fieldError('name', '120 字までです。');
        if (n !== site.name) put.name = n;
      }
      const description = vText(e.values, 'description');
      if (description !== undefined && description.trim() !== sText(site.seo_json as Record<string, unknown> | null, 'description')) {
        put.seo_json = { ...(site.seo_json ?? {}), description: description.trim().slice(0, 200) };
      }
      const patch: Record<string, unknown> = {};
      const notify = vText(e.values, 'notifyEmail');
      if (notify !== undefined) {
        const v = notify.trim();
        if (v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) throw fieldError('notifyEmail', 'メールアドレスの形で入れてください。');
        if (v !== sText(site.settings_json, 'notifyEmail')) patch.notifyEmail = v;
      }
      const ga = vText(e.values, 'gaTrackingId');
      if (ga !== undefined) {
        const v = ga.trim().slice(0, 32);
        if (v && !/^G-[A-Z0-9]{4,20}$/i.test(v)) throw fieldError('gaTrackingId', 'G- から始まる測定 ID を入れてください。');
        if (v !== sText(site.settings_json, 'gaTrackingId')) patch.gaTrackingId = v;
      }
      if (Object.keys(patch).length) put.settings_json_patch = patch;
      if (!Object.keys(put).length) return { message: '変更はありません。' };
      if (version) put.expected_version = version;
      need(await e.api('PUT', `/api/sites/${site.id}`, put), 'サイトを保存できませんでした');
      return { message: site.published ? '保存しました。公開中のサイトへ反映するには、公開し直してください。' : '保存しました。' };
    },
  },
  'site.slug': {
    method: 'PATCH',
    async run(e: OpEnv) {
      const id = siteIdOf(e);
      const slug = (vText(e.values, 'slug') ?? '').trim().toLowerCase();
      const problem = siteSlugProblem(slug);
      if (problem) throw fieldError('slug', `${problem}。`);
      const r = await e.api('PATCH', `/api/sites/${id}`, { slug });
      if (r.status === 409 || r.status === 400) throw fieldError('slug', typeof r.data?.error === 'string' ? r.data.error : 'この URL は使えません。');
      need(r, 'URLを変更できませんでした');
      return { message: 'URL を変えました。' };
    },
  },
  'site.duplicate': {
    method: 'POST',
    async run(e: OpEnv) {
      const id = siteIdOf(e);
      const d = need(await e.api('POST', `/api/sites/${id}/duplicate`), 'サイトを複製できませんでした。');
      const made = d.site && isUuid(d.site.id) ? d.site.id as string : null;
      return { message: '複製しました。', ...(made ? { open: toScreen('hp.home', { site: made }) } : {}) };
    },
  },
  'site.delete': {
    method: 'DELETE',
    run: (e: OpEnv) => removeSite(e),
  },
  /** 公開中・問い合わせのあるサイト：「削除」と打ってもらってから */
  'site.remove': {
    method: 'POST',
    async run(e: OpEnv) {
      const word = (vText(e.values, 'word') ?? '').replace(/[\s「」『』"'。.]/g, '');
      if (word !== DELETE_WORD) throw fieldError('word', `「${DELETE_WORD}」と入れてください。`);
      return removeSite(e);
    },
  },
  'site.restore': {
    method: 'POST',
    async run(e: OpEnv) {
      const id = siteIdOf(e);
      const version = e.params.version;
      if (!isUuid(version)) throw invalid('履歴を確かめてください。');
      need(await e.api('POST', `/api/sites/${id}/versions/${version}`), '戻せませんでした。もう一度お試しください。');
      return { message: '戻しました。編集の画面で確かめてください。' };
    },
  },
};

export const siteModule: Module = {
  screens: { 'hp.home': homeScreen, 'hp.publish': (e) => publishScreen(e), 'hp.site': siteScreen, 'hp.site.manage': manageScreen, 'hp.versions': versionsScreen, 'hp.share': shareScreen },
  ops,
};
