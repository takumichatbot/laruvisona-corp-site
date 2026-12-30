/*
  画面の記述（src/laru-screens.ts）を、アプリの部品で組み立てる。2026-12-17
  ・ここは見た目と操作だけ。通信・画面の行き来は、呼ぶ側（main.ts）が host で渡す
  ・larubot・利用者の文字は textContent でだけ入れる。HTML の本文は、決めた要素だけに作り直して出す（src/article-view.ts）
  ・保存・実行のあと：larubot が返した画面の記述があれば、それに入れ替える。無ければ読み直す
  ・グラフ：棒は細く（24px まで）・上の角だけ丸く・となりとの間は 2px。線は 2px。色は決めた順に 4 つまで（色覚の違いでも見分けられる並び。
    明るい・暗い、それぞれの面で確かめた値）。文字は文字の色。2 本以上のときは凡例を出し、どのグラフにも「表で見る」を付ける
*/
import { enterKeys } from './enter-key';
import { h, icon } from './ui';
import { renderArticleBody } from './article-view';
import { closeAllSheets, confirmSheet, openSheet } from './sheet';
import { findMenu, findRows, isMenuList, SEARCH_FROM } from './menu-search';
import { headerBottom, reveal } from './keyboard';
import type { PhotoTools } from './photo-source';
import { audioButton, badNumbers, buildFields, clearError, showErrors, stopAudio, type FormUi, type RichArticle, type Upload } from './screens-form';
import { failText } from './plain-words';
import { applyDraft, bodyOf, changedBody, initialValues, isDirty, shownValues, startsAi, validate, type Action, type Block, type BlockOf, type Menu, type MenuItem, type Method, type Ref, type Row, type RunResult, type Screen, type Values } from './laru-screens';
import type { DataResult } from './laru-data';
import { canShareText, shareText } from './device';

export type ScreenHost = {
  /** 行き先を開く。message：開く前の操作の知らせ（保存しました、など。開いた先でも見えるように出す） */
  open(ref: Ref, message?: string | null, /** この画面のフォームを送った答えで開くとき。戻ると、フォームの前の画面へ */ from?: 'form'): void;
  /** 口を呼ぶ（保存・実行） */
  run(call: { method: Method; path: string }, json: Record<string, unknown>): Promise<RunResult>;
  /** 内容を外部の AI の会社へ送る操作（ai の印）の前に：同意があるか。無ければ、その場で聞く（src/ai-consent.ts） */
  allowAi?(): Promise<boolean>;
  /** この画面を読み直す。params：足す・消す値（さがす・しぼり込み・月。null は消す）。keep：出し直した画面へ戻す、保存していない入力 */
  reload(params?: Record<string, string | null>, message?: string | null, keep?: Drafts): void;
  /** 一覧の続き（その一覧の名前と、続きの印） */
  more(listId: string, before: string): Promise<DataResult<Screen>>;
  /** 保存・実行のあとの画面に入れ替える。keep：出し直した画面へ戻す、保存していない入力 */
  replace(screen: Screen, message: string | null, keep?: Drafts): void;
  /** 保存していない入力があるとき、捨ててよいか確かめる（switch：表示の切り替え・back：前の画面へ戻る）。無ければ、そのまま true */
  leave(kind: 'switch' | 'back'): Promise<boolean>;
  /** 前の画面へ戻る（changed：何かを変えた。message：戻る前の操作の知らせ） */
  back(changed: boolean, message?: string | null): void;
  /** この画面が、まだ出ているか（遅れて返った答えを使わない） */
  live(): boolean;
  /** ログインが終わっていた */
  relogin(): void;
  /** 保存していない変更があるか（画面を離れる前に確かめるため） */
  dirty(d: boolean): void;
  /** 何かを変えた（戻ったとき、前の画面を読み直す） */
  changed(): void;
  upload: Upload;
  /** 記事の本文の道具（記事を直す画面だけ。AI で選んだ所を直す・画像を入れる） */
  richArticle?: RichArticle;
  /** 写真の「ほかの選び方」の道具（HP の画面だけ） */
  photos?: PhotoTools;
  /** いまの行き先の値（さがす言葉・しぼり込み・月） */
  params: Record<string, string>;
  /** 直す口（PUT・PATCH）へは、変えた項目だけを送る（larubot：送られなかった項目は変えない）。HP のサーバーへは全部を送る */
  partial?: boolean;
};

/*
  同じ画面を、その場で出し直すとき（1 つのまとまりを保存したあと・行の操作のあと）：
  ほかのまとまりの、まだ保存していない入力を持ち越す（受付設定のように、1 画面に保存のボタンがいくつもある画面で、入力を消さない）。
  持ち越すのは、同じ名前の画面の、同じ id のまとまりへだけ。行き先を変えるとき（さがす・しぼり込み・月・別の画面）は、持ち越さずに確かめる
*/
export type Drafts = { screen: string; forms: Map<string, Values> };
type LiveForm = { id: string; values: Values; dirty: () => boolean };
type Ctx = { forms: Array<() => boolean>; live: LiveForm[]; drafts: Map<string, Values> | null };
const shown = new WeakMap<ScreenHost, { screen: string; forms: LiveForm[] }>();
/** saved：いま保存したまとまりの値（持ち越さない） */
function draftsOf(host: ScreenHost, saved: Values | null): Drafts | undefined {
  const now = shown.get(host);
  if (!now) return undefined;
  const forms = new Map<string, Values>();
  for (const f of now.forms) {
    if (f.values === saved || !f.dirty()) continue;
    if (now.forms.filter((x) => x.id === f.id).length > 1) continue;      // 同じ id が 2 つあるまとまりは、取り違えるので持ち越さない
    forms.set(f.id, f.values);
  }
  return forms.size ? { screen: now.screen, forms } : undefined;
}
/** さがす・しぼり込み・月の切り替え：画面を読み直すので、保存していない入力があれば先に確かめる。切り替えたら true */
async function switchTo(host: ScreenHost, params: Record<string, string | null>): Promise<boolean> {
  if (!(await host.leave('switch')) || !host.live()) return false;
  host.reload(params);
  return true;
}

/** 画面を替えるときに止めるもの（小さな画面・鳴っている音） */
export function leaveScreens() { closeAllSheets(); stopAudio(); }

