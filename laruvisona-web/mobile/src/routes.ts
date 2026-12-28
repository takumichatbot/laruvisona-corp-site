/**
 * 通知・リンクから開いてよい場所だけを受け付ける（2026-11-08）。
 * 任意の URL・パスへは遷移しない（他社サイトや外部ページを、この画面の権限で開かない）。
 */
export type AppRoute =
  /** HP の知らせ（問い合わせ・予約・注文）。会社の人みんなに届くので、その知らせの会社（cid）が付く。いまの会社と違えば切り替えてから開く（2026-12-22） */
  | { kind: 'contacts'; siteId: string; id?: string; cid?: string } | { kind: 'site'; siteId: string; cid?: string }
  /** HP の予約・注文の知らせ（2026-12-17）：その画面（サーバーの画面の記述）を開く。id：その 1 件（2026-12-27 から付く。無ければ一覧）・date：予約の日 */
  | { kind: 'hpScreen'; screen: 'hp.booking' | 'hp.orders' | 'hp.analytics' | 'hp.heatmap' | 'hp.aff.auto' | 'hp.aff.read'; siteId: string; id?: string; date?: string; cid?: string }
  /**
   * larubot の知らせ（larubot.tokyo 側の 28 回目の 4 章。HP のサーバーが端末へ送る）：
   * 電話の受付・チャットの会話・SEO の記事の 1 件、予約表、各タブ。cid＝その知らせの会社（いまの会社と違えば切り替えてから開く）
   */
  | { kind: 'laru'; target: 'call.reception' | 'chat.conversation' | 'seo.article'; id: string; cid: string | null }
  /**
   * larubot の画面（予約表・予約 1 件・フォームの受付 1 件。larubot の 31 回目の 1-3。来店希望 1 件は「Web の返事 08」の 4 章・お客さまの名簿は「Web の返事 22」）。params：その画面の値（id）
   */
  | { kind: 'laruScreen'; screen: 'call.bookings' | 'call.booking' | 'bot.crm.form_receipt' | 'bot.crm.visit' | 'bot.crm.contacts' | 'account.mail_access'; params: Record<string, string>; cid: string | null }
  /** 月の上限の知らせ（ai_limit・call_limit。larubot の「Web の返事 07」の 1 章）：そのサービスの「プランとお支払い」 */
  | { kind: 'plans'; service: 'call' | 'bot' | 'hp' | 'seo'; cid: string | null }
  | { kind: 'tab'; tab: 'call' | 'chat' | 'hp' | 'seo'; cid?: string | null } | { kind: 'home' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** 会社の ID（larubot の cid）・知らせの 1 件の ID（受付・会話・記事）。形の違うものは開かない */
const CID = /^[A-Za-z0-9_:.-]{1,200}$/;
const ITEM_ID = /^[A-Za-z0-9_-]{1,100}$/;
const ITEM_PATH: Record<string, 'call.reception' | 'chat.conversation' | 'seo.article'> = { 'call/receptions': 'call.reception', 'chat/conversations': 'chat.conversation', 'seo/articles': 'seo.article' };
const SITE_ID = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|id-[a-z0-9-]{1,40})$/i;

