/*
  LARU アプリ（同梱画面）。2026-11-08（2 回目）・2026-12-14（LARU の形：下のタブ・ホーム・ホワイト／ダーク）
  ・下のタブ：ホーム・電話（LARU CALL）・チャット（LARUbot）・HP（LARU HP）・SEO（LARU SEO）。
    HP は LARU HP の管理（HP のサーバー）。電話・チャット・SEO は、受付・会話・記事を larubot.tokyo から直接読む（2026-12-17）。
    その会社が使っていないサービスと、ログイン前は、紹介と見本を出す。
  ・申し込みはアプリ内課金だけ（「プランとお支払い」。2026-12-16）。Web の料金・申込のページへの導線は置かない。
  ・ログインしなくても、各タブの紹介は見られる（「ログインせずに見る」）。その間は API を呼ばない。
  ・この画面だけがネイティブ機能（写真の選択・通知・保存領域・アプリ内課金）を使う。サーバーの画面はアプリから開かない。
    外部のページは、利用規約・プライバシーポリシー・larubot の /in-app/ の画面（LARU CALL の設定とお試し。料金・外への導線が無い）・
    自分の記事の公開ページだけを、アプリの中のブラウザ（@capacitor/browser）で開く。
  ・保存・公開・画像の変換・権利の判定は、既存の API（laruvisona.jp）をそのまま使う。ここでは作り直さない。
  ・編集できる項目の決まりと、写真を替えたときの扱いは、Web の制作画面と同じもの（lib/studio-schema.ts・lib/studio-image.ts）を読む。
  ・利用者が入れた文字は、HTML として差し込まない（textContent だけ）。
  ・非同期の応答は「始めたときの利用者・画面・サイト」と今が同じときだけ使う（遅れて返った前の人・前の画面の結果を出さない）。
*/
import './polyfill';
import './style.css';
import { Camera, CameraResultType, CameraSource } from '@capacitor/camera';
import { Capacitor } from '@capacitor/core';
import { App } from '@capacitor/app';
import { BLOCK_DEFS, blockLabel, fieldShown, GOALS, type IntakeAnswers } from '@/lib/studio-schema';
import { exampleFor } from '@/lib/studio-start';
import { factsFromIntake, hasFacts, normalizeBusinessFacts } from '@/lib/business-facts';
import { editStudioBlock, isStarterSamplePhoto } from '@/lib/studio-image';
import { exportToHTML } from '@/lib/html-export';
import { phraseHtml } from '@/lib/phrase';
import { pagesFromBlocksJson } from '@/lib/site-export';
import { siteContentMaterial } from '@/lib/site-content';
import { billingNoteAfterDeletion, billingNoteBeforeDeletion } from '@/lib/account-deletion-copy';
import { hpProduct, isBotPlan, isSeoPlan, laruEntitlement } from '@/lib/laru-entitlement';
import { hasServiceAccess } from '@/lib/subscription-access';
import type { Block, Page as SitePage, SEOSettings, SiteSettings } from '@/types/laruHP';
import { supabase, currentAccount, currentCompanyNow, signOutThisDevice, migrateLegacySession, forgetSessionAfterReinstall, usesLaru } from './auth';
import { laruAuth } from './laru-auth';
import type { CallPlan, CompanyServices, LaruCompany, ServicePlan } from './laru-auth-core';
import { createLaruData, type Article, type ArticleDetail, type ArticleStatus, type CannedReply, type ChatMemo, type Conversation, type ConversationDetail, type DataFail, type DataResult, type FormReceipt, type Listing, type Reception, type ReceptionDetail } from './laru-data';
import { renderArticleBody } from './article-view';
import { createLaruScreens, hpScope, setFileOrigins, withScheme, type Menu, type MenuItem, type MenuService, type Ref, type Row, type Scope, type Screen, type ScreenRequest } from './laru-screens';
import { bookScreen, FORMS_SCREEN, freshKeys, readFormBook, readSeen, seenKey, writeSeen, type FormBook } from './form-receipts';
import { findPlaces, isMenuList, type Findable } from './menu-search';
import { leaveScreens, renderMenu, renderScreen, searchableMenu, type Drafts, type ScreenHost } from './screens-view';
import { choicePicker, examplePlaces, exampleText, FIRST_SITE_STEPS, industryPicker, isExampleField, listParts, lookNote, lookPicker, nextExamplePage, pageLabel, pageOfBlock, readStarts, sectionTitle, starterPreview, startSite } from './site-start';
import { photoPageOf, photoSourceSheet, sourcesFor, type PhotoTools } from './photo-source';
import { previewFrames, previewPage } from './preview-html';
import type { Upload } from './screens-form';
import { AI_NOTICE, aiAnswerKey, opensAiPage, readAnswer, writeAnswer, type AiAnswer } from './ai-consent';
import { closeAllSheets, closeTopSheet, confirmSheet, openSheet, sheetOpen } from './sheet';
import { laruErrorText, LaruAuthError, DELETE_CONFIRM_WORD, type LaruStep } from './laru-auth-core';
import { api, ApiError, setRenderedCompany } from './api';
import { routeFromUrl, type AppRoute } from './routes';
import { readDraft, writeDraft, clearDraftUpTo, decide, type AppDraft } from './drafts';
import { canOpenSettings, pushAfterLogin, pushBeforeLogout, pushDisable, pushEnable, pushStatus, onPushArrive, onPushTap, pushChannel } from './push';
import { entryGate } from './entry-gate';
import { CONFIG } from './config';
import { appStore } from './store';
import { h, icon, logo, passwordField, todayLabel, sameDay, hm } from './ui';
import { dropLogin, keepLogin, keepName, keepNow, keepWish, openLogin, readKeep, sameMail } from './keep';
import { androidTextScale, deviceWord, isAndroid, openNotificationSettings, thisDevice } from './device';
import { TABS, SERVICES, introBody, serviceChip, type TabId, type ServiceId } from './intro';
import { bootShown, booting } from './boot';
import { loadTheme, setTheme, themePref, type ThemePref } from './theme';
import { offerUpdate, readUpdate, updateLater } from './app-update';
import { storeName, type Update } from './app-update-core';
import { headerBottom, hideTabsWhileTyping, keepFocusedFieldVisible, reveal } from './keyboard';
import { applyTextScale, followTextSize, scaleToK } from './text-size';
import { enterKeys } from './enter-key';
import { growing, oneLine, refitAreas } from './grow';
import { Browser } from '@capacitor/browser';
import { isBrowserReturn } from './app-links';
import { buy, deliver, deliverPending, listenStore, manageSubscriptions, otherCompanyMessage, ownedOnDevice, renewalOf, restore, runningOnDevice, storeProducts } from './billing';
import { AI_REPLY_NOTE, EXTRAS, FREE_BOT_NOTE, NUMBER_FEE, OPTIONS, OPTION_NOTE, OUTBOUND_NOTE, PLANS, SALES_CALL_NOTE, SERVICE_INFO, SERVICE_ORDER, WEB_FORM_NOTE, itemKey, numberFeeNote, payWhere, renewalText, sameSlot, taxIncluded, type ItemDef, type Renewal, type ServiceKey } from './billing-catalog';
import { isAppleTx, storeKind, type StoreTx } from './billing-native';

type Page = { id: string; name: string; path: string; blocks: Block[]; seo?: unknown };
type Meta = { seo: SEOSettings; settings: SiteSettings; industry?: string; slug?: string };
type SiteState = {
  id: string; owner: string; name: string; published: boolean; pages: Page[];
  at: number;                          // いま直しているページ（ページがいくつもあるサイト）
  version: string | null;              // この画面が確かめた、サーバーの中身の版
  meta: Meta;                          // この画面が確かめた検索設定・設定（プレビューと、送り直しの判定に使う）
  editRev: number;                     // 編集の世代（入力のたびに進む）
  savedRev: number;                    // サーバーに保存できた世代
  saving: boolean; failed: string; conflict: boolean;
  held: AppDraft | null;               // 自動では戻さなかった控え
  restored: boolean;
  draft: 'none' | 'pending' | 'kept' | 'failed';   // この端末の控えの状態
  draftSeq: number;
  back: (() => void) | null;           // 開いた元の画面へ戻る（公開の準備など。無ければ、サイトのホームへ）
  unpublished?: boolean;               // 公開中のサイトで、この画面で保存した変更が、まだ公開されていない（公開し直すまで、訪問者には出ない）
};
const dirty = (s: SiteState) => s.editRev !== s.savedRev;

const app = document.getElementById('app')!;
let account: { id: string; email: string } | null = null;
const entry = entryGate<AppRoute>((r) => (r.kind === 'tab' ? `tab:${r.tab}` : r.kind));   // 通知から開いた行き先（ログインの前・起動の途中に来ても、1 回だけ開く。entry-gate.ts）
let pendingIntent: ItemDef | null = null;   // ログイン前に App Store の画面から選ばれた商品（ログイン後にプランの画面を開く）
let site: SiteState | null = null;
let nav = 0;                           // いま出ている画面の世代
/** larubot の設定の画面（画面の記述）に、保存していない変更があるか。画面を離れる前に確かめる */
let screenDirty = false;
let navSeq = 0;                        // 世代の割り当て（画面を替えるたびに進む。同じ番号を 2 度使わない）
let uploading: SiteState | null = null;
let lastPhoto: { site: SiteState; blob: Blob; name: string; blockId: string; key: string } | null = null;
/** 控えに書けなかった編集（同じアカウントで開き直したときだけ選べる。ログアウトで消す） */
const memoryDrafts = new Map<string, AppDraft>();
const mkey = (accountId: string, siteId: string) => `${accountId}:${siteId}`;

/**
 * base：読み直し（refreshShown）のとき、いま出ている画面の世代。答えがそろうまで、その画面のまま使える（ボタンも効く）。
 * そろったら take() で切り替える。読めなかったら stay() で、出ている画面を残す
 */
type Ticket = { g: number; who: string | null; base?: number; silent?: boolean; failed?: boolean };
/** 次の begin(true) は、いまの画面を出したまま読む（refreshShown が立てる） */
let behind: { silent: boolean; ticket: Ticket | null } | null = null;
function openNow(g: number) {
  closePreview();
  leaveScreens();                            // 下から出る小さな画面・鳴っている試聴を止める
  screenDirty = false;                       // 前の画面の「保存していない変更」は、次の画面に持ち越さない
  setRenderedCompany(currentCompanyNow());   // この画面を描いたときの会社（LARU アカウント。書き込みのときに送る）
  backAction = null; refreshAction = null; pollAction = null;   // 前の画面の「戻る」「読み直し」は使わない（次の画面が page() で入れ直す）
  nav = g;
}
/** 画面を替える。前の画面の応答は、これ以降は使わない。quiet：いまの画面を出したまま読む呼び方のとき（読み直しなら、答えがそろうまで替えない） */
function begin(quiet = false): Ticket {
  const t: Ticket = { g: ++navSeq, who: account?.id ?? null };
  if (quiet && behind) { t.base = nav; t.silent = behind.silent; behind.ticket = t; behind = null; return t; }
  if (!quiet) dropOldToast();
  openNow(t.g);
  return t;
}
/** ストアの手続きの途中（購入・復元・管理の画面）。終わるまで、画面を読み直さない（結果の知らせを出す画面を残す） */
let storeBusy = false;
/** 入力の途中：読み直すと消えるもの（保存していない変更・下から出る小さな画面・文字を打っている欄・プレビュー）がある */
const inTheMiddle = () => storeBusy || screenDirty || sheetOpen() || !!document.querySelector('[data-testid="preview-overlay"]') || !!document.activeElement?.matches('textarea, input:not([type="checkbox"]):not([type="radio"]):not([type="button"]), select, [contenteditable="true"]');
const live = (t: Ticket) => (account?.id ?? null) === t.who && (t.g === nav || (t.base !== undefined && t.base === nav && !inTheMiddle()));
/** 読み直しの答えがそろった：ここで、出ていた画面からこの画面に替える（ふつうに開いた画面では、何もしない） */
function take(t: Ticket) {
  if (t.base === undefined) return;
  t.base = undefined;
  openNow(t.g);
}
/** 読み直しが、通信やサーバーの不調で失敗した：出ている画面を残して、知らせだけ出す（true）。ふつうに開いた画面では false */
function stay(t: Ticket): boolean {
  if (t.base === undefined) return false;
  t.failed = true;
  if (!t.silent) toast('読み直せませんでした。前の内容を表示しています。');
  return true;
}
const isCurrentSite = (s: SiteState) => site === s && account?.id === s.owner;

/* ── 画面の枠（見出し・本文・下のタブ）。利用者の文字は textContent でだけ入れる ── */
let guest = false;                     // ログインせずに見ている（API は呼ばない）
let currentTab: TabId | null = null;   // 下のタブのどれを開いているか（タブの無い画面では null）
/** LARU HP の契約（ホーム・各タブの表示用。権利の判定はサーバーが行う） */
let hpPlan: { plan: string | null; status: string | null; label?: string } | null = null;

type PageOpts = {
  title: string;
  tab?: TabId;                         // 下のタブを出す（そのタブを選んだ状態）
  eyebrow?: string;                    // 見出しの上の小さな文字（タブの名前）
  svc?: TabId;                         // 色（サービスごと）。既定は tab、無ければ HP
  pill?: HTMLElement | null;           // 見出しの右の札（公開中・ご契約前など）
  home?: boolean;                      // ホーム：見出しの代わりにマークと LARU を出す（h1 は本文に置く）
  self?: boolean;                      // アカウントの画面：右上のアカウントの印を出さない
  back?: () => void;                   // 見出しの左に「戻る」を出す（Android の戻る操作も同じ動き）
  long?: boolean;                      // 題が利用者の付けた名前（サイトの名前）：少し小さくして、2 行まで出す
  pick?: (() => void) | null;          // 題を押すと切り替えられる（HP のサイトのホーム：ほかのサイトへ）。題の右に、下向きの印を付ける
  refresh?: () => unknown;             // 読み直し（引いて更新・開き直したとき・つながったとき）
  poll?: Poll;                         // 開いたままでも新しくする（会話の中身。startPolling）
  keep?: boolean;                      // 画面の位置を保つ（読み直しのとき）
};
let backAction: (() => void) | null = null;
let refreshAction: (() => unknown) | null = null;
/** 開いたままの画面を新しくする。返すのは、次に読むまでの時間（ミリ秒） */
type Poll = () => Promise<number>;
let pollAction: Poll | null = null;
/**
 * 画面を替えたときの位置（新しい画面は頭・戻ったときは前の位置）。
 * iOS の WebView は、送った位置から中身を替えると、頭へ戻す指示より前の位置を当て直すことがある（開いた画面が、下まで送られて出た。
 * 2026-12-22・iOS 27.3 の全画面の写真で見つけた）。替えたあとの短いあいだは、指で触るまで、決めた位置に合わせ直す
 */
let placing = 0;
function placeAt(y: number) {
  const id = ++placing;
  const until = performance.now() + 400;
  window.scrollTo(0, y);
  const again = () => {
    if (id !== placing) return;
    const want = Math.max(0, Math.min(y, document.documentElement.scrollHeight - window.innerHeight));
    if (Math.abs(window.scrollY - want) > 1) window.scrollTo(0, want);
    if (performance.now() < until) requestAnimationFrame(again);
  };
  requestAnimationFrame(again);
}
for (const ev of ['touchstart', 'wheel', 'keydown'] as const) window.addEventListener(ev, () => { placing++; }, { passive: true, capture: true });

function page(o: PageOpts, ...body: Array<Node | null | false>) {
  currentTab = o.tab ?? null;
  backAction = o.back ?? null;
  refreshAction = o.refresh ?? null;
  setPoll(o.poll ?? null);
  const svc = o.svc ?? o.tab ?? 'hp';
  app.className = `app svc-${svc}${o.tab ? ' with-tabs' : ''}`;
  // 右上：ログイン中はどの画面でもアカウント（設定・ログアウトへ）。ログインせずに見ているときは、タブの画面に「ログイン」
  const right = o.self ? null : account ? topAction() : (o.tab ? topAction() : null);
  const header = o.home
    ? h('header', { class: 'bar home-bar' },
      h('div', { class: 'brand' }, logo(26)),
      h('div', { class: 'bar-right' }, account && usesLaru() ? findButton() : null, right))
    : h('header', { class: `bar${o.tab && !o.back ? '' : ' compact'}` },
      h('div', { class: 'bar-left' },
        o.back ? h('button', { type: 'button', class: 'back-button', 'aria-label': '戻る', 'data-testid': 'nav-back', onClick: o.back }, icon('back', 24)) : null,
        h('div', { class: 'bar-title' },
          o.eyebrow ? h('span', { class: 'eyebrow', text: o.eyebrow }) : null,
          o.pick ? h('h1', { tabindex: '-1', class: 'long pickable' }, h('button', { type: 'button', class: 'title-pick', 'aria-haspopup': 'dialog', 'data-testid': 'title-pick', onClick: o.pick }, h('span', { text: o.title }), icon('chevron', 18)))
            : h('h1', { text: o.title, tabindex: '-1', class: o.long ? 'long' : undefined }))),
      h('div', { class: 'bar-right' }, o.pill ?? null, right));
  fill([
    header,
    h('main', { class: o.keep ? 'body still' : 'body' }, o.tab && !o.back ? clientStrip() : null, ...body),
    o.tab ? tabBar(o.tab) : null,
    CONFIG.envLabel ? h('p', { class: 'env', text: `接続先：${CONFIG.envLabel}` }) : null,
  ].filter((n): n is HTMLElement => n !== null));
  if (o.tab && !o.back && account && usesLaru() && companiesKept?.who !== account.id) void knowCompanies().then(paintClientStrip);
  if (o.keep) return;
  placeAt(0);
  // 読み上げ（VoiceOver）の人にも、画面が替わったことが分かるように、見出しへ移る（押したボタンは、もう画面に無い）
  app.querySelector<HTMLElement>('h1')?.focus({ preventScroll: true });
}
/** タブの無い画面（編集・受付一覧・アカウントなど）。back：見出しの左の「戻る」の行き先（Android の戻る操作も同じ） */
function screen(head: string | { title: string; back?: () => void; pill?: HTMLElement | null }, ...body: Array<Node | null | false>) {
  const o: { title: string; back?: () => void; pill?: HTMLElement | null } = typeof head === 'string' ? { title: head } : head;
  page({ title: o.title, back: o.back, pill: o.pill ?? null, self: o.title === 'アカウントと契約' }, ...body);
}

/** 文字の大きさを、端末の設定に合わせる。iOS：本文の大きさを測る（text-size.ts）。Android：端末の「フォントサイズ」を聞く（WebView の拡大は切ってある） */
function followDeviceText() {
  if (!isAndroid()) return followTextSize();
  void androidTextScale().then((scale) => { if (scale !== null) applyTextScale(scaleToK(scale)); });
}

/** 見出しの右：ログイン中はアカウント、ログインしていなければ「ログイン」 */
function topAction(): HTMLElement | null {
  if (account) {
    return h('button', { type: 'button', class: 'avatar', 'aria-label': 'アカウントと設定', 'data-testid': 'account-top', onClick: () => void leaveTo(accountScreen) },
      (account.email || '?').slice(0, 1).toUpperCase());
  }
  if (guest) return h('button', { type: 'button', class: 'pill-button', 'data-testid': 'guest-login', onClick: () => loginScreen() }, 'ログイン');
  return null;
}

/** ホームの右上：全部のサービスの画面からさがす */
const findButton = () => h('button', { type: 'button', class: 'icon-button', 'aria-label': 'さがす', 'data-testid': 'find-open', onClick: () => void leaveTo(() => findScreen()) }, icon('search', 22));

/**
 * 下のタブ。どの画面でも、同じ 1 つを使い続ける（選んでいる印だけを替える）。
 * 画面が替わるたびに作り直すと、読み込みが終わって入れ替わる瞬間に押した分が、どこにも届かずに消える（2026-12-27・エミュレーターで、続けて押したときに起きた）
 */
let tabsEl: HTMLElement | null = null;
function tabBar(active: TabId): HTMLElement {
  tabsEl ??= h('nav', { class: 'tabbar', 'aria-label': 'サービスの切り替え' },
    ...TABS.map((t) => h('button', { type: 'button', 'data-tab': t.id,
      // いまのタブをもう一度押すと、そのタブの最初の画面を読み直す（プランも読み直す）
      onClick: () => { const again = t.id === currentTab; if (again) plansCache = null; void go(t.id, again); } },
      icon(t.icon), h('span', { text: t.label }))));
  tabsEl.querySelectorAll<HTMLElement>('button').forEach((b) => { if (b.dataset.tab === active) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current'); });
  return tabsEl;
}
/** 画面の中身を入れ替える。下のタブが前の画面にも今の画面にもあるときは、タブだけは外さない（指を置いたままでも、押した分が届く） */
function fill(nodes: Node[]) {
  bootShown(nodes.some((n) => n.nodeName === 'MAIN' && n.textContent === LOADING));   // 起動の画面を下げる（読み込み中だけの画面なら、少し待つ）
  const nav = tabsEl, at = nav ? nodes.indexOf(nav) : -1;
  if (!nav || at < 0 || nav.parentNode !== app) { app.replaceChildren(...nodes); return; }
  for (const n of Array.from(app.childNodes)) if (n !== nav) n.remove();
  nav.before(...nodes.slice(0, at)); nav.after(...nodes.slice(at + 1));
}

/** タブを替える（編集中の画面からは、控えられていない変更を確かめてから） */
/** again：いまのタブを、もう一度押した（HP は、サイトの一覧がある会社では、一覧へ戻る） */
async function go(tab: TabId, again = false) {
  if (!(await confirmLeave('move'))) return;
  if (tab === 'home') return account ? homeScreen() : guestHome();
  if (tab === 'hp' && account) { if (again && hpListed) hpSite = null; return sitesScreen(); }
  // LARU アカウントでログイン中：受付・会話・記事を larubot.tokyo から読む
  if (account && usesLaru() && tab === 'call') return callScreen();
  if (account && usesLaru() && tab === 'chat') return chatScreen();
  if (account && usesLaru() && tab === 'seo') return seoScreen();
  return introScreen(tab);
}

const LOADING = '読み込んでいます…';
const note = (text: string, kind: 'info' | 'warn' | 'error' | 'ok' = 'info', testid?: string) =>
  h('p', { class: `note ${kind}`, role: kind === 'error' ? 'alert' : 'status', text, 'data-testid': testid });
const tag = (text: string, kind: 'live' | 'muted' | 'accent' = 'accent') => h('span', { class: `pill ${kind}`, text });

/* ── 「この iPhone に保存する」（src/keep.ts）：次からは Face ID（Touch ID・パスコード）だけでログインする。2026-12-22 ── */
/** パスワードの欄の下に置く切り替え。使えない端末（Android・パスコードの無い iPhone）では null */
function keepSwitch(id: string): { el: HTMLElement; on: () => boolean } | null {
  const k = usesLaru() ? keepNow() : null;
  if (!k) return null;
  const sw = h('button', { id, type: 'button', class: 'switch', role: 'switch', 'aria-checked': keepWish() ? 'true' : 'false', 'aria-labelledby': `${id}-label`, 'aria-describedby': `${id}-help`, 'data-testid': 'keep' },
    h('span', { class: 'switch-knob', 'aria-hidden': 'true' }));
  const on = () => sw.getAttribute('aria-checked') === 'true';
  sw.addEventListener('click', () => sw.setAttribute('aria-checked', on() ? 'false' : 'true'));
  const el = h('div', { class: 'keep' },
    h('div', { class: 'toggle-row' }, h('span', { class: 'field-label', id: `${id}-label`, onClick: () => sw.click() }, `${thisDevice()}に保存する`), sw),
    h('p', { class: 'hint', id: `${id}-help`, text: `次からは、${keepName(k.kind)}だけでログインできます。${deviceWord()}の中だけに保存します。` }));
  return { el, on };
}
/** 確かめ終わったパスワードを、選んだとおりに置く・消す（ほかの人のログインでは、前の人の控えは消さない） */
async function settleKeep(login: { email: string; password: string }, on: boolean | undefined): Promise<void> {
  const k = keepNow();
  if (!k || on === undefined) return;
  if (on) { if (!(await keepLogin(login))) toast(`${thisDevice()}には保存できませんでした。ログインはできています。`); }
  else if (k.account && sameMail(k.account, login.email)) await dropLogin();
}

/* ── ログイン ── */
function loginScreen(message = '', prefill = '') {
  const t = begin();
  site = null; guest = false; currentTab = null;
  const email = h('input', { type: 'email', autocomplete: 'username', inputmode: 'email', required: true, id: 'email', 'aria-label': 'メールアドレス', placeholder: 'ご契約時のメールアドレス', value: prefill || undefined });
  const pw = passwordField({ id: 'password', autocomplete: 'current-password', required: true, 'aria-label': 'パスワード' });
  const password = pw.input;
  const error = h('p', { class: 'note error', role: 'alert', hidden: true });
  const submit = h('button', { type: 'submit', class: 'primary brand' }, 'ログイン');
  const keepSlot = h('div', { class: 'keep-slot' });
  let keep: ReturnType<typeof keepSwitch> = null;
  const form = enterKeys(h('form', { class: 'login-form',
    onSubmit: async (e: Event) => {
      e.preventDefault();
      submit.setAttribute('disabled', ''); error.hidden = true;
      if (usesLaru()) {
        // LARU アカウント：パスワードは larubot にだけ送る。端末に残すのは、「この iPhone に保存する」を選んだときだけ（Keychain）。二要素の人は確認コードの画面へ
        const login = { email: email.value.trim(), password: password.value }, on = keep?.on();
        try {
          const step = await laruAuth.signIn(login.email, login.password);
          await settleKeep(login, on);
          return void afterLaruStep(step, login.email);
        } catch (e2) { submit.removeAttribute('disabled'); error.textContent = laruErrorText(e2); error.hidden = false; return; }
      }
      const { error: err } = await supabase.auth.signInWithPassword({ email: email.value.trim(), password: password.value });
      submit.removeAttribute('disabled');
      if (err) { error.textContent = 'メールアドレスまたはパスワードが正しくありません'; error.hidden = false; return; }
      await afterLogin();
    },
  },
  h('label', { for: 'email', text: 'メールアドレス' }), email,
  h('label', { for: 'password', text: 'パスワード' }), pw.el,
  keepSlot, error, submit), 'submit');
  // 保存しているとき：いちばん上に「Face ID でログイン」。メールアドレスとパスワードの欄は、選んだときだけ出す
  const saved = h('section', { class: 'saved-login', 'aria-label': '保存したログイン', 'data-testid': 'saved-login', hidden: true });
  const showForm = () => { saved.hidden = true; form.hidden = false; };
  const drawKeep = () => {
    const k = usesLaru() ? keepNow() : null;
    const on = keep?.on();
    keep = keepSwitch('keep');
    if (keep && on !== undefined && on !== keep.on()) keep.el.querySelector<HTMLButtonElement>('.switch')?.click();   // 選んだ向きは、描き直しても残す
    keepSlot.replaceChildren(...(keep ? [keep.el] : []));
    if (!k?.account || (prefill && !sameMail(prefill, k.account))) return showForm();   // 別のアカウントのパスワードを決め直した直後は、その欄を出す
    const note2 = h('p', { class: 'note error', role: 'alert', 'data-testid': 'saved-error', hidden: true });
    const enter = h('button', { type: 'button', class: 'primary brand', 'data-testid': 'saved-open',
      onClick: async () => {
        if (enter.disabled) return;
        enter.disabled = true; note2.hidden = true;
        const say = (text: string) => { note2.textContent = text; note2.hidden = false; };
        const got = await openLogin();
        if (!live(t)) return;
        if (got === 'gone') return loginScreen('保存したログインの情報は、もう残っていません。メールアドレスとパスワードでログインしてください。', k.account ?? '');
        if (got === 'canceled') { enter.disabled = false; return; }
        if (got === 'failed') { enter.disabled = false; return say(`${keepName(k.kind)}で確かめられませんでした。もう一度お試しになるか、メールアドレスとパスワードでログインしてください。`); }
        try { afterLaruStep(await laruAuth.signIn(got.email, got.password), got.email); }
        catch (e) {
          if (!live(t)) return;
          if (e instanceof LaruAuthError && e.code === 'invalid_credentials') {
            await dropLogin(true);
            return loginScreen('保存していたパスワードでは、ログインできませんでした。パスワードを変えたときは、新しいパスワードでログインしてください。', got.email);
          }
          enter.disabled = false; say(laruErrorText(e));
        }
      } }, `${keepName(k.kind)}でログイン`) as HTMLButtonElement;
    saved.replaceChildren(enter,
      h('p', { class: 'saved-as', 'data-testid': 'saved-as', text: k.account }), note2,
      h('button', { type: 'button', class: 'link', 'data-testid': 'saved-other', onClick: () => { showForm(); email.focus(); } }, 'メールアドレスとパスワードでログイン'));
    saved.hidden = false; form.hidden = true;
  };
  drawKeep();
  // 端末の設定（パスコード・Face ID）が変わっていれば描き直す。書きかけの欄は、そのまま
  if (usesLaru()) { const was = JSON.stringify(keepNow()); void readKeep().then((k) => { if (live(t) && JSON.stringify(k) !== was && !email.value && !password.value) drawKeep(); }); }
  // 昇っていく泡（飾り。動きを減らす設定では止まる）。位置は CSSOM で入れる（HTML の style 属性は使わない）
  const bubbles = h('div', { class: 'bubbles', 'aria-hidden': 'true' });
  for (const [left, size, dur, delay] of [[8, 6, 11, 0], [21, 10, 14, 2.5], [35, 5, 9, 5], [52, 8, 13, 1.2], [66, 4, 10, 6.5], [78, 9, 15, 3.4], [88, 5, 12, 8], [45, 3, 8, 4.2]]) {
    const b = h('span', { class: 'bubble' });
    b.style.left = `${left}%`; b.style.width = b.style.height = `${size}px`; b.style.animationDuration = `${dur}s`; b.style.animationDelay = `${delay}s`;
    bubbles.append(b);
  }
  currentTab = null;
  app.className = 'app login';
  bootShown(false);
  app.replaceChildren(...[
    bubbles,
    h('main', { class: 'login-body' },
      h('div', { class: 'login-hero' },
        h('h1', { class: 'login-logo' }, logo(76, { bob: true })),
        h('p', { class: 'login-tagline', text: '電話・チャット・HP・SEO を、ひとつに。' })),
      message ? note(message, 'warn', 'login-message') : null,
      saved,
      form,
      h('div', { class: 'login-links' },
        // パスワードを忘れた・Google で登録した人：再設定のメールを、アプリの中から既存の API で頼む。
        // Web のページを開かない（Web のログイン画面から新規登録・料金の画面へ進めてしまうため）。ここで新しい登録や購入はさせない
        usesLaru() ? h('button', { type: 'button', class: 'link', 'data-testid': 'signup-open', onClick: () => signupScreen() }, '新規登録') : null,
        h('button', { type: 'button', class: 'link', 'data-testid': 'reset-open', onClick: () => resetScreen(email.value || keepNow()?.account || '') },
          usesLaru() ? 'パスワードを忘れた' : 'パスワードを忘れた・パスワードを設定していない'),
        h('button', { type: 'button', class: 'link muted', 'data-testid': 'guest-open', onClick: () => guestHome() }, 'ログインせずに見る'),
        h('button', { type: 'button', class: 'link muted', 'data-testid': 'login-policy', onClick: () => void openPage(appPolicy()) }, 'プライバシーポリシー'))),
    CONFIG.envLabel ? h('p', { class: 'env', text: `接続先：${CONFIG.envLabel}` }) : null,
  ].filter((n): n is HTMLElement => n !== null));
  placeAt(0);
}

function resetScreen(prefill = '') {
  if (usesLaru()) return laruResetScreen(prefill);
  begin();
  const email = h('input', { id: 'reset-email', type: 'email', autocomplete: 'username', inputmode: 'email', required: true, value: prefill });
  const status = h('p', { class: 'note info', 'data-testid': 'reset-status', hidden: true });
  const submit = h('button', { type: 'submit', class: 'primary' }, '再設定のメールを送る');
  const form = h('form', {
    onSubmit: async (ev: Event) => {
      ev.preventDefault();
      submit.setAttribute('disabled', '');
      try {
        // ログイン前なのでトークンは付けない
        const res = await fetch(`${CONFIG.apiBase}/api/auth/request-password-reset`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: email.value.trim() }), cache: 'no-store' });
        if (!res.ok) throw new Error(String(res.status));
        // 登録の有無は答えない（既存の API と同じ）
        status.textContent = 'このメールアドレスで登録があれば、再設定のメールを送りました。メールのリンクから新しいパスワードを決めて、この画面に戻ってログインしてください。';
      } catch { status.textContent = '送れませんでした。時間をおいてもう一度お試しください。'; }
      status.hidden = false;
      submit.removeAttribute('disabled');
    },
  }, h('label', { for: 'reset-email', text: 'メールアドレス' }), email, submit);
  screen({ title: 'パスワードの再設定', back: () => loginScreen() },
    h('p', { class: 'lead', text: 'Google で登録した方も、ここでパスワードを決めると、アプリにメールアドレスとパスワードでログインできます。' }),
    form, status,
    h('button', { type: 'button', class: 'secondary', onClick: () => loginScreen() }, 'ログインに戻る'));
}

/* ── LARU アカウント（larubot.tokyo）：アプリの中で完結するログイン（2026-12-15） ──
  ログイン・確認コード・新規登録・パスワードの再設定を、すべてアプリの画面で行う（ブラウザの画面は開かない）。
  パスワードと確認コードは larubot にだけ送る。ここでは料金・プランの申し込みはさせない（Apple 3.1.1・3.1.3）
*/
function afterLaruStep(step: LaruStep, email = '') {
  if (step.kind === 'otp') return otpScreen(step.session, step.method, email);
  if (step.kind === 'email_code') return signupCodeScreen(step.session, email);
  return void afterLogin();
}

/** メールに届いた確認コードの欄：数字だけ（空白や、全角の数字を貼っても読める）。wrong：数字でない文字を入れたとき（パスワードと取り違えている、など） */
function codeInput(id: string, label: string, wrong?: (letters: boolean) => void): HTMLInputElement {
  const el = h('input', { id, class: 'code', type: 'text', inputmode: 'numeric', autocomplete: 'one-time-code', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: '123456', required: true, 'aria-label': label });
  el.addEventListener('input', () => {
    const v = el.value.normalize('NFKC');
    const digits = v.replace(/[^0-9]/g, '').slice(0, 8);
    // 取り違えの案内は、6 桁がそろうか、欄を空にするまで出しておく（文字のあとに数字を打っても消えない）
    if (/[^0-9\s-]/.test(v)) wrong?.(true); else if (v === '' || digits.length >= 6) wrong?.(false);
    if (el.value !== digits) el.value = digits;
  });
  return el;
}

/** 1 つの欄と送るボタンの画面（確認コードなど）。recovery：認証アプリのコードのほか、リカバリーコード（英字と記号）も受ける */
function codeForm(o: { id: string; label: string; submitLabel: string; send: (code: string) => Promise<void>; recovery?: boolean }) {
  const code = (o.recovery
    ? h('input', { id: o.id, type: 'text', autocomplete: 'one-time-code', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', maxlength: '40', required: true, 'aria-label': o.label })
    : codeInput(o.id, o.label)) as HTMLInputElement;
  const error = h('p', { class: 'note error', role: 'alert', 'data-testid': `${o.id}-error`, hidden: true });
  const submit = h('button', { type: 'submit', class: 'primary brand' }, o.submitLabel);
  const form = h('form', { class: 'login-form',
    onSubmit: async (e: Event) => {
      e.preventDefault();
      submit.setAttribute('disabled', ''); error.hidden = true;
      try { await o.send(code.value); }
      catch (e2) {
        submit.removeAttribute('disabled');
        if (e2 instanceof LaruAuthError && e2.code === 'invalid_session') return loginScreen(laruErrorText(e2));
        error.textContent = laruErrorText(e2); error.hidden = false;
      }
    } },
  h('label', { for: o.id, text: o.label }), code, error, submit);
  return form;
}

/* 確認コード（larubot の 8 回目の 1-1）。totp＝二段階認証（認証アプリのコードかリカバリーコード）、
   email＝メールアドレスの確認がまだの人（Web で登録した人）。メールに届いたコードで確かめると確認済みになる */
function otpScreen(session: string, method: 'totp' | 'email', email = '') {
  begin();
  const lead = method === 'email'
    ? `メールアドレスの確認がまだです。${email || '登録したメールアドレス'} に届いた 6 桁の確認コードを入れてください。`
    : '二段階認証の確認コードを入れてください。認証アプリに出ている 6 桁のコードか、リカバリーコードが使えます。';
  screen({ title: '確認コード', back: () => loginScreen() },
    h('p', { class: 'lead', 'data-testid': 'otp-lead', text: lead }),
    codeForm({ id: 'otp', label: '確認コード', submitLabel: 'ログイン', recovery: method === 'totp', send: async (c) => afterLaruStep(await laruAuth.submitOtp(session, c), email) }),
    h('button', { type: 'button', class: 'secondary', onClick: () => loginScreen() }, 'ログインに戻る'));
}

function signupScreen() {
  begin();
  const name = h('input', { id: 'su-name', type: 'text', autocomplete: 'name', maxlength: '100' }) as HTMLInputElement;
  const company = h('input', { id: 'su-company', type: 'text', autocomplete: 'organization', maxlength: '100', required: true }) as HTMLInputElement;
  const email = h('input', { id: 'su-email', type: 'email', autocomplete: 'username', inputmode: 'email', required: true }) as HTMLInputElement;
  const pw = passwordField({ id: 'su-password', autocomplete: 'new-password', minlength: '8', required: true });
  const password = pw.input;
  const keep = keepSwitch('su-keep');
  const agree = h('input', { id: 'su-agree', type: 'checkbox', required: true }) as HTMLInputElement;
  const error = h('p', { class: 'note error', role: 'alert', 'data-testid': 'signup-error', hidden: true });
  const submit = h('button', { type: 'submit', class: 'primary brand' }, '確認コードを送る');
  const form = enterKeys(h('form', { class: 'login-form',
    onSubmit: async (e: Event) => {
      e.preventDefault();
      if (!agree.checked) { error.textContent = '利用規約とプライバシーポリシーへの同意が必要です'; error.hidden = false; return; }
      submit.setAttribute('disabled', ''); error.hidden = true;
      try {
        const login = { email: email.value.trim(), password: password.value }, on = keep?.on();
        const step = await laruAuth.signUp({ email: login.email, password: login.password, name: name.value, companyName: company.value, termsVersion: CONFIG.laruTermsVersion });
        // 保存するのは、メールの確認が済んで、登録できてから
        if (step.kind === 'email_code') return signupCodeScreen(step.session, login.email, () => settleKeep(login, on));
        await settleKeep(login, on);
        afterLaruStep(step, login.email);
      } catch (e2) { submit.removeAttribute('disabled'); error.textContent = laruErrorText(e2); error.hidden = false; }
    } },
  h('label', { for: 'su-name', text: 'お名前（任意）' }), name,
  h('label', { for: 'su-company', text: '会社名・屋号' }), company,
  h('label', { for: 'su-email', text: 'メールアドレス' }), email,
  h('label', { for: 'su-password', text: 'パスワード（8 文字以上）' }), pw.el, keep?.el ?? null,
  // larubot の利用規約・プライバシーポリシー（同意した版を terms_version で送る。larubot 側の 8 回目の 1-2）と、このアプリのプライバシーポリシー。
  // アプリの中のブラウザで開く（閉じると、入れた文字のまま戻る）
  h('div', { class: 'note info terms-links', 'data-testid': 'signup-terms' },
    h('button', { type: 'button', class: 'link', 'data-testid': 'signup-tos', onClick: () => void openPage(`${CONFIG.larubotBase}/terms`) }, 'LARU アカウントの利用規約'),
    h('button', { type: 'button', class: 'link', 'data-testid': 'signup-privacy', onClick: () => void openPage(`${CONFIG.larubotBase}/privacy`) }, 'LARU アカウントのプライバシーポリシー'),
    h('button', { type: 'button', class: 'link', 'data-testid': 'signup-app-privacy', onClick: () => void openPage(appPolicy()) }, 'LARU アプリのプライバシーポリシー')),
  h('label', { class: 'check', for: 'su-agree' }, agree, ' 利用規約とプライバシーポリシーに同意します'),
  error, submit), 'submit');
  screen({ title: '新規登録', back: () => loginScreen() },
    h('p', { class: 'lead', text: 'LARU アカウントを作ります。メールに届く確認コードで、メールアドレスを確かめます。' }),
    form,
    h('button', { type: 'button', class: 'secondary', onClick: () => loginScreen() }, 'ログインに戻る'));
}

function signupCodeScreen(session: string, email: string, done: () => Promise<void> = async () => {}) {
  begin();
  screen({ title: 'メールの確認', back: () => signupScreen() },
    h('p', { class: 'lead', text: `${email || '登録したメールアドレス'} に届いた 6 桁の確認コードを入れてください。` }),
    codeForm({ id: 'su-code', label: '確認コード', submitLabel: '登録してはじめる', send: async (c) => { const step = await laruAuth.verifySignup(session, c); await done(); afterLaruStep(step); } }),
    h('button', { type: 'button', class: 'secondary', onClick: () => signupScreen() }, 'やり直す'));
}

function laruResetScreen(prefill = '') {
  begin();
  const email = h('input', { id: 'reset-email', type: 'email', autocomplete: 'username', inputmode: 'email', required: true, value: prefill }) as HTMLInputElement;
  const status = h('p', { class: 'note info', 'data-testid': 'reset-status', hidden: true });
  const submit = h('button', { type: 'submit', class: 'primary' }, '確認コードを送る');
  const form = h('form', { class: 'login-form',
    onSubmit: async (ev: Event) => {
      ev.preventDefault();
      submit.setAttribute('disabled', '');
      try { await laruAuth.requestPasswordReset(email.value); return laruResetCodeScreen(email.value.trim()); }
      catch (e) { status.textContent = laruErrorText(e); status.hidden = false; submit.removeAttribute('disabled'); }
    } }, h('label', { for: 'reset-email', text: 'メールアドレス' }), email, submit);
  screen({ title: 'パスワードの再設定', back: () => loginScreen() },
    h('p', { class: 'lead', text: '登録したメールアドレスに、確認コードを送ります。' }),
    form, status,
    h('button', { type: 'button', class: 'secondary', onClick: () => loginScreen() }, 'ログインに戻る'));
}

function laruResetCodeScreen(email: string) {
  begin();
  // 確認コードと新しいパスワードを取り違えやすいので、見た目を変え、コードの欄に文字を入れたら、その場で書く（2026-12-22・オーナーの実機から）
  const mix = h('p', { class: 'note warn', role: 'status', 'data-testid': 'reset-mix', hidden: true, text: 'ここは、メールに届いた数字を入れる所です。新しいパスワードは、下の欄に入れてください。' });
  const code = codeInput('reset-code', '確認コード（メールに届いた 6 桁の数字）', (letters) => { mix.hidden = !letters; });
  const pw = passwordField({ id: 'reset-password', autocomplete: 'new-password', minlength: '8', required: true });
  const error = h('p', { class: 'note error', role: 'alert', 'data-testid': 'reset-error', hidden: true });
  const submit = h('button', { type: 'submit', class: 'primary' }, 'パスワードを変える');
  const form = enterKeys(h('form', { class: 'login-form',
    onSubmit: async (ev: Event) => {
      ev.preventDefault();
      submit.setAttribute('disabled', ''); error.hidden = true; mix.hidden = true;
      try {
        const password = pw.input.value;
        await laruAuth.resetPassword(email, code.value, password);
        // この端末に保存している人：保存も、新しいパスワードに替える
        const had = keepNow()?.account, kept = !!had && sameMail(had, email) && await keepLogin({ email, password });
        loginScreen(kept
          ? `パスワードを変えました。${thisDevice()}に保存したパスワードも、新しいものに替えました（ほかの端末のログインは終わっています）。`
          : 'パスワードを変えました。新しいパスワードでログインしてください（ほかの端末のログインも終わっています）。', email);
      } catch (e) { submit.removeAttribute('disabled'); error.textContent = laruErrorText(e); error.hidden = false; }
    } },
  h('label', { for: 'reset-code', text: '1. 確認コード（メールに届いた 6 桁の数字）' }), code, mix,
  h('label', { for: 'reset-password', text: '2. 新しいパスワード（8 文字以上）' }), pw.el,
  error, submit), 'submit');
  screen({ title: 'パスワードの再設定', back: () => laruResetScreen(email) },
    h('p', { class: 'lead', text: `${email} に確認コードを送りました（登録のあるメールアドレスのときだけ届きます）。届かないときは、迷惑メールのフォルダも見てください。` }),
    form,
    h('button', { type: 'button', class: 'secondary', onClick: () => laruResetScreen(email) }, 'メールアドレスを入れ直す・もう一度送る'));
}

/**
 * ログインのあとの流れ。answered：AI に送ってよいかを、いま答えたところ（置けなかった端末でも、同じ画面を繰り返さない）。
 * 門（entry）を通す：走っている間に通知から行き先が来たら、この流れが終わるのを待ってもらう（2 本同時に走って、ホームで上書きしないように）
 */
async function afterLogin(answered = false) {
  return entry.enter(async () => { await afterLoginNow(answered); });
}
async function afterLoginNow(answered: boolean) {
  const who = await currentAccount();
  if (!who) return loginScreen();
  account = { id: who.id, email: who.email };
  guest = false; forgetPlans(); hpSite = null; hpListed = false;
  // AI の会社へ送ってよいかを、この端末・このアカウントで、まだ聞いていない：ほかの画面より先に聞く（答えたら、ここへ戻って続ける）
  if (usesLaru() && !answered && !(await aiAnswerNow(account.id))) return aiFirstScreen();
  // 別のアカウントの、控えに書けなかった編集はメモリからも捨てる（次の人に出さない）
  for (const k of [...memoryDrafts.keys()]) if (!k.startsWith(`${account.id}:`)) memoryDrafts.delete(k);
  if (replyDraftsOf !== account.id) { replyDrafts.clear(); replyDraftsOf = account.id; }
  void pushAfterLogin(account.id);
  // アプリ内課金：まだ HP のサーバーへ渡せていない取引を送り直す（反映されたら契約を読み直す）
  if (usesLaru()) void deliverPending().then((n) => { if (n) forgetPlans(); });
  if (pendingIntent && usesLaru()) { const it = pendingIntent; pendingIntent = null; return plansScreen(it.service, itemStoreId(it)); }
  const next = entry.take();
  if (next && (next.kind === 'contacts' || next.kind === 'hpScreen' || next.kind === 'site')) return hpNotice(next);
  if (next && next.kind === 'tab' && !next.cid) return go(next.tab);
  if (next && (next.kind === 'tab' || next.kind === 'laru' || next.kind === 'laruScreen' || next.kind === 'plans')) return laruNotice(next);
  return homeScreen();
}

/**
 * 会社を切り替えたあと：前の会社の画面・控え・契約・サイトを、次の会社で出さない。
 * 通知の端末の結び付きを送り直して、HP のサーバーに「この端末で、この会社も使っている」を控えてもらう
 * （larubot の知らせは会社ごとに届き、その会社を使った端末へ出す。90 の 18）
 */
function afterCompanySwitch() {
  site = null;
  forgetPlans(); hpSite = null; hpListed = false;
  // 作ったばかりのクライアントの会社は、控えに無い：切り替えたら読み直す（いちばん上の「開いています」のため）
  if (!companiesKept?.list.some((c) => c.cid === laruAuth.companyNow())) companiesKept = null;
  if (account) void pushAfterLogin(account.id);
}

/** 知らせの会社が、いまの会社と違えば、先に切り替える。切り替えられなければ、ホームにわけを出して false */
async function openNoticeCompany(cid: string | null | undefined, sorry = '知らせの会社を開けませんでした（その会社に所属していないか、通信できませんでした）。'): Promise<boolean> {
  if (!cid || !usesLaru() || laruAuth.companyNow() === cid) return true;
  try {
    await laruAuth.switchCompany(cid);
    afterCompanySwitch();
    return true;
  } catch {
    if (sorry.startsWith('知らせ')) await homeScreen();   // 知らせから来たとき：下に画面が無いことがある。画面の中の操作では、その画面に残る
    toast(sorry);
    return false;
  }
}
/** HP の知らせ（問い合わせ・予約・注文）を開く */
async function hpNotice(r: Extract<AppRoute, { kind: 'contacts' | 'hpScreen' | 'site' }>) {
  if (!(await confirmLeave('move'))) return;   // 入力の途中なら、知らせを開く前に確かめる
  if (!(await openNoticeCompany(r.cid))) return;
  // その 1 件（問い合わせ・予約・注文）が分かれば、そこを開く。戻ると、一覧へ
  if (r.kind === 'contacts') {
    if (!r.id) return hpContacts(r.siteId);
    hpSite = r.siteId;
    return laruScreen('hp', 'hp.contact', { site: r.siteId, id: r.id }, () => void hpContacts(r.siteId), { title: '問い合わせ' });
  }
  return r.kind === 'hpScreen' ? hpScreenFromNotice(r) : openSite(r.siteId);
}

/**
 * larubot の知らせ（受付・会話・記事・予約表・タブ）を開く。知らせの会社が、いまの会社と違えば、先に切り替える
 * （切り替えられない＝もう所属していない、などのときは、ホームにわけを出す）。戻ると、そのタブの一覧へ
 */
async function laruNotice(r: Extract<AppRoute, { kind: 'tab' | 'laru' | 'laruScreen' | 'plans' }>) {
  if (!usesLaru()) return r.kind === 'tab' ? go(r.tab) : homeScreen();
  if (r.kind !== 'tab' && !(await confirmLeave('move'))) return;   // 入力の途中なら、知らせを開く前に確かめる
  if (!(await openNoticeCompany(r.cid))) return;
  if (r.kind === 'tab') return go(r.tab);
  if (r.kind === 'plans') return plansScreen(r.service, null, '', () => void go(r.service === 'bot' ? 'chat' : r.service));   // 月の上限の知らせ
  if (r.kind === 'laruScreen' && r.screen === 'account.mail_access') return laruScreen('account', r.screen, {}, () => void accountScreen(), { title: 'あなたのメールが見られた記録' });
  const tab: TabId = r.kind === 'laruScreen' ? (r.screen.startsWith('bot.') ? 'chat' : 'call') : r.target === 'call.reception' ? 'call' : r.target === 'chat.conversation' ? 'chat' : 'seo';
  const back: Back = () => void go(tab);
  if (r.kind === 'laruScreen') return laruScreen(tab === 'chat' ? 'chat' : 'call', r.screen, r.params, back, { title: r.screen === 'call.bookings' ? '予約表' : r.screen === 'call.booking' ? '予約' : r.screen === 'bot.crm.visit' ? '来店希望' : r.screen === 'bot.crm.contacts' ? 'お客さま' : 'フォームの受付' });
  if (r.target === 'call.reception') return receptionScreen(r.id, back);
  if (r.target === 'chat.conversation') return conversationScreen(r.id, back);
  return articleScreen(r.id, back);
}

/* ── AI に送る内容の説明と同意（2026-12-22。決まりは src/ai-consent.ts） ──
  ・ログインのあと、この端末で初めて使うアカウントに、ほかの画面より先に聞く（aiFirstScreen）
  ・内容を AI の会社へ送る操作の前に、同意が無ければ、その場で聞く（ensureAi）
  ・「アカウントと契約」から、いつでも見直せる・取り消せる（aiSettingScreen）
*/
/** このアプリのプライバシーポリシー（laruvisona.jp/privacy の LARU アプリの章。App Store Connect の URL と同じページ） */
const appPolicy = () => `${CONFIG.apiBase}/privacy#laru-app`;
const AI_NOT_ALLOWED = 'AI の会社へ送ることに同意すると使えます。';
const aiAnswerNow = async (who: string) => { try { return readAnswer(await appStore.get(aiAnswerKey(who))); } catch { return null; } };
const saveAiAnswer = async (who: string, answer: AiAnswer) => { try { await appStore.set(aiAnswerKey(who), writeAnswer(answer, new Date())); } catch { /* 置けなければ、次に開いたときにもう一度聞く */ } };
/** 何を・だれに送るか（サービスごと）。どこで聞くときも、同じものを出す */
const aiNoticeList = (): HTMLElement => h('ul', { class: 'ai-notice', 'data-testid': 'ai-notice' },
  ...AI_NOTICE.map((n) => h('li', { class: `ai-notice-item svc-${n.tab}` }, serviceChip(n.tab),
    h('div', { class: 'ai-notice-main' },
      h('span', { class: 'ai-notice-name', text: n.product }),
      h('dl', { class: 'ai-notice-kv' }, h('dt', { text: '送る内容' }), h('dd', { text: n.data }), h('dt', { text: '送り先' }), h('dd', { class: 'to', text: n.to }))))));
const aiPolicyButton = () => h('button', { type: 'button', class: 'link', 'data-testid': 'ai-policy', onClick: () => void openPage(appPolicy()) }, 'プライバシーポリシー');
const AI_USE = '使い道は、受け答え・要約・文章や画像の下書きを作ることだけです。当社が、送った内容を AI の学習に使うことはありません。';
const AI_WITHOUT = '同意しなくても、受付・会話・サイト・記事を見る、直す、返信する、は使えます。会社で契約している電話・チャットの AI は、この答えに関係なく、会社の設定のとおりに動きます。';

function aiFirstScreen() {
  begin();
  site = null;
  const who = account?.id;
  if (!who) return loginScreen();
  const answer = (a: AiAnswer) => async () => { await saveAiAnswer(who, a); if (account?.id === who) await afterLogin(true); };
  page({ title: 'AI に送る内容', self: true, svc: 'home' },
    h('p', { class: 'lead', 'data-testid': 'ai-first', text: 'LARU の AI は、次の内容を外部の AI の会社へ送って、受け答えや文章の下書きを作ります。送ってよいか、選んでください。' }),
    aiNoticeList(),
    h('p', { class: 'hint', text: AI_USE }),
    h('p', { class: 'hint', text: `${AI_WITHOUT}答えは「アカウントと契約」で、いつでも変えられます。` }),
    aiPolicyButton(),
    h('button', { type: 'button', class: 'primary', 'data-testid': 'ai-yes', onClick: answer('yes') }, '同意して続ける'),
    h('button', { type: 'button', class: 'secondary', 'data-testid': 'ai-no', onClick: answer('no') }, '今は同意しない'));
}

async function aiSettingScreen(message = '') {
  const t = begin();
  site = null;
  const who = account?.id;
  if (!who) return loginScreen();
  const now = await aiAnswerNow(who);
  if (!live(t)) return;
  const yes = now?.answer === 'yes';
  const change = (a: AiAnswer, text: string) => async () => { await saveAiAnswer(who, a); if (live(t)) void aiSettingScreen(text); };
  screen({ title: 'AI に送る内容', back: () => void accountScreen() },
    message ? note(message, 'info', 'ai-note') : null,
    h('p', { class: 'lead', 'data-testid': 'ai-state', text: aiStateText(now) }),
    aiNoticeList(),
    h('p', { class: 'hint', text: AI_USE }),
    h('p', { class: 'hint', text: AI_WITHOUT }),
    aiPolicyButton(),
    yes
      ? h('button', { type: 'button', class: 'secondary danger', 'data-testid': 'ai-withdraw', onClick: change('no', '同意を取り消しました。このアプリの AI の操作は、もう一度同意するまで動きません。') }, '同意を取り消す')
      : h('button', { type: 'button', class: 'primary', 'data-testid': 'ai-agree', onClick: change('yes', '同意を受け付けました。AI の操作が使えます。') }, '同意する'));
}
function aiStateText(now: ReturnType<typeof readAnswer>): string {
  return now?.answer === 'yes' ? `外部の AI の会社へ送ることに、同意しています${now.at ? `（${ymd(now.at)}）` : ''}。`
    : '外部の AI の会社へ送ることに、同意していません。AI を使う操作のときに、もう一度おたずねします。';
}

/** 内容を AI の会社へ送る操作の前：同意があれば true。無ければ、その場で聞く（同意したら、そのまま続ける）。続けて押されても、聞くのは 1 回 */
let askingAi: Promise<boolean> | null = null;
async function ensureAi(): Promise<boolean> {
  const who = account?.id;
  if (!who || !usesLaru()) return true;
  if ((await aiAnswerNow(who))?.answer === 'yes') return true;
  askingAi ??= new Promise<boolean>((resolve) => {
    let ok = false;
    const s = openSheet({ title: 'AI に送ってよいですか？', text: 'この操作では、内容を外部の AI の会社へ送ります。LARU の AI が送る内容と送り先は、次のとおりです。', testid: 'ai-sheet' },
      aiNoticeList(),
      h('p', { class: 'hint', text: `${AI_USE}答えは「アカウントと契約」で、いつでも変えられます。` }),
      aiPolicyButton(),
      h('div', { class: 'sheet-actions stay' },
        h('button', { type: 'button', class: 'primary', 'data-testid': 'ai-sheet-yes', onClick: () => { ok = true; s.close(); } }, '同意して続ける'),
        h('button', { type: 'button', class: 'secondary', 'data-testid': 'ai-sheet-no', onClick: () => s.close() }, 'やめる')));
    void s.closed.then(() => { askingAi = null; resolve(ok); });
  });
  if (!(await askingAi) || account?.id !== who) return false;
  await saveAiAnswer(who, 'yes');
  return true;
}

/**
 * お問い合わせ・報告（HP のサーバーの画面 hp.support）。アプリの中だけで送れる（メールのアプリは要らない）。
 * AI が作った内容・迷惑な相手の報告は、会話・受付・記事の画面のいちばん下から（ref：どれのことか）
 */
const supportScreen = (params: Record<string, string>, back: Back) => laruScreen('hp', 'hp.support', params, back, { title: 'お問い合わせ・報告', plain: true });
const openReport = (t: Ticket, ref: string, reload: () => unknown) => enter(t, (b) => supportScreen({ about: 'ai', ref }, () => b(false)), reload);
function reportLink(t: Ticket, ref: string, reload: () => unknown): HTMLElement {
  return h('button', { type: 'button', class: 'link muted report-link', 'data-testid': 'report', onClick: () => openReport(t, ref, reload) }, 'AI の内容・迷惑な相手を報告する');
}

/**
 * パスワードを変える（アカウントの画面・さがす）。決め直すと、どの端末のログインも終わるので、先にこの端末からログアウトして、決め直しの画面へ進む
 * （前は、ログアウトして「パスワードを忘れた」を探すしかなかった。2026-12-23）
 */
async function changePassword() {
  const mail = account?.email ?? '';
  if (!(await confirmSheet({ title: 'パスワードを変えますか？', text: `${mail || '登録したメールアドレス'} に届く数字を入れて、新しいパスワードを決めます。先に、この端末からログアウトします。変えると、ほかの端末のログインも終わります。`, ok: '進む', cancel: 'やめる' }))) return;
  await logout();
  if (!account) laruResetScreen(mail);
}

let loggingOut = false;
async function logout() {
  if (loggingOut || !(await confirmLeave('logout'))) return;
  loggingOut = true;
  try { await logoutInner(); } finally { loggingOut = false; }
}
async function logoutInner() {
  const who = account?.id ?? null;
  begin();                                 // 進行中の応答は、これ以降は使わない
  site = null; lastPhoto = null; uploading = null;
  if (who) await pushBeforeLogout();
  const r = await signOutThisDevice();
  if (!r.local) {
    // 端末の認証情報を消せなかった：ログアウトしたとは言わない
    return screen('LARU', note('この端末からログアウトできませんでした（端末に保存したログインの情報を消せませんでした）。もう一度お試しください。', 'error', 'logout-failed'),
      h('button', { type: 'button', class: 'primary', onClick: () => void logout() }, 'もう一度ログアウトする'));
  }
  if (who) for (const k of [...memoryDrafts.keys()]) if (k.startsWith(`${who}:`)) memoryDrafts.delete(k);
  account = null; forgetPlans(); hpSite = null; hpListed = false; replyDrafts.clear();
  loginScreen(r.server === 'revoked'
    ? 'ログアウトしました（この端末だけ。Web やほかの端末のログインはそのままです）。'
    : 'この端末からはログアウトしました。通信できなかったため、サーバー側でログイン状態を終えたかは確認できていません（Web やほかの端末には影響しません）。');
}

/** 離れ方ごとの言い方（「戻るすると」のような、おかしな日本語にしないため、形を並べておく） */
const LEAVE = {
  move: { when: '移動すると', go: '移動する', ask: '移動しますか' },
  back: { when: '戻ると', go: '戻る', ask: '戻りますか' },
  logout: { when: 'ログアウトすると', go: 'ログアウトする', ask: 'ログアウトしますか' },
  company: { when: '会社を切り替えると', go: '切り替える', ask: '切り替えますか' },
  switch: { when: '表示を切り替えると', go: '切り替える', ask: '切り替えますか' },
} as const;
/** 編集画面を離れてよいか。控えられていない編集があれば確かめる */
async function confirmLeave(kind: keyof typeof LEAVE): Promise<boolean> {
  const l = LEAVE[kind];
  if (screenDirty) {
    const ok = await confirmSheet({ title: '保存していない変更があります', text: `このまま${l.when}、入れた内容は失われます。`, ok: `保存せずに${l.go}`, cancel: '入力に戻る', danger: true });
    if (ok) screenDirty = false;
    return ok;
  }
  const s = site;
  if (!s || !dirty(s)) return true;
  if (s.draft === 'pending') await new Promise((r) => setTimeout(r, 150));
  if (s.draft === 'kept') return true;
  return window.confirm(`保存していない変更が、この端末に控えられていません。${l.when}、失われることがあります。${l.ask}？`);
}

/* ── ホーム（ログイン中） ──
  今日のまとめ（時間の流れに沿った点）と、対応が必要なものだけを並べる。
  HP の受付は HP のサーバーから、電話・チャット・SEO は larubot.tokyo から直接読む（その会社が使っているサービスだけ。2026-12-17）。
  先に HP の分で画面を出し、larubot の分は届いたら差し替える（larubot が遅くても、ホームを待たせない）。
*/
type SiteRow = { id: string; name: string; published: boolean };
type Contact = { id: string; site_id: string; name?: string | null; message?: string | null; created_at?: string | null; read?: boolean | null };
/** ホームに出す larubot のサービスの状態。ok＝中身あり・none＝ご契約前（client：クライアントの会社では使えないもの）・unknown＝読めなかった（タブで確かめる）。null は読み込み中 */
type HomeSvc<T> = { state: 'ok'; list: Listing<T> } | { state: 'none'; client?: boolean } | { state: 'unknown' };
type HomeLaru = [HomeSvc<Reception>, HomeSvc<Conversation>, HomeSvc<Article>];
/** forms：フォームの受付（使っていない・読めないときは null。undefined は読み込み中） */
type HomeData = { contacts: Contact[] | null; calls: HomeSvc<Reception> | null; chats: HomeSvc<Conversation> | null; seo: HomeSvc<Article> | null; forms: FormsNow | null | undefined };

async function homeService<T>(svc: LaruSvc, services: CompanyServices | null, load: (cid: string) => Promise<DataResult<Listing<T>>>): Promise<HomeSvc<T>> {
  const cid = usesLaru() ? laruAuth.companyNow() : null;
  if (!cid) return { state: 'unknown' };
  // ご契約前は呼ばない。審査用の会社（sample_company）は、契約が無くても口が見本を返すので、呼ぶ
  if (services && !inUse(planOf(services, svc)) && !services.sample_company) return { state: 'none', client: !!services.agency };
  if (recentlyMissing(cid, svc)) return { state: 'unknown' };   // 口が無かった会社は、しばらく呼ばない（タブを開けば確かめ直す）
  const r = await load(cid);
  noteAvailability(cid, svc, r);
  if (r.ok) return { state: 'ok', list: r.value };
  return services && !inUse(planOf(services, svc)) ? { state: 'none' } : { state: 'unknown' };   // 見本が出なかった審査用の会社は「ご契約前」
}

/** フォームの受付：larubot のメニューに「Web フォーム」がある会社だけ読む */
async function homeForms(services: CompanyServices | null, state: ListState = 'all'): Promise<FormsNow | null> {
  const cid = usesLaru() ? laruAuth.companyNow() : null;
  if (!cid || (services && !inUse(planOf(services, 'chat')) && !services.sample_company) || !hasForms(await companyMenu())) return null;
  const r = await readForms(cid, { state });
  return r.ok ? r.value : null;
}

async function homeScreen(o: { quiet?: boolean } = {}) {
  const quiet = o?.quiet === true;   // 読み直し（引いて更新・開き直し）：いまの画面を出したまま読む
  const t = begin(quiet);
  site = null; guest = false;
  if (!quiet) page({ title: 'ホーム', tab: 'home', home: true }, note(LOADING));
  try {
    const servicesP = companyServices();
    let canOffer = false;                                      // 通知を受け取りませんか（出してよいか）
    const offerP = canOfferPush().then((v) => { canOffer = v; return v; }, () => false);
    const laruP: Promise<HomeLaru> = Promise.all([
      servicesP.then((sv) => homeService('call', sv, (cid) => laruData.receptions(cid))),
      servicesP.then((sv) => homeService('chat', sv, (cid) => laruData.conversations(cid))),
      servicesP.then((sv) => homeService('seo', sv, (cid) => laruData.articles(cid, { limit: 1 }))),   // 数（counts）だけを使う
    ]);
    laruP.catch(() => undefined);
    const formsP = usesLaru() ? servicesP.then((sv) => homeForms(sv)).catch(() => null) : Promise.resolve(null);
    const [{ sites }, contactsRes] = await Promise.all([
      api('/api/sites') as Promise<{ sites: SiteRow[] }>,
      // 受付は読めなくても、ホームは出す（サイトの一覧と、ほかのサービスの欄は出せる）
      (api('/api/contacts') as Promise<{ contacts: Contact[] }>).catch(() => null),
      readStartHidden(),
    ]);
    if (!live(t)) return;
    // 読み直しのときは、larubot の分も少し待ってから出す（数字が「…」に戻って見えないように）
    const ready = quiet ? await Promise.race([Promise.all([laruP, formsP]), new Promise<null>((r) => setTimeout(() => r(null), 3000))]).catch(() => null) : null;
    if (!live(t)) return;
    let data: HomeData = { contacts: contactsRes ? contactsRes.contacts ?? [] : null, calls: ready?.[0][0] ?? null, chats: ready?.[0][1] ?? null, seo: ready?.[0][2] ?? null, forms: ready ? ready[1] : usesLaru() ? undefined : null };
    take(t);
    // いちばん上の名前：サイトが 1 つの会社では、その名前。まだ無い・いくつもある・代理店の会社では、会社の名前（はじめての 1 回だけ、larubot に聞いてから入れる）
    const siteName = () => (sites.length === 1 && !agencyHere() ? sites[0].name : '');
    const greet = h('h1', { class: 'greet-name', text: siteName() || companyName() || sites[0]?.name || 'LARU', tabindex: '-1' });
    const paintGreet = async () => { const name = siteName() || companyName() || await readCompanyName(); if (name && live(t)) greet.textContent = name; };
    void paintGreet();
    let summary = summaryCard(data);
    let todo = todoSection(data, t);
    // はじめの案内：サイトがまだ無い会社ではいちばん上、あとは「対応が必要」の下に出す（消した会社では出さない）
    const start = h('div', { class: 'start-slot', hidden: true });
    const paintStart = (sv: CompanyServices | null) => { const el = startHidden ? null : startSection(sites, sv, t); start.replaceChildren(...(el ? [el] : [])); start.hidden = !el; };
    if (usesLaru()) { paintStart(plansCache?.services ?? null); void servicesP.then((sv) => { if (live(t)) paintStart(sv); }); }
    // プランの入口：まとめのすぐ下（2026-12-25・オーナーの実機のテスト：プランを、登録や変更をしてもらえる分かりやすい所に）。
    // いまのご契約は、読めたら 2 行目に出す（読めないときは、入口の言葉のまま）
    const plansNow = h('span', { class: 'meta', 'data-testid': 'home-plans-now', text: '料金・申し込み・変更・解約' });
    // エージェンシーの会社：毎日使う、預かっているサイトの一覧（HP のタブの最初の画面）へ、ホームからも行ける（契約を読めてから出す）
    const agencyNow = h('span', { class: 'meta', 'data-testid': 'home-agency-now', text: 'クライアントの会社とサイト・未読の問い合わせ' });
    const agencyEntry = h('li', { hidden: !agencyHere() }, h('button', { type: 'button', class: 'row', 'data-testid': 'home-agency', onClick: () => { hpSite = null; void go('hp'); } },
      h('span', { class: 'row-main' }, h('span', { class: 'name', text: '預かっているサイト' }), agencyNow), icon('chevron', 18)));
    const paintAgency = async () => {
      agencyEntry.hidden = !!plansCache?.services?.agency || !(hpPlan?.plan === 'agency' && (hpPlan.status === 'active' || hpPlan.status === 'trialing'));
      if (agencyEntry.hidden) return;
      void paintGreet(); paintStart(plansCache?.services ?? null);
      // クライアントの会社に、まだ見ていない問い合わせがあれば、ここで分かる（下のまとめと「対応が必要」は、いま開いている会社の分だけのため）
      const a = await api('/api/agency') as { clients?: Array<{ unread?: number }> };
      const waiting = (Array.isArray(a.clients) ? a.clients : []).map((c) => Number(c.unread) || 0).filter((n) => n > 0);
      if (waiting.length && live(t)) { agencyNow.textContent = `クライアントの未読 ${waiting.reduce((x, y) => x + y, 0)} 件（${waiting.length} 社）`; agencyNow.classList.add('waiting', 'svc-hp'); }
    };
    const plansEntry = usesLaru() ? h('ul', { class: 'list plans-entry' }, agencyEntry, h('li', {},
      h('button', { type: 'button', class: 'row', 'data-testid': 'home-plans', onClick: () => void plansScreen('hp') },
        h('span', { class: 'row-main' }, h('span', { class: 'name', text: 'プランとお支払い' }), plansNow), icon('chevron', 18)))) : null;
    // サービスごとに 1 かたまり（名前の途中では折り返さない）
    if (plansEntry) void servicesP.catch(() => null).then((sv) => plansSummary(sv)).then((items) => {
      if (!live(t)) return;
      if (items.length) plansNow.replaceChildren(...items.map((text) => h('span', { class: 'plans-now-item', text })));
      return paintAgency();
    }).catch(() => undefined);
    const offer = h('div', { class: 'offer-slot', hidden: true });
    const paintOffer = (sv: CompanyServices | null) => {
      if (!canOffer || offer.childElementCount || !(sites.some((x) => x.published) || (data.contacts?.length ?? 0) > 0 || (['call', 'chat', 'seo'] as const).some((k) => { const p = planOf(sv, k); return !!p?.plan && p.plan !== 'free'; }))) return;
      offer.replaceChildren(pushOfferCard(t)); offer.hidden = false;
    };
    if (canOffer) paintOffer(plansCache?.services ?? null);
    void Promise.all([servicesP.catch(() => null), offerP]).then(([sv]) => { if (live(t)) paintOffer(sv); });
    // 新しい版があるとき（app-update.ts）：名前のすぐ下に 1 枚だけ。「あとで」で、その版については、もう出さない
    const news = h('div', { class: 'offer-slot', hidden: true });
    void offerUpdate().then((u) => { if (u && live(t)) { news.replaceChildren(updateCard(u, news)); news.hidden = false; } }, () => undefined);
    page({ title: 'ホーム', tab: 'home', home: true, refresh: () => homeScreen({ quiet: true }), keep: quiet },
      h('div', { class: 'greet', 'data-testid': 'home' },
        h('span', { class: 'greet-date', text: todayLabel() }),
        greet),
      news,
      sites.length ? null : start,
      summary,
      plansEntry,
      offer,
      todo,
      sites.length ? start : null,
      sites.length ? h('section', { class: 'section', 'aria-label': 'あなたのサイト' },
        h('h2', { class: 'section-title', text: 'あなたのサイト' }),
        h('ul', { class: 'list', 'data-testid': 'home-sites' }, ...sites.map((x) => siteRow(x, true)))) : null,
    );
    if (ready) return;
    // larubot の分（電話・チャット・SEO・フォームの受付）が届いたら、まとめと「対応が必要」だけを差し替える（画面の位置は動かさない）
    const paintTodo = () => { const t2 = todoSection(data, t); todo.replaceWith(t2); todo = t2; };
    void laruP.then(([calls, chats, seo]) => {
      if (!live(t)) return;
      data = { ...data, calls, chats, seo };
      const s2 = summaryCard(data); summary.replaceWith(s2); summary = s2;
      paintTodo();
    }, () => undefined);
    void formsP.then((forms) => { if (live(t)) { data = { ...data, forms }; paintTodo(); } });
  } catch (e) { handleError(e, homeScreen, t, { title: 'ホーム', tab: 'home', home: true }); }
}

/** 「新しい版があります」（ホーム） */
function updateCard(u: Update, slot: HTMLElement): HTMLElement {
  return h('section', { class: 'card push-offer update-offer', 'aria-label': '新しい版', 'data-testid': 'update-offer' },
    h('h2', { class: 'card-title', text: '新しい版があります' }),
    h('p', { class: 'small', text: `${storeName(u)} で ${u.latest} に更新できます（いまは ${u.now}）。` }),
    h('div', { class: 'push-offer-actions' },
      h('button', { type: 'button', class: 'primary', 'data-testid': 'update-open', onClick: () => openExternal(u.url) }, '更新する'),
      h('button', { type: 'button', class: 'link muted', 'data-testid': 'update-later', onClick: () => { void updateLater(u); slot.replaceChildren(); slot.hidden = true; } }, 'あとで')));
}
/** 更新するまで使えない（サーバーが、この版を止めたときだけ）。閉じるボタンは無い。ストアで更新して開き直すと、出なくなる */
async function watchUpdate(): Promise<void> {
  const u = await readUpdate();
  if (u.state !== 'must' || document.querySelector('.must-update')) return;
  closeAllSheets();                        // 出ている小さな画面は閉じる
  const title = h('h1', { id: 'must-update-title', text: 'アプリを新しくしてください', tabindex: '-1' });
  const el = h('div', { class: 'must-update svc-hp', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'must-update-title', 'data-testid': 'must-update' },
    h('div', { class: 'must-update-in' }, title,
      h('p', { text: `お使いの版（${u.now}）では、正しく使えない所があります。${storeName(u)} で新しい版（${u.latest}）にしてから、もう一度開いてください。` }),
      h('button', { type: 'button', class: 'primary', 'data-testid': 'must-update-open', onClick: () => openExternal(u.url) }, `${storeName(u)} を開く`)));
  app.setAttribute('inert', ''); document.body.append(el); title.focus();
}

/** サイトのホームを、HP のタブで開く */
function openSiteHome(id: string) { hpSite = id; void go('hp'); }

/* ── はじめの案内 ──
  新しい会社が、次に何をすればよいかを出す（ホームページを作る・公開する、AI の電話受付を試す）。済んだものは出さない。
  「この案内を消す」で、その会社では出さない（この端末だけで覚える）
*/
const startKey = (cid: string) => `start-hidden:${cid}`;
let startHidden = false;
async function readStartHidden(): Promise<void> {
  const cid = usesLaru() ? laruAuth.companyNow() : null;
  startHidden = cid ? (await appStore.get(startKey(cid)).catch(() => null)) === '1' : false;
}
function startSection(sites: SiteRow[], services: CompanyServices | null, t: Ticket): HTMLElement | null {
  if (services?.sample_company) return null;
  const rows: HTMLElement[] = [];
  const row = (svc: ServiceId, id: string, title: string, sub: string, press: () => unknown) => h('li', {},
    h('button', { type: 'button', class: `item two svc-${svc}`, 'data-testid': `start-${id}`, onClick: () => void press() },
      serviceChip(svc), h('span', { class: 'item-main' }, h('span', { class: 'item-title', text: title }), h('span', { class: 'item-meta', text: sub })), icon('chevron', 18)));
  const waiting = sites.length === 1 && !sites[0].published ? sites[0] : null;
  const staff = !!services?.agency && !clientNow();   // クライアントの会社だけの担当者：サイトを作るのは、代理店の人
  if (!sites.length && !staff && !agencyHere()) rows.push(row('hp', 'site', 'ホームページを作る', '質問に答えると、下書きができます。作る・直す・プレビューは無料です。', () => go('hp')));
  if (waiting) rows.push(row('hp', 'publish', 'ホームページを公開する', `「${waiting.name}」は、まだ公開していません。残りの手順を見る`, () => openSiteHome(waiting.id)));
  // LARU CALL をご契約中で、まだ電話を受けられない：番号の用意代か、受付の用意へ（電話のタブを開かないと気づけないため。用意代を払えるのは管理者だけ）
  const call = services && !services.agency && inUse(services.call ?? null) ? services.call ?? null : null;
  if (call?.number_fee === 'due') {
    const perm = companiesKept?.list.find((c) => c.cid === laruAuth.companyNow())?.perm;
    if (!perm || perm === 'admin') rows.unshift(row('call', 'number-fee', '電話の番号を用意する', '番号の用意代（はじめの 1 回だけ）のお支払いのあと、数分で使えます。', () => plansScreen('call', itemStoreId(NUMBER_FEE), '', () => void homeScreen())));
  } else if (call && call.number_fee !== 'paid' && call.setup === 'none') rows.unshift(row('call', 'call-setup', '電話の受け付けをはじめる', '番号・受付の内容・つなぎ先を、順に決めます。', () => go('call')));
  if (services && !services.agency && !inUse(planOf(services, 'call'))) rows.push(row('call', 'call', 'AI の電話受付を試す', 'その場で AI と話して、受け付けの様子を確かめられます。', tryCall));
  if (!rows.length) return null;
  return h('section', { class: 'section', 'aria-label': 'はじめに', 'data-testid': 'home-start' },
    h('div', { class: 'section-head' }, h('h2', { class: 'section-title', text: 'はじめに' }),
      h('button', { type: 'button', class: 'link muted small', 'data-testid': 'start-hide', onClick: () => {
        startHidden = true;
        const cid = laruAuth.companyNow(); if (cid) void appStore.set(startKey(cid), '1').catch(() => undefined);
        if (live(t)) document.querySelector<HTMLElement>('.start-slot')?.replaceChildren();
      } }, 'この案内を消す')),
    h('ul', { class: 'items' }, ...rows));
}
/** AI の電話受付のお試し（ブラウザで AI と話す。larubot.tokyo の画面） */
async function tryCall() { if (await ensureAi()) void openPage(inApp('/in-app/call/try')); }

/** 対応が必要なもの：HP の未読の受付・電話の未対応の受付・担当者待ちのチャット・フォームの受付を、新しい順に。back：先の画面で何かを変えて戻ったとき */
function todoItems(d: HomeData, t: Ticket, back: () => void): { items: HTMLElement[]; total: number } {
  const time = (v: string | null | undefined) => { const n = v ? Date.parse(v) : NaN; return Number.isNaN(n) ? 0 : n; };
  const unread = (d.contacts ?? []).filter((x) => x.read === false);
  // 完了と「対応不要」（AI が通話の中で答え終えた電話など）は、larubot が handled で返す（38 回目の 2-2）
  const calls = d.calls?.state === 'ok' ? d.calls.list.items.filter((x) => !x.handled) : [];
  const chats = d.chats?.state === 'ok' ? d.chats.list.items.filter((x) => x.open) : [];
  const forms = d.forms?.kind === 'list' ? d.forms.list.items.filter((x) => x.handled === false) : [];
  const fresh = d.forms?.kind === 'book' && d.forms.fresh.size ? d.forms : null;   // 時刻は届かないので、まとめて 1 行を、いちばん上に
  const todos: Array<{ at: number; el: () => HTMLElement }> = [
    ...(fresh ? [{ at: Infinity, el: () => formsNewItem(fresh, t, back) }] : []),
    ...unread.map((c) => ({ at: time(c.created_at), el: () => contactItem(c, back) })),
    ...calls.map((r) => ({ at: time(r.at), el: () => receptionItem(r, t, back) })),
    ...chats.map((c) => ({ at: time(c.at), el: () => conversationItem(c, t, back) })),
    ...forms.map((x) => ({ at: time(x.at), el: () => formItem(x, t, back) })),
  ].sort((a, b) => b.at - a.at);
  // 数は、larubot が数えた数（counts.open）があればそれを使う（一覧に載っていない古い分も含む）
  const total = unread.length
    + (d.calls?.state === 'ok' ? Math.max(calls.length, d.calls.list.counts.open ?? 0) : 0)
    + (d.chats?.state === 'ok' ? Math.max(chats.length, d.chats.list.counts.open ?? 0) : 0)
    + (fresh ? 1 : d.forms?.kind === 'list' ? formsWaiting(d.forms) : 0);
  return { items: todos.map((x) => x.el()), total };
}
const CONTACTS_FAILED = 'HP の受付を読み込めませんでした。HP のタブで確認できます。';
function todoSection(d: HomeData, t: Ticket): HTMLElement {
  const SHOW = 5;
  const { items, total } = todoItems(d, t, () => void homeScreen());
  const rest = total - Math.min(SHOW, items.length);
  const loading = usesLaru() && (d.calls === null || d.chats === null || d.forms === undefined);
  return h('section', { class: 'section', 'aria-label': '対応が必要', 'data-testid': 'home-todo-section' },
    h('div', { class: 'section-head' },
      h('h2', { class: 'section-title', text: '対応が必要' }),
      rest > 0 ? h('button', { type: 'button', class: 'link small', 'data-testid': 'home-todo-rest', onClick: () => enter(t, (back) => todoScreen(back), () => homeScreen()) }, `ほか ${rest} 件を見る`) : null),
    d.contacts === null ? note(CONTACTS_FAILED, 'warn') : null,
    items.length
      ? h('ul', { class: 'items', 'data-testid': 'home-todo' }, ...items.slice(0, SHOW).map((el) => h('li', {}, el)))
      : d.contacts === null ? null : h('p', { class: 'empty-line', 'data-testid': 'home-todo-empty', text: loading ? '確かめています…' : '対応が必要なものはありません。' }));
}
/** 対応が必要なものを、全部見る（ホームの「ほか N 件を見る」）。電話・チャット・フォームは、未対応のものだけを読み直す */
async function todoScreen(back: Back, o: { quiet?: boolean; changed?: boolean } = {}): Promise<void> {
  const t = begin(o.quiet);
  site = null;
  const again = (changed: boolean) => todoScreen(back, { quiet: true, changed: changed || o.changed === true });
  const frame = (...body: Body) => page({ title: '対応が必要', tab: 'home', back: () => back(o.changed === true), refresh: () => again(false), keep: o.quiet }, ...body);
  if (!o.quiet) frame(note(LOADING));
  const sv = await companyServices();
  const [contactsRes, calls, chats, forms] = await Promise.all([
    (api('/api/contacts') as Promise<{ contacts: Contact[] }>).catch(() => null),
    // 電話：未対応と、だれかが対応中のもの（まだ終わっていない）。ホームの数え方と同じ
    homeService('call', sv, async (cid) => {
      const [open, taken] = await Promise.all([laruData.receptions(cid, { state: 'open' }), laruData.receptions(cid, { state: 'taken' })]);
      return open.ok && taken.ok ? { ok: true, value: { ...open.value, items: [...open.value.items, ...taken.value.items.filter((x) => !open.value.items.some((y) => y.id === x.id))] } } : open;
    }),
    homeService('chat', sv, (cid) => laruData.conversations(cid, { state: 'open' })),
    homeForms(sv, 'open').catch(() => null),
  ]);
  if (!live(t)) return;
  if (!contactsRes && calls.state === 'unknown' && chats.state === 'unknown' && stay(t)) return;   // 読み直せなかった：出ている一覧を残す
  take(t);
  const d: HomeData = { contacts: contactsRes ? contactsRes.contacts ?? [] : null, calls, chats, seo: null, forms };
  const { items } = todoItems(d, t, () => void again(true));
  // 1 回で読みきれない分：それぞれの一覧へ（未対応でしぼって開く）
  const more = [
    calls.state === 'ok' && calls.list.next ? firstRow('todo-more-call', '電話の未対応を、すべて見る', `全部で ${shown(calls.list.counts.open)} 件`, () => callScreen({ state: 'open' })) : null,
    chats.state === 'ok' && chats.list.next ? firstRow('todo-more-chat', '担当者待ちの会話を、すべて見る', `全部で ${shown(chats.list.counts.open)} 件`, () => chatScreen({ state: 'open' })) : null,
    forms?.kind === 'list' && forms.list.next ? firstRow('todo-more-forms', 'フォームの受付を、すべて見る', `未対応 ${shown(forms.list.counts.open)} 件`, () => enter(t, (b) => formReceiptsScreen(b, { state: 'open' }), () => again(true))) : null,
  ].filter((x): x is HTMLElement => !!x);
  frame(
    d.contacts === null ? note(CONTACTS_FAILED, 'warn') : null,
    [calls, chats].some((x) => x.state === 'unknown') ? note('電話かチャットの分を、読み込めませんでした。それぞれのタブで確認できます。', 'warn') : null,
    items.length ? h('ul', { class: 'items', 'data-testid': 'todo-all' }, ...items.map((el) => h('li', {}, el)))
      : h('p', { class: 'empty-line', 'data-testid': 'todo-empty', text: '対応が必要なものはありません。' }),
    more.length ? h('ul', { class: 'items' }, ...more.map((el) => h('li', {}, el))) : null);
}

/* ── さがす（ホームの右上の虫めがね）：電話・チャット・HP・SEO・アカウントの全部の画面から、ふだんの言葉で見つける。2026-12-23 ──
  ・画面が 100 近くあり、「どこにあるか分からない」が起きる（オーナーの試用：サイトの削除・フォームの受付）。入れた言葉で、行き先をじかに出す
  ・何も入れていないときは、サービスごとにたたんだ全部の一覧（どこに何があるかの目次）
  ・larubot のメニュー（app/menu）と、HP のサイトのホームのメニュー（hp.home）から作る。さがす言葉は、外へ送らない
*/
/** only：さがしたときだけ出す（larubot のメニューに並べていない画面） */
type Place = Findable & { svc: TabId; group: string | null; locked?: boolean; only?: boolean; open: () => void };
const PLACE_NAMES: Record<TabId, string> = { call: '電話', chat: 'チャット', hp: 'HP', seo: 'SEO', home: '会社とアカウント' };
/** アカウントの画面を開いて、その見出しの所まで送る */
async function accountAt(heading: string) {
  await accountScreen();
  const el = Array.from(document.querySelectorAll<HTMLElement>('main h2')).find((x) => x.textContent === heading);
  if (el) placeAt(window.scrollY + el.getBoundingClientRect().top - headerBottom() - 12);
}
async function findScreen(q = ''): Promise<void> {
  const t = begin();
  site = null;
  let places: Place[] | null = null;
  const input = h('input', { type: 'search', class: 'input menu-search', placeholder: '例：営業時間・削除・料金', 'aria-label': 'さがす', enterkeyhint: 'search', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', maxlength: '40', 'data-testid': 'find-input', value: q });
  const out = h('div', { class: 'menu-found', role: 'status', 'data-testid': 'find-found' }, note(LOADING));
  const again = () => findScreen(input.value);
  const row = (x: Place, chip: boolean) => h('li', {}, h('button', { type: 'button', class: `row menu-row${x.locked ? ' locked' : ''}`, 'data-testid': 'find-row', 'data-screen': x.screen, onClick: x.open },
    chip ? (x.svc === 'home' ? h('span', { class: 'chip-icon', 'aria-hidden': 'true' }, icon('user', 20)) : serviceChip(x.svc)) : null,
    h('span', { class: 'row-main' }, h('span', { class: 'name', text: x.title }), h('span', { class: 'meta', text: [chip ? PLACE_NAMES[x.svc] : null, x.sub].filter(Boolean).join('・') })),
    x.locked ? h('span', { class: 'pill-quiet', text: 'プラン' }) : null, icon('chevron', 18)));
  const paint = () => {
    if (!places) return;
    const words = input.value.trim();
    if (!words) {
      return out.replaceChildren(...(['call', 'chat', 'hp', 'seo', 'home'] as TabId[]).flatMap((svc) => {
        const list = places!.filter((x) => x.svc === svc && !x.only);
        return list.length ? [h('details', { class: 'card fold find-shelf', 'data-testid': `find-${svc}` },
          h('summary', {}, h('span', { class: 'find-head' }, svc === 'home' ? h('span', { class: 'chip-icon', 'aria-hidden': 'true' }, icon('user', 20)) : serviceChip(svc), h('span', { text: PLACE_NAMES[svc] }), h('span', { class: 'section-sub', text: `${list.length}` }))),
          h('ul', { class: 'list flat' }, ...list.map((x) => row(x, false))))] : [];
      }));
    }
    const found = findPlaces(places, words);
    out.replaceChildren(found.length ? h('ul', { class: 'list' }, ...found.slice(0, 40).map((x) => row(x, true)))
      : h('p', { class: 'empty-line', 'data-testid': 'find-none', text: '見つかりませんでした。ほかの言葉でお試しください。' }),
      ...(found.length ? [] : [h('button', { type: 'button', class: 'secondary', 'data-testid': 'find-support', onClick: () => enter(t, (b) => supportScreen({}, b), again) }, 'お問い合わせ・報告')]));
  };
  input.addEventListener('input', paint);
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  page({ title: 'さがす', tab: 'home', back: () => void homeScreen(), refresh: again }, input, out);
  if (!q) input.focus({ preventScroll: true });
  const [menu, hp] = await Promise.all([companyMenu(), hpMenuHome().catch(() => null)]);
  if (!live(t)) return;
  const into = (open: (back: Back) => unknown) => () => enter(t, open, again);
  const app = (svc: TabId, screen: string, title: string, sub: string, words: string | undefined, open: () => void): Place => ({ svc, screen, title, sub, words, group: null, open });
  const placeOf = (svc: MenuSvc, it: MenuItem, group: string | null, only = false): Place => ({
    svc: svc === 'account' ? 'home' : svc, screen: it.screen, title: it.title, sub: it.sub, words: it.words, group, locked: !!it.locked, only, open: () => openMenuItem(t, svc, it, again) });
  const laru = (['call', 'chat', 'seo', 'account'] as MenuSvc[]).flatMap((svc) => [
    ...menuGroups(menu, svc).flatMap((g) => g.items.map((it) => placeOf(svc, it, g.title))),
    ...(menu?.search ?? []).filter((x) => x.service === MENU_SERVICE[svc]).map((x) => placeOf(svc, x.item, null, true))]);
  const home = hp?.ok ? hp.value : null;
  const hpId = home?.blocks.flatMap((b) => (isMenuList(b) ? b.items : [])).map((r) => (r.open?.kind === 'screen' ? r.open.params.site : undefined)).find(Boolean) ?? null;
  const hpRows = (home?.blocks ?? []).filter(isMenuList).flatMap((b) => b.items.map((r): Place => ({
    svc: 'hp', screen: r.open?.kind === 'screen' ? r.open.screen : `hp.${r.id}`, title: r.title, sub: r.sub, group: b.title, locked: r.open?.kind === 'plans', open: () => { if (r.open) openRef(t, 'hp', r.open, again); } })));
  const plans = (k: ServiceKey) => into((back) => plansScreen(k, null, '', () => back()));
  places = [
    app('call', 'app.call', '電話の受付', '届いた電話の一覧・折り返し・対応済みにする', '着信 履歴 用件 電話', () => void go('call')),
    app('chat', 'app.chat', 'チャットの会話', 'お客さまとの会話・返信', '返事 履歴 担当者 メッセージ', () => void go('chat')),
    ...(hasForms(menu) ? [app('chat', 'app.forms', 'フォームの受付', 'Web フォームに届いた問い合わせ', 'お問い合わせ 受付 届いた 返信', into((back) => formReceiptsScreen(back)))] : []),
    ...(hpId ? [
      app('hp', 'app.editor', 'サイトを編集する', '文章と写真を直す', '直す 変える 書き換え 写真 画像 文字 ホームページ 電話番号 住所', into((back) => { hpSite = hpId; return openSite(hpId, { back: () => back(true) }); })),
      app('hp', 'hp.edit', 'ページとデザイン', 'ページと節の追加・並べ替え・色と文字', undefined, into((back) => laruScreen('hp', 'hp.edit', { site: hpId }, back))),
      app('hp', 'app.preview', 'プレビュー', '公開する前の見た目を確かめる', '確認 見る 表示', () => void previewSaved(hpId)),
    ] : []),
    app('hp', 'app.sites', 'サイトのホーム', 'サイトの状態・公開までの手順・ほかのサイトへの切り替え', '新しいサイト 作る 切り替え ホームページ', () => void go('hp')),
    app('seo', 'app.seo', '記事の一覧', '下書き・公開した記事', '記事 ブログ 公開', () => void go('seo')),
    app('home', 'app.todo', '対応が必要なもの', '電話・チャット・フォーム・HP の、まだ対応していないもの', '未対応 未読 やること 受付', into((back) => todoScreen(back))),
    ...(['call', 'bot', 'hp', 'seo'] as ServiceKey[]).map((k) => app('home', `app.plans.${k}`, `${SERVICE_INFO[k].product} のプランとお支払い`, '料金・申し込み・変更・解約・購入の復元',
      `値段 月額 課金 サブスク カード 契約 やめる アップグレード 請求書 領収書${k === 'call' ? ' 営業電話 発信 オプション' : ''}`, plans(k))),
    ...laru, ...hpRows,
    app('home', 'app.account', 'アカウントと契約', 'ログイン中のメールアドレス・会社の切り替え・契約の一覧', '設定 会社名 プロフィール', () => void leaveTo(() => accountScreen())),
    app('home', 'app.password', 'パスワードを変える', 'メールに届く数字で、新しく決める', '忘れた ログイン セキュリティ', () => void changePassword()),
    ...(keepNow()?.account ? [app('home', 'app.keep', `${thisDevice()}に保存したログイン`, `${keepName(keepNow()!.kind)}などでのログインの情報を消す`, 'face id 顔 指紋 生体認証 画面ロック 自動ログイン パスワード', () => void leaveTo(() => accountAt(`${thisDevice()}に保存したログイン`)))] : []),
    app('home', 'app.push', '通知', 'この端末で受け取る知らせを選ぶ', 'お知らせ プッシュ 音 届かない 知らせ', () => void leaveTo(() => accountAt('通知'))),
    app('home', 'app.theme', '画面の色', 'ホワイト・ダーク・端末に合わせる', '表示 暗い 黒 白 テーマ ダークモード 夜', () => void leaveTo(() => accountAt('表示'))),
    app('home', 'app.text', '文字の大きさ', `${deviceWord()}の設定に合わせて変わる`, '小さい 大きい 読みにくい 見えない フォント', () => {
      const s = openSheet({ title: '文字の大きさ', text: isAndroid()
        ? '端末の「設定」→「ディスプレイ」→「フォントサイズ」（機種によって、名前が少し違います）で大きくすると、このアプリの文字も大きくなります。'
        : '端末の「設定」→「画面表示と明るさ」→「テキストサイズを変更」で大きくすると、このアプリの文字も大きくなります。', testid: 'text-sheet' },
        h('div', { class: 'sheet-actions' }, h('button', { type: 'button', class: 'primary', onClick: () => s.close() }, 'とじる')));
    }),
    app('home', 'app.ai', 'AI に送る内容', '外部の AI の会社へ送ってよいか', '同意 プライバシー 個人情報', () => void leaveTo(() => aiSettingScreen())),
    app('home', 'app.support', 'お問い合わせ・報告', '使い方・困ったこと・AI の内容の報告', 'ヘルプ サポート 質問 不具合 連絡', into((back) => supportScreen({}, back))),
    app('home', 'app.legal', '利用規約・プライバシーポリシー', '4 つのサービスとアプリ', '規約 個人情報 特商法', () => void leaveTo(() => accountAt('規約とプライバシー'))),
    app('home', 'app.logout', 'ログアウト', 'この端末だけ', '', () => void leaveTo(() => accountAt('ログアウト'))),
    app('home', 'app.delete', 'アカウントの削除', 'LARU アカウントを消す', '退会 やめる 消す 消したい', () => void leaveTo(() => accountAt('アカウントの削除'))),
  ];
  paint();
}

/** HP のメニューのある画面（サイトのホーム）。最初が一覧の会社では、いま選んでいるサイトか、一覧のいちばん上のサイトのもの */
async function hpMenuHome(): Promise<DataResult<Screen>> {
  const r = await hpScreens.screen(HP_SCOPE, 'hp.home', hpSite ? { site: hpSite } : {});
  if (!r.ok || r.value.screen !== 'hp.sites') return r;
  const first = r.value.blocks.flatMap((b) => (b.type === 'list' ? b.items : [])).map((x) => (x.open?.kind === 'screen' && x.open.screen === 'hp.home' ? x.open.params.site : undefined)).find(Boolean);
  return first ? hpScreens.screen(HP_SCOPE, 'hp.home', { site: first }) : r;
}

/** 時刻の位置（8 時〜20 時を 0〜100）。範囲の外は端に寄せる */
function dayPos(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const hours = d.getHours() + d.getMinutes() / 60;
  return Math.max(0, Math.min(100, ((hours - 8) / 12) * 100));
}

function summaryCard(d: HomeData): HTMLElement {
  const track = (svc: ServiceId, times: Array<string | null | undefined> | null, hint = '') => {
    const tr = h('div', { class: `track svc-${svc}` });
    if (times === null) { tr.classList.add('pending'); if (hint) tr.append(h('span', { class: 'track-note', text: hint })); return tr; }
    for (const iso of times) {
      const pos = dayPos(iso);
      if (pos === null) continue;
      const dot = h('span', { class: 'dot' });
      dot.style.left = `calc(${pos}% - ${(pos / 100) * 8}px)`;   // 端の点が枠からはみ出さないように
      tr.append(dot);
    }
    return tr;
  };
  const tile = (id: ServiceId, num: string, sub: string, ready: boolean) =>
    h('button', { type: 'button', class: `tile svc-${id}${ready ? '' : ' pending'}`, 'data-testid': `tile-${id}`, onClick: () => void go(id) },
      h('span', { class: 'tile-label', text: SERVICES[id].label }),
      h('span', { class: 'tile-num', text: num }),
      h('span', { class: 'tile-sub', text: sub }));
  /** larubot のサービスの枠：読み込み中・中身あり・ご契約前・読めなかった（タブで確かめる） */
  const svcTile = <T>(id: ServiceId, s: HomeSvc<T> | null, num: (l: Listing<T>) => string, sub: (l: Listing<T>) => string) =>
    s === null ? tile(id, '…', '読み込み中', false)
      : s.state === 'ok' ? tile(id, num(s.list), sub(s.list), true)
        : tile(id, '—', hint(s) || '開く', false);
  const hint = (s: HomeSvc<unknown> | null) => (s?.state === 'none' ? (s.client ? '対象外' : 'ご契約前') : '');
  const today = (d.contacts ?? []).filter((c) => sameDay(c.created_at));
  const unread = (d.contacts ?? []).filter((c) => c.read === false).length;
  const callToday = d.calls?.state === 'ok' ? d.calls.list.items.filter((x) => sameDay(x.at)) : null;
  const chatToday = d.chats?.state === 'ok' ? d.chats.list.items.filter((x) => sameDay(x.at)) : null;
  const anySample = [d.calls, d.chats, d.seo].some((x) => x?.state === 'ok' && x.list.sample);
  return h('section', { class: 'card summary', 'aria-label': '今日のまとめ', 'data-testid': 'home-summary' },
    h('div', { class: 'card-head' },
      h('div', { class: 'card-title-row' }, h('h2', { class: 'card-title', text: '今日のまとめ' }), anySample ? sampleTag() : null),
      h('span', { class: 'updated' }, h('span', { class: 'live-dot', 'aria-hidden': 'true' }), `${hm(new Date().toISOString())} 更新`)),
    h('div', { class: 'timeline', 'aria-hidden': 'true' },
      h('span', { class: 'tl-label', text: '電話' }), track('call', callToday ? callToday.map((x) => x.at) : null, hint(d.calls)),
      h('span', { class: 'tl-label', text: 'チャット' }), track('chat', chatToday ? chatToday.map((x) => x.at) : null, hint(d.chats)),
      h('span', { class: 'tl-label', text: 'HP' }), track('hp', d.contacts ? today.map((c) => c.created_at) : null)),
    h('div', { class: 'tl-axis', 'aria-hidden': 'true' }, h('span', { text: '8:00' }), h('span', { text: '12:00' }), h('span', { text: '16:00' }), h('span', { text: '20:00' })),
    h('div', { class: 'tiles' },
      svcTile('call', d.calls, (l) => String(l.counts.today ?? l.items.filter((x) => sameDay(x.at)).length), (l) => `未対応 ${l.counts.open ?? l.items.filter((x) => !x.handled).length}`),
      svcTile('chat', d.chats, (l) => String(l.counts.today ?? l.items.filter((x) => sameDay(x.at)).length), (l) => `未対応 ${l.counts.open ?? l.items.filter((x) => x.open).length}`),
      d.contacts ? tile('hp', String(today.length), `未読 ${unread}`, true) : tile('hp', '—', '読めません', false),
      svcTile('seo', d.seo, (l) => shown(l.counts.published), () => '公開済み')));
}

/** home：ホームからは、そのサイトのホーム（状態・公開までの手順・メニュー）へ。HP のタブの控えの一覧からは、編集へ */
function siteRow(s: SiteRow, home = false): HTMLElement {
  return h('li', {}, h('button', { type: 'button', class: 'row', onClick: () => (home && usesLaru() ? openSiteHome(s.id) : openSite(s.id)), 'data-site': s.id },
    h('span', { class: 'row-main' }, h('span', { class: 'name', text: s.name }), h('span', { class: 'meta', text: s.published ? '公開中' : '未公開' })),
    icon('chevron', 18)));
}

/** 受付の日時（今日・昨日・月/日） */
function when(iso: string | null | undefined): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const y = new Date(); y.setDate(y.getDate() - 1);
  const day = sameDay(iso) ? '今日' : sameDay(iso, y) ? '昨日' : `${d.getMonth() + 1}/${d.getDate()}`;
  return `${day} ${hm(iso)}`;
}
/** 受付の見出し：本文の 1 行目（長ければ切る）。本文が無ければ「お問い合わせ」 */
function contactTitle(c: Contact): string {
  const first = String(c.message ?? '').split(/\r?\n/).map((l) => l.trim()).find(Boolean) ?? '';
  return first ? (first.length > 32 ? `${first.slice(0, 32)}…` : first) : 'お問い合わせ';
}
function contactItem(c: Contact, back: () => void): HTMLElement {
  return h('button', { type: 'button', class: `item svc-hp${c.read === false ? ' unread' : ''}`, onClick: () => void leaveTo(() => laruScreen('hp', 'hp.contact', { site: c.site_id, id: c.id }, () => back())) },
    serviceChip('hp'),
    h('span', { class: 'item-main' },
      h('span', { class: 'item-title', text: contactTitle(c) }),
      h('span', { class: 'item-meta', text: `${c.name ? `${c.name} 様` : 'お名前なし'}・${when(c.created_at)}` })),
    c.read === false ? h('span', { class: 'pill-solid', text: '未読' }) : icon('chevron', 18));
}

/* ── ホーム（ログインせずに見る）：API は呼ばない。各サービスの紹介へ ── */
function guestHome() {
  begin();
  site = null; guest = true;
  page({ title: 'ホーム', tab: 'home', home: true },
    h('div', { class: 'greet', 'data-testid': 'home-guest' },
      h('span', { class: 'greet-date', text: todayLabel() }),
      h('h1', { class: 'greet-name', text: 'ようこそ', tabindex: '-1' })),
    h('p', { class: 'lead', text: 'LARU は、LaruVisona のサービスをまとめて使うアプリです。ご契約中の方は、ログインするとここにまとめて表示されます。' }),
    h('ul', { class: 'items' }, ...(['call', 'chat', 'hp', 'seo'] as ServiceId[]).map((id) => h('li', {},
      h('button', { type: 'button', class: `item svc-${id}`, onClick: () => void go(id) },
        serviceChip(id),
        h('span', { class: 'item-main' },
          h('span', { class: 'item-title', text: SERVICES[id].product }),
          h('span', { class: 'item-meta', text: SERVICES[id].tagline.join('') })),
        icon('chevron', 18))))),
    h('button', { type: 'button', class: 'primary brand', 'data-testid': 'guest-login-cta', onClick: () => loginScreen() }, 'ログインする'));
}

/* ── 紹介と見本：ログイン前の各タブ（と、LARU アカウントでない古いログインの電話・チャット・SEO） ──
  料金・申し込みの導線は置かない。LARU アカウントでログイン中の電話・チャット・SEO は、この下の「larubot.tokyo から読む中身」。
*/
const TAB_SERVICE: Record<ServiceId, ServiceKey> = { call: 'call', chat: 'bot', hp: 'hp', seo: 'seo' };
async function introScreen(id: ServiceId) {
  const t = begin();
  site = null;
  const sv = SERVICES[id];
  const render = (extra: Node | null) => page({ title: sv.product, eyebrow: sv.label, tab: id, pill: account ? null : tag('ご紹介', 'muted') },
    ...introBody(id),
    account
      ? h('div', { class: 'note info', 'data-testid': 'intro-status' },
        `${sv.product} の設定と毎日の確認は、larubot.tokyo の管理画面で行えます（同じ LARU アカウントでログインできます）。ご契約とプランの変更は、このアプリの「プランとお支払い」からもできます。`,
        usesLaru() ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'intro-plans', onClick: () => void plansScreen(TAB_SERVICE[id], null, '', () => void go(id)) }, `${sv.product} のプランを見る`) : null)
      : h('div', { class: 'note info', 'data-testid': 'intro-status' },
        `ログインすると、ご契約中の ${sv.product} の情報がここに表示されます。`,
        h('button', { type: 'button', class: 'secondary', onClick: () => loginScreen() }, 'ログインする')),
    extra);
  render(null);
  // LARU HP のプランに LARUbot・LARU SEO が含まれる人には、そのことだけ出す（権利の判定はサーバー。ここは表示だけ）
  if (!account || (id !== 'chat' && id !== 'seo')) return;
  try {
    const mine = await readHpPlan();
    if (!live(t)) return;
    const product = hpProduct(mine.plan);
    const ent = laruEntitlement(mine.plan, mine.status);
    const included = id === 'chat' ? (ent.bot ? product?.bot : null) : (ent.seo ? 'LARU SEO' : null);
    if (included && live(t)) render(note(`LARU HP のプラン（${product?.name}）に ${included} が含まれています。`, 'info', 'intro-included'));
  } catch { /* 契約を読めなくても、紹介はそのまま */ }
}

/* ── 電話・チャット・SEO（ログイン中・LARU アカウント）：larubot.tokyo から読む中身。2026-12-17 ──
  ・一覧と中身は、アプリが larubot から直接読む（src/laru-data.ts。HP のサーバーは通さない・端末に残さない）。
  ・先に会社のプラン（plans）を見て、使っているサービスの口だけを呼ぶ。ご契約前・見られない人・読めないときは、わけを出す。
  ・設定は larubot の /in-app/ の画面（料金・外への導線が無い画面）を、アプリの中のブラウザで開く。この画面に料金は出さない。
  ・返信（チャット）・公開（SEO）は、larubot が「できる」と答えた会話・記事にだけ出す（can_reply・can_publish）。
*/
const laruData = createLaruData((method, path, json) => laruAuth.request(method, path, json));
const laruScreens = createLaruScreens((method, path, json) => laruAuth.request(method, path, json));
/*
  HP の画面（サイトのホーム・問い合わせ・公開・設定など）は、HP のサーバーが「画面の記述」で出す（/api/app/…。2026-12-17）。
  呼び方は、今までの HP の API と同じ（api()：ログイン中のトークン・書き込みのときの会社）。答えを、larubot の口と同じ形（状態と中身）にして渡す
*/
const HP_SCOPE: Scope = hpScope(/^http:\/\//.test(CONFIG.apiBase));
const hpRequest: ScreenRequest = async (method, path, json) => {
  try {
    const data = await api(path, { method, ...(json !== undefined ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(json) } : {}) });
    return { status: 200, data };
  } catch (e) {
    if (e instanceof ApiError && e.status === 401) throw new LaruAuthError('login_required');
    if (e instanceof ApiError && e.status > 0) return { status: e.status, data: e.body };
    throw e;
  }
};
const hpScreens = createLaruScreens(hpRequest);
/** いま見ているサイト（HP のタブを開き直しても、同じサイトを出す。ログアウトで忘れる） */
let hpSite: string | null = null;
/** この会社の HP のタブは、サイトの一覧が最初（エージェンシー・サイトが 2 つ以上。サーバーの答えの形で決まる） */
let hpListed = false;
type LaruSvc = Exclude<ServiceId, 'hp'>;
type ListState = 'all' | 'open';
type ArticleFilter = 'all' | ArticleStatus;
type Body = Array<Node | null | false>;
const planOf = (services: CompanyServices | null, svc: LaruSvc): ServicePlan | null => services?.[TAB_SERVICE[svc] as 'call' | 'bot' | 'seo'] ?? null;
/** クライアントの会社（契約は代理店の会社のもの） */
const CLIENT_PLAN = '代理店のご契約で使えます';
const CLIENT_CALL = 'AI の電話受付（LARU CALL）は、いまは代理店の会社だけで使えます。';
const CLIENT_LIMIT = '今月の AI の返事は、上限に達しました（来月1日にもどります）。それまでのお問い合わせは「担当者待ち」に入るので、ここから返信してください。';
/** その会社が、そのサービスを使っているか（プランか、付いている元のどちらかがある） */
const inUse = (sp: ServicePlan | null) => !!sp && !!(sp.plan || sp.source);

let plansCache: { cid: string; at: number; services: CompanyServices } | null = null;
/** この会社のサービスごとのプラン（larubot）。5 分は覚えておく。読めなければ null（分からないものとして扱う） */
async function companyServices(): Promise<CompanyServices | null> {
  const cid = usesLaru() ? laruAuth.companyNow() : null;
  if (!cid) return null;
  try {
    const kept = plansCache && plansCache.cid === cid && Date.now() - plansCache.at < 5 * 60_000 ? plansCache.services : null;
    const services = kept ?? await laruAuth.companyPlans(cid);
    if (!kept) plansCache = { cid, at: Date.now(), services };
    // LARU HP のプラン・セットに入っているもの：その名前を、タブの上に出す（読めなくても、画面はそのまま出す）。クライアントの会社は、代理店のご契約（名前は出さない）
    if (!hpPlan && !services.agency && [services.call, services.bot, services.seo].some((x) => x?.source === 'laru_hp')) await readHpPlan().catch(() => null);
    return services;
  } catch { return null; }
}
/** いまの会社の LARU HP の契約（プランの名前と状態）。会社を替えたら読み直す（forgetPlans） */
async function readHpPlan(): Promise<NonNullable<typeof hpPlan>> {
  if (hpPlan) return hpPlan;
  const cid = usesLaru() ? laruAuth.companyNow() : null;
  const st = await api('/api/account/status') as Record<string, unknown>;
  const read = { plan: (st.plan as string | null) ?? null, status: (st.subscription_status as string | null) ?? null, label: planLabel(st) };
  if ((usesLaru() ? laruAuth.companyNow() : null) === cid) hpPlan = read;   // 読んでいるあいだに会社が替わっていたら、覚えない
  return read;
}
/** いまの会社の名前（ホームのいちばん上）。会社ごとに覚えておく（アプリを閉じるまで） */
const companyNames = new Map<string, string>();
const companyName = () => companyNames.get(usesLaru() ? laruAuth.companyNow() ?? '' : '') ?? '';
async function readCompanyName(): Promise<string> {
  if (!usesLaru()) return '';
  await knowCompanies(true);
  return companyName();
}

/* ── エージェンシーの「クライアントの会社」（larubot の「Web の返事 10」の 2 章・2026-12-27） ──
  ・会社ごとに、チャット・会話・記事・サイト・担当者が分かれている。代理店の会社の人は、どのクライアントの会社にも同じ役割で入れる
  ・アプリは、いつも 1 つの会社を開く（電話・チャット・HP・SEO の全部が、その会社のもの）。クライアントの会社を開いているあいだは、
    下のタブのある画面のいちばん上に、会社の名前と「代理店に戻る」を出す（取り違えないように）
  ・契約は代理店の会社のもの。クライアントの会社では、買う・変えるの案内を出さない */
let companiesKept: { who: string; list: LaruCompany[] } | null = null;
let companiesReading: Promise<LaruCompany[]> | null = null;
/** いま開いているのが、代理店の会社か（エージェンシーのプランか、クライアントの会社がある）。手元の控えで分かる分だけ */
const agencyHere = () => usesLaru() && (hpPlan?.plan === 'agency' || !!companiesKept?.list.some((c) => !!c.parent && c.parent === laruAuth.companyNow()));
function keepCompanies(list: LaruCompany[]) {
  companiesKept = { who: account?.id ?? '', list };
  for (const c of list) if (c.name.trim()) companyNames.set(c.cid, c.name.trim());
}
/** 入っている会社の一覧（覚えていれば、それ）。読めなければ、いまのまま */
function knowCompanies(force = false): Promise<LaruCompany[]> {
  if (!usesLaru() || !account) return Promise.resolve([]);
  if (!force && companiesKept?.who === account.id) return Promise.resolve(companiesKept.list);
  companiesReading ??= laruAuth.companies().then((list) => { keepCompanies(list); return list; }, () => companiesKept?.list ?? []).finally(() => { companiesReading = null; });
  return companiesReading;
}
/** 代理店の会社の人が、いま開いているクライアントの会社。ふつうの会社・その会社だけの担当者（親の会社に入っていない人）は null */
function clientNow(): LaruCompany | null {
  const cid = usesLaru() ? laruAuth.companyNow() : null;
  const c = cid && companiesKept && companiesKept.who === account?.id ? companiesKept.list.find((x) => x.cid === cid) : null;
  return c?.parent ? c : null;
}
function clientStrip(): HTMLElement | null {
  const c = clientNow();
  return c ? h('div', { class: 'client-strip', 'data-testid': 'client-strip' },
    h('p', {}, h('b', { text: c.name || 'クライアントの会社' }), 'を開いています'),
    h('button', { type: 'button', 'data-testid': 'client-back', onClick: () => void backToAgency() }, '代理店に戻る')) : null;
}
/** 会社の一覧が、画面より後に届いたとき：いまの画面のいちばん上に足す */
function paintClientStrip() {
  const main = document.querySelector('main');
  if (!main || !currentTab || backAction || main.querySelector('[data-testid="client-strip"]')) return;
  const el = clientStrip();
  if (el) main.prepend(el);
}
/** 代理店の会社へ戻って、預かっているサイトの一覧を開く */
async function backToAgency() {
  const c = clientNow();
  if (!c?.parent || !(await confirmLeave('company')) || !(await openNoticeCompany(c.parent, '代理店の会社を開けませんでした。電波の良い所で、もう一度お試しください。'))) return;
  hpSite = null;
  return void sitesScreen();   // 代理店の会社の HP のタブの最初（預かっているサイトの一覧）
}
/** 会社を切り替えてから開く（クライアント管理の行・ボタン）。戻ると、その会社の、同じタブの最初の画面へ */
async function openInCompany(ref: Extract<Ref, { kind: 'company' }>) {
  if (!(await confirmLeave('company')) || !(await openNoticeCompany(ref.cid, 'この会社を開けませんでした。会社から外れたか、通信できませんでした。'))) return;
  const to = ref.then;
  const hp: Back = () => void go('hp');
  if (to?.kind === 'screen') {
    if (to.params.site) hpSite = to.params.site;
    return to.screen === 'hp.home' ? void sitesScreen() : void laruScreen('hp', to.screen, to.params, hp);
  }
  if (to?.kind === 'native' && to.target === 'hp.editor') { hpSite = to.id; return void openSite(to.id, { back: () => void go('hp'), focus: to.focus }); }
  if (to?.kind === 'native' && to.target === 'hp.new-site') return void createSiteScreen();
  if (to?.kind === 'laru') { const { service } = to; return void laruScreen(service, to.screen, to.params, () => void (service === 'account' ? accountScreen() : go(service))); }
  return void homeScreen();
}
/** 契約が変わったかもしれないとき（購入・復元・会社の切り替え・ログイン・ログアウト）：覚えているプランを捨てる */
function forgetPlans() { hpPlan = null; plansCache = null; menuCache = null; formsKept = null; }

/** 「口が無い（404）」と分かった会社・サービス。ホームからは 10 分呼ばない（タブを開けば確かめ直す） */
const svcMissing = new Map<string, number>();
const recentlyMissing = (cid: string, svc: LaruSvc) => { const at = svcMissing.get(`${cid}:${svc}`); return at !== undefined && Date.now() - at < 10 * 60_000; };
function noteAvailability(cid: string, svc: LaruSvc, r: DataResult<unknown>) {
  if (r.ok) svcMissing.delete(`${cid}:${svc}`);
  else if (r.reason === 'unavailable') svcMissing.set(`${cid}:${svc}`, Date.now());
}

const SESSION_OVER = 'ログインの期限が切れました。もう一度ログインしてください。';
const NO_COMPANY: DataFail = { ok: false, reason: 'error', message: '会社を確かめられませんでした。もう一度お試しください。' };
/** larubot の「アプリの中で開く画面」（/in-app/。料金・外への導線が無い画面） */
const inApp = (path: string) => `${CONFIG.larubotBase}${path}`;
const honor = (name: string) => (/(様|さま|さん|御中|殿)$/.test(name) ? name : `${name} 様`);
const md = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()}`; };
const shown = (n: number | undefined) => (n === undefined ? '—' : String(n));
// 種類：web・line・other。あとから増えることがある（知らない値は「その他」）
const CHANNEL: Record<string, string> = { web: 'Web', line: 'LINE', other: 'その他' };
const channelLabel = (c: string | null) => (c ? CHANNEL[c.toLowerCase()] ?? 'その他' : '');
/** 見本（審査用の会社で、本物のデータが無いときに larubot が返す作り物）の印 */
const sampleTag = () => h('span', { class: 'tag', 'data-testid': 'sample-tag', text: '見本' });
const sampleLine = () => h('p', { class: 'sample-line', 'data-testid': 'sample-line' }, sampleTag(), '見本を表示しています（実在しない名前・番号です）。');
/** かけられる形の番号だけ（数字と先頭の +。非通知などは null） */
function dialable(n: string | null): string | null {
  const digits = (n ?? '').replace(/[^\d+]/g, '');
  return /^\+?\d{9,15}$/.test(digits) ? digits : null;
}
const talkTime = (sec: number | null) => (sec === null ? '' : sec < 60 ? `通話 ${sec}秒` : `通話 ${Math.floor(sec / 60)}分${sec % 60 ? `${sec % 60}秒` : ''}`);

/** しぼり込み（押した所をすぐ選んだ形にして、読み直す） */
function filterBar(label: string, options: Array<[value: string, text: string]>, current: string, pick: (value: string) => void): HTMLElement {
  return h('div', { class: `segmented${options.length === 2 ? ' two' : options.length === 4 ? ' four' : ''}`, role: 'group', 'aria-label': label },
    ...options.map(([value, text]) => h('button', { type: 'button', class: 'seg', 'data-testid': `filter-${value}`, 'aria-pressed': value === current ? 'true' : 'false',
      onClick: (ev: Event) => {
        if (value === current) return;
        const el = ev.currentTarget as HTMLElement;
        el.parentElement?.querySelectorAll('.seg').forEach((b) => b.setAttribute('aria-pressed', b === el ? 'true' : 'false'));
        pick(value);
      } }, text)));
}
/** 上の数。press：数を押したとき（その数の一覧にしぼる） */
function statRow(...cells: Array<[label: string, value: string, press?: (() => unknown) | null]>): HTMLElement {
  return h('div', { class: 'stats', 'data-testid': 'stats' }, ...cells.map(([label, value, press]) => h(press ? 'button' : 'div', { class: 'stat', ...(press ? { type: 'button', onClick: () => void press() } : {}) },
    h('span', { class: 'stat-num', text: value }), h('span', { class: 'stat-label', text: label }))));
}
/** 「さらに読み込む」：続きを、いまの一覧の下に足す */
function moreRow<T>(t: Ticket, list: HTMLElement, first: string | null, load: (before: string) => Promise<DataResult<Listing<T>>>, row: (v: T) => HTMLElement): HTMLElement | null {
  if (!first) return null;
  let next: string | null = first;
  const status = h('p', { class: 'hint', role: 'status', hidden: true });
  const btn = h('button', { type: 'button', class: 'secondary', 'data-testid': 'list-more',
    onClick: async () => {
      if (!next) return;
      btn.setAttribute('disabled', ''); status.hidden = true;
      const r = await load(next);
      if (!live(t)) return;
      btn.removeAttribute('disabled');
      if (!r.ok) { status.textContent = r.message || '読み込めませんでした。'; status.hidden = false; return; }
      list.append(...r.value.items.map((v) => h('li', {}, row(v))));
      next = r.value.next;
      if (!next) btn.remove();
    } }, 'さらに読み込む');
  return h('div', { class: 'more' }, btn, status);
}
/** 会話の記録（電話）・チャットの発言。お客さまは左、AI・担当者は右 */
type TalkLine = { side: 'them' | 'us'; who: string; text: string; at?: string | null; image?: string | null };
function talk(lines: TalkLine[]): HTMLElement {
  const box = h('div', { class: 'talk', 'data-testid': 'talk' });
  addTalk(box, lines, 0);
  return box;
}
/** from 番目からの発言を足す（それより前は、もう出ている） */
function addTalk(box: HTMLElement, lines: TalkLine[], from: number) {
  let last = from > 0 ? lines[from - 1].who : '';
  for (const l of lines.slice(from)) {
    if (l.who !== last) box.append(h('span', { class: `talk-who ${l.side}`, text: l.at ? `${l.who}・${hm(l.at)}` : l.who }));
    last = l.who;
    // 画像がある発言は、画像だけを出す（文は「[担当者が画像を送信しました]」などの控え。31 回目の 1-2）
    if (l.text && !l.image) box.append(h('p', { class: `talk-line ${l.side}`, text: l.text }));
    // 画像：larubot に預かっている画像だけ（https・1 時間だけ有効な URL。開くたびに読み直す・端末には残さない）
    if (l.image) {
      const img = h('img', { class: `talk-image ${l.side}`, src: l.image, alt: '送られた画像', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer' });
      // 読めない（URL の期限が切れた・電波が弱い）ときは、壊れた絵の代わりに文を出す。開き直すと新しい URL で読み直す
      img.addEventListener('error', () => img.replaceWith(h('p', { class: `talk-image-fail ${l.side}`, 'data-testid': 'talk-image-fail', text: '画像を読み込めませんでした（この画面を開き直すと、読み直します）' })), { once: true });
      box.append(img);
    }
  }
}
/** 発言が、出ているものと同じか（画像の URL は読むたびに変わるので、あるか無いかだけを見る） */
const talkKey = (l: TalkLine) => [l.side, l.who, l.text, l.at ? hm(l.at) : '', l.image ? 'image' : ''].join('\u0000');

/** いまのご契約のまとめ（ホームの「プランとお支払い」の 2 行目）。有料のものだけ、サービスごとに並べる。無ければ、無料であることを書く。読めなければ空 */
async function plansSummary(services: CompanyServices | null): Promise<string[]> {
  if (services?.agency) return [services.agency.state === 'active' ? CLIENT_PLAN : '代理店のご契約が、いまは使えません'];
  const parts: string[] = [];
  let hp = '';
  try {
    const mine = await readHpPlan();
    // 名前は、プランの画面・「アカウントと契約」と同じ呼び名（billing-catalog の PLANS）
    const name = PLANS.find((d) => d.service === 'hp' && d.plan === mine.plan)?.name;
    if (name && (mine.status === 'active' || mine.status === 'trialing')) hp = mine.label || `HP：${name}`;
  } catch { if (!services) return []; }
  // 並びと呼び名は、下のタブと同じ（電話・チャット・HP・SEO）
  for (const [k, label] of [['call', '電話'], ['bot', 'チャット'], ['hp', 'HP'], ['seo', 'SEO']] as const) {
    if (k === 'hp') { if (hp) parts.push(hp); continue; }
    const sp = services?.[k] ?? null;
    if (!inUse(sp) || !sp!.plan || sp!.plan === 'free' || sp!.source === 'laru_hp') continue;
    parts.push(`${label}：${laruPlanName(k, sp!.plan)}`);
  }
  return parts.length ? parts : ['いまは無料プランです。料金と申し込みはこちら'];
}

/** タブの上：いまのプランと、プランの画面への入口（ご契約中の会社。2026-12-25・オーナーの希望：プランを、もっと分かりやすい所に） */
function planLine(svc: LaruSvc, services: CompanyServices | null): HTMLElement | null {
  const sp = planOf(services, svc);
  if (!usesLaru() || !inUse(sp)) return null;
  const name = services?.agency ? (services.agency.state === 'active' ? '代理店のご契約' : '代理店のご契約が使えません')
    : sp!.source === 'laru_hp' ? hpPlan?.label || 'LARU HP のプランに含む' : laruPlanName(TAB_SERVICE[svc], sp!.plan) || 'ご契約中';
  return h('button', { type: 'button', class: 'plan-line', 'data-testid': 'svc-plan-top', onClick: () => void plansScreen(TAB_SERVICE[svc], null, '', () => void go(svc)) },
    h('span', { class: 'plan-line-now' }, h('span', { class: 'plan-line-label', text: 'プラン' }), h('span', { class: 'plan-line-name', text: name })),
    h('span', { class: 'plan-line-go' }, services?.agency || sp!.source === 'laru_hp' ? 'くわしく' : '変更・お支払い', icon('chevron', 16)));
}

/** タブの下：設定（LARU CALL）と、この会社の今のプラン */
function serviceFooter(svc: LaruSvc, cid: string, services: CompanyServices | null, before = false, menu: Menu | null = null): HTMLElement {
  const sv = SERVICES[svc];
  const sp = planOf(services, svc);
  const call = svc === 'call' ? services?.call ?? null : null;
  const native = menuGroups(menu, svc).length > 0;   // larubot がメニューを出している会社：設定は、アプリの画面で行う
  const title = native || svc === 'call' ? '設定とご契約' : 'ご契約';
  // AI からの発信（営業電話（AI）・フォローコール）：larubot が「この人は使える」と答えたときだけ入口を出す。
  // larubot のメニュー（アプリの画面）に発信の画面があるときは、そちらを使う（入口を 2 つ出さない）
  const out = !before ? outboundOf(call) : null;
  const outInMenu = menuGroups(menu, svc).some((g) => g.items.some((it) => it.screen.startsWith('call.outbound')));
  const outButton = out && !outInMenu ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'call-outbound', onClick: () => void openOutbound(cid) }, out.label) : null;
  const outHint = outButton ? h('p', { class: 'hint', text: 'かける先・ご案内の内容・かけた電話の結果を扱います（larubot.tokyo の画面が開きます）。' }) : null;
  if (native) {
    return h('section', { class: 'section', 'aria-label': title, 'data-testid': 'svc-footer' },
      h('h2', { class: 'section-title', text: title }),
      h('button', { type: 'button', class: 'secondary', 'data-testid': 'svc-menu', onClick: () => void menuScreen(svc) }, `${sv.product} のメニュー（設定・道具）`),
      outButton, outHint,
      ...contractNotes(sp && inUse(sp) ? laruServiceNote(TAB_SERVICE[svc], sv.product, svc === 'chat' ? { ...sp, limit: undefined } : sp, services?.agency) : null, call && call.limit !== 'reached' ? callStatusNote(call, 'tab') : null),
      h('button', { type: 'button', class: 'secondary', 'data-testid': 'svc-plans', onClick: () => void plansScreen(TAB_SERVICE[svc], null, '', () => void go(svc)) }, 'プランとお支払い'));
  }
  return h('section', { class: 'section', 'aria-label': title, 'data-testid': 'svc-footer' },
    h('h2', { class: 'section-title', text: title }),
    svc === 'call' && !before ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'call-setup', onClick: () => void openCallSetup(cid) }, 'LARU CALL の設定') : null,
    svc === 'call' && !before ? h('p', { class: 'hint', text: '電話番号・受付の内容・受付のオンとオフを設定します（larubot.tokyo の画面が開きます。はじめての時は、LARU アカウントでログインします）。' }) : null,
    outButton, outHint,
    // チャット・SEO の設定の画面は、larubot が「ある」と答えたときだけ入口を出す（plans の in_app_screens に "setup"）
    svc !== 'call' && hasSetupScreen(sp) ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'svc-setup', onClick: () => void openSetup(svc, cid) }, `${sv.product} の設定`) : null,
    svc !== 'call' && hasSetupScreen(sp) ? h('p', { class: 'hint', text: 'larubot.tokyo の画面が開きます（はじめての時は、LARU アカウントでログインします）。' }) : null,
    ...contractNotes(sp && inUse(sp) ? laruServiceNote(TAB_SERVICE[svc], sv.product, svc === 'chat' ? { ...sp, limit: undefined } : sp, services?.agency) : null, call && call.limit !== 'reached' ? callStatusNote(call, 'tab') : null),
    h('button', { type: 'button', class: 'secondary', 'data-testid': 'svc-plans', onClick: () => void plansScreen(TAB_SERVICE[svc], null, '', () => void go(svc)) }, 'プランとお支払い'));
}

/** 設定の画面を閉じたあと：プランと一覧を読み直す（番号の準備・受付のオンとオフが変わっているかもしれない） */
function reloadAfterSetup() { plansCache = null; void refreshAction?.(); }
/**
 * larubot の /in-app/ の画面（ログインが要る画面）を、アプリの中のブラウザで開く。
 * larubot が「ログインし直さずに開ける、1 回だけの URL」を出せるときは、それを開く（larubot のオリジンの URL だけを信じる）。
 * 出せないとき（口が無い・通信できない）は、ふつうの URL を開く（larubot のログインの画面が出る）
 */
async function openInApp(path: string, then?: () => void) {
  let url = inApp(path);
  const handoff = await laruAuth.webSession(path);
  try {
    if (handoff && new URL(handoff).origin === new URL(CONFIG.larubotBase).origin) url = handoff;
  } catch { /* 形の違う URL は使わない */ }
  await openPage(url, then);
}
/** 設定の画面（/in-app/{call|chat|seo}/setup?cid=）。LARU CALL：電話番号・受付の内容・受付のオンとオフ */
let openingSetup = false;
async function openSetup(svc: LaruSvc, cid: string) {
  if (openingSetup) return;                      // 連打で 2 つ開かない
  openingSetup = true;
  try { await openInApp(`/in-app/${svc}/setup?cid=${encodeURIComponent(cid)}`, reloadAfterSetup); } finally { openingSetup = false; }
}
const openCallSetup = (cid: string) => openSetup('call', cid);
/** AI からの発信の画面（/in-app/call/outbound?cid=。営業電話（AI）・フォローコール）。名前は、larubot が返した名前 */
const outboundOf = (call: CallPlan | null): { label: string } | null =>
  (call?.outbound && call.outbound.screen === true ? { label: typeof call.outbound.label === 'string' && call.outbound.label.trim() ? call.outbound.label.trim().slice(0, 30) : 'AI からの発信' } : null);
async function openOutbound(cid: string) {
  if (openingSetup || !(await ensureAi()) || openingSetup) return;
  openingSetup = true;
  try { await openInApp(`/in-app/call/outbound?cid=${encodeURIComponent(cid)}`, reloadAfterSetup); } finally { openingSetup = false; }
}
const hasSetupScreen = (sp: ServicePlan | null) => Array.isArray(sp?.in_app_screens) && sp.in_app_screens.includes('setup');

/* ── larubot の設定・一覧・道具の画面（画面の記述。2026-12-17）──
  ・larubot が、画面の中身（項目・一覧・押せるもの）を JSON で出す。アプリは、それを自分の部品で組み立てる（src/laru-screens.ts・src/screens-view.ts）
  ・入口は、larubot のメニュー（app/menu）。口がまだ無い会社・読めないときは、入口を出さない（今までの画面のまま）
  ・画面から別の画面へ進んで戻るときは、前の画面を「出ていたまま」で戻す（enter）。先の画面で何かを変えたら、戻ったときに読み直す
  ・保存していない変更があるまま離れるときは、確かめる（confirmLeave）
*/
type ScreenSvc = LaruSvc | 'account' | 'hp';
type MenuSvc = Exclude<ScreenSvc, 'hp'>;
let menuCache: { cid: string; at: number; menu: Menu | null } | null = null;
/**
 * この会社のメニュー（larubot）。5 分は覚えておく（口が無い・この人は見られない、も）。force：覚えていても読み直す。
 * 通信やサーバーの不調で読めなかったことは覚えない（つながったら、すぐ出せるように）。そのときは、前に読めたメニューを使う（force なら null）
 */
async function companyMenu(force = false): Promise<Menu | null> {
  const cid = usesLaru() ? laruAuth.companyNow() : null;
  if (!cid) return null;
  const kept = menuCache?.cid === cid ? menuCache : null;
  if (!force && kept && Date.now() - kept.at < 5 * 60_000) return kept.menu;
  const r = await laruScreens.menu(cid);
  if (!r.ok && r.reason === 'error') return force ? null : kept?.menu ?? null;
  menuCache = { cid, at: Date.now(), menu: r.ok ? r.value : null };
  return menuCache.menu;
}
const MENU_SERVICE: Record<MenuSvc, MenuService> = { call: 'call', chat: 'bot', seo: 'seo', account: 'account' };
const menuGroups = (menu: Menu | null, svc: MenuSvc) => menu?.services.find((x) => x.service === MENU_SERVICE[svc])?.groups ?? [];
const svcLabel = (svc: ScreenSvc) => (svc === 'account' ? '会社' : SERVICES[svc].label);

/** 画面の下に、少しのあいだ出る知らせ（保存しました、など）。画面の位置は動かさない */
let toastTimer = 0;
let toastAt = 0;
/** ほかの画面へ進んだら、前の画面の知らせは消す（いまの操作と一緒に出したものは残す） */
const dropOldToast = () => { if (Date.now() - toastAt > 1200) document.querySelector('.toast')?.remove(); };
function toast(text: string) {
  document.querySelector('.toast')?.remove();
  toastAt = Date.now();
  const el = h('div', { class: 'toast', role: 'status', 'data-testid': 'toast', text });
  document.body.append(el);
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.remove(), Math.min(6000, 2200 + text.length * 70));   // 長い文は、読み終わるまで
}

/** プランで使えない画面：わけと、アプリの中のプランへの入口 */
function lockedSheet(svc: ScreenSvc, item: MenuItem) {
  const s = openSheet({ title: item.title, text: item.locked?.reason ?? 'いまのプランでは使えません。', testid: 'locked-sheet' },
    h('div', { class: 'sheet-actions' },
      plansCache?.services.agency ? null : h('button', { type: 'button', class: 'primary', 'data-testid': 'locked-plans', onClick: () => { s.close(); void leaveTo(() => (svc === 'account' ? plansScreen('hp', null, '', () => void accountScreen()) : plansScreen(TAB_SERVICE[svc], null, '', () => void go(svc)))); } }, 'プランを見る'),
      h('button', { type: 'button', class: 'secondary', onClick: () => s.close() }, 'とじる')));
}

/** サービスのメニュー（電話・チャット・SEO の、設定と道具の一覧） */
async function menuScreen(svc: LaruSvc, o: { quiet?: boolean; force?: boolean } = {}) {
  const t = begin(o.quiet);
  site = null;
  const again = () => menuScreen(svc, { quiet: true, force: true });
  const frame = (...body: Body) => page({ title: 'メニュー', eyebrow: svcLabel(svc), tab: svc, back: () => void go(svc), refresh: again, keep: o.quiet }, ...body);
  if (!o.quiet) frame(note(LOADING));
  const menu = await companyMenu(o.force);
  if (!live(t)) return;
  const groups = menuGroups(menu, svc);
  if (!menu && stay(t)) return;
  take(t);
  if (!groups.length) {
    return frame(note('いまは、メニューを表示できません。時間をおいて、もう一度開いてください。', 'info', 'menu-unavailable'),
      h('button', { type: 'button', class: 'primary', 'data-testid': 'menu-retry', onClick: () => void again() }, 'もう一度読み込む'));
  }
  const extra = (menu?.search ?? []).filter((x) => x.service === MENU_SERVICE[svc]).map((x) => x.item);   // メニューに無い画面（さがしたときだけ）
  frame(...searchableMenu(groups, (item) => openMenuItem(t, svc, item, () => menuScreen(svc, { quiet: true })), extra));
}
function openMenuItem(t: Ticket, svc: ScreenSvc, item: MenuItem, reloadList: () => unknown) {
  if (item.locked) return lockedSheet(svc, item);
  // フォームの受付（larubot がメニューに足したとき）：アプリの専用の画面で出す
  if (svc === 'chat' && item.screen === 'bot.crm.form_receipts') return enter(t, (back) => formReceiptsScreen(back), reloadList);
  enter(t, (back) => laruScreen(svc, item.screen, {}, back, { title: item.title }), reloadList);
}

/**
 * larubot に画像・ファイルを預ける（入力の項目の image・file・files）。答えの file_id を、保存のときに送る。
 * kind: 'file'：資料（PDF・Word・Excel・CSV など。メールの添付・CSV の取り込み。32 回目の 1-1）。無ければ画像だけ
 */
async function uploadToLarubot(cid: string, file: File, kind?: 'file'): Promise<{ ok: true; fileId: string; url: string | null } | { ok: false; message: string }> {
  if (file.size > 8 * 1024 * 1024) return { ok: false, message: '8MB までのファイルを選んでください。' };
  let data = '';
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    let bin = '';
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    data = btoa(bin);
  } catch { return { ok: false, message: 'ファイルを読めませんでした。もう一度お試しください。' }; }
  try {
    const r = await laruAuth.request('POST', `/api/v1/companies/${encodeURIComponent(cid)}/app/uploads`, { file: { name: file.name.slice(0, 120), type: file.type || 'application/octet-stream', data, ...(kind ? { kind } : {}) } });
    const id = typeof r.data?.file_id === 'string' ? r.data.file_id : null;
    if ((r.status === 200 || r.status === 201) && id) return { ok: true, fileId: id, url: typeof r.data?.url === 'string' && r.data.url.startsWith('https://') ? r.data.url : null };
    const desc = typeof r.data?.error_description === 'string' ? r.data.error_description.trim().slice(0, 200) : '';
    return { ok: false, message: desc || '預けられませんでした。もう一度お試しください。' };
  } catch { return { ok: false, message: '通信できませんでした。電波の良い所で、もう一度お試しください。' }; }
}

/** HP の画面の画像・ファイル：今までの写真の置き場所（/api/images/upload）へ送る。答えの URL を、保存のときに送る */
const uploadToHp: Upload = async (file) => {
  if (file.size > 10 * 1024 * 1024) return { ok: false, message: '10MB までのファイルを選んでください。' };
  const blob = file.type.startsWith('image/') ? await shrinkPhoto(file) : file;
  const ext = /png/.test(blob.type) ? 'png' : /webp/.test(blob.type) ? 'webp' : /gif/.test(blob.type) ? 'gif' : 'jpg';
  try {
    const form = new FormData();
    form.append('file', blob, `photo.${ext}`);
    const { url } = await api('/api/images/upload', { method: 'POST', body: form }) as { url?: string };
    if (typeof url !== 'string' || !url) return { ok: false, message: '預けられませんでした。もう一度お試しください。' };
    return { ok: true, fileId: url, url: absAsset(url) };
  } catch (e) {
    return { ok: false, message: e instanceof ApiError && e.status > 0 && e.message ? e.message : '通信できませんでした。電波の良い所で、もう一度お試しください。' };
  }
};

/** HP の写真の「ほかの選び方」（src/photo-source.ts）の口。HP のサーバーの /api/images/unsplash・/api/ai/image・/api/images/from-site */
const postJson = (path: string, body: unknown) => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
const photoFail = (e: unknown): { ok: false; message: string } => {
  if (e instanceof ApiError && e.status === 401) loginScreen(SESSION_OVER);
  return { ok: false, message: e instanceof ApiError && /[\u3040-\u9fff]/.test(e.message) ? e.message : '読み込めませんでした。時間をおいて、もう一度お試しください。' };
};
const photoUrl = (body: Record<string, unknown>): { ok: true; value: { url: string } } | { ok: false; message: string } =>
  (typeof body.url === 'string' && /^https?:\/\//.test(body.url) ? { ok: true, value: { url: body.url } } : { ok: false, message: '写真を受け取れませんでした。もう一度お試しください。' });
const hpPhotos: PhotoTools = {
  stock: async (q, page, industry) => {
    try { return { ok: true, value: photoPageOf(await api(`/api/images/unsplash?${new URLSearchParams({ page: String(page), ...(q ? { q } : {}), ...(industry ? { industry } : {}) })}`)) }; } catch (e) { return photoFail(e); }
  },
  used: (p) => { if (p.track) void postJson('/api/images/unsplash', { track: p.track }).catch(() => undefined); },   // 数えられなくても、写真は使える
  make: async (prompt, aspect) => {
    if (!(await ensureAi())) return { ok: false, message: AI_NOT_ALLOWED };
    try { return photoUrl(await postJson('/api/ai/image', { prompt, ...(aspect ? { aspect } : {}) })); } catch (e) { return photoFail(e); }
  },
  site: async (url) => { try { return { ok: true, value: photoPageOf(await postJson('/api/images/from-site', { url })) }; } catch (e) { return photoFail(e); } },
  bring: async (p, from) => { try { return photoUrl(await postJson('/api/images/from-site', { photo: p.url, ...(from ? { from } : {}) })); } catch (e) { return photoFail(e); } },
  open: (url) => void openPage(url),
};

/** 画面の記述の出どころ：電話・チャット・SEO・会社の設定は larubot（いまの会社）、HP は HP のサーバー */
function screenSource(svc: ScreenSvc): { scope: Scope; client: typeof laruScreens; upload: Upload } | null {
  if (svc === 'hp') return { scope: HP_SCOPE, client: hpScreens, upload: uploadToHp };
  const cid = laruAuth.companyNow();
  return cid ? { scope: cid, client: laruScreens, upload: (file, kind) => uploadToLarubot(cid, file, kind) } : null;
}

/**
 * Web で、カードで申し込んだ LARU HP の契約があり、いまの人が会社の管理者か（GET /api/account/status から）。
 * 更新日・領収書・解約・解約をやめるは、HP の「ご契約」の画面（hp.contract。サーバーが出す記述）で行う
 */
const webContractOf = (st: Record<string, unknown> | null): boolean => !!st && st.billing_source === 'stripe' && st.billed_by_card === true && st.client_company !== true
  && ['active', 'trialing', 'past_due'].includes(String(st.subscription_status ?? '')) && (st.company as { perm?: string } | null)?.perm === 'admin';

/**
 * 画面の記述（larubot・HP のサーバーが JSON で出す画面）を 1 つ出す。params：行き先の値と、さがす・しぼり込み。
 * given：保存・実行のあとにサーバーが返した記述（読み直さずに、それを出す）。
 * root：タブの最初の画面として出す（戻るを出さない。HP のサイトのホーム）。onFail：読めなかったときの代わりの画面
 */
async function laruScreen(svc: ScreenSvc, name: string, params: Record<string, string>, back: Back, o: { quiet?: boolean; message?: string | null; given?: Screen; keep?: Drafts; title?: string; root?: boolean; plain?: boolean; onFail?: (f: DataFail) => unknown; view?: (sc: Screen, draw: (blocks: Screen['blocks']) => Body) => Body | null } = {}) {
  const t = begin(o.quiet);
  site = null;
  // 操作の答えで、別の題の画面に替わるとき（読み取った内容・できた文章など）は、頭から見せる。同じ画面の出し直しは、位置を保つ
  const moved = !!o.given && document.querySelector('h1')?.textContent !== o.given.title;
  let changed = false;                           // 何かを変えたら、戻るときに前の画面を読み直す
  const goBack: Back = (c = false) => back(changed || c);
  const reload = (quiet: boolean, p: Record<string, string> = params, message: string | null = null, keep?: Drafts) => laruScreen(svc, name, p, goBack, { quiet, message, keep, title: o.title, root: o.root, plain: o.plain, onFail: o.onFail, view: o.view });
  // plain：どのサービスのものでもない画面（お問い合わせ・報告）。下のタブと、サービスの名前を出さない
  const noTab = svc === 'account' || o.plain === true;
  let pick: (() => void) | null = null;          // 題を押すと、ほかのサイトへ切り替える（サイトが 2 つ以上あるとき）
  // ひとつ上の画面（サイトのホーム → サイトの一覧）。読み込みのあいだから「戻る」を出しておく（あとから出て、押す所がずれないように）
  let up: Screen['up'] = o.root && svc === 'hp' && name === 'hp.home' && params.site && hpListed ? { label: 'サイトの一覧', open: { kind: 'screen', screen: 'hp.home', params: {} } } : undefined;
  let pill: HTMLElement | null = null;           // 見出しの右（HP のサイトのホーム：下のメニューまで送る。電話・チャット・SEO の「メニュー」と同じ所に置く）
  const frame = (title: string, ...body: Body) => page({ title, eyebrow: o.plain ? undefined : svcLabel(svc), tab: noTab ? undefined : svc, svc: noTab ? 'home' : svc, pill, pick, long: o.root,
    back: o.root ? (up ? () => { if (up) openRef(t, svc, up.open, () => undefined); } : undefined) : () => void (async () => { if (await confirmLeave('back')) goBack(); })(), refresh: () => reload(true), keep: o.quiet && !moved }, ...body);
  const failed = (f: DataFail): unknown => {
    if (f.reason === 'error' && !f.relogin && stay(t)) return undefined;   // 読み直しが、通信やサーバーの不調で失敗：出ている画面を残す
    take(t);
    if (o.onFail && !f.relogin && !f.offline) return o.onFail(f);
    return detailFail(f, (...body) => frame(o.title ?? '読み込めませんでした', ...body), () => void reload(false));
  };
  const src = screenSource(svc);
  if (!src) return failed(NO_COMPANY);
  if (!o.quiet && !o.given) frame(o.title ?? '', note(LOADING));
  const r: DataResult<Screen> = o.given ? { ok: true, value: o.given } : await src.client.screen(src.scope, name, params);
  if (!live(t)) return;
  if (!r.ok) return failed(r);
  take(t);
  if (svc === 'hp' && name === 'hp.home') { hpSite = params.site ?? hpSite; hpListed = r.value.screen === 'hp.sites' || !!r.value.up; if (r.value.screen === 'hp.sites') hpSite = null; }
  if (o.root) up = r.value.up;
  const loadedAt = Date.now();                   // ファイルの URL（1 時間）が切れていないかを見るため
  const host: ScreenHost = {
    params,
    partial: svc !== 'hp',
    live: () => live(t),
    relogin: () => loginScreen(SESSION_OVER),
    dirty: (d) => { screenDirty = d; },
    changed: () => { changed = true; },
    upload: src.upload,
    ...(svc === 'hp' ? { photos: hpPhotos } : {}),
    run: async (call, json) => {
      const done = await src.client.run(src.scope, call, json);
      if (svc === 'hp' && done.ok && /\/site\.publish(?:\?|$)/.test(call.path)) offerPushAfterPublish(t);
      return done;
    },
    allowAi: ensureAi,
    more: (listId, before) => src.client.screen(src.scope, name, { ...params, list: listId, before }),
    reload: (extra, message, keep) => {
      const p = { ...params };
      for (const [k, v] of Object.entries(extra ?? {})) { if (v === null) delete p[k]; else p[k] = v; }
      void reload(true, p, message ?? null, keep);
    },
    replace: (next, message, keep) => void laruScreen(svc, name, params, goBack, { quiet: true, message, given: next, keep, title: o.title, root: o.root, plain: o.plain, onFail: o.onFail, view: o.view }),
    leave: (kind) => confirmLeave(kind),
    back: (c, m) => { if (m) toast(m); if (o.root) void reload(true); else goBack(c); },
    // 同じ画面への行き先（カレンダーの日・サイトの切り替え・作ったものの編集へ）は、その場で読み直す。別の画面へは、重ねて開く
    open: (ref, m, from) => {
      // （HP のサイトのホームは、別のサイトへ移ることなので、頭から開き直す）
      if (ref.kind === 'screen' && ref.screen === name && !(svc === 'hp' && name === 'hp.home')) return void (async () => { if ((await confirmLeave('switch')) && live(t)) host.reload(ref.params, m); })();
      // ファイルの URL は 1 時間で切れる（larubot の 32 回目の 1-3）。50 分より古い画面なら、読み直して新しい URL にしてから押してもらう
      if (ref.kind === 'file' && Date.now() - loadedAt > 50 * 60_000) return host.reload(undefined, 'リンクの期限が近いので、画面を読み直しました。もう一度押してください。');
      if (m) toast(m);
      openRef(t, svc, ref, () => reload(true), from === 'form' && !o.root ? goBack : undefined);
    },
  };
  const others = o.root ? r.value.blocks.find((b) => b.type === 'list' && b.id === 'sites') : null;
  if (others?.type === 'list' && others.items.length) pick = () => siteSheet(t, r.value, others.items);
  if (o.root && r.value.blocks.some(isMenuList)) pill = h('button', { type: 'button', class: 'pill-button', 'data-testid': 'hp-menu-top', onClick: toMenuLists }, 'メニュー');
  frame(r.value.title, ...(o.view?.(r.value, (blocks) => renderScreen({ ...r.value, blocks }, host, null, o.keep)) ?? renderScreen(r.value, host, null, o.keep)));
  if (o.message) toast(o.message);   // 保存しました、など。画面の上には足さない（読んでいる位置が動くため）
}

/** サイトを切り替える（HP の題を押したとき）：いまのサイトと、ほかのサイト。作れる人には「新しいサイトを作る」も */
function siteSheet(t: Ticket, sc: Screen, others: Row[]) {
  const live2 = (x: Row) => (x.badge ? h('span', { class: x.badge.tone === 'soft' ? 'pill-soft' : 'pill-quiet', text: x.badge.text }) : null);
  const add = sc.blocks.some((b) => b.type === 'buttons' && b.items.some((a) => a.open?.kind === 'native' && a.open.target === 'hp.new-site'));
  const s = openSheet({ title: 'サイトを切り替える', testid: 'site-sheet' },
    h('ul', { class: 'list' },
      h('li', {}, h('button', { type: 'button', class: 'row', 'aria-current': 'true', onClick: () => s.close() }, h('span', { class: 'row-main' }, h('span', { class: 'name', text: sc.title })), tag('開いています', 'live'))),
      ...others.map((x) => h('li', {}, h('button', { type: 'button', class: 'row', 'data-testid': 'site-pick', 'data-id': x.id, onClick: () => { s.close(); if (x.open) openRef(t, 'hp', x.open, () => undefined); } },
        h('span', { class: 'row-main' }, h('span', { class: 'name', text: x.title }), x.sub ? h('span', { class: 'meta', text: x.sub }) : null), live2(x), icon('chevron', 18))))),
    add ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'site-sheet-new', onClick: () => { s.close(); void leaveTo(() => createSiteScreen()); } }, '新しいサイトを作る') : null);
}
/** 画面の途中にあるメニューの一覧（「さがす」の欄）まで送る */
function toMenuLists() {
  const el = document.querySelector<HTMLElement>('main [data-testid="menu-search"], main [data-list^="menu-"]');
  if (el) window.scrollTo({ top: window.scrollY + el.getBoundingClientRect().top - headerBottom() - 12, behavior: 'smooth' });
}

/** 画面の記述の中の行き先を開く。reloadSelf：先の画面で何かを変えて戻ったとき、いまの画面を読み直す */
/** instead：いまの画面（送り終えたフォーム）の代わりに開く。戻ると、いまの画面の、前の画面へ */
function openRef(t: Ticket, svc: ScreenSvc, ref: Ref, reloadSelf: () => unknown, instead?: Back) {
  if (ref.kind === 'tel') { location.href = `tel:${ref.number}`; return; }
  if (ref.kind === 'company') return void openInCompany(ref);
  if (ref.kind === 'plans') return void leaveTo(() => plansScreen(ref.service, null, '', () => void reloadSelf()));
  // 開くと内容を AI の会社へ送る画面（ブラウザで AI と話して試す＝マイクの音声）は、開く前に同意を確かめる
  if (ref.kind === 'web') return void (async () => { if (!opensAiPage(ref.path) || (await ensureAi())) void openInApp(ref.path, () => void reloadSelf()); })();
  // LINE の公式の URL（larubot の記述）：アプリの外で開く（LINE のアプリが入っていれば LINE が開く）
  if (ref.kind === 'url' && ref.external) return openExternal(ref.url);
  // 外のページ（公開したサイトなど。HP の記述だけ）：アプリの中のブラウザで開く。閉じたら読み直す
  if (ref.kind === 'url') return void openPage(ref.url, () => void reloadSelf());
  // ファイル（見積書の PDF・名刺の画像・CSV・プラグイン）：アプリの中のブラウザで見せる（プレビューと共有。札のヘッダーは付けない・URL に署名が入っている）
  if (ref.kind === 'file') return void openPage(ref.url);
  // HP：プレビューは、いまの画面の上に重ねる（画面は替えない）
  if (ref.kind === 'native' && ref.target === 'hp.preview') return void previewSaved(ref.id);
  void (async () => {
    const wasDirty = screenDirty;                // 保存せずに進むと決めた入力は、戻ったときに残さない（読み直す）
    if (!(await confirmLeave('move'))) return;
    // HP：サイトのホームへ（別のサイトへ切り替える・サイトを消したあと）。タブの最初の画面として開き直す
    if (svc === 'hp' && ref.kind === 'screen' && ref.screen === 'hp.home') { hpSite = ref.params.site ?? null; return void sitesScreen(); }
    const child = (open: (back: Back) => unknown) => (instead ? void open(() => instead(true)) : enter(t, (back) => open((c = false) => back(c || wasDirty)), reloadSelf));
    if (ref.kind === 'native' && ref.target === 'hp.new-site') return backAction ? child((back) => createSiteScreen(back)) : void createSiteScreen();
    // 編集の画面：戻ると、開いた元の画面（公開の準備など）を読み直す
    if (ref.kind === 'native' && ref.target === 'hp.editor') { hpSite = ref.id; return child((back) => openSite(ref.id, { back: () => back(true), focus: ref.focus })); }
    if (ref.kind === 'screen') return child((back) => laruScreen(svc, ref.screen, ref.params, back));
    // 電話・チャット・SEO の画面から、HP の画面へ。いま選んでいるサイトのもの。
    // 予約だけは、サイトを渡さない：AI が予約を入れるサイト（受け付けているサイト）を、HP のサーバーが選ぶ
    if (ref.kind === 'laru' && ref.service === 'hp') {
      const site = ref.params.site ?? (ref.screen.startsWith('hp.booking') ? null : hpSite);
      if (ref.screen === 'hp.home') { hpSite = site; return void sitesScreen(); }
      return child((back) => laruScreen('hp', ref.screen, site ? { ...ref.params, site } : ref.params, back));
    }
    // HP の画面から、電話・チャット・SEO の画面へ（フォームの受付は、アプリの専用の画面で出す）
    if (ref.kind === 'laru') return child((back) => (ref.service === 'chat' && ref.screen === FORMS_SCREEN ? formReceiptsScreen(back) : laruScreen(ref.service, ref.screen, ref.params, back)));
    if (ref.target === 'call.reception') return child((back) => receptionScreen(ref.id, back));
    if (ref.target === 'chat.conversation') return child((back) => conversationScreen(ref.id, back));
    return child((back) => articleScreen(ref.id, back));
  })();
}

/** 見出しの右：メニュー（larubot がメニューを出している会社だけ） */
const menuPill = (svc: LaruSvc) => h('button', { type: 'button', class: 'pill-button', 'data-testid': 'svc-menu-top', onClick: () => void menuScreen(svc) }, 'メニュー');

/** ご契約前の知らせと、プランの画面への入口（審査用の会社で、見本の一覧の上に出す） */
function beforeNote(svc: LaruSvc): HTMLElement {
  const sv = SERVICES[svc];
  return h('div', { class: 'note info', 'data-testid': 'svc-before' },
    `この会社では、まだ ${sv.product} を使っていません。プランは、このアプリの中で申し込めます。`,
    h('button', { type: 'button', class: 'primary', 'data-testid': 'svc-plans-top', onClick: () => void plansScreen(TAB_SERVICE[svc], null, '', () => void go(svc)) }, `${sv.product} のプランを見る`));
}

/**
 * 使いはじめの案内（受付・会話・記事が、まだ 1 件も無いとき）：はじめに決めることを、順に出す。
 * larubot のメニューにある・いまのプランで使える画面だけ（無ければ、案内ごと出さない）
 */
function firstUse(t: Ticket, svc: LaruSvc, menu: Menu | null, reload: () => unknown, items: Array<{ screen: string; title: string; sub: string } | { el: HTMLElement }>): HTMLElement | null {
  const all = menuGroups(menu, svc).flatMap((g) => g.items);
  const rows = items.flatMap((x) => {
    if ('el' in x) return [x.el];
    const it = all.find((i) => i.screen === x.screen && !i.locked);
    return it ? [firstRow(`first-${x.screen}`, x.title, x.sub, () => openMenuItem(t, svc, it, reload))] : [];
  });
  if (!rows.some((el) => el.dataset.testid?.startsWith('first-'))) return null;
  return h('section', { class: 'section', 'aria-label': 'はじめに', 'data-testid': 'svc-first' },
    h('h2', { class: 'section-title', text: 'はじめに' }), h('ul', { class: 'items' }, ...rows.map((el) => h('li', {}, el))));
}
const firstRow = (testid: string, title: string, sub: string, press: () => unknown): HTMLElement =>
  h('button', { type: 'button', class: 'item two', 'data-testid': testid, onClick: () => void press() },
    h('span', { class: 'item-main' }, h('span', { class: 'item-title', text: title }), h('span', { class: 'item-meta', text: sub })), icon('chevron', 18));
/** LARU HP のサイトがある会社：チャットの窓は、HP の画面の入切だけで出せる（タグを貼らなくてよい）。読めない・無いときは null */
async function ownSite(): Promise<SiteRow | null> {
  try { const { sites } = await api('/api/sites') as { sites: SiteRow[] }; return sites.find((x) => x.published) ?? sites[0] ?? null; } catch { return null; }
}

/** ご契約前の会社：紹介と、プランの画面への入口（LARU CALL は、AI の電話受付のお試しも） */
function serviceBefore(svc: LaruSvc, services: CompanyServices | null) {
  const sv = SERVICES[svc];
  const refresh = () => ({ call: callScreen, chat: chatScreen, seo: seoScreen })[svc]({ quiet: true });
  // クライアントの会社では買えない：申し込みの案内の代わりに、わけを出す
  if (services?.agency) {
    return page({ title: sv.product, eyebrow: sv.label, tab: svc, refresh },
      note(svc === 'call' ? CLIENT_CALL : clientStateText(services.agency), svc === 'call' ? 'info' : 'warn', 'svc-client'), ...(svc === 'call' ? introBody(svc) : []));
  }
  page({ title: sv.product, eyebrow: sv.label, tab: svc, pill: tag('ご契約前', 'muted'), refresh },
    ...introBody(svc),
    h('div', { class: 'note info', 'data-testid': 'svc-before' },
      `この会社では、まだ ${sv.product} を使っていません。プランは、このアプリの中で申し込めます。`,
      h('button', { type: 'button', class: 'primary', 'data-testid': 'svc-plans', onClick: () => void plansScreen(TAB_SERVICE[svc], null, '', () => void go(svc)) }, `${sv.product} のプランを見る`)),
    svc === 'call' ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'call-try', onClick: () => void tryCall() }, 'AI の電話受付を試す') : null);
}

/** 一覧を出せなかったとき：わけ（見られない・いまは出せない・読めなかった）と、やり直し。契約と設定は下に残す */
function serviceFail(svc: LaruSvc, fail: DataFail, cid: string | null, services: CompanyServices | null, retry: () => unknown) {
  const sv = SERVICES[svc];
  const again = h('button', { type: 'button', class: 'primary', 'data-testid': 'svc-retry', onClick: () => void retry() }, 'もう一度読み込む');
  const footer = cid ? serviceFooter(svc, cid, services) : null;
  const frame = (...body: Body) => page({ title: sv.product, eyebrow: sv.label, tab: svc, refresh: retry }, ...body);
  if (fail.reason === 'denied') return frame(note(fail.message, 'warn', 'svc-denied'), footer);
  if (fail.reason === 'unavailable') return frame(note('いまは、この画面に一覧を表示できません。時間をおいて、もう一度開いてください。', 'info', 'svc-unavailable'), again, footer);
  frame(note(fail.message || '読み込めませんでした。', 'error', 'svc-error'), again, footer);
}

/**
 * サービスのタブを開く前の確かめ：会社 → プラン → 一覧。
 * 出せないとき（ご契約前・見られない・読めない）は、そのわけの画面を出して null を返す
 */
async function openService<T>(svc: LaruSvc, t: Ticket, quiet: boolean, retry: () => unknown, load: (cid: string) => Promise<DataResult<Listing<T>>>):
  Promise<{ cid: string; services: CompanyServices | null; menu: Menu | null; list: Listing<T>; before: boolean } | null> {
  const sv = SERVICES[svc];
  if (!quiet) page({ title: sv.product, eyebrow: sv.label, tab: svc }, note(LOADING));
  const cid = laruAuth.companyNow();
  if (!cid) { take(t); serviceFail(svc, NO_COMPANY, null, null, retry); return null; }
  const [services, menu] = await Promise.all([companyServices(), companyMenu()]);
  if (!live(t)) return null;
  // ご契約前：ふつうは紹介を出す。審査用の会社（sample_company）は、契約が無くても口が見本を返すので、呼ぶ
  const before = !!services && !inUse(planOf(services, svc));
  if (before && !services?.sample_company) { take(t); serviceBefore(svc, services); return null; }
  const r = await load(cid);
  if (!live(t)) return null;
  noteAvailability(cid, svc, r);
  if (r.ok) { take(t); return { cid, services, menu, list: r.value, before }; }
  if (r.reason === 'error' && !r.relogin && stay(t)) return null;   // 読み直しが、通信やサーバーの不調で失敗：出ている一覧を残す
  take(t);
  if (r.relogin) loginScreen(SESSION_OVER);
  else if (before && r.reason !== 'error') serviceBefore(svc, services);   // 見本が出なかった：ご契約前の紹介へ
  else serviceFail(svc, r, cid, services, retry);
  return null;
}

/** 中身の画面から戻る。changed：中身で何かを変えた（一覧を読み直す） */
type Back = (changed?: boolean) => void;
/**
 * 一覧から中身へ進む。戻るときは、一覧を「出ていたまま」（画面の位置・読み込んだ続き）で戻す。
 * 中身で何かを変えたとき（対応済み・返信・公開）と、利用者が替わったときは、一覧を読み直す（reloadList）
 */
function enter(t: Ticket, open: (back: Back) => unknown, reloadList: () => unknown) {
  if (!live(t)) return;
  const kept = { nodes: Array.from(app.childNodes), className: app.className, y: window.scrollY, tab: currentTab, back: backAction, refresh: refreshAction, poll: pollAction };
  void open((changed = false) => {
    if (changed || (account?.id ?? null) !== t.who) return void reloadList();
    closePreview();
    nav = t.g;                                   // 一覧の画面の世代に戻す（一覧のボタン・「さらに読み込む」が、そのまま働く）
    setRenderedCompany(currentCompanyNow());
    app.className = kept.className;
    if (kept.tab) tabBar(kept.tab);              // 選んでいる印も、前の画面のタブに戻す
    fill(kept.nodes);
    currentTab = kept.tab; backAction = kept.back; refreshAction = kept.refresh; setPoll(kept.poll);
    placeAt(kept.y);
  });
}

function detailFail(fail: DataFail, frame: (...body: Body) => void, again: () => void) {
  if (fail.relogin) return loginScreen(SESSION_OVER);
  frame(note(fail.message || '読み込めませんでした。', fail.reason === 'denied' ? 'warn' : 'error', 'detail-error'),
    h('button', { type: 'button', class: 'primary', 'data-testid': 'detail-retry', onClick: again }, 'もう一度読み込む'));
}

/* ── 電話（LARU CALL）：受付の一覧・受付票・対応済み ── */
function callSetupNote(call: CallPlan | null, hasMenu = false): HTMLElement | null {
  // 番号の用意代がまだ：払うまで、番号の用意は始まらない（電話がまだ受けられないわけと、することを、いちばんに）
  if (call?.plan && call.number_fee === 'due') {
    const el = note('受付の番号の用意が、まだ始まっていません。番号の用意代をお支払いいただくと、用意を始めます。お支払いの前に、好きな番号も選べます。', 'warn', 'call-setup-note');
    el.append(h('button', { type: 'button', class: 'secondary', 'data-testid': 'call-number-fee', onClick: () => void plansScreen('call', itemStoreId(NUMBER_FEE), '', () => void go('call')) }, '番号の用意代を支払う'));
    return el;
  }
  if (!call || !call.setup || call.setup === 'ready') return null;
  if (call.number_fee === 'paid') {
    return note(`受付の番号を用意しています（ふつうは数分）。用意ができたら、メールと通知でお知らせします。そのあいだに、受付の内容を${hasMenu ? '右上の「メニュー」' : '下の「LARU CALL の設定」'}から決められます。`, 'info', 'call-setup-note');
  }
  return note(call.setup === 'preparing'
    ? 'LARU CALL の準備を進めています。準備ができると、ここにお電話の受付が並びます。'
    : `LARU CALL の準備（電話番号・受付の内容）が、まだ済んでいません。${hasMenu ? '右上の「メニュー」' : '下の「LARU CALL の設定」'}から進められます。`, 'info', 'call-setup-note');
}

function receptionItem(r: Reception, t: Ticket, reloadList: () => unknown): HTMLElement {
  const who = r.callerName ? honor(r.callerName) : r.callerNumber || '番号の通知なし';
  return h('button', { type: 'button', class: `item two svc-call${r.handled ? '' : ' unread'}`, 'data-testid': 'reception-row', 'data-id': r.id, onClick: () => enter(t, (back) => receptionScreen(r.id, back), reloadList) },
    serviceChip('call'),
    h('span', { class: 'item-main' },
      h('span', { class: 'item-title', text: r.title || 'お電話の受付' }),
      h('span', { class: 'item-meta', text: [who, when(r.at)].filter(Boolean).join('・') })),
    r.handled ? icon('chevron', 18) : receptionPill(r));
}
/** 受付の札：対応中（だれかが受け持っている）＝うすい塗り・未対応＝塗り（折り返しが要るものは「折り返し」）・完了と対応不要＝線だけ */
function receptionPill(r: Reception): HTMLElement {
  if (r.status === 'taken') return h('span', { class: 'pill-soft', text: r.statusLabel || '対応中' });
  if (r.handled) return h('span', { class: 'pill-quiet', text: r.statusLabel || '対応済み' });
  return h('span', { class: 'pill-solid', text: r.callback ? '折り返し' : r.statusLabel || '未対応' });
}

/** 受付のしぼり込み：open＝だれも手を付けていない（Web の未対応と同じ）・taken＝対応中（larubot の 31 回目の 1-1） */
type CallState = 'all' | 'open' | 'taken';
async function callScreen(o: { state?: CallState; quiet?: boolean } = {}) {
  const state: CallState = o.state === 'open' || o.state === 'taken' ? o.state : 'all';
  const quiet = o.quiet === true;
  const t = begin(quiet);
  site = null;
  const reload = (q: boolean, next: CallState = state) => callScreen({ state: next, quiet: q });
  const got = await openService('call', t, quiet, () => reload(false), (cid) => laruData.receptions(cid, { state }));
  if (!got) return;
  const { cid, services, menu, list, before } = got;
  const call = services?.call ?? null;
  const hasMenu = menuGroups(menu, 'call').length > 0;
  const row = (r: Reception) => receptionItem(r, t, () => reload(false));
  const rows = h('ul', { class: 'items', 'data-testid': 'receptions' }, ...list.items.map((r) => h('li', {}, row(r))));
  const only = (v: CallState) => { if (v === state) return; rows.classList.add('dim'); void reload(true, v); };   // しぼり込み（上の数を押しても同じ）
  const whole = state === 'all' && !list.next;   // 一覧が全部そろっているときだけ、数えて補う
  const taken = list.counts.taken !== undefined;  // 対応中を数える larubot（31 回目）だけ、しぼり込みに「対応中」を出す
  page({ title: 'LARU CALL', eyebrow: '電話', tab: 'call', refresh: () => reload(true), keep: quiet,
    // メニューは、出ていれば契約前でも出す（契約前にこの一覧が出るのは、見本の会社だけ。ご契約前であることは、すぐ下の知らせに書いてある）
    pill: hasMenu ? menuPill('call') : before ? tag('ご契約前', 'muted') : h('button', { type: 'button', class: 'pill-button', 'data-testid': 'call-setup-top', onClick: () => void openCallSetup(cid) }, '設定') },
    before ? beforeNote('call') : planLine('call', services),
    call?.limit === 'reached' ? callStatusNote(call, 'tab') : null,
    before ? null : callSetupNote(call, hasMenu),
    list.sample ? sampleLine() : null,
    whole && !list.items.length && !before ? firstUse(t, 'call', menu, () => reload(false), [
      { screen: 'call.onboarding', title: '電話の受け付けをはじめる', sub: '番号・受付の内容・つなぎ先を、順に決めます。' },
      { screen: 'call.qa', title: 'AI に答えを教える', sub: 'よく聞かれることと、その答えを入れます。' },
      { screen: 'call.routing', title: '人につなぐときの決まり', sub: 'だれに・いつ電話をつなぐかを決めます。' },
    ]) : null,
    statRow(
      ['今日の受付', shown(list.counts.today ?? (whole ? list.items.filter((x) => sameDay(x.at)).length : undefined))],
      ['未対応', shown(list.counts.open ?? (whole ? list.items.filter((x) => !x.handled).length : undefined)), () => only('open')],
      ...(taken ? [['対応中', shown(list.counts.taken), () => only('taken')] as [string, string, () => void]] : [])),
    filterBar('受付のしぼり込み', taken ? [['all', 'すべて'], ['open', '未対応'], ['taken', '対応中']] : [['all', 'すべて'], ['open', '未対応']], state, (v) => only(v as CallState)),
    list.items.length || list.next ? rows : h('p', { class: 'empty-line', 'data-testid': 'receptions-empty', text: state === 'open' ? '未対応の受付はありません。' : state === 'taken' ? '対応中の受付はありません。' : '受付はまだありません。お電話があると、ここに並びます。' }),
    moreRow(t, rows, list.next, (cursor) => laruData.receptions(cid, { state, before: cursor }), row),
    serviceFooter('call', cid, services, before, menu));
}

async function receptionScreen(id: string, back: Back, o: { quiet?: boolean; changed?: boolean } = {}) {
  const t = begin(o.quiet);
  site = null;
  let changed = o.changed === true;              // 「対応済み」を変えたら、戻るときに一覧を読み直す
  const frame = (...body: Body) => page({ title: '受付票', eyebrow: '電話', tab: 'call', back: () => back(changed), refresh: () => receptionScreen(id, back, { quiet: true, changed }), keep: o.quiet }, ...body);
  const again = () => void receptionScreen(id, back, { changed });
  if (!o.quiet) frame(note(LOADING));
  const cid = laruAuth.companyNow();
  if (!cid) { take(t); return detailFail(NO_COMPANY, frame, again); }
  const r = await laruData.reception(cid, id);
  if (!live(t)) return;
  if (!r.ok && r.reason === 'error' && !r.relogin && stay(t)) return;
  take(t);
  if (!r.ok) return detailFail(r, frame, again);
  const render = (d: ReceptionDetail, message = '') => {
    const who = d.callerName ? honor(d.callerName) : d.callerNumber ? null : '番号の通知なし';
    // かける先：折り返し先の番号（中身では、そのままの番号が入る）。マスクした番号・番号なしのときは、ボタンを出さない
    const number = dialable(d.callbackNumber) ? d.callbackNumber : d.callerNumber;
    const dial = dialable(number);
    const status = h('p', { class: 'note info', role: 'status', 'data-testid': 'reception-note', text: message, hidden: !message || undefined });
    // 「対応不要」の電話は、can_reopen のときだけ「対応が要る（未対応にする）」を出す（larubot の 39 回目の 2 章。Web の「対応が要る」と同じ）
    const toggle = (d.status === 'none' ? d.canReopen : d.canHandle) ? h('button', { type: 'button', class: d.handled ? 'secondary' : 'primary', 'data-testid': 'reception-handle',
      onClick: async (ev: Event) => {
        const btn = ev.currentTarget as HTMLButtonElement;
        btn.disabled = true;
        const res = await laruData.setHandled(cid, d.id, !d.handled);
        if (!live(t)) return;
        if (res.ok) { changed = true; return render(res.value, res.value.handled ? '対応済みにしました。' : d.status === 'none' ? '「対応が要る」に変えました。未対応の一覧に入ります。' : '未対応に戻しました。'); }
        if (res.relogin) return loginScreen(SESSION_OVER);
        btn.disabled = false;
        status.className = 'note warn'; status.textContent = res.message; status.hidden = false;
      } }, d.status === 'none' ? '対応が要る（未対応にする）' : d.handled ? '未対応に戻す' : '対応済みにする') : null;
    // 受付票の項目（larubot の並びのまま）。無ければ、お名前と電話番号だけ
    const fields = d.fields.length ? d.fields : [
      ...(d.callerName ? [{ label: 'お名前', value: honor(d.callerName) }] : []),
      ...(d.callerNumber ? [{ label: '電話番号', value: d.callerNumber }] : [])];
    const done = [d.handledBy, when(d.handledAt)].filter(Boolean).join('・');
    frame(
      h('div', { class: 'detail-head', 'data-testid': 'reception' },
        h('div', { class: 'detail-pills' }, receptionPill(d), d.sample ? sampleTag() : null),
        h('h2', { class: 'detail-title', text: d.title || 'お電話の受付' }),
        h('p', { class: 'detail-meta', text: [who, when(d.at), talkTime(d.durationSec)].filter(Boolean).join('・') })),
      status,
      fields.length ? h('section', { class: 'card', 'aria-label': '受付票' },
        h('h2', { class: 'card-title', text: '受付票' }),
        h('dl', { class: 'kv flat', 'data-testid': 'reception-fields' }, ...fields.flatMap((f) => [h('dt', { text: f.label }), h('dd', { text: f.value })]))) : null,
      d.summary ? h('section', { class: 'card', 'aria-label': 'AI のまとめ' },
        h('h2', { class: 'card-title', text: 'AI のまとめ' }),
        h('p', { class: 'text-block', 'data-testid': 'reception-summary', text: d.summary })) : null,
      d.transcript ? h('details', { class: 'card fold', 'data-testid': 'reception-transcript' },
        h('summary', { text: '会話の記録' }),
        talk(d.transcript.map((m) => ({ side: m.who === 'caller' ? 'them' as const : 'us' as const, who: m.who === 'caller' ? 'お客さま' : m.who === 'ai' ? 'AI' : '担当者', text: m.text })))) : null,
      h('div', { class: 'detail-actions' },
        dial ? h('button', { type: 'button', class: 'secondary with-icon', 'data-testid': 'reception-call', onClick: () => { location.href = `tel:${dial}`; } }, icon('call', 18), `${number} に電話をかける`) : null,
        toggle),
      d.status === 'taken' && d.handledBy ? h('p', { class: 'hint', 'data-testid': 'reception-taken', text: `対応中：${d.handledBy}` }) : null,
      d.handled && done ? h('p', { class: 'hint', 'data-testid': 'reception-done', text: `${d.statusLabel || '対応済み'}：${done}` }) : null,
      reportLink(t, `call:${d.id}`, again));
  };
  render(r.value);
}

/* ── チャット（LARUbot）：会話の一覧・中身（返信は、larubot が「できる」と答えた会話だけ） ── */
/**
 * 会話を開いたら既読にする口（larubot の G-1：POST …/read）が、この会社で使えるか。null：まだ分からない。
 * 使えない（404）と分かったら、未読の印は出さない（開いても消えない印は、出さないほうがよい）。会社を替えたら、分からないに戻す
 */
let chatRead: { cid: string; works: boolean; at: number } | null = null;
/** 既読の口が「使えない」と分かっているか（10 分たったら、もう一度ためす：larubot が口を出したあとに気づけるように） */
const chatReadOff = (cid: string | null) => !!chatRead && chatRead.cid === cid && !chatRead.works && Date.now() - chatRead.at < 10 * 60_000;
function conversationItem(c: Conversation, t: Ticket, reloadList: () => unknown): HTMLElement {
  const meta = [c.visitorName ? honor(c.visitorName) : null, channelLabel(c.channel), when(c.at)].filter(Boolean).join('・');
  // 枠で目立たせるのは「担当者待ち」。まだ読んでいない会話には、題の前に小さな点を付ける（開くと既読になる）
  const cid = laruAuth.companyNow();
  let unread = c.unread;
  const dot = unread && !chatReadOff(cid) ? h('span', { class: 'unread-dot', role: 'img', 'aria-label': '未読' }) : null;
  // 開いて既読にしたら、この行の点だけを消す（一覧・ホームは読み直さない。戻ったとき、出ていたままの画面に戻る）
  const seen = () => { unread = false; dot?.remove(); row.removeAttribute('data-unread'); };
  const row: HTMLElement = h('button', { type: 'button', class: `item two svc-chat${c.open ? ' unread' : ''}`, 'data-testid': 'conversation-row', 'data-id': c.id, 'data-unread': dot ? '1' : undefined,
    onClick: () => enter(t, (back) => conversationScreen(c.id, back, unread ? seen : undefined), reloadList) },
    serviceChip('chat'),
    h('span', { class: 'item-main' },
      h('span', { class: 'item-title' }, dot, c.preview || 'チャットの会話'),
      h('span', { class: 'item-meta', text: meta })),
    c.open ? h('span', { class: 'pill-solid', text: '担当者待ち' }) : c.blocked ? h('span', { class: 'pill-quiet', 'data-testid': 'conversation-blocked', text: '停止中' }) : icon('chevron', 18));
  return row;
}

/* ── フォームの受付（LARUbot の Web フォームから届いた問い合わせ。読み方は src/form-receipts.ts）。2026-12-23 ──
  チャットの画面のいちばん上・ホームの「対応が必要」・HP の「問い合わせ」から開く。larubot のメニューに「Web フォーム」がある会社だけ
*/
/** list：larubot の一覧の口から。book：画面の記述から（fresh：この端末でまだ見ていない受付） */
type FormsNow = { kind: 'list'; list: Listing<FormReceipt> } | { kind: 'book'; book: FormBook; fresh: Set<string> };
let formsKept: { cid: string; at: number; value: FormsNow } | null = null;
/** 一覧の口が無かった会社（30 分は、画面の記述から読む。larubot が口を出したあとに気づけるように、ずっとは覚えない） */
const formsNoList = new Map<string, number>();
/** 受付を見られない人（一覧の口が 403）：その会社では「フォームの受付」の行を出さない（30 分。権限が変わったあとに気づけるように、ずっとは覚えない）。42 回目の 2 */
const formsDenied = new Map<string, number>();
const formsHidden = (cid: string | null) => !!cid && Date.now() - (formsDenied.get(cid) ?? 0) < 30 * 60_000;
const hasForms = (menu: Menu | null) => !formsHidden(laruAuth.companyNow())
  && menuGroups(menu, 'chat').some((g) => g.items.some((it) => (it.screen === FORMS_SCREEN || it.screen === 'bot.crm.form_receipts') && !it.locked));
/** kept：少し前に読んだものがあれば、それでよい（ホーム → チャットと続けて開いたとき） */
async function readForms(cid: string, o: { state?: ListState; kept?: boolean } = {}): Promise<DataResult<FormsNow>> {
  const state = o.state ?? 'all';
  if (o.kept && formsKept?.cid === cid && Date.now() - formsKept.at < 20_000) return { ok: true, value: formsKept.value };
  const keep = (value: FormsNow): DataResult<FormsNow> => { if (state === 'all' || value.kind === 'book') formsKept = { cid, at: Date.now(), value }; return { ok: true, value }; };
  if (Date.now() - (formsNoList.get(cid) ?? 0) > 30 * 60_000) {
    const r = await laruData.formReceipts(cid, { state });
    if (r.ok) { formsDenied.delete(cid); return keep({ kind: 'list', list: r.value }); }
    if (r.reason === 'denied') formsDenied.set(cid, Date.now());
    if (r.reason !== 'unavailable') return r;
    formsNoList.set(cid, Date.now());
  }
  const r = await readFormBook(laruScreens, cid);
  if (!r.ok) return r;
  const seen = readSeen(await appStore.get(seenKey(cid)).catch(() => null));
  // この端末ではじめて読んだとき：いまある分は見たものとして控える（これから届く分だけを「新着」と数える）
  if (!seen && !r.value.sample) await appStore.set(seenKey(cid), writeSeen(r.value, null)).catch(() => undefined);
  return keep({ kind: 'book', book: r.value, fresh: freshKeys(r.value, seen) });
}
/** まだ手を付けていない数（一覧の口：未対応の数・画面の記述：この端末でまだ見ていない数） */
const formsWaiting = (f: FormsNow): number => (f.kind === 'book' ? f.fresh.size : Math.max(f.list.counts.open ?? 0, f.list.items.filter((x) => x.handled === false).length));
const formsMark = (f: FormsNow) => (f.kind === 'book' ? '新着' : '未対応');

/** チャットの画面の上の行：フォームの受付へ。数は、あとから届いたら入れる（行の高さは変わらない）。fresh：引いて更新・知らせが届いたときは、控えを使わずに読む */
function formsRow(t: Ticket, menu: Menu | null, fresh: boolean, reload: () => unknown): HTMLElement | null {
  const cid = laruAuth.companyNow();
  if (!cid || !hasForms(menu)) return null;
  const count = h('span', { class: 'pill-solid', hidden: true, 'data-testid': 'forms-count' });
  const arrow = icon('chevron', 18);
  const row = h('button', { type: 'button', class: 'item two svc-chat', 'data-testid': 'forms-open', onClick: () => enter(t, (back) => formReceiptsScreen(back), reload) },
    h('span', { class: 'chip-icon', 'aria-hidden': 'true' }, icon('form', 20)),
    h('span', { class: 'item-main' }, h('span', { class: 'item-title', text: 'フォームの受付' }), h('span', { class: 'item-meta', text: 'Web フォームに届いた問い合わせ' })),
    count, arrow);
  const list = h('ul', { class: 'items' }, h('li', {}, row));
  void readForms(cid, { kept: !fresh }).then((r) => {
    // 受付を見られない人（403）：行ごと消す（押しても、何も見られないため）
    if (!r.ok && r.reason === 'denied') { list.remove(); return; }
    const n = r.ok ? formsWaiting(r.value) : 0;
    if (!r.ok || !n || !live(t)) return;
    count.textContent = `${formsMark(r.value)} ${n}`; count.hidden = false; arrow.remove(); row.classList.add('unread');
  }, () => undefined);
  return list;
}
/** 受付 1 件の行（一覧の口があるとき）。押すと、larubot の受付の画面 */
function formItem(x: FormReceipt, t: Ticket, reload: () => unknown): HTMLElement {
  // 枠と印で目立たせるのは「未対応」。この人がまだ開いていない受付には、題の前に小さな点を付ける（開くと、larubot の側で既読になる。会話の一覧と同じ）
  const waiting = x.handled === false;
  const dot = x.unread ? h('span', { class: 'unread-dot', role: 'img', 'aria-label': '未読' }) : null;
  const meta = [x.name ? honor(x.name) : null, x.form ? `フォーム「${x.form}」` : 'フォーム', when(x.at)].filter(Boolean).join('・');
  const cls = `item two svc-chat${waiting ? ' unread' : ''}`;
  const chip = h('span', { class: 'chip-icon', 'aria-hidden': 'true' }, icon('form', 20));
  // 中身を見られない人（larubot が、名前と書き出しを返さない）：届いたことは分かるように行は出すが、開けない
  if (!x.canView) {
    return h('div', { class: cls, 'data-testid': 'form-receipt', 'data-id': x.id, 'data-locked': '1', 'data-unread': dot ? '1' : undefined },
      chip,
      h('span', { class: 'item-main' },
        h('span', { class: 'item-title' }, dot, 'フォームの受付'),
        h('span', { class: 'item-meta', text: `${meta}・中身は、権限のある人だけが見られます` })),
      waiting ? h('span', { class: 'pill-solid', text: '未対応' }) : null);
  }
  // 受付の画面が開けたら（larubot の側で既読になる）、この行の点だけを消す。何も変えずに戻ったときは、一覧を読み直さないため（会話の一覧と同じ）
  const seen = () => { dot?.remove(); row.removeAttribute('data-unread'); return null; };
  const row: HTMLElement = h('button', { type: 'button', class: cls, 'data-testid': 'form-receipt', 'data-id': x.id, 'data-unread': dot ? '1' : undefined,
    onClick: () => enter(t, (back) => laruScreen('chat', 'bot.crm.form_receipt', { id: x.id }, back, { title: 'フォームの受付', view: dot ? seen : undefined }), reload) },
    chip,
    h('span', { class: 'item-main' },
      h('span', { class: 'item-title' }, dot, x.preview || 'フォームの受付'),
      h('span', { class: 'item-meta', text: meta })),
    waiting ? h('span', { class: 'pill-solid', text: '未対応' }) : icon('chevron', 18));
  return row;
}
/** ホームの行（画面の記述から読んだとき）：新しい受付が何件あるか。押すと、フォームの受付 */
function formsNewItem(f: Extract<FormsNow, { kind: 'book' }>, t: Ticket, reload: () => unknown): HTMLElement {
  const newest = f.book.forms.flatMap((x) => x.rows.filter((r) => f.fresh.has(`${x.id}/${r.id}`)).map((r) => ({ form: x.title, r })))[0];
  return h('button', { type: 'button', class: 'item two svc-chat unread', 'data-testid': 'forms-new', onClick: () => enter(t, (back) => formReceiptsScreen(back), reload) },
    h('span', { class: 'chip-icon', 'aria-hidden': 'true' }, icon('form', 20)),
    h('span', { class: 'item-main' },
      h('span', { class: 'item-title', text: `フォームに、新しい受付が ${f.fresh.size} 件` }),
      newest ? h('span', { class: 'item-meta', text: [newest.r.title, newest.r.meta].filter(Boolean).join('・') }) : null),
    h('span', { class: 'pill-solid', text: '新着' }));
}
/** フォームの受付の画面 */
async function formReceiptsScreen(back: Back, o: { state?: ListState; quiet?: boolean; changed?: boolean } = {}): Promise<void> {
  const state: ListState = o.state === 'open' ? 'open' : 'all';
  const t = begin(o.quiet);
  site = null;
  let changed = o.changed === true;              // 見た・対応した：戻ったとき、前の画面の数を読み直す
  const again = (quiet: boolean, next: ListState = state) => formReceiptsScreen(back, { state: next, quiet, changed });
  const frame = (...body: Body) => page({ title: 'フォームの受付', eyebrow: 'チャット', tab: 'chat', back: () => back(changed), refresh: () => again(true), keep: o.quiet }, ...body);
  if (!o.quiet) frame(note(LOADING));
  const cid = laruAuth.companyNow();
  const [r, own] = await Promise.all([cid ? readForms(cid, { state }) : NO_COMPANY, ownSite()]);
  if (!live(t)) return;
  if (!r.ok && r.reason === 'error' && !r.relogin && stay(t)) return;
  take(t);
  if (!r.ok || !cid) return detailFail(r.ok ? NO_COMPANY : r, frame, () => void again(false));
  const now = r.value;
  const open = (name: string, params: Record<string, string>, title: string, svc: ScreenSvc = 'chat') => () => enter(t, (b) => laruScreen(svc, name, params, b, { title }), () => again(true));
  // 下の入口：フォームそのもの（URL・項目・自動返信）と、LARU HP のサイトのフォームに届いた分（別の所にあるので、迷わないように）
  const manage = open(FORMS_SCREEN, {}, 'Web フォーム');
  const more = (made = true) => (made || own ? h('section', { class: 'section', 'aria-label': made ? '設定・ほかの受付' : 'ほかの受付' }, h('h2', { class: 'section-title', text: made ? '設定・ほかの受付' : 'ほかの受付' }), h('ul', { class: 'items' },
    made ? h('li', {}, firstRow('forms-manage', 'フォームを作る・直す', 'フォームの URL・項目・自動返信・見た目', manage)) : null,
    own ? h('li', {}, firstRow('forms-hp', 'ホームページの問い合わせ', `「${own.name}」のサイトのフォームに届いた分`, open('hp.contacts', { site: own.id }, '問い合わせ', 'hp'))) : null)) : null);
  if (now.kind === 'list') {
    const { list } = now;
    const row = (x: FormReceipt) => formItem(x, t, () => { changed = true; void again(true); });
    const rows = h('ul', { class: 'items', 'data-testid': 'form-receipts' }, ...list.items.map((x) => h('li', {}, row(x))));
    const known = list.counts.open !== undefined;   // 対応したかどうかを、larubot が持っている
    const only = (v: ListState) => { if (v === state) return; rows.classList.add('dim'); void again(true, v); };
    return frame(list.sample ? sampleLine() : null,
      known ? statRow(['今日の受付', shown(list.counts.today)], ['未対応', shown(list.counts.open), () => only('open')]) : null,
      known ? filterBar('受付のしぼり込み', [['all', 'すべて'], ['open', '未対応']], state, (v) => only(v as ListState)) : null,
      list.items.length || list.next ? rows : h('p', { class: 'empty-line', 'data-testid': 'form-receipts-empty', text: state === 'open' ? '未対応の受付はありません。' : FORMS_NONE }),
      moreRow(t, rows, list.next, (cursor) => laruData.formReceipts(cid, { state, before: cursor }), row),
      more());
  }
  // 見た：この端末の「新着」を消す（次に届いた分から、また数える）
  if (now.fresh.size) { changed = true; formsKept = { cid, at: Date.now(), value: { ...now, fresh: new Set() } }; }
  if (!now.book.sample) void appStore.get(seenKey(cid)).catch(() => null).then((raw) => appStore.set(seenKey(cid), writeSeen(now.book, readSeen(raw)))).catch(() => undefined);
  const { book } = now;
  const host: ScreenHost = {
    params: {}, partial: true, live: () => live(t), relogin: () => loginScreen(SESSION_OVER), dirty: () => undefined, changed: () => { changed = true; },
    upload: async () => ({ ok: false, message: 'ここでは、ファイルを足せません。' }),
    run: (call, json) => laruScreens.run(cid, call, json),
    allowAi: ensureAi,
    more: async () => ({ ok: false, reason: 'error', message: '' }),
    reload: (_p, m) => { if (m) toast(m); void again(true); },
    replace: (_s, m) => { changed = true; if (m) toast(m); void again(true); },   // 行の操作のあと：いちばん新しい一覧を読み直す
    leave: async () => true,
    back: (_c, m) => { changed = true; if (m) toast(m); void again(true); },
    open: (ref, m) => { if (m) toast(m); openRef(t, 'chat', ref, () => { changed = true; void again(true); }); },
  };
  frame(...(book.forms.length ? renderScreen(bookScreen(book, now.fresh), host, null)
    : book.rest > 0 ? [h('p', { class: 'lead', 'data-testid': 'form-receipts-pick', text: 'フォームを選ぶと、届いた受付を見られます。' }), h('button', { type: 'button', class: 'primary', 'data-testid': 'forms-first', onClick: manage }, 'フォームを選ぶ')]
    : [h('p', { class: 'empty-line', 'data-testid': 'form-receipts-empty', text: 'Web フォームは、まだありません。フォームを作って、URL をホームページや SNS に貼ると、届いた問い合わせがここに並びます。' }),
      h('button', { type: 'button', class: 'primary', 'data-testid': 'forms-first', onClick: manage }, 'フォームを作る')]),
    book.rest > 0 && book.forms.length ? h('p', { class: 'hint', text: `ほかに ${book.rest} 個のフォームがあります。「フォームを作る・直す」から選ぶと、受付を見られます。` }) : null,
    more(book.forms.length > 0));
}
const FORMS_NONE = '受付はまだありません。フォームの URL をホームページや SNS に貼ると、届いた問い合わせがここに並びます。';

async function chatScreen(o: { state?: ListState; quiet?: boolean } = {}) {
  const state: ListState = o.state === 'open' ? 'open' : 'all';
  const quiet = o.quiet === true;
  const t = begin(quiet);
  site = null;
  const reload = (q: boolean, next: ListState = state) => chatScreen({ state: next, quiet: q });
  const got = await openService('chat', t, quiet, () => reload(false), (cid) => laruData.conversations(cid, { state }));
  if (!got) return;
  const { cid, services, menu, list, before } = got;
  const row = (c: Conversation) => conversationItem(c, t, () => reload(false));
  const rows = h('ul', { class: 'items', 'data-testid': 'conversations' }, ...list.items.map((c) => h('li', {}, row(c))));
  const only = (v: ListState) => { if (v === state) return; rows.classList.add('dim'); void reload(true, v); };   // しぼり込み（上の数を押しても同じ）
  const whole = state === 'all' && !list.next;
  const fresh = whole && !list.items.length && !before;         // 会話が、まだ 1 件も無い
  const mine = fresh && menuGroups(menu, 'chat').length ? await ownSite() : null;
  if (!live(t)) return;
  page({ title: 'LARUbot', eyebrow: 'チャット', tab: 'chat', refresh: () => reload(true), keep: quiet, pill: menuGroups(menu, 'chat').length ? menuPill('chat') : before ? tag('ご契約前', 'muted') : null },
    before ? beforeNote('chat') : planLine('chat', services),
    services?.agency && services.agency.state !== 'active' ? note(clientStateText(services.agency), 'warn', 'chat-client-off') : null,
    services?.bot?.limit === 'reached' ? note(services.agency ? CLIENT_LIMIT : CHAT_LIMIT, 'warn', 'chat-limit')
      : services?.bot?.ai_replies?.level === 'warn' ? note(`今月の AI の返事は、残り ${count(services.bot.ai_replies.left)} 回です（${count(services.bot.ai_replies.included)} 回のうち）。来月1日に、0 から数え直します。`, 'info', 'chat-limit-near') : null,
    list.sample ? sampleLine() : null,
    fresh ? firstUse(t, 'chat', menu, () => reload(false), [
      { screen: 'bot.qa', title: 'AI に答えを教える', sub: 'よく聞かれることと、その答えを入れます。' },
      { screen: 'bot.settings', title: 'あいさつと見た目を決める', sub: 'お客さまに見える、チャットの窓の設定です。' },
      ...(mine ? [{ el: firstRow('first-hp.laru', 'ホームページにチャットを出す', `「${mine.name}」のサイトに、チャットの窓を出します。`,
        () => enter(t, (back) => laruScreen('hp', 'hp.laru', { site: mine.id }, back, { title: 'チャットと SEO の記事' }), () => reload(false))) }] : []),
      { screen: 'bot.install', title: mine ? 'ほかのホームページに置く' : 'ホームページにチャットを置く', sub: 'サイトに貼るタグと、置き方を見られます。' },
    ]) : null,
    statRow(
      ['今日の会話', shown(list.counts.today ?? (whole ? list.items.filter((x) => sameDay(x.at)).length : undefined))],
      ['担当者待ち', shown(list.counts.open ?? (whole ? list.items.filter((x) => x.open).length : undefined)), () => only('open')]),
    formsRow(t, menu, quiet, () => reload(false)),
    filterBar('会話のしぼり込み', [['all', 'すべて'], ['open', '担当者待ち']], state, (v) => only(v as ListState)),
    list.items.length || list.next ? rows : h('p', { class: 'empty-line', 'data-testid': 'conversations-empty', text: state === 'open' ? '担当者待ちの会話はありません。' : '会話はまだありません。お客さまがチャットで話しかけると、ここに並びます。' }),
    moreRow(t, rows, list.next, (cursor) => laruData.conversations(cid, { state, before: cursor }), row),
    serviceFooter('chat', cid, services, before, menu));
}

/** いまの会社での自分の権限（admin・member・readonly）。分からなければ null（そのときは操作を出し、断りは larubot の答えに任せる） */
let permCache: { cid: string; perm: string | null; at: number } | null = null;
async function permOf(cid: string): Promise<string | null> {
  if (permCache && permCache.cid === cid && Date.now() - permCache.at < 10 * 60_000) return permCache.perm;
  try {
    const perm = (await laruAuth.companies()).find((c) => c.cid === cid)?.perm ?? null;
    permCache = { cid, perm, at: Date.now() };
    return perm;
  } catch { return null; }
}
/** 会話の状態の札（larubot の status_label の言葉をそのまま。届かない古い形は「担当者待ち」か「AI・担当者が回答」） */
function chatStatusPill(d: ConversationDetail): HTMLElement {
  const staffed = d.messages.some((m) => m.who === 'staff');
  if (!d.status) return d.open ? h('span', { class: 'pill-solid', text: '担当者待ち' }) : h('span', { class: 'pill-quiet', text: staffed ? '担当者が回答' : 'AIが回答' });
  const label = d.statusLabel ?? { ai: 'AIが対応中', waiting: '未担当', staff: '対応中', customer: 'お客様の返信待ち', done: '完了' }[d.status];
  return h('span', { class: d.status === 'waiting' ? 'pill-solid' : d.status === 'staff' || d.status === 'customer' ? 'pill-soft' : 'pill-quiet', 'data-testid': 'chat-status', text: label });
}

/** 書きかけの返信（会話ごと。戻って開き直しても残す。端末には置かない・送ったら消す・ログアウトで忘れる） */
const replyDrafts = new Map<string, string>();
let replyDraftsOf: string | null = null;       // だれの書きかけか（別の人がログインしたら捨てる）
async function conversationScreen(id: string, back: Back, onSeen?: () => void) {
  const t = begin();
  site = null;
  let changed = false;                           // 返信・操作をしたら、戻るときに一覧を読み直す
  const again = () => void conversationScreen(id, back, onSeen);
  const failFrame = (...body: Body) => page({ title: '会話', eyebrow: 'チャット', tab: 'chat', back: () => back(changed), refresh: again }, ...body);
  failFrame(note(LOADING));
  const cid = laruAuth.companyNow();
  if (!cid) return detailFail(NO_COMPANY, failFrame, again);
  const [r, perm] = await Promise.all([laruData.conversation(cid, id), permOf(cid)]);
  if (!live(t)) return;
  if (!r.ok) return detailFail(r, failFrame, again);
  // 開いたら（開いたまま新しい発言が来たときも）既読にする（見本の会話は、そのまま）。口がまだ無い会社では、何も起きない
  const seen = () => void laruData.markRead(cid, id).then((m) => {
    if (m.ok) chatRead = { cid, works: true, at: Date.now() };
    else if (m.reason === 'unavailable') chatRead = { cid, works: false, at: Date.now() };
    else return;
    onSeen?.();          // 開いた行の点を消す（口が無い会社でも：消せない点を、出したままにしない）
  });
  if ((onSeen || r.value.unread) && !r.value.sample && !chatReadOff(cid)) seen();
  // 送っている途中の返信（同じ文を送り直すときは、同じ印を使う：通信が切れて送り直しても、お客さまに二重に届かない）
  let pending: { text: string; clientId: string } | null = null;
  const newClientId = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (b) => b.toString(16).padStart(2, '0')).join('');
  // 定型文（返信の欄に入れて使う。この画面の間だけ持つ）。denied：いまのプランでは使えない
  let canned: CannedReply[] | 'denied' | 'none' | null = null;
  // 書きかけの返信（操作のあとに画面を出し直しても、戻って開き直しても、消さない）
  const draftKey = `${cid}:${id}`;
  const keepReply = (text: string) => { if (text.trim()) replyDrafts.set(draftKey, text); else replyDrafts.delete(draftKey); };
  // 返信に付ける画像（larubot に預けた file_id と、この端末だけの見た目）。送ったら外す
  let photo: { fileId: string; preview: string } | null = null;
  let photoBusy = false;
  const dropPhoto = () => { if (photo) URL.revokeObjectURL(photo.preview); photo = null; };

  /** 操作（受け持つ・担当を変える・メモ・完了・再開・AI に戻す）。答えの会話で出し直す。重なった（409）ら読み直して文を出す */
  const operate = async (btn: HTMLButtonElement | null, run: () => Promise<DataResult<ConversationDetail>>, done: string): Promise<string | null> => {
    btn?.setAttribute('disabled', '');
    working++;                                   // 操作の答えと、開いたままの読み直しが入れ違わないように
    const res = await run().finally(() => { working--; });
    if (!live(t)) return null;
    if (res.ok) { changed = true; render(res.value); toast(done); return null; }
    if (res.relogin) { void loginScreen(SESSION_OVER); return null; }
    if (res.conflict) {
      changed = true;
      const fresh = await laruData.conversation(cid, id);
      if (!live(t)) return null;
      if (fresh.ok) { render(fresh.value, false, res.message); return null; }
    }
    btn?.removeAttribute('disabled');
    return res.message || 'できませんでした。時間をおいて、もう一度お試しください。';
  };

  /** 迷惑な相手を止める（larubot の 38 回目の 2-4）。どこまで止まるかは、larubot の説明（block_help）をそのまま出して確かめる */
  const BLOCK_HELP = 'これからこの相手が書いても、AI は答えず、会話にも残らず、お知らせも届きません。この会話は完了になります（これまでの記録は残ります）。';
  const block = async () => {
    if (!(await confirmSheet({ title: 'この相手を止める', text: current.blockHelp ?? BLOCK_HELP, ok: '止める', danger: true })) || !live(t)) return;
    const message = await operate(null, () => laruData.block(cid, id), 'この相手を止めました。');
    if (message) toast(message);
  };
  const unblock = async (btn: HTMLButtonElement | null) => {
    const message = await operate(btn, () => laruData.block(cid, id, true), 'もう一度受け付けるようにしました。');
    if (message) toast(message);
  };
  /** 見出しの右の「…」：この相手を止める・もう一度受け付ける・報告する（いつ押しても、いまの会話の様子で出す） */
  const moreButton = h('button', { type: 'button', class: 'pill-button more', 'aria-label': 'この会話のメニュー', 'data-testid': 'chat-more',
    onClick: () => {
      const canBlock = current.canBlock && perm !== 'readonly';
      const s = openSheet({ title: 'この会話のメニュー', testid: 'chat-more-sheet' },
        h('div', { class: 'sheet-actions' },
          canBlock && !current.blocked ? h('button', { type: 'button', class: 'secondary danger', 'data-testid': 'chat-block', onClick: () => { s.close(); void block(); } }, 'この相手を止める') : null,
          canBlock && current.blocked ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'chat-unblock-menu', onClick: () => { s.close(); void unblock(null); } }, 'もう一度受け付ける') : null,
          h('button', { type: 'button', class: 'secondary', 'data-testid': 'chat-report', onClick: () => { s.close(); openReport(t, `chat:${id}`, again); } }, 'AI の内容・迷惑な相手を報告する'),
          h('button', { type: 'button', class: 'ghost', onClick: () => s.close() }, 'やめる')));
    } }, h('span', { 'aria-hidden': 'true', text: '…' }));

  const opsCard = (d: ConversationDetail): HTMLElement | null => {
    // 見本の会話（審査用の会社）でも出す：larubot は見本の印に書くだけで、だれにも届かない（31 回目の 1-4・6 章）
    if (!d.ops || perm === 'readonly') return null;
    const msg = h('p', { class: 'note warn', role: 'alert', 'data-testid': 'chat-ops-error', hidden: true });
    const fail = (m: string | null) => { if (m) { msg.textContent = m; msg.hidden = false; } };
    const btn = (label: string, testid: string, onClick: (b: HTMLButtonElement) => void, cls = 'secondary') => {
      const b = h('button', { type: 'button', class: cls, 'data-testid': testid }, label) as HTMLButtonElement;
      b.addEventListener('click', () => { msg.hidden = true; onClick(b); });
      return b;
    };
    // 止めている相手の会話では、返信・担当・再開は 409 になる（larubot の 38 回目の 2-4）。社内メモだけ出す
    const open = d.status !== 'done' && !d.blocked;
    const buttons = [
      open && !d.assignee ? btn('自分が受け持つ', 'chat-claim', (b) => void operate(b, () => laruData.claim(cid, id), '受け持ちました。').then(fail), 'primary') : null,
      open && d.members.length ? btn('担当を変える', 'chat-reassign', () => {
        const choices = d.members.filter((m) => m.id !== d.assignee?.id);
        if (!choices.length) return fail('ほかに担当にできる方がいません。');
        const s = openSheet({ title: '担当を変える', text: '選んだ方が、この会話の担当になります。', testid: 'chat-reassign-sheet' },
          h('ul', { class: 'list' }, ...choices.map((m) => h('li', {}, h('button', { type: 'button', class: 'row', 'data-testid': 'chat-reassign-pick', 'data-id': m.id,
            onClick: () => { s.close(); void operate(null, () => laruData.reassign(cid, id, m.id), `担当を ${m.name} さんに変えました。`).then(fail); } },
          h('span', { class: 'row-main' }, h('span', { class: 'name', text: m.name })), icon('chevron', 18))))),
          h('div', { class: 'sheet-actions' }, h('button', { type: 'button', class: 'secondary', onClick: () => s.close() }, 'やめる')));
      }) : null,
      open ? btn('完了にする', 'chat-resolve', (b) => void operate(b, () => laruData.resolve(cid, id), '完了にしました。').then(fail))
        : d.blocked ? null : btn('再開する', 'chat-reopen', (b) => void operate(b, () => laruData.resolve(cid, id, true), '再開しました。').then(fail)),
      d.blocked ? null : d.status === 'waiting' || d.status === 'staff' || d.status === 'customer' ? btn('AI に戻す', 'chat-release', (b) => void (async () => {
        if (!(await ensureAi()) || !live(t)) return;
        if (!(await confirmSheet({ title: 'AI に戻す', text: '担当を外して、この会話を AI の対応に戻します。', ok: 'AI に戻す' })) || !live(t)) return;
        fail(await operate(b, () => laruData.release(cid, id), 'AI の対応に戻しました。'));
      })()) : null,
      btn('メモを残す', 'chat-memo', () => {
        const area = growing(h('textarea', { rows: 4, maxlength: '4000', 'aria-label': '社内メモ', placeholder: '例：折り返しは夕方希望', 'data-testid': 'chat-memo-text' }) as HTMLTextAreaElement);
        const err = h('p', { class: 'note warn', role: 'alert', hidden: true });
        const ok = h('button', { type: 'submit', class: 'primary', 'data-testid': 'chat-memo-save' }, '残す') as HTMLButtonElement;
        const form = h('form', { class: 'sheet-form', novalidate: 'true' }, area, err,
          h('div', { class: 'sheet-actions' }, ok, h('button', { type: 'button', class: 'secondary', onClick: () => s.close() }, 'やめる')));
        const s = openSheet({ title: '社内メモ', text: 'お客様には見えません。担当の方どうしの申し送りに使います。', testid: 'chat-memo-sheet' }, form);
        form.addEventListener('submit', (ev) => {
          ev.preventDefault();
          const text = area.value.trim();
          if (!text) { err.textContent = 'メモを入れてください。'; err.hidden = false; return; }
          void operate(ok, () => laruData.memo(cid, id, text), 'メモを残しました。').then((m) => { if (m) { err.textContent = m; err.hidden = false; } else s.close(); });
        });
        setTimeout(() => area.focus(), 50);
      }),
    ].filter((x): x is HTMLButtonElement => !!x);
    const who = d.assignee ? `${d.assignee.name}${d.assignee.me ? '（あなた）' : ''}` : 'まだいません';
    return h('section', { class: 'card chat-ops', 'data-testid': 'chat-ops' },
      h('div', { class: 'chat-ops-head' }, h('span', { class: 'field-label', text: '担当' }), h('span', { 'data-testid': 'chat-assignee', text: who })),
      h('div', { class: 'action-wrap' }, ...buttons), msg);
  };

  /** メモを直す：書いた本人だけ（can_edit）。答えの会話で出し直す */
  const editMemo = (m: ChatMemo) => {
    if (!m.id) return;
    const memoId = m.id;
    const area = growing(h('textarea', { rows: 4, maxlength: '4000', 'aria-label': '社内メモ', 'data-testid': 'chat-memo-edit-text' }) as HTMLTextAreaElement);
    area.value = m.text;
    const err = h('p', { class: 'note warn', role: 'alert', hidden: true });
    const ok = h('button', { type: 'submit', class: 'primary', 'data-testid': 'chat-memo-edit-save' }, '直す') as HTMLButtonElement;
    const form = h('form', { class: 'sheet-form', novalidate: 'true' }, area, err,
      h('div', { class: 'sheet-actions' }, ok, h('button', { type: 'button', class: 'secondary', onClick: () => s.close() }, 'やめる')));
    const s = openSheet({ title: 'メモを直す', text: 'お客様には見えません。', testid: 'chat-memo-edit-sheet' }, form);
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      const text = area.value.trim();
      if (!text) { err.textContent = 'メモを入れてください。'; err.hidden = false; return; }
      void operate(ok, () => laruData.memoEdit(cid, id, memoId, text), 'メモを直しました。').then((msg) => { if (msg) { err.textContent = msg; err.hidden = false; } else s.close(); });
    });
    setTimeout(() => area.focus(), 50);
  };
  /** メモを消す：書いた本人か会社の管理者（can_delete）。確かめてから */
  const deleteMemo = async (m: ChatMemo, btn: HTMLButtonElement, fail: (msg: string | null) => void) => {
    if (!m.id) return;
    const memoId = m.id;
    if (!(await confirmSheet({ title: 'メモを消す', text: 'このメモを消します。元には戻せません。', ok: '消す', danger: true })) || !live(t)) return;
    fail(await operate(btn, () => laruData.memoDelete(cid, id, memoId), 'メモを消しました。'));
  };
  const memosBlock = (d: ConversationDetail): HTMLElement | null => {
    if (!d.memos.length) return null;
    const msg = h('p', { class: 'note warn', role: 'alert', 'data-testid': 'chat-memo-error', hidden: true });
    const fail = (m: string | null) => { if (m) { msg.textContent = m; msg.hidden = false; } };
    const canTouch = perm !== 'readonly';
    return h('section', { class: 'section', 'data-testid': 'chat-memos' }, h('h2', { class: 'section-title', text: '社内メモ（お客様には見えません）' }), msg,
      h('ul', { class: 'list memo-list' }, ...d.memos.map((m) => {
        const edit = canTouch && m.canEdit ? h('button', { type: 'button', class: 'link', 'data-testid': 'chat-memo-edit', onClick: () => { msg.hidden = true; editMemo(m); } }, '直す') : null;
        const del = canTouch && m.canDelete ? h('button', { type: 'button', class: 'link danger', 'data-testid': 'chat-memo-delete' }, '消す') as HTMLButtonElement : null;
        del?.addEventListener('click', () => { msg.hidden = true; void deleteMemo(m, del, fail); });
        return h('li', { class: 'memo', 'data-memo-id': m.id ?? '' }, h('p', { class: 'memo-text', text: m.text }),
          h('div', { class: 'memo-foot' }, h('p', { class: 'memo-meta', text: [m.by, m.at ? when(m.at) : null].filter(Boolean).join('・') }),
            edit || del ? h('div', { class: 'memo-tools' }, edit, del) : null));
      })));
  };

  /** 定型文を選んで、返信の欄に入れる（書きかけがあれば、続けて入れる） */
  const pickCanned = async (input: HTMLTextAreaElement, btn: HTMLButtonElement, err: HTMLElement) => {
    if (canned === null) {
      btn.setAttribute('disabled', '');
      const res = await laruData.canned(cid);
      if (!live(t)) return;
      btn.removeAttribute('disabled');
      if (res.ok) canned = res.value.items.length ? res.value.items : 'none';
      else if (res.reason === 'denied') canned = 'denied';
      else { err.textContent = res.message || '定型文を読み込めませんでした。'; err.hidden = false; return; }
    }
    if (canned === 'denied') { err.textContent = '定型文は、いまのプランでは使えません。'; err.hidden = false; return; }
    if (canned === 'none') { err.textContent = '定型文はまだありません。メニューの「定型文」から足せます。'; err.hidden = false; return; }
    const list = canned;
    const s = openSheet({ title: '定型文', text: '選ぶと、返信の欄に入ります（送る前に直せます）。', testid: 'chat-canned-sheet' },
      h('ul', { class: 'list' }, ...list.map((c) => h('li', {}, h('button', { type: 'button', class: 'row', 'data-testid': 'chat-canned-pick',
        onClick: () => {
          s.close();
          input.value = input.value.trim() ? `${input.value.replace(/\s+$/, '')}\n${c.text}` : c.text;
          keepReply(input.value);
          input.dispatchEvent(new Event('input'));
          input.focus();
        } },
      h('span', { class: 'row-main' }, h('span', { class: 'name', text: c.title }), h('span', { class: 'meta', text: c.text.length > 60 ? `${c.text.slice(0, 60)}…` : c.text })))))),
      h('div', { class: 'sheet-actions' }, h('button', { type: 'button', class: 'secondary', onClick: () => s.close() }, 'やめる')));
  };

  /** 返信の欄（larubot が「できる」と答えた会話だけ） */
  const replyBox = (d: ConversationDetail): HTMLElement | null => {
    if (!d.canReply) return null;
    const input = growing(h('textarea', { id: 'chat-reply-text', rows: 2, maxlength: '4000', 'aria-label': '返信', placeholder: '担当者として返信する' }) as HTMLTextAreaElement, 7);
    input.value = replyDrafts.get(draftKey) ?? '';
    input.addEventListener('input', () => keepReply(input.value));
    const error = h('p', { class: 'note warn', role: 'alert', 'data-testid': 'chat-reply-error', hidden: true });
    const send = h('button', { type: 'submit', class: 'primary', 'data-testid': 'chat-reply-send' }, '送信');
    // 定型文：LARU OS の会話（ops）だけ（使えないプランなら、押したときに文で伝える。審査用の会社は見本の 2 つが返る）
    const cannedBtn = d.ops && canned !== 'denied'
      ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'chat-canned' }, '定型文') as HTMLButtonElement : null;
    cannedBtn?.addEventListener('click', () => { error.hidden = true; void pickCanned(input, cannedBtn, error); });
    // 画像：ホームページのチャット（ウィジェット）の会話だけ（LINE などには送れない。31 回目の 1-2。見本の会話は、見本の印に書くだけ）
    if (!d.canSendImage) dropPhoto();
    const photoBox = h('div', { class: 'reply-photo', 'data-testid': 'chat-image-preview', hidden: !photo });
    const paintPhoto = () => {
      photoBox.replaceChildren(...(photo ? [h('img', { src: photo.preview, alt: '付ける画像' }),
        h('button', { type: 'button', class: 'link danger', 'data-testid': 'chat-image-clear', onClick: () => { dropPhoto(); paintPhoto(); } }, '外す')] : []));
      photoBox.hidden = !photo;
    };
    paintPhoto();
    const imageBtn = d.canSendImage
      ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'chat-image', 'aria-label': '画像を付ける' }, '画像') as HTMLButtonElement : null;
    imageBtn?.addEventListener('click', () => void (async () => {
      if (photoBusy) return;
      error.hidden = true;
      const file = await pickReplyPhoto();
      if (!file || !live(t)) return;
      photoBusy = true; imageBtn.setAttribute('disabled', ''); send.setAttribute('disabled', '');
      imageBtn.textContent = '預けています…';
      const up = await uploadToLarubot(cid, file);
      photoBusy = false;
      if (!live(t)) return;
      imageBtn.removeAttribute('disabled'); send.removeAttribute('disabled'); imageBtn.textContent = '画像';
      if (!up.ok) { error.textContent = up.message; error.hidden = false; return; }
      dropPhoto();
      photo = { fileId: up.fileId, preview: URL.createObjectURL(file) };
      paintPhoto();
    })());
    const tools = [cannedBtn, imageBtn].filter((x): x is HTMLButtonElement => !!x);
    return h('form', { class: 'reply', 'data-testid': 'chat-reply',
      onSubmit: async (ev: Event) => {
        ev.preventDefault();
        const text = input.value.trim();
        const image = photo?.fileId ?? null;
        if ((!text && !image) || photoBusy) return;
        send.setAttribute('disabled', ''); error.hidden = true;
        const key = `${text}\u0000${image ?? ''}`;
        if (!pending || pending.text !== key) pending = { text: key, clientId: newClientId() };
        working++;
        const res = await laruData.reply(cid, d.id, text, pending.clientId, image).finally(() => { working--; });
        if (!live(t)) return;
        if (res.ok) { pending = null; replyDrafts.delete(draftKey); dropPhoto(); changed = true; return render(res.value, true); }
        if (res.relogin) return loginScreen(SESSION_OVER);
        if (res.conflict) {
          // ほかの人が担当中（送っていない）：文を出して、会話を読み直す（返信の欄は、larubot が「できる」と答えたときだけ出る）
          pending = null; changed = true;
          const again2 = await laruData.conversation(cid, d.id);
          if (!live(t)) return;
          if (again2.ok) return render(again2.value, false, res.message);
        }
        if (image) {
          // 画像を用意できなかった（503）：文だけ先に届いていることがある。会話を読み直して、届いた所を見せる（入力と画像は残す・31 回目の 1-2）
          changed = true;
          const again3 = await laruData.conversation(cid, d.id);
          if (!live(t)) return;
          if (again3.ok) return render(again3.value, false, res.message);
        }
        send.removeAttribute('disabled');
        error.textContent = res.message; error.hidden = false;
      } }, input, photoBox, error, tools.length ? h('div', { class: `reply-actions${tools.length > 1 ? ' two' : ''}` }, ...tools, send) : send);
  };
  /** 止めている相手の帯：受け付けていないことと、戻すボタン */
  const blockedNote = (d: ConversationDetail): HTMLElement | null => {
    if (!d.blocked) return null;
    const again2 = d.canBlock && perm !== 'readonly' ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'chat-unblock' }, 'もう一度受け付ける') as HTMLButtonElement : null;
    again2?.addEventListener('click', () => void unblock(again2));
    return h('div', { class: 'blocked-box', 'data-testid': 'chat-blocked' }, note('この相手は止めています。これからの発言は届きません。', 'warn'), again2);
  };
  const waitingNote = (d: ConversationDetail): HTMLElement | null => (!d.canReply && !d.blocked && d.status !== 'done' && (d.open || d.status === 'staff' || d.status === 'customer')
      ? note(d.assignee && !d.assignee.me ? `${d.assignee.name} さんが担当しています。返信は担当の方が行います（「担当を変える」で替われます）。`
        : '担当者の対応を待っている会話です。この会話には、いまは返信できません（閲覧だけの方・ほかの方が担当中のとき）。', 'info', 'chat-reply-note')
      : null);
  const headOf = (d: ConversationDetail) => h('div', { class: 'detail-head', 'data-testid': 'conversation' },
    h('div', { class: 'detail-pills' }, chatStatusPill(d), d.sample ? sampleTag() : null),
    h('h2', { class: 'detail-title', text: d.visitorName ? honor(d.visitorName) : 'お客さま' }),
    h('p', { class: 'detail-meta', text: [channelLabel(d.channel), d.startedAt ? `${when(d.startedAt)} から` : when(d.at)].filter(Boolean).join('・') }));
  const linesOf = (d: ConversationDetail): TalkLine[] => d.messages.map((m) => ({ side: m.who === 'visitor' ? 'them' as const : 'us' as const,
    who: m.who === 'visitor' ? 'お客さま' : m.who === 'ai' ? 'AI' : m.by ? `担当者（${m.by}）` : '担当者', text: m.text, at: m.at, image: m.image }));
  const talkOf = (lines: TalkLine[]) => {
    if (!lines.length) return h('p', { class: 'empty-line', text: 'この会話には、まだ発言がありません。' });
    const box = talk(lines);
    box.setAttribute('aria-live', 'polite');     // 読み上げの人にも、あとから足した発言が分かるように
    return box;
  };

  /*
    画面は、差し替えられるまとまり（枠）に分けて出す。操作・返信のあとは全部を出し直し、開いたままの読み直し（check）では、
    変わったまとまりだけを差し替える（返信の欄に打っている文字・キーボード・画面の位置を動かさない）
  */
  type Part = 'head' | 'blocked' | 'ops' | 'talk' | 'reply' | 'waiting' | 'memos';
  const PARTS: Array<{ name: Part; key: (d: ConversationDetail) => unknown; make: (d: ConversationDetail) => HTMLElement | null }> = [
    { name: 'head', key: (d) => [d.status, d.statusLabel, d.open, d.visitorName, d.sample, d.messages.some((m) => m.who === 'staff')], make: headOf },
    { name: 'blocked', key: (d) => [d.blocked, d.canBlock], make: blockedNote },
    { name: 'ops', key: (d) => [d.ops, d.status, d.assignee, d.members, d.blocked], make: opsCard },
    { name: 'talk', key: (d) => linesOf(d).map(talkKey), make: (d) => talkOf(linesOf(d)) },
    { name: 'reply', key: (d) => [d.canReply, d.canSendImage, d.ops], make: replyBox },
    { name: 'waiting', key: (d) => [d.canReply, d.open, d.status, d.assignee, d.blocked], make: waitingNote },
    { name: 'memos', key: (d) => d.memos, make: memosBlock },
  ];
  const slots = new Map<Part, { el: HTMLElement; key: string }>();
  let current: ConversationDetail = r.value;
  let version = 0;                               // 出し直すたびに進む（始めたあとに出し直していたら、その読み直しの答えは使わない）
  let working = 0;                               // 操作・返信の途中
  let retryMs = 20_000;                          // 読めなかったときに、次に読むまで待つ時間
  let movedAt = Date.now();                      // 最後に動きがあった時刻（間隔を決める）
  const render = (d: ConversationDetail, sent = false, notice: string | null = null) => {
    const first = !slots.size;
    current = d; version++; movedAt = Date.now();
    for (const x of PARTS) slots.set(x.name, { el: h('div', { class: 'slot' }, x.make(d)), key: JSON.stringify(x.key(d)) });
    page({ title: '会話', eyebrow: 'チャット', tab: 'chat', pill: moreButton, back: () => back(changed), poll, refresh: () => check(true), keep: !first && !notice },
      notice ? note(notice, 'warn', 'chat-reply-conflict') : null,
      ...PARTS.map((x) => slots.get(x.name)!.el),
      reportLink(t, `chat:${d.id}`, again));
    if (sent) placeAt(document.documentElement.scrollHeight);
  };
  /** 新しい発言を足す：最後の発言が見えていれば、返信の欄が同じ所に見えるように画面を送る。見えていなければ、知らせだけ出す */
  const showNew = (slot: HTMLElement, d: ConversationDetail) => {
    const now = linesOf(d); const was = linesOf(current);
    const grew = was.length > 0 && now.length > was.length && was.every((l, i) => talkKey(l) === talkKey(now[i]));
    const end = () => slot.lastElementChild?.getBoundingClientRect().bottom ?? 0;
    const before = end();
    const box = slot.querySelector<HTMLElement>('.talk');
    if (grew && box) addTalk(box, now, was.length); else slot.replaceChildren(talkOf(now));
    const visitor = now.slice(was.length).some((l) => l.side === 'them');
    if (before <= window.innerHeight + 80) window.scrollBy(0, end() - before);
    else if (visitor) toast('新しい発言が届きました。');
  };
  /** 読み直して、変わったまとまりだけを差し替える。tell：引いて更新のとき（読めなければ知らせる） */
  const check = async (tell = false): Promise<boolean> => {
    const v = version;
    const res = await laruData.conversation(cid, id);
    if (!live(t) || v !== version || working) return true;
    if (!res.ok) {
      if (res.relogin) loginScreen(SESSION_OVER);
      else if (tell) toast(res.message || '読み直せませんでした。');
      retryMs = res.retryAfter ? res.retryAfter * 1000 : 20_000;
      return false;
    }
    const d = res.value;
    for (const x of PARTS) {
      const key = JSON.stringify(x.key(d));
      const slot = slots.get(x.name);
      if (!slot || slot.key === key) continue;
      slot.key = key;
      if (x.name === 'talk') { showNew(slot.el, d); changed = true; movedAt = Date.now(); if (d.unread && !d.sample && !chatReadOff(cid)) seen(); }
      else slot.el.replaceChildren(...[x.make(d)].filter((n): n is HTMLElement => n !== null));
    }
    current = d;
    return true;
  };
  // 開いたままの読み直しの間隔：動きがあって 3 分までは 6 秒・10 分までは 15 秒・そのあとと完了の会話は 30 秒。
  // 読めなかったら 20 秒おく（回数の上限に当たって、待つ秒数を言われたときは、その秒数。larubot の 38 回目の 1-4）
  const poll: Poll = async () => {
    if (!(await check())) return retryMs;
    const quietFor = Date.now() - movedAt;
    return current.status === 'done' || quietFor > 10 * 60_000 ? 30_000 : quietFor > 3 * 60_000 ? 15_000 : 6_000;
  };
  render(r.value);
}

/* ── SEO（LARU SEO）：記事の一覧・中身（公開は、larubot が「できる」と答えた記事だけ） ── */
/** 記事の日付。larubot は公開した時刻を持っていないので（いつも null）、そのときは最後に変えた日・作った日を「更新」として出す */
function articleWhen(a: Article): string {
  if (a.status === 'published' && a.publishedAt) return `${md(a.publishedAt)} 公開`;
  if (a.status === 'scheduled' && a.scheduledAt) return `${md(a.scheduledAt)} 公開の予定`;
  const changed = a.updatedAt ?? a.createdAt;
  return changed ? `${md(changed)} 更新` : '';
}
function articlePill(a: Article): HTMLElement {
  if (a.status === 'published') return h('span', { class: 'pill-solid', text: '公開済み' });
  if (a.status === 'scheduled') return h('span', { class: 'pill-soft', text: a.scheduledAt ? `${md(a.scheduledAt)} 公開` : '公開の予定' });
  return h('span', { class: 'pill-quiet', text: '下書き' });
}
function articleItem(a: Article, t: Ticket, reloadList: () => unknown): HTMLElement {
  return h('button', { type: 'button', class: 'item two svc-seo', 'data-testid': 'article-row', 'data-id': a.id, onClick: () => enter(t, (back) => articleScreen(a.id, back), reloadList) },
    serviceChip('seo'),
    h('span', { class: 'item-main' },
      h('span', { class: 'item-title', text: a.title }),
      h('span', { class: 'item-meta', text: [a.keyword, a.status === 'scheduled' ? '' : articleWhen(a)].filter(Boolean).join('・') })),
    articlePill(a));
}
const ARTICLES_EMPTY: Record<ArticleFilter, string> = {
  all: '記事はまだありません。LARU SEO が記事をつくると、ここに並びます。',
  published: '公開済みの記事はありません。', scheduled: '公開の予定の記事はありません。', draft: '下書きの記事はありません。',
};

async function seoScreen(o: { status?: ArticleFilter; quiet?: boolean } = {}) {
  const status: ArticleFilter = o.status === 'published' || o.status === 'scheduled' || o.status === 'draft' ? o.status : 'all';
  const quiet = o.quiet === true;
  const t = begin(quiet);
  site = null;
  const reload = (q: boolean, next: ArticleFilter = status) => seoScreen({ status: next, quiet: q });
  const got = await openService('seo', t, quiet, () => reload(false), (cid) => laruData.articles(cid, { status }));
  if (!got) return;
  const { cid, services, menu, list, before } = got;
  const row = (a: Article) => articleItem(a, t, () => reload(false));
  const rows = h('ul', { class: 'items', 'data-testid': 'articles' }, ...list.items.map((a) => h('li', {}, row(a))));
  const only = (v: ArticleFilter) => { if (v === status) return; rows.classList.add('dim'); void reload(true, v); };   // しぼり込み（上の数を押しても同じ）
  const whole = status === 'all' && !list.next;
  const countOf = (s: ArticleStatus) => shown(list.counts[s] ?? (whole ? list.items.filter((x) => x.status === s).length : undefined));
  // 「公開の予定」は、いまの larubot には無い（いつも 0 件）。予定のある会社にだけ、数としぼり込みを出す
  const planned = (list.counts.scheduled ?? 0) > 0 || status === 'scheduled' || list.items.some((x) => x.status === 'scheduled');
  const create = menuGroups(menu, 'seo').flatMap((g) => g.items).find((i) => i.screen === 'seo.create' && !i.locked);
  const fresh = whole && !list.items.length && !before;         // 記事が、まだ 1 本も無い
  page({ title: 'LARU SEO', eyebrow: 'SEO', tab: 'seo', refresh: () => reload(true), keep: quiet, pill: menuGroups(menu, 'seo').length ? menuPill('seo') : before ? tag('ご契約前', 'muted') : null },
    before ? beforeNote('seo') : planLine('seo', services),
    list.sample ? sampleLine() : null,
    fresh ? firstUse(t, 'seo', menu, () => reload(false), [
      { screen: 'seo.setup', title: '公開先をつなぐ', sub: '記事を出すサイトと、検索のデータをつなぎます。' },
      { screen: 'seo.create', title: '記事をつくる', sub: 'キーワードを入れると、AI が下書きを書きます。' },
      { screen: 'seo.keywords', title: 'キーワードを探す', sub: 'どんな言葉で検索されているかを調べます。' },
    ]) : null,
    // 毎日の仕事：記事をつくる（メニューを開かずに、ここから）
    create && !fresh && !before ? h('button', { type: 'button', class: 'primary', 'data-testid': 'seo-create', onClick: () => openMenuItem(t, 'seo', create, () => seoScreen()) }, '記事をつくる') : null,
    planned
      ? statRow(['公開済み', countOf('published'), () => only('published')], ['公開の予定', countOf('scheduled'), () => only('scheduled')], ['下書き', countOf('draft'), () => only('draft')])
      : statRow(['公開済み', countOf('published'), () => only('published')], ['下書き', countOf('draft'), () => only('draft')]),
    list.counts.this_month !== undefined ? h('p', { class: 'hint', 'data-testid': 'seo-month', text: `今月つくった記事：${list.counts.this_month} 本` }) : null,
    filterBar('記事のしぼり込み', planned ? [['all', 'すべて'], ['published', '公開済み'], ['scheduled', '予定'], ['draft', '下書き']] : [['all', 'すべて'], ['published', '公開済み'], ['draft', '下書き']],
      status, (v) => only(v as ArticleFilter)),
    list.items.length || list.next ? rows : h('p', { class: 'empty-line', 'data-testid': 'articles-empty', text: ARTICLES_EMPTY[status] }),
    moreRow(t, rows, list.next, (cursor) => laruData.articles(cid, { status, before: cursor }), row),
    serviceFooter('seo', cid, services, before, menu));
}

async function articleScreen(id: string, back: Back, o: { quiet?: boolean; changed?: boolean; message?: string } = {}) {
  const t = begin(o.quiet);
  site = null;
  let changed = o.changed === true;             // 公開・直す・消すをしたら、戻るときに一覧を読み直す
  const frame = (...body: Body) => page({ title: '記事', eyebrow: 'SEO', tab: 'seo', back: () => back(changed), refresh: () => articleScreen(id, back, { quiet: true, changed }), keep: o.quiet }, ...body);
  const again = () => void articleScreen(id, back, { changed });
  if (!o.quiet) frame(note(LOADING));
  const cid = laruAuth.companyNow();
  if (!cid) { take(t); return detailFail(NO_COMPANY, frame, again); }
  const [r, menu] = await Promise.all([laruData.article(cid, id), companyMenu()]);
  if (!live(t)) return;
  if (!r.ok && r.reason === 'error' && !r.relogin && stay(t)) return;
  take(t);
  if (!r.ok) return detailFail(r, frame, again);
  // 書き直す（larubot の 32 回目の 4-4）：メニューに「書き直す」がある会社（出荷 353 から）だけ。画面は larubot の seo.rewrite.item
  const seoMenu = (screen: string) => menuGroups(menu, 'seo').some((g) => g.items.some((x) => x.screen === screen && !x.locked));
  const canRewrite = seoMenu('seo.rewrite');
  // 記事の道具（33 回目の 11-2・11-3）：説明文の案・内部リンク・WordPress へ送る。同じ出荷（363）でメニューに入る「改善の記録」がある会社だけ。
  // 見るだけの方は、larubot の画面が見るだけの形で返す。見本の記事（審査用の会社）でも開ける（35 回目の 1 章：AI と WordPress は呼ばない）
  const hasTools = seoMenu('seo.improvements');
  const render = (d: ArticleDetail, message = '') => {
    const status = h('p', { class: 'note info', role: 'status', 'data-testid': 'article-note', text: message, hidden: !message || undefined });
    const fail = (res: DataFail, btn: HTMLButtonElement) => {
      if (res.relogin) return loginScreen(SESSION_OVER);
      btn.disabled = false;
      status.className = 'note warn'; status.textContent = res.message; status.hidden = false;
    };
    const publishButton = d.canPublish && d.status !== 'published' ? h('button', { type: 'button', class: 'primary', 'data-testid': 'article-publish',
      onClick: async (ev: Event) => {
        const btn = ev.currentTarget as HTMLButtonElement;
        if (!(await confirmSheet({ title: 'この記事を公開しますか？', text: d.sample ? '見本の記事です。公開済みの印が付くだけで、本物の公開はしません。' : '公開すると、サイトの記事として読めるようになります。', ok: '公開する' }))) return;
        if (!live(t)) return;
        btn.disabled = true;
        const res = await laruData.publish(cid, d.id);
        if (!live(t)) return;
        if (res.ok) { changed = true; return render(res.value, '公開しました。'); }
        fail(res, btn);
      } }, 'この記事を公開する') : null;
    // 直す：本文・タイトル・説明・キーワード（larubot の 28 回目の 3 章。公開の状態と URL は変わらない）
    const editButton = d.canEdit ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'article-edit',
      onClick: () => void articleEditScreen(cid, d, (saved) => {
        if (saved) { changed = true; void articleScreen(id, back, { changed: true, message: '記事を直しました。' }); }
        else render(d);
      }) }, '記事を直す') : null;
    // 見本の記事（審査用の会社）でも開ける（larubot の出荷 381 から。押すと「書き直したことにしました」。AI へは送らない）
    const rewriteButton = d.canEdit && canRewrite ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'article-rewrite',
      onClick: () => void enter(t, (b) => laruScreen('seo', 'seo.rewrite.item', { id: d.id }, (c = false) => b(c)), () => void articleScreen(id, back, { changed: true })) }, 'AI で書き直す') : null;
    const toolsButton = hasTools ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'article-tools',
      onClick: () => void enter(t, (b) => laruScreen('seo', 'seo.article.tools', { id: d.id }, (c = false) => b(c)), () => void articleScreen(id, back, { changed: true })) }, '記事の道具') : null;
    // 消す：戻せない。確かめてから
    const deleteButton = d.canDelete ? h('button', { type: 'button', class: 'link danger', 'data-testid': 'article-delete',
      onClick: async (ev: Event) => {
        const btn = ev.currentTarget as HTMLButtonElement;
        if (!(await confirmSheet({ title: 'この記事を消しますか？', text: d.status === 'published' ? '公開中の記事です。消した記事は戻せません。' : '消した記事は戻せません。', ok: '消す', danger: true }))) return;
        if (!live(t)) return;
        btn.disabled = true;
        const res = await laruData.deleteArticle(cid, d.id);
        if (!live(t)) return;
        if (res.ok) { toast('記事を消しました。'); return back(true); }
        fail(res, btn);
      } }, 'この記事を消す') : null;
    frame(
      h('div', { class: 'detail-head', 'data-testid': 'article' },
        h('div', { class: 'detail-pills' }, articlePill(d), d.sample ? sampleTag() : null),
        h('h2', { class: 'detail-title', text: d.title }),
        h('p', { class: 'detail-meta', text: [d.keyword ? `キーワード：${d.keyword}` : '', articleWhen(d)].filter(Boolean).join('・') })),
      status,
      d.description ? h('p', { class: 'lead', 'data-testid': 'article-description', text: d.description }) : null,
      d.url || publishButton || editButton || rewriteButton || toolsButton ? h('div', { class: 'detail-actions' },
        publishButton,
        editButton,
        rewriteButton,
        toolsButton,
        d.url ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'article-open', onClick: () => void openPage(d.url!) }, '公開ページを開く') : null) : null,
      d.bodyHtml ? h('section', { class: 'card', 'aria-label': '本文' }, renderArticleBody(d.bodyHtml)) : h('p', { class: 'empty-line', text: '本文は、まだありません。' }),
      deleteButton ? h('div', { class: 'danger-zone' }, deleteButton) : null,
      reportLink(t, `seo:${d.id}`, again));
  };
  render(r.value, o.message ?? '');
}

/**
 * 記事を直す画面（タイトル・対策キーワード・説明・本文）。入力の形は、画面の記述のフォームと同じもの（本文は飾りの付く欄）を使う。
 * 保存は larubot の記事の口（PUT /seo/articles/{id}）。入力がだめなときは、その項目の下に文を出す（fields）。
 * done(true)：直した（記事の画面を読み直す）・done(false)：直さずに戻った
 */
const ARTICLE_EDIT_PATH = '/app/native/seo-article';
function articleEditScreen(cid: string, d: ArticleDetail, done: (saved: boolean) => void) {
  const t = begin();
  site = null;
  const base = { help: null, readonly: false, showIf: null } as const;
  const form: Screen = {
    screen: 'seo.article.edit', title: '記事を直す', sub: d.title, sample: d.sample, actions: [],
    blocks: [{
      type: 'form', title: null, id: 'article', help: d.status === 'published' ? '公開中の記事です。保存すると、公開ページにもそのまま出ます（公開の状態と URL は変わりません）。' : null,
      unsaved: null, submit: { label: '保存する', method: 'PUT', path: ARTICLE_EDIT_PATH, confirm: null },
      fields: [
        { ...base, type: 'text', key: 'title', label: 'タイトル', required: true, value: d.title, max: 200, placeholder: null, input: 'text' },
        { ...base, type: 'text', key: 'keyword', label: '対策キーワード', required: true, value: d.keyword ?? '', max: 120, placeholder: null, input: 'text' },
        { ...base, type: 'textarea', key: 'description', label: '説明（検索結果に出る文）', required: false, value: d.description, max: 300, placeholder: null, lines: false, maxLines: null, suggest: [] },
        { ...base, type: 'richtext', key: 'body_html', label: '本文', required: true, value: d.bodyHtml, max: null },
      ],
    }],
  };
  const host: ScreenHost = {
    params: {},
    live: () => live(t),
    relogin: () => loginScreen(SESSION_OVER),
    dirty: (x) => { screenDirty = x; },
    changed: () => undefined,
    upload: async () => ({ ok: false, message: 'ここでは、ファイルを足せません。' }),
    // 本文の AI（35 回目の 5 章）：選んだ所を直す・画像を入れる。どちらも保存しない（本文に入れるだけ。保存はこの画面の「保存する」）
    richArticle: {
      rewrite: async (html, instruction) => {
        if (!(await ensureAi())) return { ok: false, message: AI_NOT_ALLOWED };
        const res = await laruData.aiRewrite(cid, d.id, html, instruction);
        if (!res.ok && res.relogin) loginScreen(SESSION_OVER);
        return res;
      },
      image: async (prompt) => {
        if (!(await ensureAi())) return { ok: false, message: AI_NOT_ALLOWED };
        const res = await laruData.aiImage(cid, d.id, prompt);
        if (!res.ok && res.relogin) loginScreen(SESSION_OVER);
        return res;
      },
    },
    run: async (call, json) => {
      if (call.path !== ARTICLE_EDIT_PATH) return { ok: false, reason: 'error', message: 'この操作は、ここではできません。' };
      const v = (json.values && typeof json.values === 'object' ? json.values : {}) as Record<string, unknown>;
      const pick = (k: string) => (typeof v[k] === 'string' ? (v[k] as string) : undefined);
      const res = await laruData.updateArticle(cid, d.id, { title: pick('title'), keyword: pick('keyword'), description: pick('description'), body_html: pick('body_html') });
      if (!res.ok) return res;
      return { ok: true, value: { message: null, screen: null, open: null, back: true } };
    },
    more: async () => ({ ok: false, reason: 'error', message: '' }),
    reload: () => undefined,
    replace: () => undefined,
    leave: (kind) => confirmLeave(kind),
    back: (c) => { screenDirty = false; done(c); },
    open: () => undefined,
  };
  page({ title: '記事を直す', eyebrow: 'SEO', tab: 'seo', back: () => void (async () => { if ((await confirmLeave('back')) && live(t)) { screenDirty = false; done(false); } })() },
    ...renderScreen(form, host, null));
}

/* ── HP（LARU HP）：サイトと受付 ── */
/**
 * HP のタブの最初の画面：サイトのホーム（状態・数字・やること・メニュー）。中身は、HP のサーバーの画面の記述（hp.home）。
 * サイトがいくつもある会社は、ホームの下の「ほかのサイト」で切り替える（選んだサイトを覚えておく）。
 * 記述を読めないとき（サーバーの不調）は、今までのサイトの一覧を出す（編集・公開は、そこからできる）。つながらないときは、わけとやり直しを出す
 */
async function sitesScreen(o: { quiet?: boolean } = {}) {
  return laruScreen('hp', 'hp.home', hpSite ? { site: hpSite } : {}, () => undefined,
    { quiet: o?.quiet === true, title: 'LARU HP', root: true, onFail: () => sitesListScreen(), view: firstSiteBody });
}
/** サイトがまだ無い会社：紹介と、作る手順（サイトを作れる人のときだけ。作れない人・サイトのある会社では null＝記述のとおりに出す） */
function firstSiteBody(sc: Screen, draw: (blocks: Screen['blocks']) => Body): Body | null {
  const [first, ...rest] = sc.blocks;
  if (first?.type !== 'note' || first.action?.open?.kind !== 'native' || first.action.open.target !== 'hp.new-site' || rest.some((b) => b.type !== 'list' && b.type !== 'card')) return null;
  return [
    ...introBody('hp').slice(0, 1),
    h('section', { class: 'card', 'aria-label': 'サイトができるまで' }, h('h2', { class: 'card-title', text: 'サイトができるまで' }),
      h('ol', { class: 'steps' }, ...FIRST_SITE_STEPS.map((label, i) => h('li', { class: 'step' },
        h('span', { class: 'step-dot', 'aria-hidden': 'true' }), h('span', { class: 'step-no', text: String(i + 1).padStart(2, '0') }), h('span', { class: 'step-label', text: label }))))),
    h('button', { type: 'button', class: 'primary brand', 'data-testid': 'site-new', onClick: () => createSiteScreen() }, 'サイトを作る'),
    h('p', { class: 'hint', text: '作る・直す・プレビューは、無料で使えます。' }),
    ...(rest.length ? draw(rest) : []),   // お店や会社ではない方の入口（ブログ・アフィリエイト）。枠を分けた専用のカード（オーナーの希望 2026-12-30）
  ];
}
async function sitesListScreen(o: { quiet?: boolean } = {}) {
  const quiet = o?.quiet === true;   // 読み直し（引いて更新・開き直し）：いまの画面を出したまま読む
  const t = begin(quiet);
  site = null;
  if (!quiet) page({ title: 'LARU HP', eyebrow: 'HP', tab: 'hp' }, note(LOADING));
  try {
    const [{ sites }, contactsRes] = await Promise.all([
      api('/api/sites') as Promise<{ sites: SiteRow[] }>,
      (api('/api/contacts') as Promise<{ contacts: Contact[] }>).catch(() => null),
    ]);
    if (!live(t)) return;
    take(t);
    const contacts = contactsRes?.contacts ?? [];
    const unread = contacts.filter((c) => c.read === false).length;
    page({ title: 'LARU HP', eyebrow: 'HP', tab: 'hp', pill: sites.some((s) => s.published) ? tag('公開中', 'live') : null, refresh: () => sitesScreen({ quiet: true }), keep: quiet },
      note('いまは、サイトのホームを表示できません。サイトの編集・公開は、下の一覧からできます。', 'info', 'hp-home-unavailable'),
      h('section', { class: 'section', 'aria-label': 'サイト' },
        h('div', { class: 'section-head' },
          h('h2', { class: 'section-title', text: 'サイト' }),
          sites.length ? h('button', { type: 'button', class: 'link', 'data-testid': 'site-new', onClick: () => createSiteScreen() }, '新しいサイトを作る') : null),
        sites.length ? h('ul', { class: 'list', 'data-testid': 'sites' }, ...sites.map((x) => siteRow(x))) : null),
      sites.length ? null : h('div', { class: 'note info', 'data-testid': 'sites-empty' },
        'まだサイトがありません。いくつかの質問に答えると、業種に合う構成でサイトの下書きを作れます。',
        h('button', { type: 'button', class: 'primary brand', 'data-testid': 'site-new', onClick: () => createSiteScreen() }, 'サイトを作る')),
      contacts.length ? h('section', { class: 'section', 'aria-label': '受付' },
        h('div', { class: 'section-head' },
          h('h2', { class: 'section-title' }, '受付', h('span', { class: 'section-sub', text: 'お問い合わせ' })),
          unread ? h('span', { class: 'section-count', text: `未読 ${unread}件` }) : null),
        h('ul', { class: 'items' }, ...contacts.slice(0, 5).map((c) => h('li', {}, contactItem(c, () => void sitesScreen()))))) : null,
      h('button', { type: 'button', class: 'secondary', 'data-testid': 'account-open', onClick: accountScreen }, 'アカウントと契約'),
    );
  } catch (e) { handleError(e, sitesScreen, t, { title: 'LARU HP', eyebrow: 'HP', tab: 'hp' }); }
}

/* ── 新しいサイト（2026-12-17）──
  Web の制作スタジオの「4 つの質問」と同じ作り方（lib/studio-start.ts の makeStarterSite）で、業種に合う構成の下書きを作る。
  AI は使わない（会社ごとの上限を使わない）。作ったらそのまま編集の画面へ。作れるのは会社の管理者だけ・サイトの数の上限はサーバーが決める
*/
function createSiteScreen(back: Back = () => void sitesScreen()) {
  const t = begin();
  site = null;
  const field = (id: string, max: string, more: Record<string, unknown> = {}) => h('input', { id, type: 'text', maxlength: max, ...more }) as HTMLInputElement;
  // 店の名前：会社の名前を入れておく（ちがう名前の店なら、そのまま打ち替えられる）
  const name = field('cs-name', '120', { autocomplete: 'organization', value: companyName() || undefined });
  if (!companyName()) void readCompanyName().then((n) => { if (n && live(t) && !name.value) { name.value = n; paint(); } });
  name.addEventListener('focus', () => { if (name.value && name.value === companyName()) selectSoon(name); });
  const area = field('cs-area', '80');
  const description = growing(h('textarea', { id: 'cs-description', rows: 2, maxlength: '110' }) as HTMLTextAreaElement);
  const from = field('cs-from', '2000', { inputmode: 'url', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', placeholder: 'https://example.com', 'aria-describedby': 'cs-from-note' });
  let goalTouched = false;
  const goal = choicePicker({ label: '来た人にしてほしいこと', testid: 'cs-goal', value: '', options: GOALS.map((g) => ({ value: g.value, label: g.label })), change: () => { goalTouched = true; paint(); } });
  const industry = industryPicker((v) => {
    if (!goalTouched) goal.set(exampleFor(v).goal);
    error.hidden = true; hints(); paint();
    void readStarts().then(() => { if (live(t)) look.industry(industry.value()); });   // この業種に見本のサイトがあれば、「見本と同じ形」も選べる
  }, () => void laruScreen('hp', 'hp.aff.make', {}, () => createSiteScreen(back)));
  const look = lookPicker('refined', (v) => { looks.textContent = lookNote(v); paint(); });
  const looks = h('p', { class: 'hint', 'data-testid': 'cs-look-note', text: lookNote('refined') });
  const hints = () => {
    const ex = exampleFor(industry.value() || 'beauty');
    name.placeholder = `例：${ex.name}`; area.placeholder = `例：${ex.area}`; description.placeholder = `例：${ex.description}`;
  };
  hints();
  const intakeNow = (): IntakeAnswers => ({ industry: industry.value(), name: name.value.trim(), area: area.value.trim(), audience: '', goal: (goal.value() || 'contact') as IntakeAnswers['goal'], description: description.value.trim() });
  // できあがりの見本：業種を選ぶと出て、選ぶたび・書くたびに変わる（この端末の中だけで作る。押すと、大きく見られる）
  const frame = h('iframe', { sandbox: '', referrerpolicy: 'no-referrer', title: 'できあがりの見本', tabindex: '-1', 'data-testid': 'cs-preview-frame' });
  const sampleBox = h('div', { class: 'start-sample', hidden: true, 'data-testid': 'cs-preview' },
    h('div', { class: 'start-phone' }, frame,
      h('button', { type: 'button', class: 'start-open', 'aria-label': 'できあがりの見本を大きく見る', 'data-testid': 'cs-preview-open', onClick: () => {
        const ex = exampleFor(industry.value()); const v = intakeNow();
        const made = startSite({ ...v, name: v.name || ex.name, description: v.description || ex.description }, look.value());
        showPreview({ id: '', name: made.name, pages: made.pages as unknown as Page[], meta: { seo: made.pages[0].seo as SEOSettings, settings: made.settings as unknown as SiteSettings, industry: v.industry }, label: 'できあがりの見本' });
      } })),
    h('p', { class: 'hint', text: 'できあがりの見本です。押すと、大きく見られます。写真と「例」の文は、作ったあとで替えられます。' }));
  let painting = 0;
  function paint() {
    window.clearTimeout(painting);
    painting = window.setTimeout(() => {
      if (!live(t) || !industry.value()) return;
      try { frame.srcdoc = withAssetOrigin(previewFrames(starterPreview(intakeNow(), look.value()))); sampleBox.hidden = false; } catch { sampleBox.hidden = true; }
    }, 250);
  }
  for (const el of [name, area, description]) el.addEventListener('input', paint);
  const error = h('p', { class: 'note error', role: 'alert', 'data-testid': 'cs-error', hidden: true });
  const fail = (text: string, at?: HTMLElement) => { error.textContent = text; error.hidden = false; at?.scrollIntoView({ block: 'center' }); };
  const submit = h('button', { type: 'submit', class: 'primary brand', 'data-testid': 'cs-submit' }, '下書きを作る');
  const form = enterKeys(h('form', {
    class: 'start-form', novalidate: true,
    onSubmit: async (e: Event) => {
      e.preventDefault();
      const intake = intakeNow();
      if (!intake.industry) return fail('業種を選んでください。', industry.el);
      if (!intake.name) return fail('お店・会社の名前を入れてください。', name);
      submit.setAttribute('disabled', ''); error.hidden = true;
      const made = startSite(intake, look.value());
      const facts = factsFromIntake(intake);
      try {
        const body = await api('/api/sites', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
          name: made.name, industry: intake.industry,
          blocks_json: { v: 2, pages: made.pages },
          seo_json: made.pages[0]?.seo,
          // Web の制作スタジオの保存と同じ形（公開の書き出しが読む設定＋本人が書いた会社の情報）
          settings_json: { ...made.settings, ...(industry.trade() ? { trade: industry.trade() } : {}), styleDirection: '', motionProfile: '', ...(hasFacts(facts) ? { businessFacts: normalizeBusinessFacts(facts) } : {}) },
        }) }) as { site?: { id?: string } };
        if (!live(t)) return;
        const id = body.site?.id;
        if (!id) throw new Error('作ったサイトを確かめられませんでした。サイトの一覧を確認してください');
        hpPlan = null;
        hpSite = id;
        toast('サイトの下書きができました。');
        // いまのホームページがあるとき：続けて、読み取る画面へ（読んだ内容は、確かめてからサイトに入れる）。戻ると、作ったサイトの編集へ
        const url = withScheme(from.value).trim();
        if (url) return void laruScreen('hp', 'hp.import', { site: id, url }, () => void openSite(id), { title: 'ホームページから取り込む' });
        void openSite(id);
      } catch (e2) {
        if (!live(t)) return;
        if (e2 instanceof ApiError && e2.status === 401) return handleError(e2, () => createSiteScreen(), t);
        submit.removeAttribute('disabled');
        const m = e2 instanceof ApiError ? e2.body?.error : null;
        fail(typeof m === 'string' && m ? m : e2 instanceof Error ? e2.message : 'サイトを作れませんでした。');
      }
    },
  },
  h('p', { class: 'pick-label', text: '業種' }), industry.el,
  h('label', { for: 'cs-name', text: 'お店・会社の名前' }), name,
  h('label', { for: 'cs-area', text: '地域（任意）' }), area,
  h('label', { for: 'cs-description', text: 'ひとこと（任意）' }), description,
  h('p', { class: 'pick-label', text: '来た人にしてほしいこと' }), goal.el,
  h('p', { class: 'pick-label', text: '見せ方' }), look.el, looks, sampleBox,
  h('label', { for: 'cs-from', text: 'いまのホームページの URL（あれば）' }), from,
  h('p', { class: 'hint', id: 'cs-from-note', text: '入れると、このあと、店の紹介・電話番号・住所・営業時間・サービスを読み取って、下書きに入れられます。' }),
  error, submit));
  page({ title: '新しいサイト', eyebrow: 'HP', tab: 'hp', back: () => back() },
    h('p', { class: 'lead', text: '質問に答えると、業種に合う構成でサイトの下書きを作ります。写真や文章は、あとから自由に直せます。' }),
    form,
    h('button', { type: 'button', class: 'link muted', 'data-testid': 'cs-cancel', onClick: () => back() }, 'やめる'));
}

/* ── サイト（写真・文章・保存・プレビュー・公開） ── */
const metaFrom = (row: Record<string, unknown>): Meta => ({
  seo: (row.seo_json || {}) as SEOSettings, settings: (row.settings_json || {}) as SiteSettings,
  industry: (row.industry as string) || undefined, slug: (row.slug as string) || undefined,
});
function pagesFrom(raw: unknown): Page[] {
  const r = raw as { v?: number; pages?: Page[] } | Block[];
  return !Array.isArray(r) && r?.v === 2 && Array.isArray(r.pages) ? r.pages
    : [{ id: 'page-main', name: 'トップページ', path: '/', blocks: Array.isArray(r) ? r : [] }];
}

/** いま直しているページ */
const pageNow = (s: SiteState): Page => s.pages[s.at] ?? s.pages[0];

/** page：開くページ（節の画面などから戻るとき、直していたページのまま） */
async function openSite(id: string, o: { back?: (() => void) | null; focus?: string; page?: string } = {}) {
  const t = begin();
  site = null;
  const out = o.back ?? (() => void sitesScreen());
  screen({ title: 'サイト', back: out }, note(LOADING));
  try {
    // changes=1：公開中のサイトで、保存した内容が、公開したときの内容と違うか（違えば、右上を「公開し直す」にする。前のサーバーは答えない＝知らせない）
    const body = await api(`/api/sites/${encodeURIComponent(id)}?changes=1`) as { site: Record<string, unknown>; content_version?: string; unpublished_changes?: boolean | null };
    if (!live(t) || !t.who) return;
    const s: SiteState = { id, owner: t.who, name: String(body.site.name || ''), published: !!body.site.published, pages: pagesFrom(body.site.blocks_json), at: 0,
      version: body.content_version ?? null, meta: metaFrom(body.site), editRev: 0, savedRev: 0,
      saving: false, failed: '', conflict: false, held: null, restored: false, draft: 'none', draftSeq: 0, back: o.back ?? null,
      unpublished: !!body.site.published && body.unpublished_changes === true };
    const stored = await readDraft(t.who, id);
    if (!live(t)) return;
    const mem = memoryDrafts.get(mkey(t.who, id)) ?? null;
    // 控え：端末の控えと、控えに書けなかった編集（メモリ）の新しい方
    const kept = stored && mem ? (mem.at > stored.at ? mem : stored) : (stored ?? mem);
    if (kept) {
      const d = decide(kept, s.version);
      if (d === 'restore') { s.pages = (kept.blocks_json as { pages: Page[] }).pages; s.editRev = 1; s.restored = true; s.draft = kept === mem && kept !== stored ? 'failed' : 'kept'; }
      else if (d === 'hold') s.held = kept;
    }
    s.at = Math.max(0, s.pages.findIndex((x) => x.id === o.page));
    site = s;
    renderSite();
    if (o.focus) showPart(s, o.focus);
  } catch (e) {
    if (!live(t)) return;
    if (e instanceof ApiError && e.status === 404) return screen({ title: 'サイト', back: out }, note('このサイトは表示できません（このアカウントのサイトではないか、削除されています）。', 'error', 'site-denied'), backButton());
    handleError(e, () => openSite(id, o), t, { title: 'サイトの編集', eyebrow: 'HP', tab: 'hp', back: out });
  }
}

function backButton(s: SiteState | null = null) { return h('button', { type: 'button', class: 'secondary', 'data-testid': 'back', onClick: () => void leaveTo(s?.back ?? sitesScreen) }, s?.back ? '戻る' : 'サイトのホームへ'); }
async function leaveTo(next: () => unknown) { if (await confirmLeave('move')) next(); }

/** 今の編集を端末に控える。書けたか（kept／failed）を画面に出す。書けなくてもメモリには残す */
async function keepDraft(s: SiteState): Promise<boolean> {
  const d: AppDraft = { account: s.owner, siteId: s.id, blocks_json: { v: 2, pages: structuredClone(s.pages) }, baseVersion: s.version, at: Date.now(), rev: s.editRev };
  memoryDrafts.set(mkey(s.owner, s.id), d);
  const seq = ++s.draftSeq;
  s.draft = 'pending';
  const ok = await writeDraft(d);
  if (seq === s.draftSeq) { s.draft = ok ? 'kept' : 'failed'; if (isCurrentSite(s)) renderStatusOnly(); }
  return ok;
}

function markEdited(s: SiteState) { s.editRev++; s.failed = ''; void keepDraft(s); if (isCurrentSite(s)) { renderStatusOnly(); paintExamplesSoon(s); } }

function renderStatusOnly() {
  const el = document.querySelector('[data-testid="save-status"]');
  if (el && site) { el.textContent = statusText(site); el.setAttribute('data-dirty', dirty(site) ? '1' : '0'); el.setAttribute('data-draft', site.draft); }
  document.querySelector('[data-testid="publish"]')?.toggleAttribute('disabled', !site || !canPublish(site));
  // 下に付いて来る「保存」：保存していない変更があるときだけ（長い画面の途中でも、すぐ保存できるように）
  const bar = document.querySelector<HTMLElement>('[data-testid="save-bar"]');
  if (bar && site) { bar.hidden = !dirty(site) && !site.saving; bar.querySelector('[data-testid="bar-save"]')?.toggleAttribute('disabled', site.saving); }
}
const canPublish = (s: SiteState) => !dirty(s) && !s.saving && !s.failed && !s.conflict;
function statusText(s: SiteState) {
  if (s.saving) return '保存しています…';
  if (s.failed) return `保存できていません：${s.failed}${s.draft === 'failed' ? '（この端末への控えにも失敗しました。画面を閉じると失われることがあります）' : ''}`;
  if (dirty(s)) {
    if (s.draft === 'kept') return '保存していない変更があります（この端末に控えています）';
    if (s.draft === 'failed') return '保存していない変更があります。この端末への控えに失敗しました（画面を閉じると失われることがあります）';
    return '保存していない変更があります';
  }
  return '保存済み';
}

/** 欄に入ったすぐあとに、全部を選ぶ（そのまま打ち替えられる）。もう次の欄へ移っていたら、何もしない（選ぶと、欄が戻ってしまう） */
const selectSoon = (el: HTMLInputElement | HTMLTextAreaElement) => { window.setTimeout(() => { if (document.activeElement === el) el.select(); }, 0); };

/** 編集の画面で「くわしい設定」にたたむ項目（ボタンの行き先・動く背景の動画・地図の埋め込みの URL）。開いたままにした所は覚えておく */
const FINE_FIELD = /(Link|Url|Video|Webm)$/;
const openFine = new Set<string>();

function renderSite() {
  if (!site) return;
  const s = site;
  const page = pageNow(s);
  const fields: Node[] = [];
  for (const block of page.blocks) {
    const def = BLOCK_DEFS[block.type as string];
    if (!def) continue;
    const editable = def.fields.filter((f) => (f.type === 'text' || f.type === 'multiline' || f.type === 'image') && fieldShown(f, block.data as Record<string, unknown>));
    const parts = listParts(block);        // サービス・流れ・質問・営業時間・写真の並び（中身は、その節の画面で直す）
    if (!editable.length && !parts.length) continue;
    // 節の名前：その節の見出し（「対応内容」など）。種類の名前（「商品・サービス」）は、小さく添える
    const named = sectionTitle(page.blocks as unknown as Block[], page.blocks.indexOf(block), blockLabel(block));
    const box = enterKeys(h('section', { class: 'block', 'data-block': block.id }, h('h2', {}, named.name, named.kind ? h('span', { class: 'block-kind', text: named.kind }) : null)));
    const fine: Node[] = [];              // ふだんは触らない項目（行き先・動く背景・埋め込みの URL）。「くわしい設定」にたたむ
    const fineLabels: string[] = [];
    for (const f of editable) {
      const value = String(block.data?.[f.key] ?? '');
      // 見本の写真の説明（「サンプル写真。公開前に…」）は、写真を替えると外れる印。欄には出さない
      if (f.key === 'bgImageAlt' && isStarterSamplePhoto((block.data ?? {}) as Record<string, unknown>)) continue;
      if (f.type === 'image') {
        const sample = !!value && f.key === 'bgImage' && isStarterSamplePhoto((block.data ?? {}) as Record<string, unknown>);
        if (sample) box.append(h('p', { class: 'photo-sample' }, h('span', { class: 'tag example', text: '見本の写真' }), 'お店の写真に替えてください'));
        box.append(h('div', { class: 'photo' },
          value ? h('img', { src: absAsset(value), alt: '', loading: 'lazy' }) : h('span', { class: 'empty', text: '写真なし' }),
          h('div', { class: 'photo-tools' },
            h('button', { type: 'button', class: 'secondary', disabled: uploading ? true : undefined, 'data-photo': `${block.id}:${f.key}`,
              onClick: () => pickPhoto(block.id, f.key) }, `${f.label}を替える`),
            h('button', { type: 'button', class: 'link', disabled: uploading ? true : undefined, 'data-photo-other': `${block.id}:${f.key}`,
              onClick: () => otherPhoto(s, block, f.key, f.label) }, 'ほかの選び方'))));
      } else {
        const input = f.type === 'multiline'
          ? growing(h('textarea', { rows: 2, 'data-field': `${block.id}:${f.key}`, 'aria-label': f.label, placeholder: f.placeholder }) as HTMLTextAreaElement)
          // 1 行の欄も、長いときは下へ伸ばす（ひとこと・補足が右に隠れて、最後まで読めなかった）。URL は 1 行のまま
          : FINE_FIELD.test(f.key) ? h('input', { type: 'text', 'data-field': `${block.id}:${f.key}`, 'aria-label': f.label, placeholder: f.placeholder })
          : oneLine(h('textarea', { 'data-field': `${block.id}:${f.key}`, 'aria-label': f.label, placeholder: f.placeholder }) as HTMLTextAreaElement);
        (input as HTMLInputElement).value = value;
        // 例文のままの欄：印を付ける。欄に入ると全部が選ばれて、そのまま打ち替えられる。直すと印が消える
        const tagEl = h('span', { class: 'tag example', 'data-testid': 'example-tag', hidden: !isExampleField(f.key, value) || undefined, text: '例文' });
        const mark = () => { const on = isExampleField(f.key, (input as HTMLInputElement).value); tagEl.hidden = !on; input.classList.toggle('is-example', on); };
        mark();
        input.addEventListener('focus', () => { if (isExampleField(f.key, (input as HTMLInputElement).value)) selectSoon(input as HTMLInputElement); });
        input.addEventListener('input', () => {
          const i = page.blocks.findIndex((b) => b.id === block.id);
          page.blocks[i] = editStudioBlock(page.blocks[i], f.key, (input as HTMLInputElement).value);
          mark();
          markEdited(s);
        });
        const label = h('label', {}, f.label, tagEl);
        if (FINE_FIELD.test(f.key)) { fine.push(label, input); fineLabels.push(f.label); }
        else box.append(label, input);
      }
    }
    if (fine.length) {
      const key = `${s.id}:${block.id}`;
      const fold = h('details', { class: 'fold fine', 'data-testid': `fine-${block.id}` }, h('summary', { text: `くわしい設定（${[...new Set(fineLabels.map((l) => l.replace(/（.*?）/g, '')))].join('・')}）` }), ...fine);
      if (openFine.has(key)) fold.setAttribute('open', '');
      fold.addEventListener('toggle', () => { if (fold.open) openFine.add(key); else openFine.delete(key); });
      box.append(fold);
    }
    for (const part of parts) box.append(partRow(s, page, block, part, named.name));
    fields.push(box);
  }
  const status = h('p', { class: 'status', 'data-testid': 'save-status', 'data-dirty': dirty(s) ? '1' : '0', 'data-draft': s.draft, text: statusText(s) });
  screen({ title: s.name, back: () => void leaveTo(s.back ?? sitesScreen), pill: publishTop(s) },
    s.conflict ? h('div', { class: 'note warn', role: 'alert', 'data-testid': 'conflict' },
      '別の画面や端末で、このサイトが更新されています。この画面の変更は消していません（上書きもしていません）。',
      h('button', { type: 'button', class: 'secondary', onClick: () => void reloadKeepingDraft(s) }, '最新の内容を読み込む')) : null,
    s.held ? h('div', { class: 'note info', 'data-testid': 'held-draft' },
      'この端末に、保存していない変更が残っています。そのあとに別の画面・端末で保存されたため、自動では戻していません。',
      heldDiffNote(s),
      h('button', { type: 'button', class: 'secondary', onClick: () => {
        s.pages = (s.held!.blocks_json as { pages: Page[] }).pages; s.held = null; s.restored = true; s.editRev = s.savedRev + 1;
        // 最新の内容の上に、この端末の変更を選んで開いた。控えの元の版を最新に付け替える（次の保存は、最新に対する変更として扱う）
        void keepDraft(s); renderSite();
      } }, 'この端末の内容で開く（上の項目は、この端末の内容になります）')) : null,
    s.restored ? note('前回保存できていなかった編集を、この端末から戻しました。まだ保存していません。', 'info', 'restored') : null,
    status,
    examplesNote(s),
    pagePick(s),
    lastPhoto && lastPhoto.site === s && !uploading ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'photo-retry', onClick: () => uploadPhoto() }, '写真をもう一度送る') : null,
    ...fields,
    h('div', { class: 'actions' },
      h('button', { type: 'button', class: 'primary', 'data-testid': 'save', onClick: () => void save(), disabled: s.saving || undefined }, '保存'),
      // 公開は、「保存」のすぐ下に、幅いっぱいで（2026-12-25・オーナーの実機のテスト：公開が見つけにくい）
      h('button', { type: 'button', class: 'secondary publish-wide', 'data-testid': 'publish', onClick: () => void publish(), disabled: !canPublish(s) || undefined }, s.published ? 'この内容で公開し直す' : '公開する'),
      h('button', { type: 'button', class: 'secondary', 'data-testid': 'preview', onClick: preview }, 'プレビュー'),
      h('button', { type: 'button', class: 'link', onClick: () => void leaveTo(() => hpContacts(s.id, () => void openSite(s.id, { back: s.back }))) }, 'このサイトの問い合わせ'),
    ),
    h('p', { class: 'note info', 'data-testid': 'publish-note', hidden: true }),
    // ページ・節（足す・並べ替え・消す）・全部の項目・デザイン・AI の文案は、HP のサーバーが出す画面で（Web の制作スタジオと同じ項目。2026-12-17）
    h('button', { type: 'button', class: 'secondary', 'data-testid': 'open-structure', onClick: () => void saveThen(s, 'ページとデザイン', () => laruScreen('hp', 'hp.edit', { site: s.id }, () => void openSite(s.id, { back: s.back, page: pageNow(s).id }), { title: 'ページとデザイン' })) }, 'ページ・節・デザインを直す'),
    h('p', { class: 'hint', text: 'ここでは文章と写真をすぐ直せます。ページや節の追加・並べ替え、色や書体は「ページ・節・デザインを直す」から。' }),
    backButton(s),
    h('div', { class: 'save-bar', 'data-testid': 'save-bar', hidden: (!dirty(s) && !s.saving) || undefined },
      h('span', { class: 'save-bar-text' }, 'まだ', h('wbr'), '保存して', h('wbr'), 'いません'),
      h('button', { type: 'button', class: 'secondary', onClick: preview }, 'プレビュー'),
      h('button', { type: 'button', class: 'primary', 'data-testid': 'bar-save', disabled: s.saving || undefined, onClick: () => void save() }, '保存')),
  );
}

/** 直すページを選ぶ（ページがいくつもあるサイト。2026-12-28）。前は、最初のページの文章しか、この画面で直せなかった */
function pagePick(s: SiteState): HTMLElement | null {
  if (s.pages.length < 2) return null;
  return h('div', { class: 'preview-pages page-pick', role: 'group', 'aria-label': '直すページ', 'data-testid': 'page-pick' },
    ...s.pages.map((p, i) => h('button', { type: 'button', class: 'chip', 'aria-pressed': p === pageNow(s) ? 'true' : 'false', 'data-testid': `page-pick-${i}`, onClick: () => turnPage(s, i) }, pageLabel(p, i),
      examplePlaces([p as unknown as SitePage]).length ? h('span', { class: 'dot', 'aria-label': '例文が残っています' }) : null)));
}
/** 直すページを替える（打った内容は、そのまま残る。保存は、全部のページをまとめて）。選んだ札が見える所から始める */
function turnPage(s: SiteState, i: number) {
  if (!isCurrentSite(s) || s.pages[i] === pageNow(s)) return;
  const row = document.querySelector<HTMLElement>('[data-testid="page-pick"]'), left = row?.scrollLeft ?? 0;
  s.at = i;
  renderSite();
  const now = document.querySelector<HTMLElement>('[data-testid="page-pick"]');
  if (!now) return;
  now.scrollLeft = left;
  now.querySelector<HTMLElement>('[aria-pressed="true"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  placeAt(Math.max(0, window.scrollY + now.getBoundingClientRect().top - headerHeight() - 8));
}

/** 節の中の並び（サービス・流れ・質問・営業時間・写真）の 1 行：押すと、その節の画面で中身を直せる */
function partRow(s: SiteState, page: Page, block: Block, part: ReturnType<typeof listParts>[number], name: string): HTMLElement {
  return h('button', { type: 'button', class: 'part-row', 'data-testid': 'part-row', 'data-part': `${block.id}:${part.key}`,
    onClick: () => void saveThen(s, name, () => laruScreen('hp', 'hp.edit.block', { site: s.id, page: page.id, block: block.id }, () => void openSite(s.id, { back: s.back, focus: `block-${block.id}` }), { title: blockLabel(block) })) },
    h('span', { class: 'part-main' },
      h('span', { class: 'part-title' }, part.label, part.example ? h('span', { class: 'tag example', 'data-testid': 'example-tag', text: part.key === 'schedule' ? '未入力' : '例文' }) : null),
      h('span', { class: 'part-sub', text: part.summary })),
    icon('chevron', 18));
}

/**
 * 編集の画面の右上：いつも見える「公開」（2026-12-25・オーナーの実機のテスト：公開が、長い画面のいちばん下にしか無く、見つけにくい）。
 * 押すと、公開の画面（状態・URL・公開の準備・公開のボタン）を開く。保存していない変更は、先に保存する。
 * まだ公開していないサイトは「公開する」（色を付ける）、公開中のサイトは「公開中」（押すと、公開し直す・非公開にする・URL）。
 * 別の端末と食い違っているあいだは出さない（確かめていない内容を、公開の画面から出さない）
 */
function publishTop(s: SiteState): HTMLElement | null {
  if (s.conflict) return null;
  // 公開中のサイトで、保存した変更がまだ出ていないあいだは「公開し直す」（色を付けて、次にすることを見せる）
  const label = !s.published ? '公開する' : s.unpublished ? '公開し直す' : '公開中';
  return h('button', { type: 'button', class: label === '公開中' ? 'pill-button live' : 'pill-button go', 'data-testid': 'publish-top', 'aria-label': `${label}（公開の画面を開く）`,
    onClick: () => void saveThen(s, '公開', () => laruScreen('hp', 'hp.publish', { site: s.id }, () => void openSite(s.id, { back: s.back }), { title: '公開' })) },
    label);
}
/** 公開したあと：右上の札と、下のボタンの名前を、公開中のものに替える（画面は作り直さない。読んでいる位置を動かさない） */
function paintPublished(s: SiteState) {
  const top = document.querySelector('[data-testid="publish-top"]');
  const fresh = publishTop(s);
  if (top && fresh) top.replaceWith(fresh);
  const wide = document.querySelector('[data-testid="publish"]');
  if (wide) wide.textContent = s.published ? 'この内容で公開し直す' : '公開する';
}

/**
 * 保存していない変更を保存してから、サーバーの画面（節の中身・ページとデザイン・AI）へ進む。
 * 保存しないまま進むと、先の画面で直した分と食い違って、この画面の変更が「前の版の控え」になってしまう
 */
async function saveThen(s: SiteState, to: string, next: () => unknown) {
  if (s.saving) return;
  if (dirty(s)) {
    if (!(await confirmSheet({ title: '保存してから進みます', text: `いま直した内容を保存して、「${to}」を開きます。`, ok: '保存して進む', cancel: 'やめる' })) || !isCurrentSite(s)) return;
    await save();
    if (!isCurrentSite(s) || dirty(s) || s.failed || s.conflict) return;
  }
  next();
}

/* ── 例文（【例】など）が残っている所の案内 ── */
function examplesNote(s: SiteState): HTMLElement {
  const names = examplePlaces(s.pages as unknown as SitePage[]);
  return h('div', { class: 'note info examples', 'data-testid': 'examples', hidden: !names.length || undefined },
    h('strong', { class: 'note-title', text: `例文のままの所が、あと ${names.length} か所あります` }),
    h('span', { class: 'places', text: exampleText(names, s.pages.map(pageLabel)) }),
    h('div', { class: 'examples-actions' },
      h('button', { type: 'button', class: 'primary', 'data-testid': 'examples-ai',
        onClick: () => void saveThen(s, 'AI で文章をまとめて作る', () => laruScreen('hp', 'hp.fill', { site: s.id }, () => void openSite(s.id, { back: s.back }), { title: 'AI で文章をまとめて作る' })) }, 'AI で文章をまとめて作る'),
      h('button', { type: 'button', class: 'secondary', 'data-testid': 'examples-next', onClick: () => nextExample() }, '次の例文へ')));
}
let examplesTimer = 0;
function paintExamplesSoon(s: SiteState) {
  window.clearTimeout(examplesTimer);
  examplesTimer = window.setTimeout(() => { if (isCurrentSite(s)) document.querySelector('[data-testid="examples"]')?.replaceWith(examplesNote(s)); }, 400);
}
/** 画面の中の、次の例文の所へ（いちばん下まで来たら、いちばん上へ戻る） */
let lastExample: HTMLElement | null = null;
function nextExample() {
  const show = (el: HTMLElement) => { lastExample = el; goTo(el); };
  const find = () => Array.from(document.querySelectorAll<HTMLElement>('[data-testid="example-tag"]')).filter((el) => !el.hidden && el.offsetParent !== null);
  const marks = find(), top = headerHeight() + 24;
  // さっき出した所がまだ見えていれば、その次へ（いちばん下では画面がそれ以上動かず、同じ所に止まっていた）。見えていなければ、いまの位置から下の最初の所
  const last = lastExample ? marks.indexOf(lastExample) : -1, y = last >= 0 ? marks[last].getBoundingClientRect().top : -1;
  const below = last >= 0 && y > 0 && y < window.innerHeight ? marks[last + 1] : marks.find((el) => el.getBoundingClientRect().top > top + 40);
  if (below) return show(below);
  // このページは終わり：ほかのページに残っていれば、そのページへ移って、最初の例文へ
  const next = site ? nextExamplePage(site.pages as unknown as SitePage[], site.at) : -1;
  if (site && next >= 0) { turnPage(site, next); const first = find()[0]; if (first) show(first); return; }
  if (marks.length) show(marks[0]);
}
const headerHeight = () => document.querySelector<HTMLElement>('header.bar')?.offsetHeight ?? 0;
/** その所を、見出しのすぐ下に出して、少しのあいだ色を付ける */
function goTo(el: HTMLElement) {
  const target = el.closest<HTMLElement>('.part-row, .photo-sample') ?? el.closest('label')?.nextElementSibling as HTMLElement | null ?? el;
  const y = window.scrollY + (el.closest('label') ?? target).getBoundingClientRect().top - headerHeight() - 24;
  placeAt(Math.max(0, y));
  target.classList.remove('here');
  void target.offsetWidth;                       // 続けて押したときも、色を付け直す
  target.classList.add('here');
}
/** 編集の画面を開いたときに出す所：photo＝最初の画面の写真・example＝最初の例文・block-（節の id） */
function showPart(s: SiteState, focus: string) {
  if (!isCurrentSite(s)) return;
  const find = (sel: string) => document.querySelector<HTMLElement>(sel);
  if (focus.startsWith('block-')) { const i = pageOfBlock(s.pages, focus.slice(6), s.at); if (i >= 0) turnPage(s, i); }
  if (focus === 'example') return void nextExample();
  const box = focus === 'photo' ? find('.photo-sample') ?? find('.photo') : focus.startsWith('block-') ? find(`[data-block="${CSS.escape(focus.slice(6))}"]`) : null;
  if (!box) return;
  placeAt(Math.max(0, window.scrollY + box.getBoundingClientRect().top - headerHeight() - 16));
  if (focus === 'photo') { box.classList.add('here'); }
}

/**
 * 控え（この端末の内容）と、いまのサーバーの内容で違う項目を並べる（2026-12-01）。
 * 「この端末の内容で開く」を押すと、ここに出た項目はこの端末の内容になる（別の端末で保存された値は、この画面では元に戻る）。
 * 黙って混ぜない・黙って上書きしないため、押す前に見せる。保存するまではサーバーは変わらない。
 */
function heldDiffNote(s: SiteState): HTMLElement {
  const all = (pages: Page[] | undefined) => (pages ?? []).flatMap((p) => p.blocks ?? []);
  const mine = all((s.held?.blocks_json as { pages?: Page[] } | undefined)?.pages);
  const theirs = all(s.pages);
  const items: string[] = [];
  const byId = new Map(theirs.map((b) => [b.id, b]));
  for (const b of mine) {
    const other = byId.get(b.id);
    if (!other) { items.push(`${blockLabel(b)}（この端末にだけある）`); continue; }
    for (const f of BLOCK_DEFS[b.type as string]?.fields ?? []) {
      if (String(b.data?.[f.key] ?? '') !== String(other.data?.[f.key] ?? '')) items.push(`${blockLabel(b)}：${f.label}`);
    }
  }
  for (const b of theirs) if (!mine.some((m) => m.id === b.id)) items.push(`${blockLabel(b)}（最新にだけある。この端末の内容で開くと無くなります）`);
  const shown = items.slice(0, 6).join('、') + (items.length > 6 ? ` ほか ${items.length - 6} 件` : '');
  return h('p', { class: 'hint', 'data-testid': 'held-diff', text: items.length ? `最新の内容と違う項目：${shown}` : '最新の内容と同じです。' });
}

async function reloadKeepingDraft(s: SiteState) {
  if (dirty(s)) await keepDraft(s);      // この画面の変更は控え（とメモリ）に残す。読み込んだあと、自動では戻さない（版が違うため）
  if (isCurrentSite(s)) await openSite(s.id, { back: s.back });
}

/** 保存できた：送った世代までを保存済みにする。送ったあとに足した編集は未保存のまま控えに残す */
async function adoptSaved(s: SiteState, rev: number, version: string | null, row: Record<string, unknown> | undefined) {
  if (version) s.version = version;
  if (row) s.meta = metaFrom(row);
  s.savedRev = Math.max(s.savedRev, rev);
  s.conflict = false; s.failed = '';
  if (s.editRev === s.savedRev) {
    s.restored = false;
    memoryDrafts.delete(mkey(s.owner, s.id));
    const seq = ++s.draftSeq;
    const cleared = await clearDraftUpTo(s.owner, s.id, rev);
    if (seq === s.draftSeq) s.draft = cleared ? 'none' : s.draft;
  } else {
    await keepDraft(s);    // 新しい版を元にした控えへ付け替える
  }
}

/**
 * 応答を受け取れなかった保存の送り直しで 409（request_already_applied）が返ったとき：
 * サーバーの今の中身が「この画面が確かめた名前・検索設定・設定」＋「送ったブロック」と全部同じときだけ、保存済みとして採る。
 * 1 つでも違えば（別の端末の変更が入っている）食い違いとして止める。
 */
async function resolveReplay(s: SiteState, sentPages: Page[], rev: number): Promise<boolean> {
  let body: Record<string, unknown>;
  try { body = await api(`/api/sites/${encodeURIComponent(s.id)}`); } catch { return false; }
  const row = body.site as Record<string, unknown>;
  const mine = siteContentMaterial({ name: s.name, blocks_json: { v: 2, pages: sentPages }, seo_json: s.meta.seo, settings_json: s.meta.settings });
  if (!row || siteContentMaterial(row) !== mine) return false;
  await adoptSaved(s, rev, (body.content_version as string) ?? null, row);
  return true;
}

async function save() {
  const s = site;
  if (!s || s.saving) return;
  const rev = s.editRev;
  const had = dirty(s);
  const sentPages = structuredClone(s.pages);
  // 公開中のサイト：保存しただけでは、訪問者には出ない（公開したときの内容のまま）。右上を「公開し直す」に替えて知らせる
  const savedOnLive = () => { if (had && s.published) { s.unpublished = true; if (isCurrentSite(s)) paintPublished(s); } };
  s.saving = true; s.failed = ''; renderStatusOnly();
  try {
    const sent = JSON.stringify({ blocks_json: { v: 2, pages: sentPages }, ...(s.version ? { expected_version: s.version } : {}) });
    const body = await api(`/api/sites/${encodeURIComponent(s.id)}`, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: sent });
    await adoptSaved(s, rev, (body.content_version as string) ?? null, body.site as Record<string, unknown> | undefined);
    savedOnLive();
    // 押した手ごたえ：変更が無いときも「保存済み」の表示は変わらないため、少しのあいだ知らせを出す（言葉は、サーバーの画面の保存と同じ）
    if (isCurrentSite(s)) toast(s.published && s.unpublished ? '保存しました。公開中のサイトへ反映するには、公開し直してください。' : '保存しました。');
  } catch (e) {
    // 食い違い・通信断・期限切れのどれでも、画面の編集と端末の控えは残す。自動で送り直さない
    if (e instanceof ApiError && e.status === 409 && e.body.request_already_applied === true && await resolveReplay(s, sentPages, rev)) { savedOnLive(); return; }
    if (e instanceof ApiError && e.status === 409) s.conflict = true;
    s.failed = e instanceof ApiError && e.status === 401 ? 'ログインの期限が切れました' : e instanceof Error ? e.message : '保存できませんでした';
    if (dirty(s)) await keepDraft(s);
    if (e instanceof ApiError && e.status === 401 && isCurrentSite(s)) {
      return loginScreen('ログインの期限が切れました。もう一度ログインしてください（保存していない変更は、この端末に控えてあります）。');
    }
  } finally {
    s.saving = false;
    if (isCurrentSite(s)) renderSite();
  }
}

/*
  サイトの中の「/」から始まる見本の写真など（例 /studio/placeholders/construction.webp）は、公開のサイトでは HP のサーバーから読まれる。
  アプリの中（編集の写真・プレビュー）では、アプリ自身の場所から読もうとして映らないので、HP のサーバー（CONFIG.apiBase）から読む。
  保存する中身は変えない（Web の制作スタジオで作ったサイトと同じ形のまま）。2026-12-17
*/
function absAsset(u: string): string {
  return u.startsWith('/') && !u.startsWith('//') ? `${CONFIG.apiBase}${u}` : u;
}
function withAssetOrigin(html: string): string {
  const base = CONFIG.apiBase;
  return html
    .replace(/(\s(?:src|poster|href)=["'])\/(?!\/)(?=[^"'#]*\.(?:webp|jpe?g|png|gif|svg|avif|mp4|webm)(?:[?"']))/gi, `$1${base}/`)
    .replace(/(\ssrcset=["'])([^"']*)/gi, (_m, head: string, list: string) => head + list.replace(/(^|,\s*)\/(?!\/)/g, `$1${base}/`))
    .replace(/url\((['"]?)\/(?!\/)/g, `url($1${base}/`);
}

/*
  プレビュー：いま画面にある内容を、公開と同じ書き出し（lib/html-export.ts）で作って、この画面の上に重ねて見せる。
  ・iframe は sandbox=""（スクリプトを動かさない・出どころを持たない）。利用者が入れた文字や埋め込みが、
    この画面のネイティブ機能（写真・通知・保存領域）に届かないようにする。
  ・スクリプトは動かさないので、タブ・「☰」のメニュー・カウントダウンは、CSS だけで動く形に直して入れる（preview-html.ts）。
    フォームの送信・予約・購入は動かない（画面にもそう出す）
*/
let previewClose: (() => void) | null = null;
function closePreview() { previewClose?.(); previewClose = null; document.querySelectorAll('[data-testid="preview-overlay"]').forEach((e) => e.remove()); }
function preview() {
  const s = site;
  if (!s) return;
  if (!showPreview({ id: s.id, name: s.name, pages: s.pages, meta: s.meta, label: dirty(s) ? 'プレビュー（保存していない変更を含みます）' : 'プレビュー（保存済みの内容）' })) {
    flash('プレビューを作れませんでした。編集内容はそのまま残っています。');
  }
}
/** サイトのホーム・公開の画面から：保存してある内容を読んで、いまの画面の上にプレビューを重ねる（画面は替えない） */
let previewLoading = false;
async function previewSaved(id: string) {
  if (previewLoading) return;                    // 連打で 2 つ重ねない
  previewLoading = true;
  const g = nav;
  try {
    const body = await api(`/api/sites/${encodeURIComponent(id)}`) as { site?: Record<string, unknown> };
    if (g !== nav) return;                       // 読んでいる間に、画面が替わった
    if (!body.site || !showPreview({ id, name: String(body.site.name || ''), pages: pagesFrom(body.site.blocks_json), meta: metaFrom(body.site), label: 'プレビュー（保存済みの内容）' })) toast('プレビューを作れませんでした。');
  } catch (e) {
    if (g !== nav) return;
    if (e instanceof ApiError && e.status === 401) return loginScreen(SESSION_OVER);
    toast(e instanceof ApiError && e.status === 0 ? '通信できませんでした。電波の良い所で、もう一度お試しください。' : 'プレビューを作れませんでした。');
  } finally { previewLoading = false; }
}
function showPreview(p: { id: string; name: string; pages: Page[]; meta: Meta; label: string }): boolean {
  let html: string, names: string[];
  try {
    const pages = pagesFromBlocksJson({ v: 2, pages: p.pages as unknown as SitePage[] }, p.meta.seo);
    names = pages.map((x, i) => String(x.name ?? '').trim() || `ページ ${i + 1}`);
    html = exportToHTML(pages, p.meta.seo, p.meta.settings, p.name || '店名', { name: p.name, industry: p.meta.industry, siteId: p.id, slug: p.meta.slug });
  } catch { return false; }
  closePreview();
  const frame = h('iframe', { sandbox: '', referrerpolicy: 'no-referrer', title: 'プレビュー', 'data-testid': 'preview-frame' });
  // ページがいくつもあるサイトは、見るページを上のボタンで選ぶ
  const tabs = names.length < 2 ? null : h('div', { class: 'preview-pages', role: 'group', 'aria-label': '見るページ', 'data-testid': 'preview-pages' },
    ...names.map((name, i) => h('button', { type: 'button', class: 'chip', 'aria-pressed': 'false', 'data-testid': `preview-page-${i}`, onClick: () => show(i) }, name)));
  const show = (i: number) => {
    // 見出しは、公開したページと同じ所（文節の切れ目）で折る（lib/phrase.ts）
    frame.srcdoc = withAssetOrigin(phraseHtml(previewFrames(names.length < 2 ? html : previewPage(html, i))));
    tabs?.querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', k === i ? 'true' : 'false'));
  };
  show(0);
  const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') closePreview(); };
  const overlay = h('div', { class: 'preview svc-hp', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'プレビュー', 'data-testid': 'preview-overlay' },
    h('div', { class: 'preview-bar' },
      h('span', { text: p.label }),
      h('button', { type: 'button', class: 'ghost', 'data-testid': 'preview-close', onClick: closePreview }, '閉じる')),
    h('p', { class: 'preview-limit', 'data-testid': 'preview-limit', text: '見た目の確認用です。送信・予約・購入は、公開したページで動きます。' }),
    tabs, frame);
  document.addEventListener('keydown', onKey);
  document.body.append(overlay);
  previewClose = () => { overlay.remove(); document.removeEventListener('keydown', onKey); };
  return true;
}

async function publish() {
  const s = site;
  if (!s || !canPublish(s)) return;
  const btn = document.querySelector('[data-testid="publish"]');
  btn?.setAttribute('disabled', '');
  try {
    const body = await api(`/api/sites/${encodeURIComponent(s.id)}/publish`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(s.version ? { expected_version: s.version } : {}),
    });
    const first = !s.published;
    s.published = true; s.unpublished = false;
    if (typeof body.content_version === 'string') s.version = body.content_version;
    if (isCurrentSite(s)) { paintPublished(s); flash(first ? '公開しました。URL は、右上の「公開中」から見られます。' : '公開しました。'); }
  } catch (e) {
    if (e instanceof ApiError && e.status === 409) { s.conflict = true; if (isCurrentSite(s)) { renderSite(); flash(e.message); } return; }
    if (!isCurrentSite(s)) return;
    if (e instanceof ApiError && e.status === 401) return loginScreen('ログインの期限が切れました。もう一度ログインしてください。');
    if (e instanceof ApiError && e.status === 403 && e.body.error === 'subscription_required') {
      flash('サイトの公開は、有料プランで使えます。作る・直す・プレビューは、このままお使いいただけます。');
      if (!usesLaru()) return;                    // プランを売る画面が無い形（supabase のログイン）
      if (await confirmSheet({ title: '公開は、有料プランで使えます', text: '作る・直す・プレビューは、このまま無料でお使いいただけます。プランは、このアプリの中で申し込めます。', ok: 'プランを見る', cancel: '閉じる' }) && isCurrentSite(s)) {
        void leaveTo(() => plansScreen('hp', null, '', () => void openSite(s.id, { back: s.back })));
      }
      return;
    }
    flash(e instanceof Error ? e.message : '公開できませんでした');
  } finally { if (isCurrentSite(s)) renderStatusOnly(); }
}

function flash(text: string) {
  const el = document.querySelector<HTMLElement>('[data-testid="publish-note"]');
  if (el) { el.textContent = text; el.hidden = false; }
}

/* ── 写真：OS の選択画面（写真ライブラリ全体の許可は求めない）→ 既存の /api/images/upload ──
  ・Android：@capacitor/camera（OS の Photo Picker。保存領域の許可は要らない）。
  ・iOS・ブラウザ：画面の <input type="file">。iOS では WKWebView が PHPicker を出すので、写真ライブラリの許可を求めない。
    @capacitor/camera 8.2.6 は iOS で、PHPicker を出す前に写真ライブラリ（読み書き）の許可を求め、拒否されると写真を選べなくなる
    （2026-12-01 の iOS シミュレーターで確認。ソースでも確認：showPhotos／chooseFromGallery が requestAuthorization を呼ぶ）。
  ・選ぶ画面は、利用者が押した操作の中で開く（そうでないと OS が開かない）。
*/
function choosePhotoFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file'; input.accept = 'image/*'; input.hidden = true;
    let done = false;
    const finish = (f: File | null) => { if (done) return; done = true; input.remove(); resolve(f); };
    input.addEventListener('change', () => finish(input.files?.[0] ?? null));
    input.addEventListener('cancel', () => finish(null));
    document.body.append(input);
    input.click();
  });
}
/** チャットの返信に付ける画像を選ぶ（HP の写真と同じ選び方。長い辺 2000px に縮める）。やめたら null */
async function pickReplyPhoto(): Promise<File | null> {
  let blob: Blob;
  if (Capacitor.getPlatform() === 'android') {
    let picked;
    try { picked = await Camera.getPhoto({ source: CameraSource.Photos, resultType: CameraResultType.Uri, quality: 85, width: 2000, correctOrientation: true }); } catch { return null; }
    if (!picked.webPath) return null;
    try { blob = await (await fetch(picked.webPath)).blob(); } catch { flash('写真を読み込めませんでした（クラウドにだけある写真の場合は、端末に保存してから選んでください）。'); return null; }
  } else {
    const file = await choosePhotoFile();
    if (!file) return null;
    blob = await shrinkPhoto(file);
  }
  const ext = /png/.test(blob.type) ? 'png' : /webp/.test(blob.type) ? 'webp' : 'jpg';
  return new File([blob], `reply-photo.${ext}`, { type: blob.type || 'image/jpeg' });
}
/** 長い辺 2000px・JPEG 85% に縮める（@capacitor/camera の width:2000・quality:85 と同じ）。読めない形式はそのまま送る（サーバーが変換する） */
async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const bmp = await createImageBitmap(file, { imageOrientation: 'from-image' });
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size <= 8 * 1024 * 1024) { bmp.close(); return file; }
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext('2d')?.drawImage(bmp, 0, 0, c.width, c.height); bmp.close();
    return await new Promise<Blob>((r) => c.toBlob((b) => r(b ?? file), 'image/jpeg', 0.85));
  } catch { return file; }
}
async function pickPhoto(blockId: string, key: string) {
  const s = site;
  if (!s || uploading) return;            // 連打で二重に送らない
  let blob: Blob;
  if (Capacitor.getPlatform() === 'android') {
    let picked;
    try {
      picked = await Camera.getPhoto({ source: CameraSource.Photos, resultType: CameraResultType.Uri, quality: 85, width: 2000, correctOrientation: true });
    } catch {
      return;                                // 選ぶのをやめた：何もしないで編集に戻る
    }
    if (!isCurrentSite(s) || !picked.webPath) return;   // 選んでいる間に画面・利用者が替わった
    try { blob = await (await fetch(picked.webPath)).blob(); } catch { return flash('写真を読み込めませんでした（クラウドにだけある写真の場合は、端末に保存してから選んでください）。'); }
  } else {
    const file = await choosePhotoFile();
    if (!file || !isCurrentSite(s)) return;            // 選ぶのをやめた・選んでいる間に画面・利用者が替わった
    blob = await shrinkPhoto(file);
  }
  if (!isCurrentSite(s)) return;
  const ext = /png/.test(blob.type) ? 'png' : /webp/.test(blob.type) ? 'webp' : 'jpg';
  lastPhoto = { site: s, blob, name: `photo.${ext}`, blockId, key };
  await uploadPhoto();
}

/** 写真を、その節に入れる（送っているあいだに、ほかのページへ移っていても、選んだ節へ） */
function putPhoto(s: SiteState, blockId: string, key: string, url: string): boolean {
  const page = s.pages[pageOfBlock(s.pages, blockId, s.at)];
  const i = page?.blocks.findIndex((b) => b.id === blockId) ?? -1;
  if (!page || i < 0) return false;
  page.blocks[i] = editStudioBlock(page.blocks[i], key, url);
  return true;
}
/** 写真素材・AI・いまのホームページから（端末の写真のほかの選び方）。選んだ写真は、もう置き場所にあるので、送り直さない */
function otherPhoto(s: SiteState, block: Block, key: string, label: string) {
  photoSourceSheet({ label, sources: sourcesFor(block.type), industry: s.meta.industry ?? null, aspect: block.type === 'hero' || block.type === 'slides' ? '16:9' : '4:3', tools: hpPhotos, live: () => isCurrentSite(s),
    done: (url) => {
      if (!putPhoto(s, block.id, key, url)) return;
      lastPhoto = null;
      markEdited(s);
      renderSite();
    } });
}

async function uploadPhoto() {
  const p = lastPhoto;
  if (!p || uploading || !isCurrentSite(p.site)) return;
  const s = p.site;
  if (p.blob.size > 10 * 1024 * 1024) { lastPhoto = null; return flash('写真が大きすぎます（10MB まで）。'); }
  uploading = s; renderSite();
  try {
    const form = new FormData();
    form.append('file', p.blob, p.name);
    const { url } = await api('/api/images/upload', { method: 'POST', body: form }) as { url: string };
    // 送っている間にサイト・利用者・画面が替わっていたら付けない（別のサイトや次の人の編集に混ぜない）
    if (!isCurrentSite(s)) { if (lastPhoto === p) lastPhoto = null; return; }
    putPhoto(s, p.blockId, p.key, url);
    lastPhoto = null;                      // 送れたら、もう一度送るボタンは消す
    markEdited(s);
  } catch (e) {
    if (!isCurrentSite(s)) return;
    if (e instanceof ApiError && e.status === 401) { if (dirty(s)) await keepDraft(s); return loginScreen('ログインの期限が切れました。もう一度ログインしてください。'); }
    // 送れなかった：選んだ写真は持ったまま「もう一度送る」を出す（自動では送り直さない）
    flash(e instanceof Error ? e.message : '写真を送れませんでした');
  } finally {
    if (uploading === s) uploading = null;
    if (isCurrentSite(s)) renderSite();
  }
}

/* ── 問い合わせ（通知から開く先・編集の画面から）：HP のサーバーの画面の記述（hp.contacts） ── */
function hpContacts(siteId: string, back: () => void = () => void sitesScreen()) {
  hpSite = siteId;
  return laruScreen('hp', 'hp.contacts', { site: siteId }, () => back(), { title: '問い合わせ' });
}
/** 予約・注文の知らせから：そのサイトの予約管理・注文管理（戻るとサイトのホーム）。2026-12-17 */
function hpScreenFromNotice(r: Extract<AppRoute, { kind: 'hpScreen' }>) {
  hpSite = r.siteId;
  // 一覧の画面と、その 1 件の画面（読み込むまでの題）。自動で投稿の知らせは、できた記事 → 戻ると、自動で投稿の画面
  const at = r.screen === 'hp.aff.read' ? 'hp.aff.auto' : r.screen, name = { 'hp.booking': '予約管理', 'hp.orders': '注文管理', 'hp.analytics': 'アクセス', 'hp.heatmap': '押された所', 'hp.aff.auto': '自動で投稿' }[at];
  const one = at === 'hp.booking' ? ['hp.appointment', '予約'] : at === 'hp.orders' ? ['hp.order', '注文'] : at === 'hp.aff.auto' ? ['hp.aff.read', 'できた記事'] : null;
  const list = () => laruScreen('hp', at, { site: r.siteId, ...(r.date ? { date: r.date } : {}) }, () => void sitesScreen(), { title: name });
  return r.id && one ? laruScreen('hp', one[0], { site: r.siteId, id: r.id }, () => void list(), { title: one[1] }) : list();
}

/**
 * 通知の種類ごとの受け取り（人ごと。HP のサーバーが持つ：/api/app-push/prefs。90 の 18）。
 * 切り替えたら、すぐに保存する（保存できなければ元に戻して、わけを出す）。HP のサーバーが選べない形のときは出さない
 */
type PushKindRow = { kind: string; service: string; label: string };
type PushPrefs = { kinds: PushKindRow[]; muted: Set<string> };
/**
 * アカウントの画面の「通知」の欄。サーバーがこの OS へまだ送れない（鍵が無い）ときは、欄ごと出さない（押しても届かない申し込みを見せない）。
 * オンにしたら、その場で「試しに通知を送る」と、種類ごとの受け取り（prefs：LARU アカウントの形だけ）を出す
 */
function pushSectionOf(t: Ticket, push: Awaited<ReturnType<typeof pushStatus>>, prefs: PushPrefs | null): HTMLElement[] {
  if (push.reason === 'not_ready') return [];
  const msg = h('p', { class: 'note info', 'data-testid': 'push-note', hidden: true });
  if (!push.supported) return [h('h2', { text: '通知' }), note('この画面（ブラウザ）では、アプリの通知は使えません。', 'info'), msg];
  const testSlot = h('div', { class: 'push-test-slot' });
  const prefsSlot = h('div', { class: 'push-prefs-slot' });
  const fill = (on: boolean) => { testSlot.replaceChildren(...(on ? [pushTestButton(t)] : [])); prefsSlot.replaceChildren(...(on && prefs ? [pushPrefsBox(t, prefs)] : [])); };
  // 端末の「設定」で止められているとき：アプリからは、もう許可を求められない。設定を開いて、戻ってきたら読み直す
  const blocked = pushBlockedBox(push.blocked);
  // この端末で受け取るか（端末ごと）。押したら、その場で許可を求める・結び付きを外す
  const device = switchRow({ id: 'push-device', label: 'この端末で通知を受け取る', on: push.enabled, testid: 'push-enable', toggle: async (sw, on) => {
    sw.disabled = true;
    const r: { ok: boolean; message: string; blocked?: boolean } = on ? await pushEnable(account?.id ?? '') : await pushDisable(account?.id ?? '');
    if (!live(t)) return;
    sw.disabled = false;
    const now = r.ok ? on : !on;
    sw.setAttribute('aria-checked', now ? 'true' : 'false');
    msg.textContent = r.message; msg.hidden = !r.message;
    blocked.hidden = !r.blocked;
    fill(now);
  } });
  fill(push.enabled);
  return [h('h2', { text: '通知' }), h('ul', { class: 'list' }, device), blocked, testSlot, msg, prefsSlot];
}
/** 端末の「設定」を開いた：戻ってきたら、通知の欄を読み直す */
let settingsOpened = false;
const pushBlockedBox = (on: boolean) => h('div', { class: 'push-blocked', 'data-testid': 'push-blocked', hidden: !on || undefined },
  note('端末の「設定」で、LARU の通知が止められています。受け取るには、「設定」の「通知」で「通知を許可」をオンにしてください。', 'warn'),
  canOpenSettings() ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'push-settings', onClick: () => { settingsOpened = true; void openNotificationSettings(); } }, '端末の設定を開く') : null);

/* ── 通知を受け取りませんか（2026-12-23）──
  受け取る切り替えは、右上のアカウントの画面にしか無く、はじめての人は気づけなかった。知らせが届く用事（公開したサイト・使っている電話やチャット・対応待ち）が
  できたら、ホームとサイトの公開のあとに、1 回だけ聞く。「今はしない」・端末の許可で断ったときは、この端末のこの人には、もう出さない（アカウントの画面からは、いつでも変えられる）
*/
const offerKey = () => `push-offer-done:${account?.id ?? ''}`;
const offerDone = () => void appStore.set(offerKey(), '1').catch(() => undefined);
async function canOfferPush(): Promise<boolean> {
  if (!account?.id || (await appStore.get(offerKey()).catch(() => '1')) === '1') return false;
  const s = await pushStatus(account.id).catch(() => null);
  return !!s && s.supported && !s.enabled && !s.blocked;
}
/** 「通知をオンにする」「今はしない」。オンにしたら、その場で 1 通試せる。close：しまう */
function pushOfferActions(t: Ticket, close: () => void): HTMLElement {
  const box = h('div', { class: 'push-offer-actions' });
  const msg = h('p', { class: 'note warn', role: 'status', 'data-testid': 'push-offer-note', hidden: true });
  const later = h('button', { type: 'button', class: 'link muted', 'data-testid': 'push-offer-later', onClick: () => { offerDone(); close(); } }, '今はしない') as HTMLButtonElement;
  const on = h('button', { type: 'button', class: 'primary', 'data-testid': 'push-offer-on' }, '通知をオンにする') as HTMLButtonElement;
  on.addEventListener('click', async () => {
    on.disabled = true; later.hidden = true; msg.hidden = true;
    const r = await pushEnable(account?.id ?? '');
    if (r.ok || r.blocked) offerDone();
    if (!live(t)) return;
    if (r.ok) return box.replaceChildren(note(r.message, 'ok', 'push-offer-done'), pushTestButton(t), h('p', { class: 'note info', 'data-testid': 'push-note', hidden: true }));
    if (r.blocked) return box.replaceChildren(pushBlockedBox(true));
    on.disabled = false; later.hidden = false; msg.textContent = r.message; msg.hidden = !r.message;
  });
  box.append(msg, on, later);
  return box;
}
const pushOfferText = () => `電話・チャット・問い合わせ・予約が来たら、${/Android/.test(navigator.userAgent) ? 'この端末' : thisDevice()}に知らせます。どの知らせを受け取るかは、あとから選べます。`;
/** ホームに出す形 */
function pushOfferCard(t: Ticket): HTMLElement {
  const card = h('section', { class: 'card push-offer', 'aria-label': '通知', 'data-testid': 'push-offer' }, h('h2', { class: 'card-title', text: '通知を受け取る' }), h('p', { class: 'small', text: pushOfferText() }));
  card.append(pushOfferActions(t, () => card.remove()));
  return card;
}
/** サイトを公開したあと：公開の画面が出てから、下から出す */
function offerPushAfterPublish(t: Ticket) {
  void canOfferPush().then((can) => { if (can) window.setTimeout(() => {
    if (sheetOpen() || document.querySelector('h1')?.textContent !== '公開' || (account?.id ?? null) !== t.who) return;
    const now: Ticket = { g: nav, who: t.who };
    const s = openSheet({ title: '問い合わせが来たら、知らせますか？', text: pushOfferText(), testid: 'push-offer-sheet' }, pushOfferActions(now, () => s.close()));
  }, 900); });
}

/** 一覧の中の切り替え（名前は左・切り替えは右の端）。アプリのほかの切り替えと同じ形（role=switch のボタン）。名前を押しても切り替わる */
function switchRow(o: { id: string; label: string; on: boolean; testid: string; toggle: (sw: HTMLButtonElement, on: boolean) => unknown }): HTMLElement {
  const sw = h('button', { type: 'button', class: 'switch', role: 'switch', 'aria-checked': o.on ? 'true' : 'false', 'aria-labelledby': `${o.id}-label`, 'data-testid': o.testid },
    h('span', { class: 'switch-knob', 'aria-hidden': 'true' })) as HTMLButtonElement;
  sw.addEventListener('click', () => {
    const on = sw.getAttribute('aria-checked') !== 'true';
    sw.setAttribute('aria-checked', on ? 'true' : 'false');
    void o.toggle(sw, on);
  });
  return h('li', {}, h('div', { class: 'toggle-row' }, h('span', { class: 'field-label', id: `${o.id}-label`, onClick: () => { if (!sw.disabled) sw.click(); } }, o.label), sw));
}

/** 通知を試す：自分の端末へ 1 通だけ送る（POST /api/app-push/test）。届けば、この端末で受け取れている */
function pushTestButton(t: Ticket): HTMLElement {
  const btn = h('button', { type: 'button', class: 'secondary', 'data-testid': 'push-test' }, '試しに通知を送る') as HTMLButtonElement;
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      await api('/api/app-push/test', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
      if (live(t)) flashIn('push-note', '送りました。数秒で、この端末に届きます。届かないときは、端末の「設定」の「通知」で、LARU が許可されているか確かめてください。');
    } catch (e) {
      if (live(t)) flashIn('push-note', e instanceof ApiError && e.status !== 0 && e.status !== 401 ? e.message : '送れませんでした。電波の良い所で、もう一度お試しください。');
    } finally { if (live(t)) btn.disabled = false; }
  });
  return btn;
}

/** 種類ごとの受け取りを読む。選べない形のとき・読めないときは null（欄を出さない） */
async function readPushPrefs(): Promise<PushPrefs | null> {
  try {
    const r = await api('/api/app-push/prefs') as { available?: boolean; kinds?: PushKindRow[]; muted?: string[] };
    return r.available === true && Array.isArray(r.kinds) ? { kinds: r.kinds, muted: new Set((r.muted ?? []).filter((k) => typeof k === 'string')) } : null;
  } catch { return null; }
}
function pushPrefsBox(t: Ticket, prefs: PushPrefs): HTMLElement {
  const status = h('p', { class: 'note warn', role: 'status', 'data-testid': 'push-prefs-status', hidden: true });
  const save = async (sw: HTMLButtonElement, kind: string, on: boolean) => {
    const next = new Set(prefs.muted);
    if (on) next.delete(kind); else next.add(kind);
    sw.disabled = true; status.hidden = true;
    try {
      const res = await api('/api/app-push/prefs', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ muted: [...next] }) }) as { muted?: string[] };
      prefs.muted = new Set(res.muted ?? [...next]);
    } catch {
      sw.setAttribute('aria-checked', prefs.muted.has(kind) ? 'false' : 'true');
      status.textContent = '通知の設定を保存できませんでした。電波の良い所で、もう一度お試しください。'; status.hidden = false;
    } finally { if (live(t)) sw.disabled = false; }
  };
  return h('div', { class: 'push-prefs', 'data-testid': 'push-prefs' },
    h('p', { class: 'hint', text: '受け取る知らせを選べます（どの会社の知らせにも、同じ設定が使われます）。' }),
    h('ul', { class: 'list' }, ...prefs.kinds.map((k) => switchRow({ id: `push-kind-${k.kind}`, label: k.label, on: !prefs.muted.has(k.kind), testid: `push-kind-${k.kind}`, toggle: (sw, on) => save(sw, k.kind, on) }))),
    h('p', { class: 'hint', 'data-testid': 'push-always', text: '月の上限と、LARU CALL の番号の用意の知らせ、あなた宛てのメールが見られた知らせは、この設定に関係なく届きます。' }), status);
}

/* ── アカウントと契約（購入・アップグレード・外部の申込への導線は置かない） ──
  ・契約の状態と「いまできないことの理由」を出す。購入・プラン変更・料金の画面への導線は出さない（Web のページも開かない）。
  ・アカウント削除はアプリの中から始められるようにする（Apple 5.1.1(v)・Google Play のアカウント削除の要件）。
  ・削除の最後の操作は削除 API（app/api/account/delete）につないである。契約中でも削除できる（2026-12-02 の方針 a）：
    データはすぐ消え、請求は満了まで続き、満了の日に自動で解約される。その日（見込み）を、確認の前に出す。
*/
const STATUS_LABEL: Record<string, string> = { active: 'ご契約中', trialing: 'お試し中', past_due: 'お支払いの確認待ち', unpaid: 'お支払いの確認待ち', canceled: '解約済み', inactive: 'ご契約なし', incomplete: '手続き中', incomplete_expired: 'ご契約なし' };
const ymd = (iso: string | null | undefined) => { if (!iso) return ''; const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`; };

async function accountScreen() {
  const t = begin(true);
  const quiet = t.base !== undefined;   // 引いて更新・端末の設定から戻ってきたとき：いまの画面を出したまま読む
  site = null;
  // 読み込み中・読み込めないときも、ログアウトはできるようにしておく
  if (!quiet) screen({ title: 'アカウントと契約', back: () => void go('home') }, note(LOADING),
    h('button', { type: 'button', class: 'secondary', 'data-testid': 'logout', onClick: () => void logout() }, 'この端末からログアウトする'));
  if (usesLaru()) return laruAccountScreen(t, quiet);
  let st: Record<string, unknown>;
  try { st = await api('/api/account/status'); } catch (e) { handleError(e, accountScreen, t, { title: 'アカウントと契約', self: true, back: () => void go('home') }); return; }
  if (!live(t)) return;
  const status = (st.subscription_status as string | null) ?? null;
  const del = (st.deletion || {}) as DeletionInfo;
  const cancelableFrom = ymd(st.cancelable_from as string | null);
  const rows = h('dl', { class: 'kv', 'data-testid': 'contract' },
    h('dt', { text: 'ログイン中' }), h('dd', { text: String(st.email ?? account?.email ?? '') }),
    h('dt', { text: '契約' }), h('dd', { 'data-testid': 'contract-status', text: status ? (STATUS_LABEL[status] ?? status) : 'ご契約なし' }),
    st.contract_ends_at ? h('dt', { text: '今の期間の終わり' }) : null, st.contract_ends_at ? h('dd', { text: ymd(st.contract_ends_at as string) }) : null);
  const why = !status || ['canceled', 'inactive', 'incomplete_expired'].includes(status)
    ? note('ご契約がないため、公開と写真のアップロードはできません。アプリからは契約の申し込みや変更はできません。', 'info', 'why-unavailable')
    : status === 'past_due' || status === 'unpaid'
      ? note('お支払いが確認できていないため、公開できないことがあります。お支払い方法の変更は、Web の管理画面の「お支払い・解約」で行えます。', 'warn', 'why-unavailable')
      : null;
  const push = await pushStatus(account?.id ?? '');
  if (!live(t)) return;
  const pushSection = pushSectionOf(t, push, null);
  // 見た目：標準はホワイト。この端末にだけ残す
  const themeChoice = (value: ThemePref, label: string) => h('button', { type: 'button', class: 'seg', 'data-testid': `theme-${value}`, 'aria-pressed': themePref() === value ? 'true' : 'false',
    onClick: async () => { await setTheme(value); if (live(t)) document.querySelectorAll<HTMLElement>('.seg[data-testid^="theme-"]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.testid === `theme-${value}` ? 'true' : 'false')); } }, label);
  screen({ title: 'アカウントと契約', back: () => void go('home') },
    rows, why,
    h('h2', { text: '表示' }),
    h('div', { class: 'segmented', role: 'group', 'aria-label': '画面の色' },
      themeChoice('light', 'ホワイト'), themeChoice('dark', 'ダーク'), themeChoice('system', '端末に合わせる')),
    ...pushSection,
    h('h2', { text: '解約' }),
    cancelableFrom
      ? note(`最低利用期間中のため、${cancelableFrom}から解約できます（利用規約）。それまでの間も、アカウントの削除の手順はこの下で確認できます。`, 'info', 'cancel-info')
      : note('解約は、Web の管理画面の「お支払い・解約」、またはメール（info@laruvisona.jp）で承ります（利用規約）。アプリの中では料金や契約の変更はできません。', 'info', 'cancel-info'),
    supportButton('解約について問い合わせる'),
    h('h2', { text: 'ログアウト' }),
    h('button', { type: 'button', class: 'secondary', 'data-testid': 'logout', onClick: () => void logout() }, 'この端末からログアウトする'),
    h('h2', { text: 'アカウントの削除' }),
    h('button', { type: 'button', class: 'secondary danger', 'data-testid': 'delete-start', onClick: () => deleteScreen(del) }, 'アカウントの削除へ進む'),
    backButton());
}
/* ── LARU アカウント：会社の切り替え・ログアウト・アカウントの削除（2026-12-15） ──
  契約の表示は、HP のつなぎ替え（HP の API が LARU アカウントを受ける）のあとに足す */
const PERM_LABEL: Record<string, string> = { admin: '管理者', member: 'メンバー', readonly: '閲覧のみ' };

async function laruAccountScreen(t: Ticket, quiet: boolean) {
  let companies: Awaited<ReturnType<typeof laruAuth.companies>> = [];
  let loadError = '';
  // 契約は会社ごと（LARU HP は HP の API・ほかの 3 つは larubot）。読めなくても、会社の切り替え・ログアウト・削除はできるようにする
  const statusP = api('/api/account/status').then((v) => v as Record<string, unknown>, () => null);
  const servicesP = companyServices();
  const pushP = pushStatus(account?.id ?? '');
  const menuP = companyMenu();
  const prefsP = readPushPrefs();
  const aiP = aiAnswerNow(account?.id ?? '');
  try { companies = await laruAuth.companies(); keepCompanies(companies); }
  catch (e) {
    if (!live(t)) return;
    if (e instanceof LaruAuthError && e.code === 'login_required') return loginScreen('ログインの期限が切れました。もう一度ログインしてください。');
    if (quiet && stay(t)) return;
    loadError = laruErrorText(e);
  }
  const [st, services, push] = [await statusP, await servicesP, await pushP];
  const companyGroups = menuGroups(await menuP, 'account');   // 会社の設定（チーム・セキュリティなど。larubot がメニューを出している会社だけ）
  const [prefs, ai] = [await prefsP, await aiP];
  if (!live(t)) return;
  const status = (st?.subscription_status as string | null | undefined) ?? null;
  const cancelableFrom = st ? ymd(st.cancelable_from as string | null) : '';
  const unpaid = (status === 'past_due' || status === 'unpaid') && st?.client_company !== true
    ? note(`LARU HP のお支払いが確認できていないため、公開できないことがあります。${payWhere(st?.billing_source)}`, 'warn', 'why-unavailable')
    : null;
  const pushSection = pushSectionOf(t, push, prefs);
  const webContract = webContractOf(st) ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'account-contract', onClick: () => void laruScreen('hp', 'hp.contract', {}, () => void accountScreen(), { title: 'ご契約' }) }, 'LARU HP のご契約を見る（領収書・解約）') : null;
  const current = companies.find((c) => c.current);
  const companyNote = h('p', { class: 'note info', 'data-testid': 'company-note', hidden: true });
  const switchTo = async (cid: string) => {
    if (!(await confirmLeave('company'))) return;
    try {
      await laruAuth.switchCompany(cid);
      afterCompanySwitch();
      void homeScreen();
    } catch (e) { companyNote.textContent = laruErrorText(e); companyNote.hidden = false; }
  };
  const themeChoice = (value: ThemePref, label: string) => h('button', { type: 'button', class: 'seg', 'data-testid': `theme-${value}`, 'aria-pressed': themePref() === value ? 'true' : 'false',
    onClick: async () => { await setTheme(value); if (live(t)) document.querySelectorAll<HTMLElement>('.seg[data-testid^="theme-"]').forEach((b) => b.setAttribute('aria-pressed', b.dataset.testid === `theme-${value}` ? 'true' : 'false')); } }, label);
  take(t);
  page({ title: 'アカウントと契約', self: true, back: () => void go('home'), refresh: () => accountScreen(), keep: quiet },
    h('dl', { class: 'kv', 'data-testid': 'contract' },
      h('dt', { text: 'ログイン中' }), h('dd', { text: account?.email ?? '' }),
      h('dt', { text: '会社' }), h('dd', { 'data-testid': 'company-current', text: current ? `${current.name}（${[current.parent ? 'クライアントの会社' : '', PERM_LABEL[current.perm] ?? current.perm].filter(Boolean).join('・')}）` : '—' })),
    loadError ? note(loadError, 'error', 'company-error') : null,
    h('h2', { text: 'プランとお支払い' }),
    h('ul', { class: 'list', 'data-testid': 'contracts' }, ...SERVICE_ORDER.map((k) => h('li', {},
      h('button', { type: 'button', class: 'row', 'data-testid': k === 'hp' ? 'open-plans' : `open-plans-${k}`, onClick: () => void plansScreen(k, null, '', () => void accountScreen()) },
        serviceChip(SERVICE_INFO[k].tab),
        h('span', { class: 'row-main' }, h('span', { class: 'name', text: SERVICE_INFO[k].product }),
          h('span', { class: 'meta-lines', 'data-testid': `contract-${k}` }, ...contractLines(k, st, services).filter(Boolean).map((text) => h('span', { class: 'meta', text })))),
        icon('chevron', 18))))),
    unpaid,
    companyGroups.length ? h('h2', { text: '会社の設定' }) : null,
    // まとまりが 1 つだけのとき（「会社」）は、その見出しを出さない（上の「会社の設定」と重なるため）
    ...(companyGroups.length ? renderMenu(companyGroups.length === 1 ? [{ ...companyGroups[0], title: null }] : companyGroups, (item) => openMenuItem(t, 'account', item, () => accountScreen())) : []),
    companies.length > 1 ? h('h2', { text: '会社の切り替え' }) : null,
    ...(companies.length > 1 ? companyChoices(companies, (cid) => void switchTo(cid)) : []),
    companyNote,
    h('h2', { text: '表示' }),
    h('div', { class: 'segmented', role: 'group', 'aria-label': '画面の色' },
      themeChoice('light', 'ホワイト'), themeChoice('dark', 'ダーク'), themeChoice('system', '端末に合わせる')),
    ...pushSection,
    h('h2', { text: 'AI に送る内容' }),
    h('p', { class: 'hint', 'data-testid': 'ai-state', text: aiStateText(ai) }),
    h('button', { type: 'button', class: 'secondary', 'data-testid': 'ai-open', onClick: () => void aiSettingScreen() }, '内容を見る・変える'),
    h('h2', { text: '解約' }),
    cancelableFrom
      ? note(`最低利用期間中のため、${cancelableFrom}から解約できます（利用規約）。`, 'info', 'cancel-info')
      : note('アプリで購入したプランは、下の「サブスクリプションの管理」から解約できます（今の期間の終わりまで使えます）。Web でのご契約の解約は、会社の管理者の方が、申し込んだサービスの管理画面で行うか、メール（info@laruvisona.jp）で承ります（利用規約）。', 'info', 'cancel-info'),
    webContract,
    storeKind() ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'account-manage',
      onClick: () => void openManage(t, undefined, toast, (text) => { toast(text); void accountScreen(); }) }, 'サブスクリプションの管理') : null,
    h('button', { type: 'button', class: 'link', 'data-testid': 'support', onClick: () => void supportScreen({ about: 'billing' }, () => void accountScreen()) }, '解約について問い合わせる'),
    h('h2', { text: 'お問い合わせ' }),
    h('button', { type: 'button', class: 'secondary', 'data-testid': 'support-open', onClick: () => void supportScreen({}, () => void accountScreen()) }, 'お問い合わせ・報告'),
    h('h2', { text: '規約とプライバシー' }),
    h('div', { class: 'legal-links', 'data-testid': 'account-legal' },
      h('button', { type: 'button', class: 'link', 'data-testid': 'account-policy', onClick: () => void openPage(appPolicy()) }, 'プライバシーポリシー'),
      h('button', { type: 'button', class: 'link', onClick: () => void openPage(SERVICE_INFO.bot.terms) }, '利用規約（LARU CALL・LARUbot・LARU SEO）'),
      h('button', { type: 'button', class: 'link', onClick: () => void openPage(SERVICE_INFO.hp.terms) }, '利用規約（LARU HP）')),
    ...savedLoginSection(),
    h('h2', { text: 'パスワード' }),
    h('button', { type: 'button', class: 'secondary', 'data-testid': 'password-change', onClick: () => void changePassword() }, 'パスワードを変える'),
    h('h2', { text: 'ログアウト' }),
    h('button', { type: 'button', class: 'secondary', 'data-testid': 'logout', onClick: () => void logout() }, 'この端末からログアウトする'),
    h('h2', { text: 'アカウントの削除' }),
    h('button', { type: 'button', class: 'secondary danger', 'data-testid': 'delete-start', onClick: () => void laruDeleteScreen() }, 'アカウントの削除へ進む'));
}
/** 会社の一覧（切り替え）。クライアントの会社は、代理店の会社の下にまとめて並べる。多いときは、名前でさがせる */
function companyChoices(companies: LaruCompany[], pick: (cid: string) => void): HTMLElement[] {
  const under = (c: LaruCompany) => !!c.parent && companies.some((x) => x.cid === c.parent);
  const row = (c: LaruCompany) => h('li', {}, h('button', { type: 'button', class: `row${under(c) ? ' sub' : ''}`, 'data-testid': `company-${c.cid}`, 'data-name': c.name.toLowerCase(), 'aria-current': c.current ? 'true' : undefined,
    onClick: () => { if (!c.current) pick(c.cid); } },
  h('span', { class: 'row-main' }, h('span', { class: 'name', text: c.name || '名前のない会社' }),
    h('span', { class: 'meta', text: [c.parent ? 'クライアントの会社' : '', PERM_LABEL[c.perm] ?? c.perm, c.stopped ? 'やめています' : ''].filter(Boolean).join('・') })),
  c.current ? tag('開いています', 'live') : icon('chevron', 18)));
  const list = h('ul', { class: 'list', 'data-testid': 'company-list' },
    ...companies.filter((c) => !under(c)).flatMap((c) => [row(c), ...companies.filter((x) => x.parent === c.cid).map(row)]));
  if (companies.length <= 8) return [list];
  const none = h('p', { class: 'empty-line', 'data-testid': 'company-none', text: '当てはまる会社はありません。', hidden: true });
  const input = h('input', { type: 'search', class: 'input menu-search', placeholder: '会社の名前でさがす', 'aria-label': '会社をさがす', enterkeyhint: 'search', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', maxlength: '60', 'data-testid': 'company-search' });
  input.addEventListener('input', () => {
    const q = input.value.trim().toLowerCase();
    let shownCount = 0;
    for (const li of Array.from(list.children) as HTMLElement[]) { const hit = !q || (li.querySelector<HTMLElement>('.row')?.dataset.name ?? '').includes(q); li.hidden = !hit; if (hit) shownCount++; }
    none.hidden = shownCount > 0;
  });
  return [input, list, none];
}
/** この端末に保存したログインの情報（保存しているときだけ） */
function savedLoginSection(): HTMLElement[] {
  const k = keepNow();
  if (!k?.account) return [];
  const box = h('div', { class: 'saved-row', 'data-testid': 'saved-row' },
    h('h2', { text: `${thisDevice()}に保存したログイン` }),
    h('p', { class: 'hint', text: `${k.account}（ログアウトしたあとも、${keepName(k.kind)}だけでログインできます）` }),
    h('button', { type: 'button', class: 'secondary', 'data-testid': 'saved-drop', onClick: async () => { await dropLogin(); box.remove(); toast('保存したログインの情報を消しました'); } }, '保存したログインの情報を消す'));
  return [box];
}
/** Web だけの契約（法人向けのセットなど）の名前。HP のサーバーが付ける（/api/account/status の plan_label）。無ければ '' */
const planLabel = (st: Record<string, unknown> | null): string => (typeof st?.plan_label === 'string' ? st.plan_label.trim().slice(0, 40) : '');
/** その会社の、サービスの今の契約：[プランの名前（窓口）, これから（次の更新日・この日で終わる・上限）] */
function contractLines(service: ServiceKey, st: Record<string, unknown> | null, services: CompanyServices | null): [string, string] {
  const from = (name: string, src: string) => (src ? `${name}（${src}）` : name);
  if (st?.client_company === true || services?.agency) {
    if (service === 'call') return ['この会社では使えません（代理店の会社だけ）', ''];
    const on = services?.agency ? services.agency.state === 'active' : st?.effective_plan === 'agency';
    return [on || (service === 'hp' && st?.effective_plan === 'agency') ? CLIENT_PLAN : '代理店のご契約が、いまは使えません', ''];
  }
  if (service === 'hp') {
    if (!st) return ['読み込めませんでした', ''];
    const nameOf = (plan: unknown) => PLANS.find((d) => d.service === 'hp' && d.plan === plan)?.name;
    const status = (st.subscription_status as string | null) ?? '';
    const src = SOURCE_LABEL[(st.billing_source as string | null) ?? ''] ?? '';
    const name = nameOf(st.effective_plan);
    if (name) return [planLabel(st) ? [planLabel(st), src].filter(Boolean).join('・') : from(name, src), renewalText(serverRenewal('hp', st, services), true)];
    const late = nameOf(st.plan);
    if (late && (status === 'past_due' || status === 'unpaid')) return [from(late, src), 'お支払いの確認待ち'];
    return ['無料（サイト 1 つ・プレビューまで）', ''];
  }
  if (!services) return ['読み込めませんでした', ''];
  const sp = services[service as 'bot' | 'seo' | 'call'] ?? null;
  if (!inUse(sp)) return ['ご契約なし', ''];
  if (sp!.source === 'laru_hp') return [planLabel(st) ? `${planLabel(st)}に入っています` : 'LARU HP のプランに含まれています', ''];
  const name = laruPlanName(service, sp!.plan);
  const src = sp!.plan === 'free' ? '' : LB_SOURCE[sp!.source ?? ''] ?? '';
  return [name ? from(name, src) : src || '—', [renewalText(serverRenewal(service, st, services), true), sp!.limit === 'reached' ? '上限に達しました' : ''].filter(Boolean).join('・')];
}
/** その会社の定期購入のこれから（サーバーの控え）。ストアの契約だけ（Web・個別のご契約の期日は、アプリでは出さない） */
function serverRenewal(service: ServiceKey, st: Record<string, unknown> | null, services: CompanyServices | null): Renewal | null {
  if (service === 'hp') {
    if (st?.billing_source !== 'app_store' && st?.billing_source !== 'google_play') return null;
    return { end: (st.contract_ends_at as string | null) ?? null, on: (st.auto_renew as boolean | null | undefined) ?? null, next: null };
  }
  const store = services?.[service as 'bot' | 'seo' | 'call']?.store;
  return store ? { end: store.period_end ?? null, on: store.auto_renew ?? null, next: null } : null;
}

/* ── プランとお支払い（アプリ内課金。LARU アカウントだけ）。2026-12-16 ──
  ・4 つのサービス（LARU HP・LARUbot・LARU SEO・LARU CALL）の月払いのプランと、LARU CALL のオプション（月払い）・追加の件数を、ストアで買う
  ・値段はストアから読む（ストアが返さない商品は「今は購入できません」）。買う前に HP のサーバーが会社の管理者か・二重の契約にならないかを確かめる
  ・Web の料金・申込のページへのリンクは置かない（アプリの中ではアプリ内課金だけ）。年払いは案内しない
  ・自動更新の説明・利用規約・プライバシーポリシー・購入の復元・サブスクリプションの管理を、同じ画面に置く */
const itemStoreId = (d: ItemDef) => (storeKind() === 'google' ? d.google : d.apple);
const SOURCE_LABEL: Record<string, string> = { app_store: 'App Store', google_play: 'Google Play', stripe: 'Web', manual: '個別のご契約' };
const PAY_NOTE = {
  apple: '購入は、確定した時点で Apple ID に請求されます。サブスクリプションは 1 か月ごとに自動で更新されます。今の期間が終わる 24 時間前までに自動更新をオフにしない限り、終わる前の 24 時間以内に次の 1 か月分が請求されます。購入のあとは「サブスクリプションの管理」（App Store のアカウントの設定）から、いつでも管理・解約できます。解約しても、今の期間の終わりまでは使えます。',
  google: '購入は、確定した時点で Google アカウントに請求されます。サブスクリプションは 1 か月ごとに自動で更新され、解約しない限り毎月請求されます。購入のあとは「サブスクリプションの管理」（Google Play の定期購入）から、いつでも管理・解約できます。解約しても、今の期間の終わりまでは使えます。',
};
/**
 * アプリの外で開く（LINE の公式の URL と、LARU のストアのページだけ）。端末では、WebView の外への移動を Capacitor が OS に渡す
 * （電話の tel: と同じ。LINE のアプリが入っていれば LINE が開き、無ければ Safari・Chrome で開く）
 */
function openExternal(url: string) {
  if (Capacitor.isNativePlatform()) { location.href = url; return; }
  window.open(url, '_blank', 'noopener');
}
/** アプリの中のブラウザで開く。then：閉じたあとにすること（設定を変えたあとの読み直しなど。端末のアプリだけ） */
let afterPage: (() => void) | null = null;
async function openPage(url: string, then?: () => void) {
  afterPage = then ?? null;
  try { await Browser.open({ url }); } catch { afterPage = null; /* 開けなくても画面はそのまま */ }
}

/* larubot のプランの状態（LARUbot・LARU SEO・LARU CALL。larubot.tokyo 側の 19 回目の 3 章）の出し方 */
const LB_SOURCE: Record<string, string> = { app_store: 'App Store', google_play: 'Google Play', web: 'Web', laru_hp: 'LARU HP のプランに含む', free: '無料', other: '個別のご契約' };
const LIMIT_REACHED = '上限に達しました（来月1日にもどります）';
/** チャットのタブの上に出す：AI が答えなくなった訳と、いま何をすればよいか（「Web の返事 07」の 1 章。上のプランに替えると、その場で再開する） */
const CHAT_LIMIT = '今月の AI の返事は、上限に達しました（来月1日にもどります）。それまでのお問い合わせは「担当者待ち」に入るので、ここから返信してください。「プランとお支払い」で上のプランを選ぶと、すぐに再開します。';
const count = (n: number) => n.toLocaleString('en-US');
function laruPlanName(service: ServiceKey, plan: string | null | undefined): string {
  if (!plan) return '';
  if (plan === 'free') return '無料プラン';
  return PLANS.find((d) => d.service === service && d.plan === plan)?.name ?? plan.charAt(0).toUpperCase() + plan.slice(1);
}
/** クライアントの会社の、いまの状態（代理店の契約で使える・この会社だけやめている・契約が使えない） */
const clientStateText = (a: NonNullable<CompanyServices['agency']>): string => (a.state === 'stopped'
  ? 'この会社は、代理店が「やめる」にしています。チャットと、記事の自動の作成は止まっています。内容は残っています。'
  : a.state === 'ended' ? '代理店のご契約が、いまは使えない状態です。チャットと、記事の自動の作成は止まっています。内容は残っています。代理店の方にご確認ください。'
    : `この会社は、代理店${a.name ? `「${a.name}」` : ''}のご契約で使えます。`);
/** この会社の、そのサービスの今の契約（larubot の答えから）。set：法人向けのセットの名前（入っているとき）・brief：契約の名前は、すぐ下のカードにある（使った数だけを出す） */
function laruServiceNote(service: ServiceKey, product: string, sp: ServicePlan, agency: CompanyServices['agency'] = null, set = hpPlan?.label ?? '', brief = false): HTMLElement | null {
  if (!sp.plan && !sp.source) return null;
  if (agency) {
    const r = service === 'bot' ? sp.ai_replies ?? null : null;   // 担当者には、larubot が数を出さない
    const used = r ? ` 今月の AI の返事：${typeof r.own === 'number' ? `この会社 ${count(r.own)} 回・` : ''}代理店の全部の会社で ${count(r.used)} / ${count(r.included)} 回（来月1日に 0 にもどります）。` : '';
    return note(`${clientStateText(agency)}${used}`, agency.state === 'active' ? 'info' : 'warn', 'plans-current');
  }
  const until = sp.store ? renewalText({ end: sp.store.period_end ?? null, on: sp.store.auto_renew ?? null, next: null }, true) : '';
  // LARU HP のプランに含む分：プランの名前は LARU HP のもの（ここでは出さない）。無料は「無料プラン」だけ。名前の無い個別のご契約は、元だけ
  const name = sp.source === 'laru_hp' ? '' : laruPlanName(service, sp.plan);
  const src = sp.plan === 'free' ? '' : sp.source === 'laru_hp' && set ? `${set}に入っています` : sp.source ? LB_SOURCE[sp.source] ?? '' : '';
  const what = name && src ? `${name}（${src}）` : name || src || '—';
  const ai = service === 'bot' ? sp.ai_replies ?? null : null;   // 今月の AI の返事（上限の無い会社・数を読めないときは null。何も出さない）
  const free = service === 'bot' && sp.plan === 'free' && !ai ? FREE_BOT_NOTE : '';
  const notes: string[] = brief ? [] : [`この会社の ${product}：${what}${free}${until ? `。${until}` : ''}`];
  // Web でご契約のプラン：どこで手続きするかを、文で出す（リンクは置かない。larubot の 22 回目の返事の 4-5）
  if (sp.manage === 'web') notes.push('このプランは Web でのご契約です。アプリからは変更できません。変更・解約は、Web の管理画面（larubot.tokyo）でお手続きください。');
  const reached = sp.limit === 'reached' && service !== 'call';   // LARU CALL の上限は、別の知らせ（callStatusNote）で出す
  if (reached) notes.push(service === 'bot' ? `今月の AI の返事は、${LIMIT_REACHED}` : LIMIT_REACHED);
  else if (ai) notes.push(`今月の AI の返事：${count(ai.used)} / ${count(ai.included)} 回（来月1日に 0 にもどります）`);
  if (!notes.length) return null;
  if (notes.length > 1) notes[0] += '。';   // 続きの文があるときは、区切る
  return note(notes.join(' '), reached ? 'warn' : 'info', 'plans-current');
}
/** LARU CALL の受付の残り（アプリの契約のとき。法人向けのセットの分は、larubot が返しはじめたら出る）。where：プランの画面か、電話のタブか（増やし方の言い方だけが違う） */
function callStatusNote(c: CallPlan, where: 'plans' | 'tab' = 'plans'): HTMLElement | null {
  if (c.limit === 'reached') {
    // LARU HP のセットの電話が止まるのは、はじめの 30 日だけ（そのあとは、こえても受ける）。追加の件数は、アプリで LARU CALL をご契約の会社だけ
    if (c.source === 'laru_hp') return note('はじめの 30 日に含む件数に達したため、次のお電話から留守番電話でお受けしています（通話中は切りません）。30 日が終わると、また AI がお受けします。', 'warn', 'plans-call-limit');
    return note(`含む件数に達したため、次のお電話から留守番電話でお受けしています（通話中は切りません）。${where === 'plans' ? '下の「追加の件数」か、上のプランで増やせます。' : '「プランとお支払い」で、追加の件数かプランを選べます。'}`, 'warn', 'plans-call-limit');
  }
  if (!c.calls) return null;
  const until = c.calls.period_end ? `（${ymd(c.calls.period_end)}まで）` : '';
  if (c.source === 'laru_hp') {   // セット：含む件数をこえても受ける。こえた分は、あとから請求（追加の件数は買わない）
    const over = Math.max(0, c.calls.used - c.calls.included);
    return note(over ? `受付：${count(c.calls.used)} 件${until}。含む ${count(c.calls.included)} 件を ${count(over)} 件こえました。こえた分は、次のお支払いに足されます。` : `受付：${count(c.calls.used)} / ${count(c.calls.included)} 件${until}`, 'info', 'plans-call-left');
  }
  return note(`受付の残り：${c.calls.left} 件${until}。プランに含む ${c.calls.included} 件のうち ${c.calls.used} 件を受けました・追加の件数の残り ${c.calls.credits} 件。`, 'info', 'plans-call-left');
}
/** いまの契約と、受付の残り（いつもの知らせ）は、1 つの枠に 2 行で出す（同じ色の枠を 2 つ並べない）。上限に達した知らせは、目立つ別の枠のまま */
function contractNotes(main: HTMLElement | null, left: HTMLElement | null): Array<HTMLElement | null> {
  if (!main || !left?.classList.contains('info')) return [main, left];
  main.append(h('span', { class: 'note-more', 'data-testid': left.dataset.testid, text: left.textContent ?? '' }));
  return [main];
}

/**
 * このサービスを、アプリの外のご契約で使っているとき（Web・個別のご契約・LARU HP のプランに含む分）の、いまのプランのボタンの名前。
 * 二重の契約になるので、HP のサーバーと larubot は購入を断る（lib/store/gateway.ts の web_active・granted・included_in_hp）。アプリの契約・無料なら null
 */
const NOT_NOW = 'いまのご契約では選べません';
function elsewhereLabel(service: ServiceKey, st: Record<string, unknown> | null, sp: ServicePlan | null): string | null {
  if (service === 'hp') {
    const active = hasServiceAccess(st?.subscription_status as string | null | undefined) && !!st?.effective_plan && st.effective_plan !== 'free';
    if (!active) return null;
    return st?.billing_source === 'stripe' ? 'Web でご契約中' : st?.billing_source === 'manual' ? '個別にご契約中' : null;
  }
  if (!sp?.plan || sp.plan === 'free') return null;
  return sp.source === 'web' ? 'Web でご契約中' : sp.source === 'laru_hp' ? 'LARU HP のプランに含まれています' : sp.source === 'other' ? '個別にご契約中' : null;
}

/** プランの画面で知らせを出したときの、この端末の契約の様子（変わったら、裏での読み直しで知らせを消す） */
let noteFor = '';
/** この端末の購入のうち、いまの会社のものではないと分かったもの（会社＋取引の鍵）。アプリを閉じるまで覚える */
const notThisCompany = new Set<string>();
const ownKey = (cid: string | null, x: StoreTx) => `${cid ?? ''}:${isAppleTx(x) ? x.originalTransactionId : x.purchaseToken}`;

/**
 * 買ったばかりのプランで、次にすること（2026-12-23）。買ったのに、どこから始めればよいか分からないまま終わらないように。
 * LARU HP は、まだ公開していないサイトの公開（サイトが無ければ、作る所から）。AI のチャット・記事が付くプランなら、それも
 */
async function nextSteps(d: ItemDef): Promise<HTMLElement | null> {
  if (d.kind !== 'plan') return null;
  const rows: HTMLElement[] = [];
  const tab = (id: LaruSvc, title: string, sub: string) => rows.push(firstRow(`next-${id}`, title, sub, () => go(id)));
  if (d.service === 'hp') {
    const sites = await api('/api/sites').then((r) => (r as { sites?: SiteRow[] }).sites ?? [], () => null);
    const draft = sites?.find((x) => !x.published);
    if (sites && !sites.length) rows.push(firstRow('next-site', 'ホームページを作る', '質問に答えると、下書きができます。', () => createSiteScreen()));
    else if (draft) rows.push(firstRow('next-publish', `「${draft.name}」を公開する`, '公開の準備を確かめて、そのまま公開できます。', () => laruScreen('hp', 'hp.publish', { site: draft.id }, () => void go('hp'), { title: '公開' })));
    else rows.push(firstRow('next-hp', 'ホームページの画面へ', '使えるようになった機能が、並んでいます。', () => go('hp')));
    if (isBotPlan(d.plan)) tab('chat', 'AI に答えを教える', 'ホームページのチャットが、お客さまの質問に答えます。');
    if (isSeoPlan(d.plan)) tab('seo', '記事をつくる', 'キーワードを入れると、AI が下書きを書きます。');
  } else if (d.service === 'call') tab('call', '電話の受け付けをはじめる', '番号・受付の内容・つなぎ先を、順に決めます。');
  else if (d.service === 'bot') tab('chat', 'AI に答えを教える', 'よく聞かれることと、その答えを入れます。');
  else tab('seo', '記事をつくる', 'キーワードを入れると、AI が下書きを書きます。');
  return h('section', { class: 'section', 'aria-label': '次にすること', 'data-testid': 'plans-next' },
    h('h2', { class: 'section-title', text: '次にすること' }), h('ul', { class: 'items' }, ...rows.map((el) => h('li', {}, el))));
}

/** クライアントの会社の「プランとお支払い」：契約は代理店の会社のもの。ここでは買わない・変えない（ストアも larubot も、購入を断る） */
function clientPlansScreen(t: Ticket, services: CompanyServices | null, st: Record<string, unknown> | null, back: () => void, keep: boolean, refresh: () => unknown) {
  if (!live(t)) return;
  take(t);
  const mine = clientNow();
  const a = services?.agency ?? null;
  const bot = services?.bot ?? null;
  const line = (label: string, text: string) => [h('dt', { text: label }), h('dd', { text })];
  const [hp] = contractLines('hp', st, services);
  page({ title: 'プランとお支払い', svc: 'home', back, refresh, keep },
    (a && bot ? laruServiceNote('bot', SERVICE_INFO.bot.product, { ...bot, source: bot.source ?? 'laru_hp' }, a) : null) ?? note('この会社は、代理店のご契約で使えます。', 'info', 'plans-current'),
    h('dl', { class: 'kv', 'data-testid': 'client-plans' },
      ...line('ホームページ', hp), ...line('チャット', contractLines('bot', st, services)[0]), ...line('SEO の記事', contractLines('seo', st, services)[0]), ...line('電話', contractLines('call', st, services)[0])),
    h('p', { class: 'hint', text: 'この会社での契約・お支払いはありません。プランの変更は、代理店の会社の「プランとお支払い」で行います。' }),
    mine?.parent && !mine.stopped ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'client-agency-plans', onClick: () => void (async () => {
      if (await openNoticeCompany(mine.parent, '代理店の会社を開けませんでした。電波の良い所で、もう一度お試しください。')) void plansScreen('hp');
    })() }, '代理店の会社のプランを見る') : null,
    backHomeButton());
}

async function plansScreen(service: ServiceKey = 'hp', focusId: string | null = null, message = '', back: () => void = () => void go('home'), bought: ItemDef | null = null): Promise<void> {
  if (!account) return loginScreen();
  const t = begin(true);
  const quiet = t.base !== undefined;   // 引いて更新・戻ってきたときの読み直し：いまの画面を出したまま読む
  site = null;
  const again = (text = '', d: ItemDef | null = null) => plansScreen(service, null, text, back, d);
  let said = message;                    // いま出している知らせ（買いました、など）。裏での読み直しでは残し、引いて更新したら消す
  const info = SERVICE_INFO[service];
  const store = storeKind();
  const switcher = h('div', { class: 'segmented svc-switch', role: 'group', 'aria-label': 'サービス' },
    ...SERVICE_ORDER.map((k) => h('button', { type: 'button', class: 'seg', 'data-testid': `plans-${k}`, 'aria-pressed': k === service ? 'true' : 'false',
      onClick: () => { if (k !== service) void plansScreen(k, null, '', back); } }, SERVICE_INFO[k].product)));
  const frame = (...body: Array<Node | null | false>) => page({ title: 'プランとお支払い', svc: info.tab, back, refresh: () => again(behind?.silent ? said : '', behind?.silent && said ? bought : null), keep: quiet }, switcher, ...body);
  if (!quiet) frame(note(LOADING));
  if (!usesLaru()) { take(t); return frame(note('プランのお申し込みは、LARU アカウントでログインしたときに使えます。', 'info', 'plans-unavailable'), backHomeButton()); }
  const cidNow = laruAuth.companyNow();
  const [productsR, ownedR, statusR, servicesR] = await Promise.allSettled([
    storeProducts(), ownedOnDevice(), api('/api/account/status'),
    service !== 'hp' && cidNow ? laruAuth.companyPlans(cidNow) : Promise.resolve(null as CompanyServices | null),
  ]);
  if (!live(t)) return;
  const unread = statusR.status === 'rejected' || servicesR.status === 'rejected';   // この会社の契約を読めなかった
  if (quiet && unread && stay(t)) return;
  const services: CompanyServices | null = servicesR.status === 'fulfilled' ? servicesR.value : null;
  if ((statusR.status === 'fulfilled' && (statusR.value as { client_company?: boolean }).client_company === true) || services?.agency) {
    return clientPlansScreen(t, services ?? await companyServices(), statusR.status === 'fulfilled' ? statusR.value : null, back, quiet, () => plansScreen(service, null, '', back));
  }
  if (services && cidNow) plansCache = { cid: cidNow, at: Date.now(), services };   // タブ・ホームも、いま読んだプランを使う
  const svcPlan: ServicePlan | null = service === 'hp' ? null : (services?.[service as 'bot' | 'seo' | 'call'] ?? null);
  const callPlan: CallPlan | null = service === 'call' ? (services?.call ?? null) : null;
  const products = productsR.status === 'fulfilled' ? productsR.value : new Map();
  const owned = ownedR.status === 'fulfilled' ? ownedR.value : new Map();
  const st = statusR.status === 'fulfilled' ? statusR.value : null;
  const perm = ((st?.company as { perm?: string } | undefined)?.perm) ?? null;
  const isAdmin = perm === 'admin';
  const items: ItemDef[] = [...PLANS.filter((d) => d.service === service), ...(service === 'call' ? [...OPTIONS, ...EXTRAS] : [])];
  const ownedPlan = items.find((d) => d.kind === 'plan' && owned.has(itemStoreId(d))) ?? null;
  // 裏での読み直し：出していた知らせ（「次の更新から変わります」など）は、契約の様子が変わっていなければ残す。変わっていたら、もう合わないので消す
  const seen = [...owned].map(([id, x]) => { const n = renewalOf(x); return `${id}:${n?.on}:${n?.next?.apple ?? ''}`; }).sort().join('|');
  if (quiet && message && seen !== noteFor) { message = ''; said = ''; bought = null; }
  if (!quiet) noteFor = seen;
  // この会社が持っている、その 1 つ（ストアの購入・larubot の答え：発信のオプションは services.call.outbound.plan）
  const foreign = (d: ItemDef): boolean => { const x = owned.get(itemStoreId(d)); return !!x && notThisCompany.has(ownKey(cidNow, x)); };
  // 会社のプランはストアの契約だが、この端末のアカウントで買ったものではない（ほかの管理者の Apple ID など）：変更・解約は、買ったアカウントでだけできる
  const src = service === 'hp' ? (st?.billing_source as string | null | undefined) : svcPlan?.source;
  const companyPlan = src === 'app_store' || src === 'google_play'
    ? items.find((d) => d.kind === 'plan' && d.plan === (service === 'hp' ? st?.effective_plan : svcPlan?.plan)) ?? null : null;
  const boughtElsewhere = !!companyPlan && (!ownedPlan || foreign(ownedPlan));
  const holds = (d: ItemDef): boolean => d.kind !== 'extra' && ((owned.has(itemStoreId(d)) && !foreign(d)) || (boughtElsewhere && d === companyPlan)
    || (d.kind === 'option' && (!!callPlan?.options?.[d.option] || (!!d.group && callPlan?.outbound?.plan === d.option))));
  const swaps = (d: ItemDef): boolean => items.some((x) => sameSlot(d, x) && holds(x));
  // アプリでは買えないご契約（Web・個別のご契約・LARU HP のプランに含む分）：サーバーが断るので、押せない形にする。わけを名前に出すのは、いまのプランだけ
  // （ほかのプランやオプションにまで「含まれています」と出すと、使えるものに見える。2026-12-31）
  const elsewhere = elsewhereLabel(service, st, svcPlan), setName = planLabel(st);
  // LARU HP のプランか、法人向けのセットに入っている（HP は、セットのとき）：ここで買うものは無い。並べるのは、入っているプランだけ
  const inside = !!elsewhere && (service === 'hp' ? !!setName : svcPlan?.source === 'laru_hp');
  const planNow = service === 'hp' ? st?.effective_plan : svcPlan?.plan;
  const blocked = (d: ItemDef): string | null => (!elsewhere || (d === NUMBER_FEE && inside) ? null : d.kind === 'plan' && d.plan === planNow ? elsewhere : NOT_NOW);
  // LARU CALL の番号の用意代（お申し込みのときの 1 回だけ）。larubot が「まだ払っていない」と答えた会社だけ
  // ahead＝これから申し込む（月額といっしょに知らせる）・now＝基本プランは済んでいて、あとは用意代だけ
  const feeItem = products.get(itemStoreId(NUMBER_FEE));
  const feePrice = feeItem ? `${feeItem.displayPrice}${taxIncluded(feeItem) ? '（税込）' : ''}` : '';
  const feeDue = callPlan?.number_fee === 'due';
  const feeNow = feeDue && !!callPlan?.plan && (!elsewhere || inside);   // セットの電話の用意代も、ここで払う（larubot の「Web の返事 23」の 2 章の③）
  const feeAhead = feeDue && !callPlan?.plan;

  const nextCard = bought ? await nextSteps(bought) : null;
  if (!live(t)) return;
  const msg = h('p', { class: `note ${bought ? 'ok' : 'info'}`, role: 'status', 'data-testid': 'plans-note', text: message, hidden: !message || undefined });
  // 知らせの行は 1 つだけ。押したボタン（at）のすぐ下へ移して出す：上まで送ると、見ていた場所を失い、文も見出しの帯の裏に隠れていた（2026-12-26）
  const show = (text: string, kind: 'info' | 'warn' | 'error' = 'info', at: Element | null = null) => {
    said = text; msg.className = `note ${kind}`; msg.textContent = text; msg.hidden = !text;
    if (at && at.nextElementSibling !== msg) at.after(msg);
    if (text && at) reveal(msg);
  };
  let busy = false;
  const storeAccount = store === 'google' ? 'この Google アカウントで' : 'この Apple ID で';
  // 次の更新で替わる先（この端末で、下のプランへの変更を済ませているとき）
  const nextOf = (d: ItemDef): boolean => items.some((x) => x !== d && renewalOf(owned.get(itemStoreId(x)))?.next === d);
  const buyButton = (d: ItemDef) => {
    const id = itemStoreId(d);
    const p = products.get(id);
    // ご契約中：この端末のストアで買ったもの。オプションは、larubot の答え（ほかの管理者・Web でのご契約）も見る（押しても買えないため）
    const mine = holds(d);
    // この端末の購入が別の会社のもの：同じ枠のものは買えない（買うと、その会社のプランが替わってしまう）
    const other = d.kind !== 'extra' && items.some((x) => (x === d || sameSlot(d, x)) && foreign(x));
    const noFee = feeAhead && d.kind === 'plan' && !feePrice;   // 用意代の商品を読めない：プランだけ売ると、番号の用意が始まらない
    const off = blocked(d);
    const label = mine ? 'ご契約中' : foreign(d) ? '別の会社でご契約中' : other ? `${storeAccount}は購入できません` : off ? off : nextOf(d) ? '次の更新から変わります' : !p || noFee ? '今は購入できません' : d === NUMBER_FEE ? '支払う' : d.kind === 'plan' && (ownedPlan || boughtElsewhere) ? 'このプランに変更' : d.kind === 'option' && swaps(d) ? 'これに変更' : d.kind === 'option' ? '追加する' : '購入する';
    return h('button', { type: 'button', class: mine || other ? 'secondary' : 'primary', 'data-testid': `buy-${d.service}-${itemKey(d)}`,
      disabled: (mine || other || !!off || nextOf(d) || !p || noFee || !isAdmin || !store || (boughtElsewhere && d.kind === 'plan')) || undefined,
      onClick: async (ev: Event) => {
        if (busy) return;
        busy = true; storeBusy = true;
        const btn = ev.currentTarget as HTMLButtonElement;
        btn.disabled = true;
        show('購入の手続きをしています…', 'info', btn);
        const r = await buy(d, { feeShown: feeAhead && d.kind === 'plan' }).finally(() => { busy = false; storeBusy = false; });
        if (r.ok || r.changed) forgetPlans();
        if (!live(t)) { if (r.message) toast(r.message); return; }   // 待っているあいだに別の画面へ移った：買えたかどうかは、必ず知らせる
        if (r.ok) return void again(r.message, r.started ? d : null);
        if (r.changed) return void again(r.message);   // お支払いの内容が変わっていた：新しい内容を出してから、選び直してもらう
        btn.disabled = false;
        show(r.message, r.cancelled ? 'info' : 'warn', btn);
      } }, label);
  };
  // 定期購入のこれから：この端末の購入の答え（いちばん新しい）、無ければサーバーの控え
  const renewLine = (d: ItemDef): HTMLElement | null => {
    if (!holds(d)) return null;
    const own = renewalOf(owned.get(itemStoreId(d)));
    const kept = d.kind === 'plan' ? serverRenewal(service, st, services) : (() => { const x = callPlan?.options?.[d.kind === 'option' ? d.option : '']?.store; return x ? { end: x.period_end ?? null, on: x.auto_renew ?? null, next: null } : null; })();
    const r = own?.end ? own : kept;
    const text = renewalText(r);
    if (!text) return null;
    return h('p', { class: 'small plan-renew', 'data-testid': `plan-renew-${itemKey(d)}`, text: r?.on === false && !boughtElsewhere ? `${text}。続けて使うときは、下の「サブスクリプションの管理」から戻せます。` : text });
  };
  // オプションの今の状態（larubot の答え。アプリの契約のときだけ）：残りの分数・上限
  const optionState = (key: string): HTMLElement | null => {
    const o = callPlan?.options?.[key];
    if (!o) return null;
    if (o.limit === 'reached') {
      return h('p', { class: 'small plan-rule', 'data-testid': `plan-option-limit-${key}`,
        text: key === 'followcall' ? '今の期間の上限に達しました。次の期間から、またおかけできます。' : '今の期間の上限に達しました。AI がご用件を伺い、担当者から折り返します。' });
    }
    if (o.minutes) return h('p', { class: 'small plan-rule', 'data-testid': `plan-option-left-${key}`, text: `残り ${o.minutes.left} 分（${o.minutes.included} 分のうち）${o.minutes.period_end ? `・${ymd(o.minutes.period_end)}まで` : ''}` });
    return null;
  };
  // 番号を選ぶ（任意）：払うと番号の用意が自動で始まるので、選ぶ入口は、払うボタンより上に置く（larubot の「Web の返事 09」の 1 章。画面は larubot の call.number）
  const choice = (callPlan?.number_choice ?? '').trim().slice(0, 20);
  const pickNumber = (d: ItemDef) => (d === NUMBER_FEE && isAdmin
    ? firstRow('plans-pick-number', '番号を選ぶ（任意）', choice ? `選んだ番号：${choice}` : '好きな数字で探せます。選ばなければ、自動で決まります。',
      () => enter(t, (b) => laruScreen('call', 'call.number', {}, b, { title: '番号を選ぶ' }), () => again(said, said ? bought : null)))
    : null);
  const card = (d: ItemDef) => {
    const id = itemStoreId(d);
    const p = products.get(id);
    return h('section', { class: `card plan-card${focusId === id ? ' focus' : ''}`, 'data-testid': `plan-${d.service}-${itemKey(d)}` },
      h('div', { class: 'card-head' },
        h('h2', { class: 'card-title' }, h('span', { class: 'plan-of', text: info.product }), h('span', { text: d.name })),
        holds(d) ? tag('ご契約中', 'live') : nextOf(d) ? tag('次の更新から', 'accent') : d.kind === 'option' && d.recommend ? tag('おすすめ', 'accent') : null),
      h('p', { class: 'plan-lead', text: d.lead }),
      d.rule ? h('p', { class: 'small plan-rule', 'data-testid': `plan-rule-${itemKey(d)}`, text: d.rule }) : null,
      d.kind === 'option' ? optionState(d.option) : null,
      d.kind === 'option' && d.link ? h('button', { type: 'button', class: 'link small', 'data-testid': `plan-link-${d.option}`, onClick: () => void openPage(d.link!.url) }, d.link.label) : null,
      pickNumber(d),
      h('p', { class: 'plan-price' },
        h('strong', { text: p ? p.displayPrice : '—' }),
        h('span', { text: d.kind === 'extra' ? `（${taxIncluded(p) ? '税込・' : ''}1 回のお支払い）` : ` ／ 月（${taxIncluded(p) ? '税込・' : ''}自動更新）` })),
      feeAhead && feePrice && d.kind === 'plan' ? h('p', { class: 'small plan-fee', 'data-testid': `plan-fee-${itemKey(d)}`, text: `＋ はじめの 1 回だけ、番号の用意代 ${feePrice}` }) : null,
      renewLine(d),
      buyButton(d));
  };

  // この会社・このアカウントの今の状態
  let current: HTMLElement | null = null;
  if (service === 'hp' && st) {
    const source = (st.billing_source as string | null) ?? null;
    const plan = (st.effective_plan as string | null) ?? null;
    const paid = !!plan && plan !== 'free' && PLANS.some((d) => d.service === 'hp' && d.plan === plan);
    const [name, next] = contractLines('hp', st, services);
    const late = !paid && next !== '';
    const text = `${name}${next ? `。${next}` : ''}`;
    current = paid && inside ? note(`${source === 'stripe' ? 'Web での' : '個別の'}ご契約です。アプリからは変更できません。`, 'info', 'plans-current') : paid
      ? note(`この会社の LARU HP：${text}${source === 'stripe' || source === 'manual' ? '。このプランはアプリからは変更できません。' : ''}`, 'info', 'plans-current')
      : late
        ? note(`この会社の LARU HP：${text}。いまは無料プランの範囲で使えます。${payWhere(source)}`, 'warn', 'plans-current')
        : note('この会社の LARU HP：無料プラン（サイト 1 つ・AI で作る・直す・プレビューまで。公開・独自ドメインは有料プランから）', 'info', 'plans-current');
  } else if (svcPlan && (svcPlan.plan || svcPlan.source)) {
    current = laruServiceNote(service, info.product, svcPlan, null, setName, inside);
  } else if (ownedPlan && !foreign(ownedPlan)) {
    current = note(`${storeAccount}ご契約中：${info.product} ${ownedPlan.name}`, 'info', 'plans-current');
  }
  const foreignNote = boughtElsewhere
    ? (isAdmin ? note(`このプランは、${src === 'google_play' ? 'Google Play で' : store === 'apple' ? '別の Apple ID で' : 'App Store で'}ご購入いただいたものです。変更・解約は、購入した方の端末で行ってください。`, 'info', 'plans-bought-elsewhere') : null)
    : items.some(foreign) ? note(otherCompanyMessage(info.product), 'warn', 'plans-other-company') : null;
  // LARU CALL：受付の残り・上限。基本プランが終わったのにオプションの定期購入が残っていれば、解約を案内する（18 回目の 3 章）
  const callNote = callPlan ? callStatusNote(callPlan) : null;
  const baseGone = service === 'call' && !!services && !(callPlan?.plan) && OPTIONS.some((o) => owned.has(itemStoreId(o)));
  const optionsOrphan = baseGone
    ? note('LARU CALL の基本プランが終わっているため、オプションは使えません。オプションの定期購入は「サブスクリプションの管理」から解約してください。', 'warn', 'plans-options-orphan')
    : null;
  const warn = !store
    ? note('アプリ内課金は、iPhone・Android のアプリで使えます。', 'info', 'plans-browser')
    : productsR.status === 'rejected'
      ? note('ストアの商品を読み込めませんでした。電波の良い所で開き直してください。', 'warn', 'plans-load-error')
      : unread
        ? note('この会社の契約を読み込めませんでした。時間をおいて開き直してください。', 'warn', 'plans-load-error')
        : !isAdmin
          ? note('購入とプランの変更は、会社の管理者が行えます。', 'info', 'plans-not-admin')
          : null;
  // 番号の用意代：これから申し込む会社には、プランの上で先に知らせる。基本プランが済んだ会社には、いちばん上に「あと 1 つ」として出す
  const feeNote = !feeAhead || !products.size ? null
    : feePrice ? note(numberFeeNote(feePrice), 'info', 'plans-number-fee-note')
      : note('番号の用意代（お申し込みのときの 1 回だけ）の値段を、ストアから読み込めませんでした。時間をおいて、画面を開き直してください。', 'warn', 'plans-number-fee-note');
  const feeCard = feeNow ? h('section', { class: 'section', 'aria-label': '番号の用意代', 'data-testid': 'plans-number-fee' },
    h('h2', { class: 'section-title', text: 'あと 1 つ、番号の用意代のお支払い' }), card(NUMBER_FEE)) : null;
  // LARU HP のプランやセットに入っているサービス：入っているプランを 1 枚だけ（値段は、このサービスだけのご契約のもの。出さない）。前にアプリで買ったものは、解約できるように残す
  const plans = items.filter((d) => d.kind === 'plan' && (!inside || holds(d)));
  const options = items.filter((d) => d.kind === 'option' && !d.group && (!inside || holds(d)));
  const outbound = items.filter((d) => d.kind === 'option' && d.group === 'outbound' && (!inside || holds(d)));
  const extras = inside ? [] : items.filter((d) => d.kind === 'extra');
  const insideDef = inside && service !== 'hp' ? items.find((d) => d.kind === 'plan' && d.plan === planNow) ?? null : null;
  const hpName = PLANS.find((d) => d.service === 'hp' && d.plan === st?.effective_plan)?.name, insideOf = setName || (hpName ? `LARU HP の「${hpName}」` : 'LARU HP のプラン');
  const insideCard = inside ? h('section', { class: 'card plan-card', 'data-testid': 'plans-inside' },
    h('div', { class: 'card-head' },
      h('h2', { class: 'card-title' }, h('span', { class: 'plan-of', text: info.product }), service === 'hp' || insideDef ? h('span', { text: service === 'hp' ? setName : insideDef!.name }) : null), tag('ご契約中', 'live')),
    service === 'hp' || insideDef ? h('p', { class: 'plan-lead', text: service === 'hp' ? '電話・チャット・ホームページ・記事が、1 つのご契約に入っています。' : insideDef!.lead }) : null,
    h('p', { class: 'small plan-rule', text: service === 'hp' ? 'ほかのプランは、このご契約が終わると、ここで選べます。' : `${insideOf}に入っているので、${info.product} だけのお支払いはありません。${service === 'call' ? 'オプションは、お問い合わせから承ります。件数は、こえても受付は止まりません（はじめの 30 日は、30 件まで）。' : ''}` })) : null;
  take(t);
  frame(
    msg,
    feeCard,
    nextCard,
    ...contractNotes(current, callNote),
    service === 'hp' && webContractOf(st) ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'plans-contract', onClick: () => void laruScreen('hp', 'hp.contract', {}, () => void again(), { title: 'ご契約' }) }, '次の更新日・領収書・解約を見る') : null,
    foreignNote,
    optionsOrphan,
    warn,
    feeNote,
    insideCard,
    plans.length ? h('div', { class: 'plan-list', 'data-testid': `plans-list-${service}` }, ...plans.map(card)) : null,
    service === 'hp' || service === 'bot' ? h('p', { class: 'plan-lead', 'data-testid': 'plans-ai-note', text: AI_REPLY_NOTE }) : null,
    service === 'hp' || service === 'bot' ? h('p', { class: 'plan-lead', 'data-testid': 'plans-form-note', text: WEB_FORM_NOTE }) : null,
    options.length ? h('h2', { class: 'section-title', text: 'オプション（LARU CALL）' }) : null,
    options.length ? h('p', { class: 'plan-lead', 'data-testid': 'plans-options-note', text: OPTION_NOTE }) : null,
    options.length ? h('div', { class: 'plan-list', 'data-testid': 'plans-options' }, ...options.map(card)) : null,
    outbound.length ? h('h2', { class: 'section-title', text: '発信のオプション（どれか 1 つ）' }) : null,
    outbound.length ? h('p', { class: 'plan-lead', 'data-testid': 'plans-outbound-note', text: OUTBOUND_NOTE }) : null,
    outbound.length ? h('div', { class: 'plan-list', 'data-testid': 'plans-outbound' },
      // フォローコールのあとに、営業電話（AI）の 3 段に共通の文を 1 回だけ（larubot の 24 回目の 4 章）
      ...outbound.flatMap((d) => (d.kind === 'option' && d.option === 'sales_call_lite'
        ? [h('section', { class: 'card plan-group-note', 'data-testid': 'plans-sales-call-note' },
            h('h3', { class: 'card-title', text: '営業電話（AI）' }),
            h('p', { class: 'small' }, SALES_CALL_NOTE.before, h('strong', { text: SALES_CALL_NOTE.strong }), SALES_CALL_NOTE.after),
            h('button', { type: 'button', class: 'link small', 'data-testid': 'plan-link-sales_call', onClick: () => void openPage(SALES_CALL_NOTE.link.url) }, SALES_CALL_NOTE.link.label)),
          card(d)]
        : [card(d)]))) : null,
    extras.length ? h('h2', { class: 'section-title', text: '追加の件数（LARU CALL）' }) : null,
    extras.length ? h('div', { class: 'plan-list', 'data-testid': 'plans-extras' }, ...extras.map(card)) : null,
    h('section', { class: 'card legal', 'aria-label': 'お支払いについて', 'data-testid': 'plans-legal' },
      h('h2', { class: 'card-title', text: 'お支払いについて' }),
      h('p', { class: 'small', text: store === 'google' ? PAY_NOTE.google : PAY_NOTE.apple }),
      h('div', { class: 'legal-links' },
        h('button', { type: 'button', class: 'link', 'data-testid': 'plans-terms', onClick: () => void openPage(info.terms) }, `${info.product} 利用規約`),
        h('button', { type: 'button', class: 'link', 'data-testid': 'plans-privacy', onClick: () => void openPage(info.privacy) }, 'プライバシーポリシー'))),
    h('div', { class: 'plan-actions' },
      h('button', { type: 'button', class: 'secondary', 'data-testid': 'plans-restore', disabled: !store || undefined,
        onClick: async (ev: Event) => {
          const btn = ev.currentTarget as HTMLButtonElement;
          btn.disabled = true; storeBusy = true;
          show('ストアと同期しています…', 'info', btn.parentElement);
          const r = await restore().finally(() => { storeBusy = false; });
          btn.disabled = false;
          if (!live(t)) return;
          forgetPlans();
          if (r.ok && r.message) return void again(r.message);
          show(r.message, r.ok ? 'info' : 'warn', btn.parentElement);
        } }, '購入を復元'),
      h('button', { type: 'button', class: 'secondary', 'data-testid': 'plans-manage', disabled: !store || undefined,
        onClick: (ev: Event) => { const at = (ev.currentTarget as HTMLElement).parentElement; void openManage(t, ownedPlan ? itemStoreId(ownedPlan) : undefined, (text) => show(text, 'warn', at), (text) => void again(text)); } }, 'サブスクリプションの管理')),
    backHomeButton());
  // 買った・復元したすぐあと（知らせがあるとき）は、反映を待つあいだなので渡し直さない。変わったら、いまの画面を出したまま読み直す
  if (!message) void settleOwned(items, owned, cidNow, { st, services }, service).then((text) => { if (text === null || !live(t)) return; if (text) show(text); void refreshShown(true); });
}
/**
 * この端末の購入が、いまの会社の契約に出ていないとき（まだ渡せていない・別の会社のもの・自動更新の印が古い）：もう一度 HP のサーバーへ渡す。
 * 返すのは、画面を読み直すときの知らせ（空もある）。何も変わらなければ null。同じ購入について、この画面から渡し直すのは 1 回だけ
 */
const settled = new Set<string>();
async function settleOwned(items: ItemDef[], owned: Map<string, StoreTx>, cid: string | null, now: { st: Record<string, unknown> | null; services: CompanyServices | null }, service: ServiceKey): Promise<string | null> {
  if (!cid || (service === 'hp' ? !now.st : !now.services)) return null;
  let changed = false, taken = false;
  for (const d of items) {
    const x = d.kind === 'extra' ? undefined : owned.get(itemStoreId(d));
    if (!x || d.kind === 'extra') continue;
    const call = now.services?.call;
    const has = d.kind === 'option' ? !!call?.options?.[d.option] || call?.outbound?.plan === d.option
      : service === 'hp' ? now.st?.effective_plan === d.plan : now.services?.[service as 'bot' | 'seo' | 'call']?.plan === d.plan;
    const on = d.kind === 'plan' ? serverRenewal(service, now.st, now.services)?.on ?? null : null;
    const mine = renewalOf(x)?.on ?? null;
    if (has && (on === null || mine === null || on === mine)) continue;
    const key = `${ownKey(cid, x)}:${d.kind === 'plan' ? d.plan : d.option}:${mine}`;
    if (settled.has(key)) continue;
    settled.add(key);
    const got = await deliver(x);
    if (got.done) { if (got.sent) { changed = true; if (!has) taken = true; } }   // 受け取っただけで、まだ契約に写っていないとき（sent: false）は、反映したと言わない
    else if (got.other) { notThisCompany.add(ownKey(cid, x)); changed = true; }
    else settled.delete(key);   // 通信の不調など：次に開いたときに、もう一度
  }
  if (!changed) return null;
  forgetPlans();
  return taken ? 'この端末の購入を、この会社に反映しました。' : '';
}
/** 「サブスクリプションの管理」を開く。閉じたあと、止めた・戻した・替えたことがあれば、画面を読み直して知らせる */
async function openManage(t: Ticket, productId: string | undefined, fail: (text: string) => void, again: (text: string) => void) {
  if (storeBusy) return;
  storeBusy = true;
  try {
    playOpened = storeKind() === 'google';
    const text = await manageSubscriptions(productId);
    if (!text) return;
    forgetPlans();
    storeBusy = false;
    if (live(t)) again(text); else toast(text);
  } catch { playOpened = false; if (live(t)) fail('管理の画面を開けませんでした。もう一度お試しください。'); }
  finally { storeBusy = false; }
}
/** Google Play の「定期購入」の画面（別のアプリ）を開いた。戻ってきたら、止めた・戻した・替えたを、いまの画面にすぐ出す */
let playOpened = false;
/** Google からの知らせがサーバーに届くまで少しかかるので、すぐと、4 秒あとの 2 回読む（画面の位置はそのまま） */
async function backFromPlay(): Promise<void> {
  forgetPlans();
  await refreshShown(true);
  await new Promise((r) => setTimeout(r, 4000));
  await refreshShown(true);
}
function backHomeButton() { return h('button', { type: 'button', class: 'link muted', 'data-testid': 'plans-back', onClick: () => void go('home') }, 'ホームへ'); }

async function laruDeleteScreen() {
  const t = begin();
  const who = account?.id ?? null;
  screen({ title: 'アカウントの削除', back: () => void accountScreen() }, note('消えるものを確かめています…'));
  let pv: Awaited<ReturnType<typeof laruAuth.deletionPreview>>;
  try { pv = await laruAuth.deletionPreview(); }
  catch (e) {
    if (live(t)) screen({ title: 'アカウントの削除', back: () => void accountScreen() }, note(laruErrorText(e), 'error', 'delete-status'), h('button', { type: 'button', class: 'secondary', onClick: accountScreen }, '戻る'));
    return;
  }
  // 続いているご契約：ストアの定期購入は、アカウントを削除しても止まらない（止められるのは、購入した本人のストアだけ）。先に知らせて、解約の画面へ行けるようにする。
  // LARU HP の Web のご契約は、満了の日に自動で解約される（HP のサーバーが予約する。その日の見込みを出す）
  const store = storeKind(), storeName = store === 'google' ? 'Google Play' : 'App Store';
  const [running, st] = await Promise.all([runningOnDevice().catch(() => [] as string[]), api('/api/account/status').catch(() => null) as Promise<{ deletion?: DeletionInfo | null } | null>]);
  if (!live(t)) return;
  const webNote = billingNoteBeforeDeletion(st?.deletion?.billing_continues, st?.deletion?.billing_ends_at, st?.deletion?.billing_reason);
  const contracts = store || webNote ? [
    h('p', { class: 'lead', text: 'ご契約について' }),
    running.length ? note(`${storeName} で購入した次のプランは、アカウントを削除しても止まらず、毎月の請求が続きます。先に「サブスクリプションの管理」から解約してください：${running.join('、')}`, 'warn', 'delete-store')
      : store ? note(`${storeName} で購入したプランは、アカウントを削除しても自動では解約されません。別の端末やアカウントで購入したものがあれば、先に、購入した方の端末で解約してください。`, 'info', 'delete-store') : null,
    store ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'delete-manage', onClick: () => void openManage(t, undefined, toast, (text) => { toast(text); void laruDeleteScreen(); }) }, 'サブスクリプションの管理') : null,
    webNote ? note(`LARU HP の Web のご契約：${webNote}`, 'warn', 'delete-billing') : null,
  ] : [];
  const pw = passwordField({ id: 'del-password', autocomplete: 'current-password', required: true });
  const password = pw.input;
  const word = pv.confirmWord || DELETE_CONFIRM_WORD;
  const otp = h('input', { id: 'del-otp', type: 'text', autocomplete: 'one-time-code', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', maxlength: '40' }) as HTMLInputElement;
  const confirm = h('input', { id: 'delete-confirm', type: 'text', autocomplete: 'off', placeholder: `「${word}」と入力` }) as HTMLInputElement;
  const progress = h('p', { class: 'note info', role: 'status', 'data-testid': 'delete-status', hidden: true });
  const say = (text: string, kind: 'info' | 'error') => { progress.textContent = text; progress.className = `note ${kind}`; progress.hidden = false; };
  const ready = () => confirm.value === word && password.value.length > 0 && (!pv.requiresOtp || otp.value.trim().length > 0);
  const final = h('button', { type: 'button', class: 'primary danger', 'data-testid': 'delete-final', disabled: true,
    onClick: async () => {
      if (!live(t) || !who || !ready()) return;
      final.setAttribute('disabled', '');
      say('アカウントを削除しています…', 'info');
      try { await laruAuth.deleteAccount({ password: password.value, otp: otp.value, confirm: confirm.value }); }
      catch (e) { if (!live(t)) return; say(laruErrorText(e), 'error'); final.removeAttribute('disabled'); return; }
      await forgetAccountOnDevice(who);
      const still = running.length ? (store === 'google' ? 'Google Play の定期購入は、まだ続いています。Google Play の「定期購入」から解約してください。' : 'App Store のサブスクリプションは、まだ続いています。端末の「設定」のご自分の名前の中の「サブスクリプション」から解約してください。') : '';
      loginScreen(`アカウントを削除しました。この端末に残っていた控え・通知の登録・ログインの情報も消しました。${pv.filesWithinDays ? `写真などのファイルは ${pv.filesWithinDays} 日以内に消えます。` : ''}${still}`);
    } }, 'アカウントを削除する');
  for (const el of [password, otp, confirm]) el.addEventListener('input', () => { if (ready()) final.removeAttribute('disabled'); else final.setAttribute('disabled', ''); });
  // 消えるもの・残るもの・消える時期は larubot の文（8 回目の 1-4）をそのまま出す。会社の名前と、この端末の控えはこちらで足す
  screen({ title: 'アカウントの削除', back: () => void accountScreen() },
    h('p', { class: 'lead', text: '削除すると、次のものが消えます。元に戻せません。' }),
    h('ul', { 'data-testid': 'delete-scope' },
      ...pv.deletes.map((text) => h('li', { text })),
      ...pv.owned.map((c) => h('li', { text: `あなたが持ち主の会社：${c.name}（会社ごと消えます）` })),
      h('li', { text: 'この端末に残っている控え（未保存の変更）・通知の登録・保存したログインの情報' })),
    ...(pv.leaves.length || pv.member.length
      ? [h('ul', { 'data-testid': 'delete-leaves' },
        ...pv.leaves.map((text) => h('li', { text })),
        ...pv.member.map((c) => h('li', { text: `入っているだけの会社：${c.name}（外れます。会社は残ります）` })))]
      : []),
    ...(pv.timingText ? [h('p', { class: 'note info', 'data-testid': 'delete-timing', text: pv.timingText })] : []),
    h('p', { class: 'lead', text: '次のものは、会計のために残ります（削除の対象外）。' }),
    h('ul', { 'data-testid': 'delete-retained' },
      h('li', { text: 'お支払いの記録（請求・領収の記録）。決済代行会社（Stripe）と当社の会計の記録に残ります' })),
    ...contracts,
    h('label', { for: 'del-password', text: '本人の確認：パスワード' }), pw.el,
    ...(pv.requiresOtp ? [h('label', { for: 'del-otp', text: '二段階認証の確認コード（認証アプリのコードかリカバリーコード）' }), otp] : []),
    h('label', { for: 'delete-confirm', text: `確認：「${word}」と入力` }), confirm, final, progress,
    h('button', { type: 'button', class: 'secondary', onClick: accountScreen }, '戻る'));
}

function flashIn(testid: string, text: string) {
  const el = document.querySelector<HTMLElement>(`[data-testid="${testid}"]`);
  if (el) { el.textContent = text; el.hidden = false; }
}

/** 問い合わせ（メールを作るだけ。送信は利用者の操作。料金の画面ではない） */
function supportButton(label: string) {
  return h('button', { type: 'button', class: 'link', 'data-testid': 'support', onClick: () => { location.href = 'mailto:info@laruvisona.jp?subject=' + encodeURIComponent('LARU アプリからのお問い合わせ'); } }, label);
}

type DeletionInfo = { blocked?: boolean; reason?: string | null; in_progress?: boolean;
  billing_continues?: boolean; billing_ends_at?: string | null; billing_reason?: string | null };

function deleteScreen(del: DeletionInfo) {
  const t = begin();
  const who = account?.id ?? null;
  const blocked = !!del.blocked;
  const billingNote = billingNoteBeforeDeletion(del.billing_continues, del.billing_ends_at, del.billing_reason);
  const confirm = h('input', { id: 'delete-confirm', type: 'text', autocomplete: 'off', placeholder: '「削除する」と入力', disabled: blocked || undefined }) as HTMLInputElement;
  const progress = h('p', { class: 'note info', role: 'status', 'data-testid': 'delete-status', hidden: !del.in_progress || undefined,
    text: del.in_progress ? '前回、削除が途中で止まっています。もう一度「アカウントを削除する」を押すと、続きから進みます。' : '' });
  const say = (text: string, kind: 'info' | 'error') => { progress.textContent = text; progress.className = `note ${kind}`; progress.hidden = false; };
  const final = h('button', { type: 'button', class: 'primary danger', 'data-testid': 'delete-final', disabled: true,
    onClick: async () => {
      if (!live(t) || !who || blocked || confirm.value !== '削除する') return;
      final.setAttribute('disabled', '');
      say('アカウントを削除しています…（サイト → 写真 → アカウントの順に消します）', 'info');
      let done: Record<string, unknown>;
      try {
        done = await api('/api/account/delete', { method: 'DELETE' });
      } catch (e) {
        if (!live(t)) return;
        // 途中で止まった（503。もう一度押すと続きから）・担当者の確認が要る（409）：サーバーの説明をそのまま出す
        say(e instanceof Error ? e.message : '削除できませんでした。時間をおいてもう一度お試しください。', 'error');
        final.removeAttribute('disabled');
        return;
      }
      // 削除できた：この端末に残る、この人の控え・通知の登録・ログインの情報を消す
      await forgetAccountOnDevice(who);
      loginScreen(`アカウントを削除しました。この端末に残っていた控え・通知の登録・ログインの情報も消しました。${billingNoteAfterDeletion(done.billing_ends_at as string | null | undefined, done.billing_reason as string | null | undefined)}`);
    } }, 'アカウントを削除する');
  confirm.addEventListener('input', () => { if (!blocked && confirm.value === '削除する') final.removeAttribute('disabled'); else final.setAttribute('disabled', ''); });
  screen({ title: 'アカウントの削除', back: () => void accountScreen() },
    h('p', { class: 'lead', text: '削除すると、次のものが消えます。元に戻せません。' }),
    h('ul', { 'data-testid': 'delete-scope' },
      h('li', { text: 'ログイン（このアカウント）とプロフィール' }),
      h('li', { text: 'すべてのサイト（公開中のページも見られなくなります）と、編集中の内容' }),
      h('li', { text: 'アップロードした写真' }),
      h('li', { text: 'この端末に残っている控え（未保存の変更）と通知の登録' })),
    // 残すものの範囲と期間は、法務・税理士の確認が要る（未確定。報告書の未決事項）
    h('p', { class: 'lead', text: '次のものは、会計のために残ります（削除の対象外）。' }),
    h('ul', { 'data-testid': 'delete-retained' },
      h('li', { text: 'お支払いの記録（請求・領収の記録）。決済代行会社（Stripe）と当社の会計の記録に残ります' })),
    // 契約中の削除：請求は満了まで続く（その日の見込み。確定の日は削除のあとに出す）
    billingNote ? h('p', { class: 'lead', text: 'ご契約について' }) : null,
    billingNote ? note(billingNote, 'warn', 'delete-billing') : null,
    blocked
      ? note(del.reason === 'manual_contract'
        ? 'ご契約の扱いを担当者が確かめてから削除します。お手数ですが、お問い合わせください。'
        : '今はこの画面から削除できません。お手数ですが、お問い合わせください。', 'warn', 'delete-blocked')
      : note(billingNote ? '上のご契約の扱いを確かめたうえで、「削除する」と入力すると、削除のボタンが押せるようになります。' : '「削除する」と入力すると、削除のボタンが押せるようになります。', 'info', 'delete-ready'),
    blocked ? supportButton('削除・解約について問い合わせる') : null,
    h('label', { for: 'delete-confirm', text: '確認' }), confirm, final, progress,
    h('button', { type: 'button', class: 'secondary', onClick: accountScreen }, '戻る'));
}

/** 削除したアカウントの物を、この端末から消す（控え・通知の登録・ログインの情報）。ほかのアカウントの控えは消さない */
async function forgetAccountOnDevice(who: string) {
  begin();
  site = null; lastPhoto = null; uploading = null;
  for (const k of [...memoryDrafts.keys()]) if (k.startsWith(`${who}:`)) memoryDrafts.delete(k);
  try {
    for (const k of await appStore.keys()) {
      if (k.startsWith(`laruhp.app.draft:${who}:`) || k === `laruhp.app.push.optin:${who}` || k === aiAnswerKey(who)) await appStore.remove(k).catch(() => undefined);
    }
    await appStore.remove('laruhp.app.push.token').catch(() => undefined);   // サーバー側の登録は、利用者の削除で消えている（外部キー）
  } catch { /* 消せなくても、ログインの情報は次で消す */ }
  await dropLogin();   // この端末に保存したメールアドレスとパスワード
  await signOutThisDevice();
  account = null;
}

/** 読めなかったとき。frame：わけを出す枠（ホーム・HP のタブは、見出しと下のタブを残す）。無ければ、戻るボタンの付いた画面 */
function handleError(e: unknown, retry: () => unknown, t?: Ticket, frame?: PageOpts) {
  if (t && !live(t)) return;               // 前の画面・前の利用者のエラーで、今の画面を壊さない
  if (e instanceof ApiError && e.status === 401) return loginScreen(SESSION_OVER);
  if (t && stay(t)) return;                // 読み直しの失敗：出ている画面を残す
  page({ ...(frame ?? { title: 'LARU', back: account ? () => void leaveTo(sitesScreen) : undefined }), refresh: retry },
    note(e instanceof Error ? e.message : '読み込めませんでした', 'error', 'load-error'),
    h('button', { type: 'button', class: 'primary', 'data-testid': 'load-retry', onClick: () => void retry() }, 'もう一度読み込む'),
    account && !frame ? backButton() : null);
}

/** 思わぬ誤りで、「読み込んでいます…」のまま止まらないように：わけとやり直しを出す（中身が出ている画面では、何もしない） */
function rescueStuck() {
  const main = app.querySelector('main');
  // はじめの画面を出す前に止まった：起動の画面のままにしない
  if (!main && booting()) return void page({ title: 'LARU', self: true }, note('うまく始められませんでした。もう一度お試しください。', 'error', 'load-error'), h('button', { type: 'button', class: 'primary', 'data-testid': 'boot-retry', onClick: () => location.reload() }, 'もう一度開く'));
  if (!main || ![...main.querySelectorAll('.note')].some((n) => n.textContent === LOADING)) return;
  const again = refreshAction ?? (() => go(currentTab ?? 'home'));
  handleError(new Error('うまく表示できませんでした。もう一度お試しください。'), again, undefined,
    { title: app.querySelector('h1')?.textContent || 'LARU', tab: currentTab ?? undefined, back: backAction ?? undefined });
}

/**
 * いま出ている画面を読み直す（引いて更新・開き直したとき・通知が届いたとき）。プランも読み直す。
 * ・答えがそろうまで、いまの画面のまま使える（Ticket の base）。読めなければ、出ている画面を残して知らせる（stay）
 * ・入力の途中なら、読み直さない（打った文字を消さない）
 * silent：人が頼んでいない読み直し。開き直した直後は、まだつながっていないことがあるので、失敗したら 2 秒おいてもう一度だけ試す
 */
async function refreshShown(silent = false): Promise<void> {
  const run = refreshAction;
  if (!run || !account || inTheMiddle()) return;
  plansCache = null;
  const mark: NonNullable<typeof behind> = { silent, ticket: null };
  behind = mark;
  let done: unknown;
  try { done = run(); } catch { /* わけは、画面が出す */ } finally { behind = null; }
  try { await done; } catch { /* 同じ */ }
  const t = mark.ticket;
  if (!silent || !t?.failed || t.base !== nav) return;
  await new Promise((r) => setTimeout(r, 2000));
  if (t.base === nav) await refreshShown();
}
/** 人が頼んでいない読み直しをしてよいか：読んでいる途中の位置を動かさないように、画面の上の方を見ているときだけ */
const nearTop = () => window.scrollY < 120;

/* 開いたままの画面（会話）を新しくする：画面が見えている間だけ、1 本ずつ読む。次に読むまでの時間は、画面が決める（Poll） */
let pollAt = 0;
let pollBusy = false;
function setPoll(p: Poll | null) { pollAction = p; pollAt = p ? Date.now() + 6000 : 0; }
async function pollNow(): Promise<void> {
  const run = pollAction;
  if (!run || pollBusy) return;
  pollBusy = true;
  let next = 20_000;
  try { next = await run(); } catch { /* 次の回で、もう一度 */ } finally { pollBusy = false; }
  if (pollAction === run) pollAt = Date.now() + next;
}
function startPolling() { setInterval(() => { if (pollAction && !document.hidden && Date.now() >= pollAt) void pollNow(); }, 1000); }

/*
  引いて更新。画面のいちばん上で下へ引いて離すと、その画面を読み直す。
  ・スクロールのじゃまをしない（出来事は受け取るだけで、止めない）。読み直せる画面（page の refresh）でだけ働く
  ・入力の途中・下から出る小さな画面が出ているときは働かない
*/
function pullToRefresh() {
  const NEED = 72;
  const chip = h('div', { class: 'pull', 'aria-hidden': 'true' }, h('span', { class: 'pull-ring' }));
  document.body.append(chip);
  let startY: number | null = null;
  let pulled = 0;
  let busy = false;
  const show = (px: number) => {
    pulled = px;
    chip.style.setProperty('--pull', String(Math.min(1, px / NEED)));
    chip.classList.toggle('show', px > 6 || busy);
    chip.classList.toggle('ready', px >= NEED);
  };
  document.addEventListener('touchstart', (e) => {
    const ok = !busy && !!refreshAction && e.touches.length === 1 && window.scrollY <= 0 && !inTheMiddle();
    startY = ok ? e.touches[0].clientY : null;
  }, { passive: true });
  document.addEventListener('touchmove', (e) => {
    if (startY === null) return;
    if (window.scrollY > 0 || e.touches.length !== 1) { startY = null; show(0); return; }
    show(Math.max(0, (e.touches[0].clientY - startY) * 0.5));
  }, { passive: true });
  const end = async () => {
    if (startY === null) return;
    startY = null;
    if (pulled < NEED || !refreshAction) return show(0);
    busy = true; chip.classList.add('spin'); show(NEED);
    await Promise.race([refreshShown(), new Promise((r) => setTimeout(r, 8000))]);
    busy = false; chip.classList.remove('spin'); show(0);
  };
  document.addEventListener('touchend', () => void end(), { passive: true });
  document.addEventListener('touchcancel', () => { startY = null; if (!busy) show(0); }, { passive: true });
}

/* ── 起動・通知・戻る操作 ── */
async function start() {
  setFileOrigins([CONFIG.larubotBase]);       // ファイルを開く URL は、larubot のオリジンのものだけ（32 回目の 1-3）
  // 通知から開かれた場合の行き先（許可した形だけ）
  const initial = new URLSearchParams(location.search).get('open');
  if (initial) entry.put(routeFromUrl(initial));
  await loadTheme();                       // 見た目（標準はホワイト）を、最初の画面より先に当てる
  followDeviceText();                      // 文字の大きさを、端末の設定に合わせる
  keepFocusedFieldVisible();               // キーボードで入力欄が隠れないように（iOS は欄の下が帯に隠れる・Android は送るのが遅い）
  hideTabsWhileTyping();                   // Android：キーボードの上に、下のタブが浮いて重ならないように
  App.addListener('backButton', () => {
    if (document.querySelector('.must-update')) return void App.minimizeApp();   // 更新するまで使えない画面：後ろの画面は動かさない
    if (closeTopSheet()) return;             // 下から出る小さな画面（確かめ・入力）を先に閉じる
    if (document.querySelector('[data-testid="preview-overlay"]')) return closePreview();
    if (backAction) return backAction();
    if (site) return void leaveTo(sitesScreen);
    if (currentTab && currentTab !== 'home') return void go('home');
    void App.minimizeApp();
  });
  // バックグラウンドへ移るとき：未保存の編集を控えに書く（OS に終了されても戻せるように）。
  // 戻ってきたとき：開いたままの会話は、すぐ新しくする。ほかの画面は、1 分以上あいていれば読み直す（画面の上の方を見ているときだけ・入力の途中ではないときだけ）
  let leftAt = 0;
  App.addListener('appStateChange', ({ isActive }) => {
    if (!isActive) { leftAt = Date.now(); if (site && dirty(site)) void keepDraft(site); return; }
    followDeviceText(); refitAreas();        // 設定で文字の大きさを変えて、戻ってきたとき
    const away = leftAt ? Date.now() - leftAt : 0;
    leftAt = 0;
    void watchUpdate();
    if (settingsOpened) { settingsOpened = false; return void refreshShown(true); }   // 通知の許可を直して戻ってきた：すぐ読み直す（画面の位置はそのまま）
    if (playOpened) { playOpened = false; return void backFromPlay(); }               // Google Play で解約などをして戻ってきた
    if (pollAction) return void pollNow();
    if (away > 60_000 && nearTop()) void refreshShown(true);
  });
  // つながったとき：「読み込めませんでした」の画面なら、読み直す
  window.addEventListener('online', () => { if (app.querySelector('[data-testid="load-error"], [data-testid="svc-error"], [data-testid="detail-error"], [data-testid="menu-unavailable"]')) void refreshAction?.(); });
  // アプリの中のブラウザを閉じたあと（LARU CALL の設定など）
  void Browser.addListener('browserFinished', () => { const then = afterPage; afterPage = null; then?.(); });
  // 決済の口座の登録（Stripe）・Google の連携から戻ったとき（jp.laruvisona.laru://payments/return・browser/return）：
  // アプリの中のブラウザを閉じて、開く前の画面を読み直す（閉じたあとにすることと同じ）。URL の中身では、行き先を変えない
  void App.addListener('appUrlOpen', ({ url }) => {
    if (!isBrowserReturn(url)) return;
    const then = afterPage; afterPage = null;
    void Browser.close().catch(() => { /* もう閉じている */ });
    then?.();
  });
  window.addEventListener('unhandledrejection', rescueStuck);
  window.addEventListener('error', rescueStuck);
  pullToRefresh();
  startPolling();
  void pushChannel();                      // Android：通知のチャンネル（「お知らせ」）を用意する
  void watchUpdate();                      // この版が、もう使えない版になっていないか
  // 開いているときに通知が届いた：いまの会話・一覧を新しくする
  onPushArrive(() => { if (pollAction) void pollNow(); else if (nearTop()) void refreshShown(true); });
  // 通知を押して開いた：行き先を門へ渡す（ログインの前なら控えるだけ・起動の途中なら終わるのを待つ・使っている途中ならすぐ開く）
  onPushTap((url) => { const r = routeFromUrl(url); if (r.kind === 'home') return; void entry.arrive(r, () => !!account, () => afterLogin()); });
  // アプリ内課金：更新・保留が通った取引は HP のサーバーへ。App Store の画面からの購入の意思は、プランの画面で会社を確かめてから買う
  if (usesLaru()) {
    listenStore({
      onIntent: (item) => {
        if (!item) return;
        if (!account) { pendingIntent = item; return; }
        void leaveTo(() => plansScreen(item.service, itemStoreId(item)));
      },
      onDelivered: () => { forgetPlans(); void refreshShown(true); },   // 契約が変わった：いまの画面も、出したまま読み直す（手続きの途中・入力の途中では読み直さない）
    });
  }
  await forgetSessionAfterReinstall();     // 入れ直し：Keychain に残った前のログインへ戻らない（その後で、同じ入れ方のまま古い保存先にあれば移す）
  await migrateLegacySession();
  const keepReady = usesLaru() ? readKeep() : null;   // この端末に保存したログイン（入れ直しで消したあとの状態を読む）
  if (!(await currentAccount())) { await keepReady; return loginScreen(); }
  await afterLogin();
}
supabase.auth.onAuthStateChange((event) => {
  if (event === 'SIGNED_OUT' && account && !loggingOut) {
    if (site && dirty(site)) void keepDraft(site);
    account = null;
    loginScreen('ログインの期限が切れました。もう一度ログインしてください。');
  }
});
(window as { laruStarted?: boolean }).laruStarted = true;   // 画面のコードを読めた（読めない端末には、public/start-check.js がわけを出す）
start().catch(rescueStuck);   // はじめの画面の前に止まっても、起動の画面のままにしない

// 手元の検証専用の操作口（src/devdriver.ts）。--mode debug-local で VITE_DEVDRIVER を渡したときだけ。
// MODE はビルド時に定数になるので、release のビルドではこの分岐と部品ごと消える（scripts/check-release.mjs が確かめる）
if (import.meta.env.MODE === 'debug-local' && import.meta.env.VITE_DEVDRIVER) {
  void import('./devdriver').then((m) => m.startDevDriver(String(import.meta.env.VITE_DEVDRIVER), { entryTrace: () => entry.trace() }));
}