const md = (iso: string | null) => { if (!iso) return ''; const d = new Date(iso); return Number.isNaN(d.getTime()) ? '' : `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; };
const titled = (title: string | null, cls: string, ...body: Array<Node | null | false>) =>
  h('section', { class: `section ${cls}` }, title ? h('h2', { class: 'section-title', text: title }) : null, ...body);

/* ── 押せるもの ── */
function withParams(ref: Ref, extra: Record<string, string>): Ref {
  return ref.kind === 'screen' ? { ...ref, params: { ...ref.params, ...extra } } : ref;
}
/** 口を呼んだあと：知らせ・行き先・画面の入れ替え。saved：いま保存したまとまりの値 */
function after(host: ScreenHost, a: Pick<Action, 'then'>, r: Extract<RunResult, { ok: true }>, fallback: string | null, saved: Values | null = null) {
  host.changed();
  const keep = draftsOf(host, saved);            // ほかのまとまりの、まだ保存していない入力
  host.dirty(!!keep);
  const message = r.value.message ?? fallback;
  const next = r.value.screen;
  // フォームを送って、次の画面へ：送り終えたフォームは、うしろに残さない（戻ると、もう一度送れてしまう。サイトや記事が 2 つできる）
  if (r.value.open) return host.open(r.value.open, message, saved ? 'form' : undefined);
  if (r.value.back || a.then === 'back') {
    if (!keep) return host.back(true, message);
    // 戻る前に、ほかのまとまりの入力を捨ててよいか確かめる。やめたら、この画面に残る
    // （返ってきた記述が、戻った先の一覧のものなら使わずに、この画面を読み直す）
    return void host.leave('back').then((ok) => {
      if (!host.live()) return;
      if (ok) host.back(true, message);
      else if (next && next.screen === shown.get(host)?.screen) host.replace(next, message, keep);
      else host.reload(undefined, message, keep);
    });
  }
  // 返ってきた記述があれば、それに入れ替える（別の名前の画面のこともある：発行したカードの QR など）。無ければ、読み直す
  if (next) return host.replace(next, message, keep);
  host.reload(undefined, message, keep);
}

/**
 * 時間のかかる実行（競合の分析・WordPress の確かめ・名刺の読み取り・AI の下書き。larubot の 32 回目の 1-6）：
 * 押したボタンを止めて（二度押しさせない）、1 秒たっても終わらなければ「処理しています…」にする。返すのは、元に戻す関数
 */
function busyButton(btn: HTMLElement | null | undefined): () => void {
  if (!btn) return () => undefined;
  const label = btn.textContent;
  btn.setAttribute('disabled', '');
  btn.setAttribute('aria-busy', 'true');
  const timer = setTimeout(() => { btn.textContent = '処理しています…'; }, 1000);
  return () => { clearTimeout(timer); btn.textContent = label; btn.removeAttribute('disabled'); btn.removeAttribute('aria-busy'); };
}

/** 内容を外部の AI の会社へ送ってよいか（同意していなければ聞く）。画面が替わっていたら、進まない */
const aiAllowed = async (host: ScreenHost): Promise<boolean> => (!host.allowAi || (await host.allowAi())) && host.live();

/** 押したときに聞く項目があるもの：小さな画面で聞いて、そのまま送る（だめな所は、その場で出す） */
function inputSheet(a: Action, host: ScreenHost, extra: Record<string, unknown>): void {
  if (!a.call) return;
  const call = a.call;
  const values: Values = initialValues(a.input);
  const ui: FormUi = { errorEls: new Map(), changed: (path) => clearError(ui, path), upload: host.upload, photos: host.photos, uid: 'sheet' };
  const built = buildFields(a.input, values, '', ui);
  const status = h('p', { class: 'note warn', role: 'alert', hidden: true, 'data-testid': 'sheet-status' });
  const ok = h('button', { type: 'submit', class: `primary${a.style === 'danger' ? ' danger' : ''}`, 'data-testid': 'sheet-submit' }, a.label);
  const form = enterKeys(h('form', { class: 'sheet-form', novalidate: 'true' }, built.el, status,
    h('div', { class: 'sheet-actions' }, ok, h('button', { type: 'button', class: 'secondary', 'data-testid': 'sheet-cancel', onClick: () => s.close() }, 'やめる'))));
  const s = openSheet({ title: a.label, testid: 'input-sheet' }, form);
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const errors = { ...validate(a.input, values), ...badNumbers(form) };
    if (Object.keys(errors).length) { showErrors(ui, errors).first?.scrollIntoView({ block: 'center' }); return; }
    // AI へ送り始める欄をオンにした：送る前に、同意を確かめる（押したものそのものが送る操作なら、開く前に聞いてある）
    if (startsAi(a.input, values, call.method === 'POST' ? null : initialValues(a.input)) && !(await aiAllowed(host))) return;
    // 送る前の確かめ（配信など、送ると取り消せないもの）：入力を書き終えてから聞く。やめたら、入力はそのまま（30 回目）
    if (a.confirm && !(await confirmSheet({ title: a.confirm.title ?? a.label, text: a.confirm.text, ok: a.confirm.ok ?? a.label, danger: a.style === 'danger' }))) return;
    if (!host.live()) return s.close();
    status.hidden = true;
    const idle = busyButton(ok);
    const r = await host.run(call, { ...call.body, ...extra, values: bodyOf(a.input, values) });
    if (!host.live()) return s.close();
    idle();
    if (r.ok) { s.close(); return after(host, a, r, 'できました。'); }
    if (r.relogin) { s.close(); return host.relogin(); }
    const shown = r.fields ? showErrors(ui, r.fields) : { first: null, rest: [] as string[] };
    status.textContent = failText(r.message, r.fields, shown); status.hidden = false;
    shown.first?.scrollIntoView({ block: 'center' });
  });
}

async function press(a: Action, host: ScreenHost, extra: Record<string, unknown> = {}, busy?: HTMLElement) {
  if (a.call?.ai && !(await aiAllowed(host))) return;
  if (a.input.length && a.call) return inputSheet(a, host, extra);
  if (a.confirm && !(await confirmSheet({ title: a.confirm.title ?? a.label, text: a.confirm.text, ok: a.confirm.ok ?? a.label, danger: a.style === 'danger' }))) return;
  if (!host.live()) return;
  if (!a.call) { if (a.open) host.open(a.open); return; }
  const idle = busyButton(busy);
  const r = await host.run(a.call, { ...a.call.body, ...extra });
  if (!host.live()) return;
  idle();
  if (r.ok) return after(host, a, r, 'できました。');
  if (r.relogin) return host.relogin();
  notify(r.message || 'できませんでした。', 'warn');
}
/**
 * 押せるものの並び：主（primary）は幅いっぱい。そのほかは、短い名前のものを 2 つずつ横に並べる（縦に長くしない）。
 * 長い名前（8 字より長い）・消す操作（danger）は、1 つで 1 行
 */
function actionRows(list: Action[], host: ScreenHost): HTMLElement[] {
  const out: HTMLElement[] = [];
  let pair: HTMLElement | null = null;
  for (const a of list) {
    const btn = actionButton(a, host);
    const short = a.style === 'secondary' && Array.from(a.label).length <= 8;
    if (!short) { pair = null; out.push(btn); continue; }
    if (pair && pair.childElementCount < 2) { pair.append(btn); pair = null; continue; }
    pair = h('div', { class: 'action-pair' }, btn);
    out.push(pair);
  }
  return out;
}
function actionButton(a: Action, host: ScreenHost, o: { cls?: string; extra?: () => Record<string, unknown> } = {}): HTMLElement {
  const btn = h('button', { type: 'button', class: `${o.cls ?? (a.style === 'primary' ? 'primary' : 'secondary')}${a.style === 'danger' ? ' danger' : ''}`, 'data-testid': 'screen-action', 'data-action': a.id ?? a.label }, a.label);
  btn.addEventListener('click', () => void press(a, host, o.extra?.() ?? {}, btn));
  return btn;
}

/** 画面のいちばん上の知らせ（保存しました・できませんでした）。いま出ている画面の出し先をさがして、そこに出す */
function notify(text: string, kind: 'info' | 'warn' = 'info') {
  const el = document.querySelector<HTMLElement>('#app [data-testid="screen-notice"]');
  if (!el) return;
  el.className = `note ${kind}`;
  el.textContent = text;
  el.hidden = false;
  reveal(el);
}

/* ── 入力のまとまり ── */
function formBlock(b: BlockOf<'form'>, host: ScreenHost, ctx: Ctx, n: number): HTMLElement {
  const values = initialValues(b.fields);
  // 出し直す前の、まだ保存していない入力を戻す（同じ画面の、ほかのまとまりを保存したあとなど）
  const draft = b.submit ? ctx.drafts?.get(b.id) : undefined;
  if (draft) applyDraft(b.fields, values, draft);
  const status = h('p', { class: 'note warn', role: 'alert', hidden: true, 'data-testid': 'form-status' });
  const dirty = () => isDirty(b.fields, values);
  const unsaved = h('p', { class: 'hint unsaved', hidden: !(draft && dirty()) || undefined, 'data-testid': 'form-unsaved', text: b.unsaved ?? '保存していない変更があります。' });
  const forms = ctx.forms;
  const ui: FormUi = { errorEls: new Map(), uid: `f${n}`, upload: host.upload, richArticle: host.richArticle, photos: host.photos,
    changed: (path) => { clearError(ui, path); unsaved.hidden = !dirty() || !b.submit; host.dirty(forms.some((f) => f())); } };
  forms.push(() => !!b.submit && dirty());
  if (b.submit) ctx.live.push({ id: b.id, values, dirty });
  const built = buildFields(b.fields, values, '', ui);
  const submit = b.submit;
  const save = submit ? h('button', { type: 'submit', class: 'primary', 'data-testid': 'form-submit' }, submit.label) : null;
  const form = enterKeys(h('form', { class: 'screen-form card', novalidate: 'true', 'data-form': b.id, 'data-testid': 'screen-form' },
    b.title ? h('h2', { class: 'card-title', text: b.title }) : null,
    b.help ? h('p', { class: 'hint', text: b.help }) : null,
    built.el, status, unsaved, save));
  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    if (!submit || !save) return;
    const errors = { ...validate(b.fields, values), ...badNumbers(form) };
    if (Object.keys(errors).length) {
      const shown = showErrors(ui, errors);
      status.textContent = ['入力を確かめてください。', ...shown.rest].join(' '); status.hidden = false;
      (shown.first ?? status).scrollIntoView({ block: 'center' });
      return;
    }
    if ((submit.ai || startsAi(b.fields, values, submit.method === 'POST' ? null : initialValues(b.fields))) && !(await aiAllowed(host))) return;
    // 送る前の確かめ（一斉に送る、など。入力の確かめを通ってから聞く）
    if (submit.confirm && !(await confirmSheet({ title: submit.confirm.title ?? submit.label, text: submit.confirm.text, ok: submit.confirm.ok ?? submit.label, rows: shownValues(b.fields, values, submit.confirm.show ?? []) }))) return;
    if (!host.live()) return;
    status.hidden = true;
    const partial = host.partial && (submit.method === 'PUT' || submit.method === 'PATCH');
    const body = partial ? changedBody(b.fields, values) : bodyOf(b.fields, values);
    if (partial && !Object.keys(body).length) return notify('変えた所はありません。');
    const idle = busyButton(save);
    const r = await host.run(submit, { values: body });
    if (!host.live()) return;
    idle();
    // 知らせの文が無いとき：直す口（PUT・PATCH）は「保存しました。」。読み取り・AI の案など、答えの画面を出すだけのものには出さない
    if (r.ok) return after(host, { then: 'reload' }, r, submit.method === 'PUT' || submit.method === 'PATCH' ? '保存しました。' : r.value.screen ? null : 'できました。', values);
    if (r.relogin) return host.relogin();
    const shown = r.fields ? showErrors(ui, r.fields) : { first: null, rest: [] as string[] };
    status.textContent = failText(r.message, r.fields, shown); status.hidden = false;
    (shown.first ?? status).scrollIntoView({ block: 'center' });
  });
  return form;
}

/* ── 一覧 ── */
function badgeOf(b: NonNullable<Row['badge']>): HTMLElement {
  return h('span', { class: b.tone === 'solid' ? 'pill-solid' : b.tone === 'line' ? 'pill-quiet' : 'pill-soft', text: b.text });
}
function rowActions(row: Row, host: ScreenHost) {
  const s = openSheet({ title: row.title, testid: 'row-sheet' },
    h('div', { class: 'sheet-actions' },
      ...row.actions.map((a) => h('button', { type: 'button', class: `secondary${a.style === 'danger' ? ' danger' : ''}`, 'data-testid': 'row-action',
        onClick: () => { s.close(); void press(a, host); } }, a.label)),
      h('button', { type: 'button', class: 'ghost', onClick: () => s.close() }, 'やめる')));
}
function listBlock(b: BlockOf<'list'>, host: ScreenHost): HTMLElement {
  const selected = new Set<string>();
  let selecting = false;
  const bulkBar = h('div', { class: 'bulk-bar', hidden: true, 'data-testid': 'bulk-bar' });
  const list = h('ul', { class: b.grid ? 'items grid-list' : 'items', 'data-testid': 'screen-list', 'data-list': b.id });
  const count = h('span', { class: 'bulk-count' });
  const paintBulk = () => {
    count.textContent = `${selected.size} 件を選択`;
    bulkBar.querySelectorAll<HTMLButtonElement>('button[data-bulk]').forEach((x) => { x.disabled = selected.size === 0; });
  };
  const rowEl = (row: Row): HTMLElement => {
    // 小さな札の並び：題だけの行（空き時間など）
    if (b.grid && (row.open || row.press)) return h('li', {}, h('button', { type: 'button', class: 'grid-chip', 'data-testid': 'screen-row', 'data-id': row.id,
      onClick: () => { if (row.open) host.open(row.open); else if (row.press) void press(row.press, host); } }, row.title));
    // 札：短いもの（4 字まで）は右、長いものは題の下（題の幅を取らないように）
    const under = !!row.badge && Array.from(row.badge.text).length > 4;
    const main = h('span', { class: 'item-main' },
      h('span', { class: 'item-title', text: row.title }),
      row.sub ? h('span', { class: 'item-meta', text: row.sub }) : null,
      under && row.badge ? h('span', { class: 'row-tags' }, badgeOf(row.badge)) : null);
    const side = [row.meta ? h('span', { class: 'row-meta', text: row.meta }) : null, row.badge && !under ? badgeOf(row.badge) : null];
    const check = h('span', { class: 'row-check', 'aria-hidden': 'true' });
    const openable = !!row.open || !!row.press;
    // 開く先が無く、行の操作（…）だけがある行：行を押しても、同じ操作の一覧を出す（押しても何も起きない行を作らない）
    const menuOnly = !openable && row.actions.length > 0;
    const pressable = openable || menuOnly || b.bulk.length > 0;
    const body = h(pressable ? 'button' : 'div', { ...(pressable ? { type: 'button' } : {}), class: `item row-open two${row.unread ? ' unread' : ''}`, 'data-testid': 'screen-row', 'data-id': row.id },
      b.bulk.length ? check : null, main, ...side, openable ? icon('chevron', 18) : null);
    if (pressable) {
      body.addEventListener('click', () => {
        if (selecting) {
          if (selected.has(row.id)) selected.delete(row.id); else selected.add(row.id);
          wrap.classList.toggle('picked', selected.has(row.id));
          body.setAttribute('aria-pressed', selected.has(row.id) ? 'true' : 'false');
          return paintBulk();
        }
        if (row.open) host.open(row.open);
        else if (row.press) void press(row.press, host);
        else if (menuOnly) rowActions(row, host);
      });
    }
    const more = row.actions.length ? h('button', { type: 'button', class: 'row-more', 'aria-label': `${row.title} のメニュー`, 'data-testid': 'row-more', onClick: () => rowActions(row, host) },
      h('span', { 'aria-hidden': 'true', text: '…' })) : null;
    const wrap = h('li', { class: 'row-wrap' }, body, more);
    return wrap;
  };
  list.append(...b.items.map(rowEl));

  // さがす：決めたとき（Enter・「さがす」）だけ読み直す（入れるたびには呼ばない）
  const search = b.search;
  const searchForm = search ? (() => {
    const input = h('input', { type: 'search', enterkeyhint: 'search', value: host.params[search.key] ?? search.value, placeholder: search.placeholder ?? 'さがす', 'aria-label': search.placeholder ?? 'さがす', 'data-testid': 'list-search' });
    return h('form', { class: 'search-row', role: 'search', onSubmit: (ev: Event) => { ev.preventDefault(); void switchTo(host, { [search.key]: input.value.trim() || null }); } },
      input, h('button', { type: 'submit', class: 'secondary', 'data-testid': 'list-search-go' }, 'さがす'));
  })() : null;
  const filters = b.filters.map((f) => {
    const current = host.params[f.key] ?? f.value;
    // 件数：しぼり込みの値と同じ鍵（空の値＝「すべて」は all）で届いていれば、名前の横に出す
    const numOf = (value: string): number | null => { const n = b.counts[value || 'all']; return typeof n === 'number' ? n : null; };
    const counted = f.options.filter((o) => numOf(o.value) !== null).length >= 2;
    if (f.options.length <= 6) {
      // 同じ幅に並べて収まるとき（短い名前が 2〜4 個）は、切り替えの形。収まらないときは、横に流せる札の並び（名前を途中で折らない）
      const longest = Math.max(...f.options.map((o) => Array.from(o.label).length + (counted ? 2 : 0)));
      const even = f.options.length >= 2 && f.options.length <= 4 && longest <= [0, 0, 9, 6, 4][f.options.length];
      return h('div', { class: even ? `segmented${f.options.length === 2 ? ' two' : f.options.length === 4 ? ' four' : ''}` : 'filter-chips', role: 'group', 'aria-label': f.label ?? 'しぼり込み', 'data-testid': 'list-filters' },
        ...f.options.map((o) => h('button', { type: 'button', class: even ? 'seg' : 'chip', 'aria-pressed': o.value === current ? 'true' : 'false', 'data-testid': `filter-${o.value}`,
          onClick: (ev: Event) => {
            if (o.value === current) return;
            const el = ev.currentTarget as HTMLElement;
            // 空の値（「すべて」）も、そのまま送る（値が無いときの既定は、画面によって違う：larubot の案件は「最初の進行中の段」）
            void switchTo(host, { [f.key]: o.value }).then((ok) => {
              if (!ok) return;
              el.parentElement?.querySelectorAll('[aria-pressed]').forEach((x) => x.setAttribute('aria-pressed', x === el ? 'true' : 'false'));
              list.classList.add('dim');
            });
          } }, o.label, counted && numOf(o.value) !== null ? h('span', { class: 'n', text: String(numOf(o.value)) }) : null)));
    }
    // 選ぶ形（7 つ以上）でも、件数が届いていれば名前の横に出す（案件の段：「新規案件（1）」）
    const sel = h('select', { 'aria-label': f.label ?? 'しぼり込み', 'data-testid': 'list-filter' }, ...f.options.map((o) => h('option', { value: o.value, selected: o.value === current || undefined },
      counted && numOf(o.value) !== null ? `${o.label}（${numOf(o.value)}）` : o.label)));
    sel.addEventListener('change', () => { void switchTo(host, { [f.key]: sel.value }).then((ok) => { if (ok) list.classList.add('dim'); else sel.value = current; }); });
    return sel;
  });

  let toggle: HTMLElement | null = null;
  if (b.bulk.length) {
    const t = h('button', { type: 'button', class: 'link', 'data-testid': 'bulk-toggle' }, '選ぶ');
    t.addEventListener('click', () => {
      selecting = !selecting;
      selected.clear();
      list.classList.toggle('selecting', selecting);
      list.querySelectorAll('.picked').forEach((x) => x.classList.remove('picked'));
      list.querySelectorAll('[aria-pressed]').forEach((x) => x.removeAttribute('aria-pressed'));
      t.textContent = selecting ? 'やめる' : '選ぶ';
      bulkBar.hidden = !selecting;
      paintBulk();
    });
    bulkBar.append(count, ...b.bulk.map((a) => { const btn = actionButton(a, host, { extra: () => ({ ids: Array.from(selected) }) }); btn.setAttribute('data-bulk', ''); return btn; }));
    toggle = t;
  }

  let next = b.next;
  const status = h('p', { class: 'hint', role: 'status', hidden: true });
  const more = next ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'list-more' }, 'さらに読み込む') : null;
  more?.addEventListener('click', async () => {
    if (!next) return;
    more.setAttribute('disabled', ''); status.hidden = true;
    const r = await host.more(b.id, next);
    if (!host.live()) return;
    more.removeAttribute('disabled');
    if (!r.ok) { if (r.relogin) return host.relogin(); status.textContent = r.message || '読み込めませんでした。'; status.hidden = false; return; }
    const got = r.value.blocks.find((x): x is BlockOf<'list'> => x.type === 'list' && x.id === b.id);
    if (!got) { next = null; more.remove(); return; }
    list.append(...got.items.map(rowEl));
    next = got.next;
    if (!next) more.remove();
  });
  const head = b.title || b.add || toggle ? h('div', { class: 'section-head' },
    b.title ? h('h2', { class: 'section-title', text: b.title }) : h('span', {}),
    h('span', { class: 'head-actions' }, toggle, b.add ? actionButton(b.add, host, { cls: 'link' }) : null)) : null;
  return h('section', { class: 'section screen-list-block', 'data-testid': 'list-block' },
    head, searchForm, ...filters, bulkBar,
    b.items.length || b.next ? list : h('p', { class: 'empty-line', 'data-testid': 'list-empty', text: b.empty ?? 'まだありません。' }),
    more ? h('div', { class: 'more' }, more, status) : null);
}

/* ── カレンダー ── */
function calendarBlock(b: BlockOf<'calendar'>, host: ScreenHost): HTMLElement {
  const [y, m] = b.month.split('-').map(Number);
  const first = new Date(Date.UTC(y, m - 1, 1));
  const days = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const byDate = new Map(b.days.map((d) => [d.date, d]));
  const shift = (n: number) => { const d = new Date(Date.UTC(y, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
  const now = new Date();
  // 今日・選んでいる日は、届いていれば larubot の日（日本時間）を使う
  const today = b.today ?? `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const picked = host.params.date ?? b.value ?? null;
  // 前の月・次の月：届いた値だけへ進める（無い方向は押せない）。prev も next も届かない古い形は、前後の月を数える
  const prev = b.nav ? b.nav.prev : shift(-1);
  const next = b.nav ? b.nav.next : shift(1);
  const cells: HTMLElement[] = [];
  for (let i = 0; i < first.getUTCDay(); i += 1) cells.push(h('span', { class: 'cal-blank', 'aria-hidden': 'true' }));
  for (let d = 1; d <= days; d += 1) {
    const date = `${b.month}-${String(d).padStart(2, '0')}`;
    const info = byDate.get(date);
    // off：見られる範囲の外（押せない）。min・max の外も押せない。お休み（closed）は、入っている予約を見られるように押せる
    const out = info?.state === 'off' || (!!b.min && date < b.min) || (!!b.max && date > b.max);
    const closed = info?.state === 'closed' || out;
    const label = [`${m}月${d}日`, info?.label, info?.count !== null && info?.count !== undefined ? `${info.count} 件` : null].filter(Boolean).join('・');
    const inner = [h('span', { class: 'cal-num', text: String(d) }),
      info?.label ? h('span', { class: 'cal-label', text: info.label }) : info?.count ? h('span', { class: 'cal-count', text: String(info.count) }) : h('span', { class: 'cal-label', text: '' })];
    const cls = `cal-day${closed ? ' closed' : ''}${out ? ' out' : ''}${date === today ? ' today' : ''}${date === picked ? ' picked' : ''}${info?.count ? ' has' : ''}`;
    cells.push(b.open && !out
      ? h('button', { type: 'button', class: cls, 'aria-label': label, 'aria-pressed': date === picked ? 'true' : undefined, 'data-date': date, 'data-testid': 'cal-day', onClick: () => host.open(withParams(b.open!, { date })) }, ...inner)
      : h('span', { class: cls, 'aria-label': label, 'data-date': date, 'data-testid': 'cal-day' }, ...inner));
  }
  const nav = (to: string | null, label: string, testid: string, ic: 'back' | 'chevron') =>
    h('button', { type: 'button', class: 'cal-nav', 'aria-label': label, 'data-testid': testid, disabled: to ? undefined : true, onClick: () => { if (to) void switchTo(host, { month: to, date: null }); } }, icon(ic, 20));
  return titled(b.title, 'cal-block',
    h('div', { class: 'card cal', 'data-testid': 'calendar' },
      h('div', { class: 'cal-head' },
        nav(prev, '前の月', 'cal-prev', 'back'),
        h('span', { class: 'cal-month', text: `${y}年${m}月` }),
        nav(next, '次の月', 'cal-next', 'chevron')),
      h('div', { class: 'cal-week', 'aria-hidden': 'true' }, ...'日月火水木金土'.split('').map((w) => h('span', { text: w }))),
      h('div', { class: 'cal-grid' }, ...cells)));
}