export function routeFromUrl(raw: unknown): AppRoute {
  if (typeof raw !== 'string' || raw.length > 500) return { kind: 'home' };
  let u: URL;
  try { u = new URL(raw, 'https://app.invalid'); } catch { return { kind: 'home' }; }
  // 相対パス（通知の url）だけ。独自のリンク（laruhp:// 等）は初版では使わない（両 OS の登録と復帰を確かめていないため受け付けない）
  if (u.origin !== 'https://app.invalid') return { kind: 'home' };
  // LARU のタブ（電話・チャット・SEO の知らせから、そのタブの一覧を開く。2026-12-17）
  const c = u.searchParams.get('cid');
  const cid = c && CID.test(c) ? c : null;
  const tab = /^\/laru\/(call|chat|hp|seo)$/.exec(u.pathname);
  // open=plans：タブではなく、そのサービスのプランの画面（この印を知らない前の版は、タブを開く）
  if (tab && u.searchParams.get('open') === 'plans') return { kind: 'plans', service: tab[1] === 'chat' ? 'bot' : tab[1] as 'call' | 'hp' | 'seo', cid };
  // open=visit：チャットで入った来店希望（予約の変更・取り消しのご希望も）の 1 件（この印を知らない前の版は、チャットのタブを開く）
  const visit = tab?.[1] === 'chat' && u.searchParams.get('open') === 'visit' ? u.searchParams.get('id') ?? '' : '';
  if (ITEM_ID.test(visit)) return { kind: 'laruScreen', screen: 'bot.crm.visit', params: { id: visit }, cid };
  // open=follow：連絡する日の朝の知らせ（follow_day）。お客さまの名簿の、連絡する日が来ている方
  if (tab?.[1] === 'chat' && u.searchParams.get('open') === 'follow') return { kind: 'laruScreen', screen: 'bot.crm.contacts', params: { follow: 'due' }, cid };
  // open=auto：自動で投稿（アフィリエイト）の知らせ。できた記事 1 本（id）か、自動で投稿の画面（この印を知らない前の版は、HP のタブを開く）
  const autoSite = tab?.[1] === 'hp' && u.searchParams.get('open') === 'auto' ? u.searchParams.get('site') ?? '' : '', made = u.searchParams.get('id') ?? '';
  if (UUID.test(autoSite)) return { kind: 'hpScreen', screen: UUID.test(made) ? 'hp.aff.read' : 'hp.aff.auto', siteId: autoSite, ...(UUID.test(made) ? { id: made } : {}), ...(cid ? { cid } : {}) };
  if (tab) return { kind: 'tab', tab: tab[1] as 'call' | 'chat' | 'hp' | 'seo', cid };
  // その 1 件（受付・会話・記事）。予約は 1 件を開く口がまだ無いので、予約表を開く（28 回目の 4 章）
  const item = /^\/laru\/(call\/receptions|chat\/conversations|seo\/articles)\/([^/]+)$/.exec(u.pathname);
  if (item) return ITEM_ID.test(item[2]) ? { kind: 'laru', target: ITEM_PATH[item[1]], id: item[2], cid } : { kind: 'home' };
  if (u.pathname === '/laru/call/bookings') return { kind: 'laruScreen', screen: 'call.bookings', params: {}, cid };
  // あなた宛てのメールが見られた（larubot の 35 回目の 6 章・mail_viewed）：あなたのメールが見られた記録
  if (u.pathname === '/laru/account/mail-access') return { kind: 'laruScreen', screen: 'account.mail_access', params: {}, cid };
  // 予約 1 件・フォームの受付 1 件（31 回目の 1-3：知らせの id がそのまま画面の id）
  const one = /^\/laru\/(call\/bookings|chat\/forms)\/([^/]+)$/.exec(u.pathname);
  if (one) return ITEM_ID.test(one[2]) ? { kind: 'laruScreen', screen: one[1] === 'call/bookings' ? 'call.booking' : 'bot.crm.form_receipt', params: { id: one[2] }, cid } : { kind: 'home' };
  const site = u.searchParams.get('site') || u.searchParams.get('siteId') || '';
  if (!SITE_ID.test(site) && !UUID.test(site)) return { kind: 'home' };
  const of = cid ? { cid } : {};
  const one1 = u.searchParams.get('id') ?? '', day = u.searchParams.get('date') ?? '';
  const item1 = UUID.test(one1) ? { id: one1 } : {};
  if (u.pathname === '/laruHP/contacts') return { kind: 'contacts', siteId: site, ...item1, ...of };
  if (UUID.test(site) && (u.pathname === '/laruHP/booking' || u.pathname === '/laruHP/booking/schedule')) return { kind: 'hpScreen', screen: 'hp.booking', siteId: site, ...item1, ...(/^\d{4}-\d{2}-\d{2}$/.test(day) ? { date: day } : {}), ...of };
  if (UUID.test(site) && u.pathname === '/laruHP/orders') return { kind: 'hpScreen', screen: 'hp.orders', siteId: site, ...item1, ...of };
  // サイトの数字（アクセス）と、ヒートマップ
  if (UUID.test(site) && (u.pathname === '/laruHP/analytics' || u.pathname === '/laruHP/heatmap')) return { kind: 'hpScreen', screen: u.pathname === '/laruHP/analytics' ? 'hp.analytics' : 'hp.heatmap', siteId: site, ...of };
  if (u.pathname === '/laruHP/studio' || u.pathname === '/laruHP/edit') return { kind: 'site', siteId: site, ...of };
  return { kind: 'home' };
}