/* ── グラフ ── */
const SVG = 'http://www.w3.org/2000/svg';
function s(tag: string, attrs: Record<string, string | number>, ...kids: Array<Element | string>): SVGElement {
  const el = document.createElementNS(SVG, tag);
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, String(v));
  el.append(...kids);
  return el;
}
/** きりのよい上限（1・2・2.5・5 × 10 の何乗） */
export function niceMax(v: number): number {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  for (const m of [1, 2, 2.5, 5, 10]) if (v <= m * p) return m * p;
  return 10 * p;
}
/** 数字の出し方：1 万より小さければそのまま（3 桁ごとに区切る）。1 万からは「万」 */
export function shortNumber(v: number): string {
  const a = Math.abs(v);
  if (a >= 100_000_000) return `${+(v / 100_000_000).toFixed(1)}億`;
  if (a >= 10_000) return `${+(v / 10_000).toFixed(1)}万`;
  return (Math.round(v * 10) / 10).toLocaleString('ja-JP');
}
function chartBlock(b: BlockOf<'chart'>): HTMLElement {
  const n = b.labels.length;
  const unit = b.unit ?? '';
  // 棒が 1 本だけのグラフは、数字で出す（棒 1 本は、何も比べていない）
  if (n === 1 && b.series.length === 1) {
    return titled(b.title, 'chart-block', h('div', { class: 'stats' }, h('div', { class: 'stat' },
      h('span', { class: 'stat-num', text: `${shortNumber(b.series[0].values[0])}${unit}` }), h('span', { class: 'stat-label', text: b.labels[0] || b.series[0].label }))));
  }
  const W = 320; const H = 168; const L = 34; const R = 10; const T = 10; const B = 22;
  const all = b.series.flatMap((x) => x.values);
  const top = niceMax(Math.max(0, ...all));
  const bottom = Math.min(0, ...all) < 0 ? -niceMax(-Math.min(0, ...all)) : 0;
  const y = (v: number) => T + (H - T - B) * (1 - (v - bottom) / (top - bottom));
  const band = (W - L - R) / n;
  const x = (i: number) => L + band * (i + 0.5);
  const svg = s('svg', { viewBox: `0 0 ${W} ${H}`, class: 'chart-svg', role: 'group', 'aria-label': `${b.title ?? 'グラフ'}（${b.series.map((x) => x.label).filter(Boolean).join('・') || '値'}。くわしい数字は、下の「表で見る」にあります）` });
  // 目盛りの線（うすい実線）と、たての数字
  const ticks = bottom < 0 ? [bottom, 0, top] : [0, top / 2, top];
  for (const t of ticks) {
    svg.append(s('line', { x1: L, x2: W - R, y1: y(t), y2: y(t), class: t === 0 ? 'chart-base' : 'chart-grid' }),
      s('text', { x: L - 6, y: y(t) + 3.5, class: 'chart-tick', 'aria-hidden': 'true', 'text-anchor': 'end' }, shortNumber(t)));
  }
  // よこの名前：重ならない数だけ（はじめ・終わりと、そのあいだ）
  const every = Math.max(1, Math.ceil(n / 6));
  b.labels.forEach((label, i) => {
    if (i % every !== 0 && i !== n - 1) return;
    if (i === n - 1 && (n - 1) % every !== 0 && (n - 1) % every < every / 2) return;
    svg.append(s('text', { x: x(i), y: H - 6, class: 'chart-tick', 'aria-hidden': 'true', 'text-anchor': 'middle' }, label));
  });
  const k = b.series.length;
  if (b.kind === 'bar') {
    // 棒：24px まで・となりとの間は 2px・上の角だけ丸く（0 の線から伸びる）
    const gap = 2;
    const bw = Math.max(2, Math.min(24, (band * 0.72 - gap * (k - 1)) / k));
    const group = bw * k + gap * (k - 1);
    b.series.forEach((ser, si) => ser.values.forEach((v, i) => {
      const x0 = x(i) - group / 2 + si * (bw + gap);
      const y0 = y(Math.max(0, v)); const y1 = y(Math.min(0, v));
      const hh = Math.max(0, y1 - y0);
      if (hh < 0.5) return;
      const r = Math.min(4, bw / 2, hh);
      const d = v >= 0
        ? `M${x0},${y1} V${y0 + r} Q${x0},${y0} ${x0 + r},${y0} H${x0 + bw - r} Q${x0 + bw},${y0} ${x0 + bw},${y0 + r} V${y1} Z`
        : `M${x0},${y0} V${y1 - r} Q${x0},${y1} ${x0 + r},${y1} H${x0 + bw - r} Q${x0 + bw},${y1} ${x0 + bw},${y1 - r} V${y0} Z`;
      svg.append(s('path', { d, class: `chart-fill series-${si + 1}`, 'data-i': i }));
    }));
  } else {
    b.series.forEach((ser, si) => {
      const pts = ser.values.map((v, i) => `${x(i)},${y(v)}`);
      svg.append(s('polyline', { points: pts.join(' '), class: `chart-line series-${si + 1}` }));
      // 終わりの点（まわりに面の色の輪）と、その値（線が 2 本までのとき。多いと重なるので、凡例と表にまかせる）
      const last = ser.values.length - 1;
      svg.append(s('circle', { cx: x(last), cy: y(ser.values[last]), r: 4, class: `chart-dot series-${si + 1}` }));
      if (k <= 2) svg.append(s('text', { x: x(last) - 8, y: y(ser.values[last]) - 8, class: 'chart-value', 'aria-hidden': 'true', 'text-anchor': 'end' }, `${shortNumber(ser.values[last])}${unit}`));
    });
  }
  // 押した所の値：よこの位置ごとに、全部の系列の値を出す（色の線を添える。値が先・名前があと）
  const tip = h('div', { class: 'chart-tip', role: 'status', hidden: true, 'data-testid': 'chart-tip' });
  const cross = s('line', { x1: 0, x2: 0, y1: T, y2: H - B, class: 'chart-cross', visibility: 'hidden' });
  svg.append(cross);
  const show = (i: number) => {
    cross.setAttribute('x1', String(x(i))); cross.setAttribute('x2', String(x(i))); cross.setAttribute('visibility', 'visible');
    svg.querySelectorAll('[data-i]').forEach((el) => el.classList.toggle('lift', el.getAttribute('data-i') === String(i)));
    tip.replaceChildren(h('span', { class: 'tip-label', text: b.labels[i] }),
      ...b.series.map((ser, si) => h('span', { class: 'tip-row' }, h('span', { class: `tip-key series-${si + 1}`, 'aria-hidden': 'true' }),
        h('strong', { text: `${shortNumber(ser.values[i])}${unit}` }), ser.label ? h('span', { class: 'tip-name', text: ser.label }) : null)));
    tip.hidden = false;
  };
  for (let i = 0; i < n; i += 1) {
    const hit = s('rect', { x: L + band * i, y: T, width: band, height: H - T - B, class: 'chart-hit', tabindex: 0, role: 'button', 'aria-label': `${b.labels[i]}：${b.series.map((ser) => `${ser.label ? `${ser.label} ` : ''}${shortNumber(ser.values[i])}${unit}`).join('、')}` });
    hit.addEventListener('pointerenter', () => show(i));
    hit.addEventListener('pointerdown', () => show(i));
    hit.addEventListener('focus', () => show(i));
    svg.append(hit);
  }
  const legend = k >= 2 ? h('div', { class: 'chart-legend' }, ...b.series.map((ser, si) => h('span', { class: 'legend-item' },
    h('span', { class: `${b.kind === 'line' ? 'legend-line' : 'legend-box'} series-${si + 1}`, 'aria-hidden': 'true' }), h('span', { text: ser.label || `系列 ${si + 1}` })))) : null;
  const table = h('details', { class: 'fold chart-table', 'data-testid': 'chart-table' }, h('summary', { text: '表で見る' }),
    h('div', { class: 'table-scroll' }, h('table', {},
      h('thead', {}, h('tr', {}, h('th', { scope: 'col', text: '' }), ...b.series.map((ser, si) => h('th', { scope: 'col', text: ser.label || `系列 ${si + 1}` })))),
      h('tbody', {}, ...b.labels.map((label, i) => h('tr', {}, h('th', { scope: 'row', text: label }), ...b.series.map((ser) => h('td', { text: `${shortNumber(ser.values[i])}${unit}` }))))))));
  return titled(b.title, 'chart-block', h('div', { class: 'card chart', 'data-testid': 'chart' }, legend, svg, tip, table));
}

/* ── そのほかのブロック ── */
function copyBlock(b: BlockOf<'copy'>): HTMLElement {
  const status = h('span', { class: 'hint', role: 'status' });
  const pre = h('pre', { class: 'copy-text', tabindex: '0', 'data-testid': 'copy-text', text: b.text });
  const btn = h('button', { type: 'button', class: 'secondary', 'data-testid': 'copy-button',
    onClick: async () => {
      let ok = false;
      try { await navigator.clipboard.writeText(b.text); ok = true; } catch {
        // 使えない端末：文字を選んだ形にして、コピーを試す
        const r = document.createRange(); r.selectNodeContents(pre);
        const sel = window.getSelection(); sel?.removeAllRanges(); sel?.addRange(r);
        try { ok = document.execCommand('copy'); } catch { ok = false; }
      }
      status.textContent = ok ? 'コピーしました。' : 'コピーできませんでした。文字を長押しして、コピーしてください。';
    } }, 'コピー');
  return titled(b.title, 'copy-block', h('div', { class: 'card copy-box' },
    b.label ? h('span', { class: 'copy-label', text: b.label }) : null, pre, b.help ? h('p', { class: 'hint', text: b.help }) : null,
    h('div', { class: 'copy-actions' }, btn, b.share && canShareText() ? h('button', { type: 'button', class: 'secondary', 'data-testid': 'copy-share',
      onClick: async () => { status.textContent = (await shareText(b.text)) ? '' : '共有できませんでした。コピーして、送りたいアプリに貼ってください。'; } }, '共有') : null, status)));
}

/** 表の中の URL：https だけ、押せる形にする（アプリの中のブラウザで開く） */
function linkRef(v: string): Ref | null {
  try { const u = new URL(v.trim()); return u.protocol === 'https:' && !u.username && !u.password ? { kind: 'url', url: u.toString() } : null; } catch { return null; }
}

/* ── QR コード ──
  読み取りやすさのため、いつも白地に黒（暗い画面でも）。まわりに 4 マスの余白。大きめの画像（PNG）にして、
  共有（端末の共有の画面）と、長押しの保存ができるようにする。マス目は src/qr.ts が作る（この画面を開いたときにだけ読み込む）
*/
function qrCanvas(m: boolean[][], size = 1024): HTMLCanvasElement | null {
  const quiet = 4;
  const cell = Math.max(1, Math.floor(size / (m.length + quiet * 2)));
  const px = cell * (m.length + quiet * 2);
  const c = document.createElement('canvas');
  c.width = px; c.height = px;
  const g = c.getContext('2d');
  if (!g) return null;
  g.fillStyle = '#ffffff'; g.fillRect(0, 0, px, px);
  g.fillStyle = '#000000';
  m.forEach((row, r) => row.forEach((dark, col) => { if (dark) g.fillRect((col + quiet) * cell, (r + quiet) * cell, cell, cell); }));
  return c;
}
/**
 * 押された所の濃淡（ヒートマップ）。点ごとに丸いぼかしを重ね、重なりの濃さを色（青 → 黄 → 赤）に置き換える。
 * 枠は、画面（ビューポート）の縦横。上から 1/3 ごとに目安の線を引く
 */
export function heatPalette(): Uint8ClampedArray {
  const stops: Array<[number, number, number, number]> = [[0, 56, 189, 248], [0.45, 250, 204, 21], [0.75, 249, 115, 22], [1, 220, 38, 38]];
  const out = new Uint8ClampedArray(256 * 3);
  for (let i = 0; i < 256; i++) {
    const t = i / 255;
    const k = Math.max(1, stops.findIndex((s) => s[0] >= t));
    const a = stops[k - 1], b = stops[k];
    const f = b[0] === a[0] ? 0 : (t - a[0]) / (b[0] - a[0]);
    for (let c = 0; c < 3; c++) out[i * 3 + c] = Math.round(a[c + 1] + (b[c + 1] - a[c + 1]) * f);
  }
  return out;
}
function heatBlock(b: BlockOf<'heat'>): HTMLElement {
  const W = 300, H = 400;
  const canvas = h('canvas', { class: 'heat-canvas', width: String(W), height: String(H), role: 'img', 'aria-label': `押された所の濃淡（${b.points.length} 件）`, 'data-testid': 'heat-canvas' }) as HTMLCanvasElement;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (ctx) {
    // 濃さ：点が多いほど 1 点を薄くする（少なくても見え、多くても塗りつぶさない）
    const r = 26;
    const alpha = Math.max(0.05, Math.min(0.5, 4 / Math.sqrt(b.points.length)));
    for (const [x, y] of b.points) {
      const cx = (x / 100) * W, cy = (y / 100) * H;
      const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, r);
      g.addColorStop(0, `rgba(0,0,0,${alpha})`); g.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = g; ctx.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
    try {
      const img = ctx.getImageData(0, 0, W, H);
      const pal = heatPalette();
      for (let i = 0; i < img.data.length; i += 4) {
        const a = img.data[i + 3];
        if (!a) continue;
        img.data[i] = pal[a * 3]; img.data[i + 1] = pal[a * 3 + 1]; img.data[i + 2] = pal[a * 3 + 2];
        img.data[i + 3] = Math.min(235, 70 + a * 1.4);
      }
      ctx.putImageData(img, 0, 0);
    } catch { /* 色に置き換えられない端末では、濃淡（灰色）のまま出す */ }
  }
  return titled(b.title, 'heat-block', h('div', { class: 'heat-box card', 'data-testid': 'heat-box' },
    h('div', { class: 'heat-frame' }, canvas),
    h('div', { class: 'heat-legend', 'aria-hidden': 'true' }, h('span', { text: '低' }), h('i'), h('span', { text: '高' })),
    b.caption ? h('p', { class: 'hint', text: b.caption }) : null));
}
/** 入口のカード：ほかと枠を分けて、別の始め方を案内する。絵は飾り（読めない絵は外す） */
function cardBlock(b: BlockOf<'card'>, host: ScreenHost): HTMLElement {
  const pics = b.images.length ? h('div', { class: `entry-pics n${b.images.length}`, 'aria-hidden': 'true' }, ...b.images.map((src) => h('img', { src, alt: '', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
    onError: (ev: Event) => { const el = ev.currentTarget as HTMLElement, box = el.parentElement; el.remove(); if (box && !box.childElementCount) box.remove(); } }))) : null;
  return h('section', { class: 'entry-card', 'aria-label': b.eyebrow ? `${b.eyebrow}：${b.heading}` : b.heading, 'data-testid': 'entry-card', 'data-id': b.id },
    b.eyebrow ? h('p', { class: 'entry-who', text: b.eyebrow }) : null,
    h('h2', { class: 'entry-title', text: b.heading }), pics,
    b.text ? h('p', { class: 'entry-text', text: b.text }) : null,
    b.points.length ? h('ul', { class: 'entry-points' }, ...b.points.map((t) => h('li', { text: t }))) : null,
    actionButton(b.action, host, { cls: b.action.style === 'primary' ? 'primary brand' : 'entry-go' }),
    b.note ? h('p', { class: 'hint', text: b.note }) : null);
}
function qrBlock(b: BlockOf<'qr'>): HTMLElement {
  const box = h('div', { class: 'card qr-box', 'data-testid': 'qr-box' }, h('p', { class: 'hint', role: 'status', text: 'QR コードを作っています…' }));
  const failed = () => box.replaceChildren(h('p', { class: 'empty-line', text: 'QR コードを作れませんでした。' }));
  void import('./qr').then(({ qrMatrix }) => {
    const m = qrMatrix(b.text);
    const canvas = m ? qrCanvas(m) : null;
    let png: string | null = null;
    try { png = canvas?.toDataURL('image/png') ?? null; } catch { png = null; }
    if (!m || !canvas || !png) return failed();
    const status = h('span', { class: 'hint', role: 'status' });
    const share = h('button', { type: 'button', class: 'secondary', 'data-testid': 'qr-share', hidden: true }, '画像を共有・保存する');
    // 端末の共有の画面（写真に保存・AirDrop・メッセージなど）。使えない端末では、ボタンを出さない
    try {
      canvas.toBlob((blob) => {
        if (!blob) return;
        let file: File;
        try { file = new File([blob], 'qr-code.png', { type: 'image/png' }); } catch { return; }
        if (!navigator.canShare?.({ files: [file] })) return;
        share.hidden = false;
        share.addEventListener('click', async () => {
          try { await navigator.share({ files: [file] }); } catch (e) { if ((e as Error)?.name !== 'AbortError') status.textContent = '共有できませんでした。画像を長押しして、保存してください。'; }
        });
      }, 'image/png');
    } catch { /* 共有を使えない：長押しの保存だけ */ }
    box.replaceChildren(
      h('img', { class: 'qr-image', src: png, alt: `QR コード（${b.text}）`, 'data-testid': 'qr-image', 'data-modules': String(m.length) }),
      ...(b.caption ? [h('p', { class: 'hint', text: b.caption })] : []),
      h('div', { class: 'copy-actions' }, share, status),
      h('p', { class: 'hint', text: '画像を長押しすると、写真に保存できます。' }));
  }).catch(failed);
  return titled(b.title, 'qr-block', box);
}

function blockEl(b: Block, host: ScreenHost, ctx: Ctx, n: number): HTMLElement | null {
  switch (b.type) {
    case 'note': {
      const el = h('div', { class: `note ${b.tone === 'warn' ? 'warn' : b.tone === 'ok' ? 'ok' : 'info'}`, role: 'note', 'data-testid': 'screen-note' },
        b.title ? h('strong', { class: 'note-title', text: b.title }) : null, h('span', { class: 'note-text', text: b.text }),
        b.action ? actionButton(b.action, host) : null);
      return el;
    }
    case 'stats': {
      // 添え書きが「件」「人」「本」のような短い単位なら、数字のすぐ後ろに小さく付ける（「2 件」）。それより長い文は、下に添える
      const unitOf = (it: { hint: string | null }) => (it.hint && /^[^\s\d.,%+-]{1,2}$/.test(it.hint) ? it.hint : null);
      const box = h('div', { class: `stats${b.items.length > 3 ? ' wrap' : ''}`, 'data-testid': 'screen-stats' }, ...b.items.map((it) => {
        const unit = unitOf(it);
        const open = it.open;
        return h(open ? 'button' : 'div', { class: 'stat', ...(open ? { type: 'button', 'data-testid': 'stat-open', onClick: () => host.open(open) } : {}) },
          h('span', { class: 'stat-num' }, it.value, unit ? h('span', { class: 'stat-unit', text: unit }) : null),
          h('span', { class: 'stat-label', text: it.label }), it.hint && !unit ? h('span', { class: 'stat-hint', text: it.hint }) : null);
      }));
      fitStats(box);
      return titled(b.title, 'stats-block', box);
    }
    case 'kv':
      return h('section', { class: 'card', 'data-testid': 'screen-kv' }, b.title ? h('h2', { class: 'card-title', text: b.title }) : null,
        h('dl', { class: 'kv flat' }, ...b.rows.flatMap((r) => {
          const digits = r.kind === 'tel' ? r.value.replace(/[^\d+]/g, '') : '';
          const mail = r.kind === 'email' && /^[^\s@<>"']+@[^\s@<>"']+\.[^\s@<>"']+$/.test(r.value.trim()) ? r.value.trim() : '';
          const link = r.kind === 'url' ? linkRef(r.value) : null;
          const value = r.kind === 'badge' ? h('span', { class: 'pill-soft', text: r.value })
            : r.kind === 'tel' && /^\+?\d{9,15}$/.test(digits) ? h('a', { class: 'tel-link', href: `tel:${digits}`, text: r.value })
            : mail ? h('a', { class: 'tel-link', href: `mailto:${mail}`, text: r.value })
            : link ? h('button', { type: 'button', class: 'link kv-link', 'data-testid': 'kv-link', onClick: () => host.open(link) }, r.value.replace(/^https?:\/\//, '').replace(/\/$/, ''))
              : r.kind === 'datetime' ? document.createTextNode(md(r.value) || r.value) : document.createTextNode(r.value);
          return [h('dt', { text: r.label }), h('dd', {}, value)];
        })));
    case 'form':
      return formBlock(b, host, ctx, n);
    case 'list':
      return listBlock(b, host);
    case 'text':
      return titled(b.title, 'text-block-wrap', h('p', { class: 'text-block plain', text: b.text }));
    case 'html':
      return h('section', { class: 'card' }, b.title ? h('h2', { class: 'card-title', text: b.title }) : null, renderArticleBody(b.html));
    case 'talk': {
      const box = h('div', { class: 'talk', 'data-testid': 'talk' });
      let last = '';
      for (const m of b.messages) {
        const side = m.who === 'them' ? 'them' : 'us';
        const who = m.who === 'them' ? 'お客さま' : m.who === 'ai' ? 'AI' : m.by ? `担当者（${m.by}）` : '担当者';
        if (who !== last) box.append(h('span', { class: `talk-who ${side}`, text: m.at ? `${who}・${md(m.at)}` : who }));
        last = who;
        box.append(h('p', { class: `talk-line ${side}`, text: m.text }));
        if (m.image) box.append(h('img', { class: `talk-image ${side}`, src: m.image, alt: '送られた画像', loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer', onError: (ev: Event) => (ev.currentTarget as HTMLElement).remove() }));
      }
      return h('section', { class: 'card' }, b.title ? h('h2', { class: 'card-title', text: b.title }) : null, box);
    }
    case 'copy':
      return copyBlock(b);
    case 'audio':
      return titled(b.title, 'audio-block', h('ul', { class: 'list audio-list', 'data-testid': 'audio-list' }, ...b.items.map((a) => h('li', {}, h('span', { class: 'name', text: a.label }), audioButton(a.url, a.label)))));
    case 'chart':
      return chartBlock(b);
    case 'steps':
      return titled(b.title, 'steps-block', h(b.marks === 'check' ? 'ul' : 'ol', { class: `todo-steps${b.marks === 'check' ? ' checks' : ''}`, 'data-testid': 'screen-steps' }, ...b.items.map((it, i) => h('li', { class: `todo-step${it.done ? ' done' : ''}` },
        h('span', { class: 'todo-mark', 'aria-hidden': 'true', text: it.done ? '✓' : b.marks === 'check' ? '!' : String(i + 1) }),
        // 文と押すもの：横に並べると文が細くなるときは、押すものを文の下へ送る
        h('div', { class: 'todo-body' },
          h('span', { class: 'todo-main' }, h('span', { class: 'todo-title' }, it.title, h('span', { class: 'visually-hidden', text: it.done ? '（済み）' : '（まだ）' })), it.text ? h('span', { class: 'todo-text', text: it.text }) : null),
          it.action ? actionButton(it.action, host, { cls: it.action.style === 'primary' ? 'primary small' : 'secondary small' }) : null)))));
    case 'calendar':
      return calendarBlock(b, host);
    case 'buttons':
      return titled(b.title, 'buttons-block', h('div', { class: 'screen-actions', 'data-testid': 'screen-buttons' }, ...actionRows(b.items, host)));
    case 'tabs': {
      const current = host.params[b.key] ?? b.value;
      return h('div', { class: `segmented screen-tabs${b.options.length === 2 ? ' two' : b.options.length === 4 ? ' four' : ''}`, role: 'group', 'aria-label': b.label ?? '切り替え', 'data-testid': 'screen-tabs' },
        ...b.options.map((o) => h('button', { type: 'button', class: 'seg', 'aria-pressed': o.value === current ? 'true' : 'false', 'data-testid': `tab-${o.value}`,
          onClick: (ev: Event) => {
            if (o.value === current) return;
            const el = ev.currentTarget as HTMLElement;
            void switchTo(host, { [b.key]: o.value }).then((ok) => {
              if (ok) el.parentElement?.querySelectorAll('.seg').forEach((x) => x.setAttribute('aria-pressed', x === el ? 'true' : 'false'));
            });
          } }, o.label)));
    }
    case 'card':
      return cardBlock(b, host);
    case 'qr':
      return qrBlock(b);
    case 'heat':
      return heatBlock(b);
    case 'image':
      // 読めない画像は、枠ごと出さない
      return titled(b.title, 'image-block', h('img', { class: 'screen-image', src: b.url, alt: b.alt, loading: 'lazy', decoding: 'async', referrerpolicy: 'no-referrer',
        onError: (ev: Event) => (ev.currentTarget as HTMLElement).closest('.image-block')?.remove() }));
    default:
      return null;
  }
}

/** 画面の本文を組み立てる。message：いちばん上に出す知らせ（保存しました、など）。keep：出し直す前の、保存していない入力 */
export function renderScreen(sc: Screen, host: ScreenHost, message: string | null = null, keep?: Drafts): Node[] {
  const ctx: Ctx = { forms: [], live: [], drafts: keep && keep.screen === sc.screen ? keep.forms : null };
  shown.set(host, { screen: sc.screen, forms: ctx.live });
  host.dirty(false);
  const out: Node[] = [h('p', { class: 'note info', role: 'status', 'data-testid': 'screen-notice', hidden: !message || undefined, text: message ?? '' })];
  if (sc.sub) out.push(h('p', { class: 'lead', 'data-testid': 'screen-sub', text: sc.sub }));
  if (sc.sample) out.push(h('p', { class: 'sample-line', 'data-testid': 'sample-line' }, h('span', { class: 'tag', 'data-testid': 'sample-tag', text: '見本' }), '見本を表示しています（実在しない名前・番号です）。'));
  // 消す・外すなど取り消せない操作（danger）は、画面のいちばん下に分けて置く（上の押しやすい所に置かない）
  const main = sc.actions.filter((a) => a.style !== 'danger');
  const danger = sc.actions.filter((a) => a.style === 'danger');
  if (main.length) out.push(h('div', { class: 'screen-actions', 'data-testid': 'screen-actions' }, ...actionRows(main, host)));
  // メニューの一覧（HP のサイトのホーム）が長いとき：メニューの上に「さがす」を付ける
  const menuRows = sc.blocks.filter(isMenuList).reduce((n, b) => n + b.items.length, 0);
  const menu = menuRows > SEARCH_FROM ? listSearch() : null;
  sc.blocks.forEach((b, i) => {
    const el = blockEl(b, host, ctx, i);
    if (!el) return;
    if (menu && isMenuList(b)) { if (!menu.box.childElementCount) out.push(...menu.nodes); menu.add(b, el); } else out.push(el);
  });
  if (!sc.blocks.length) out.push(h('p', { class: 'empty-line', text: 'この画面には、まだ何もありません。' }));
  if (danger.length) out.push(h('div', { class: 'danger-zone screen-actions', 'data-testid': 'screen-actions-danger' }, ...actionRows(danger, host)));
  if (ctx.forms.some((f) => f())) host.dirty(true);     // 持ち越した入力がある
  return out;
}

/* ── メニュー（サービスごとの画面の一覧） ── */
/**
 * 数の欄：金額のような長い数字も、それぞれの枠に 1 行で収まる大きさにする（同じまとまりは同じ大きさ・26px から 13px まで）。
 * 画面に出たあと（次の描画の前）に、実際の字の幅と枠の幅を測って決める
 */
function fitStats(box: HTMLElement, tries = 3): void {
  if (typeof requestAnimationFrame !== 'function') return;
  requestAnimationFrame(() => {
    if (!box.isConnected) { if (tries > 0) fitStats(box, tries - 1); return; }
    const ctx = document.createElement('canvas').getContext('2d');
    if (!ctx) return;
    const k = Number(getComputedStyle(box).getPropertyValue('--text-k')) || 1;   // 文字の大きさの設定（src/text-size.ts）。あとで掛かる分を、先に引いておく
    let size = 26;
    for (const n of box.querySelectorAll<HTMLElement>('.stat-num')) {
      const room = n.clientWidth;
      const text = [...n.childNodes].filter((c) => c.nodeType === Node.TEXT_NODE).map((c) => c.textContent ?? '').join('');
      if (!room || !text) continue;
      const cs = getComputedStyle(n);
      ctx.font = `${cs.fontWeight} 26px ${cs.fontFamily}`;
      const w = ctx.measureText(text).width;
      const unit = n.querySelector<HTMLElement>('.stat-unit');
      const uw = unit ? unit.getBoundingClientRect().width + 3 : 0;
      if (w > 0) size = Math.min(size, Math.floor((26 * (room - uw - 1)) / w / k));
    }
    size = Math.max(13 / k, size);   // 掛けたあとで 13px を下回らない所まで
    if (size < 26) box.style.setProperty('--stat-size', `${size}px`);
    else box.style.removeProperty('--stat-size');
  });
}

/** 「さがす」の欄と、見つからないときの文。find：入れるたびに呼ぶ（1 つでも当たったら true を返す） */
function searchField(example: string, find: (query: string) => boolean): { input: HTMLInputElement; none: HTMLElement } {
  const none = h('p', { class: 'empty-line', role: 'status', hidden: true, 'data-testid': 'menu-none', text: '見つかりませんでした。ほかの言葉でお試しください。' });
  const input = h('input', { type: 'search', class: 'input menu-search', placeholder: `さがす（例：${example}）`, 'aria-label': 'メニューをさがす', enterkeyhint: 'search', autocapitalize: 'off', autocorrect: 'off', spellcheck: 'false', maxlength: '40', 'data-testid': 'menu-search' });
  input.addEventListener('input', () => { none.hidden = find(input.value); });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') input.blur(); });
  return { input, none };
}
/** メニュー。項目が多いとき（12 より多い）は、上に「さがす」欄を出す（src/menu-search.ts） */
export function searchableMenu(groups: Menu['services'][number]['groups'], open: (item: MenuItem) => void, extra: MenuItem[] = []): Node[] {
  if (groups.reduce((n, g) => n + g.items.length, 0) <= SEARCH_FROM && !extra.length) return renderMenu(groups, open);
  const box = h('div', { class: 'menu-found', 'data-testid': 'menu-list' }, ...renderMenu(groups, open));
  const { input, none } = searchField('営業時間・LINE', (q) => { const found = findMenu(groups, q, extra); box.replaceChildren(...renderMenu(found, open)); return found.length > 0; });
  return [input, box, none];
}
/**
 * HP のサイトのホームのメニュー：画面の途中にある一覧を、その場でしぼる（行は作り直さず、当たらない行とまとまりを隠す）。
 * 欄は画面の途中にあるので、さわったら画面の上へ寄せる（結果が、キーボードの下に隠れない）。さがしている間は、一覧の高さを保つ（寄せた位置が動かない）
 */
function listSearch(): { nodes: Node[]; box: HTMLElement; add(b: BlockOf<'list'>, el: HTMLElement): void } {
  const lists: Array<{ b: BlockOf<'list'>; el: HTMLElement }> = [];
  const box = h('div', { class: 'menu-found', 'data-testid': 'menu-lists' });
  const { input, none } = searchField('削除・営業時間・写真', (q) => {
    if (!box.style.minHeight) box.style.minHeight = `${Math.round(box.getBoundingClientRect().height)}px`;
    let any = false;
    for (const { b, el } of lists) {
      const on = findRows(b, q);
      el.querySelectorAll<HTMLElement>('[data-testid="screen-list"] > li').forEach((li, i) => { li.hidden = !on[i]; });
      el.hidden = !on.some(Boolean);
      if (!el.hidden) any = true;
    }
    if (!q.trim()) box.style.minHeight = '';
    return any;
  });
  input.addEventListener('focus', () => window.setTimeout(() => {   // キーボードが出てから
    if (document.activeElement === input) window.scrollBy({ top: input.getBoundingClientRect().top - headerBottom() - 12, behavior: 'smooth' });
  }, 380));
  return { nodes: [input, none, box], box, add: (b, el) => { lists.push({ b, el }); box.append(el); } };
}
export function renderMenu(groups: Menu['services'][number]['groups'], open: (item: MenuItem) => void): Node[] {
  return groups.map((g) => h('section', { class: 'section menu-group', 'data-testid': 'menu-group' },
    g.title ? h('h2', { class: 'section-title', text: g.title }) : null,
    h('ul', { class: 'list' }, ...g.items.map((it) => h('li', {}, h('button', { type: 'button', class: `row menu-row${it.locked ? ' locked' : ''}`, 'data-testid': 'menu-item', 'data-screen': it.screen, onClick: () => open(it) },
      h('span', { class: 'row-main' }, h('span', { class: 'name', text: it.title }), it.sub ? h('span', { class: 'meta', text: it.sub }) : null),
      it.locked ? h('span', { class: 'pill-quiet', text: 'プラン' }) : it.badge ? h('span', { class: 'pill-solid', text: String(it.badge) }) : null,
      icon('chevron', 18)))))));
}
