import { api, ApiError } from './api';
import { LaruStore, storeKind, isAppleTx, type AppleTx, type GooglePurchase, type StoreProduct, type StoreTx } from './billing-native';
import { EXTRAS, NUMBER_FEE, OPTIONS, PLANS, googleReason, itemByStoreId, jpDate, renewalText, sameSlot, type ItemDef, type Renewal, type ServiceKey } from './billing-catalog';

/*
  アプリ内課金の流れ（2026-12-16）。決まり：
  1. 買う前に、HP のサーバー（/api/laru/store/intent）が「会社の管理者か・二重の契約にならないか」を確かめ、会社×人の札を返す
  2. 札を付けてストアで買う（Apple は appAccountToken・Google は obfuscatedAccountId）
  3. 買えた取引を HP のサーバーへ渡す（/api/laru/store/apple・/google）。サーバーが受け取れた（2xx）ときだけ、取引を終える（finish）
     受け取れなかった取引は終えずに残し、次に開いたとき・購入の復元のときに送り直す（お金を払ったのに反映されない、を残さない）
  4. プランの変更は、最初に買ったストアのアカウント（Apple ID・Google アカウント）でだけ行う（別のアカウントで買うと二重の請求になるため）
*/
export type StoreMap = Map<string, StoreProduct>;
/** started：プランが、いまから使えるようになった（承認待ち・次の更新から・前の購入の反映ではない） */
/** changed：画面を開いたあとに、お支払いの内容が変わっていた（読み直してから、もう一度選んでもらう） */
export type BuyOutcome = { ok: true; message: string; started?: boolean } | { ok: false; message: string; cancelled?: boolean; changed?: boolean };

const storeIdOf = (d: ItemDef): string => (storeKind() === 'apple' ? d.apple : d.google);

let productsCache: { at: number; map: StoreMap } | null = null;
/** ストアの商品（値段の表示用）。審査が通っていない・売っていない商品は入らない */
export async function storeProducts(force = false): Promise<StoreMap> {
  if (!storeKind()) return new Map();
  if (!force && productsCache && Date.now() - productsCache.at < 10 * 60_000) return productsCache.map;
  const [subs, extras] = await Promise.all([
    LaruStore.products({ ids: [...PLANS, ...OPTIONS].map(storeIdOf), kind: 'subs' }),
    LaruStore.products({ ids: [...EXTRAS, NUMBER_FEE].map(storeIdOf), kind: 'inapp' }),
  ]);
  const map: StoreMap = new Map([...subs.products, ...extras.products].map((p) => [p.id, p]));
  productsCache = { at: Date.now(), map };
  return map;
}

/** この端末のストアのアカウントで、いま使える定期購入（商品の ID → 取引） */
export async function ownedOnDevice(): Promise<Map<string, StoreTx>> {
  if (!storeKind()) return new Map();
  const { transactions } = await LaruStore.entitlements();
  const out = new Map<string, StoreTx>();
  for (const t of transactions) {
    if (isAppleTx(t)) { if (!t.revoked) out.set(t.productId, t); }
    else if (t.kind !== 'inapp' && t.state === 'purchased') out.set(t.productId, t);
  }
  return out;
}

function serverMessage(e: unknown, fallback: string): string {
  if (e instanceof ApiError) {
    if (e.status === 0) return e.message;
    if (e.status === 409) return 'この購入は、別の会社のものです。購入した会社に切り替えてから「購入を復元」を押してください。';
    const m = e.body?.message ?? e.body?.error;
    if (typeof m === 'string' && /[ぁ-んァ-ン一-龥]/.test(m)) return m;
  }
  return fallback;
}

/** sent：larubot・会社の契約まで届いたか（false は、受け取っただけ。サーバーがあとで送り直す） */
type Delivered = { done: true; kind: string; sent: boolean; test: boolean } | { done: false; message: string; other?: boolean };
/** TestFlight などの試しの購入で、この会社には写さないもの（料金はかからない）。「反映まで少しかかる」と言うと、ずっと待たせてしまう */
const isTestOnly = (r: Record<string, unknown>): boolean => r.error === 'sandbox_not_allowed';
const TEST_ONLY = '試しの購入なので、この会社には反映されません（料金はかかりません）。';
/** この Apple ID・Google アカウントの定期購入が、別の会社のものだったとき（1 つのアカウントで持てるのは、サービスごとに 1 つ） */
export const otherCompanyMessage = (product: string): string => (storeKind() === 'google'
  ? `この Google アカウントでは、別の会社で ${product} をご契約中です。1 つの Google アカウントで契約できるのは、サービスごとに 1 社です。この会社では、別の Google アカウントでお申し込みください。`
  : `この Apple ID では、別の会社で ${product} をご契約中です。1 つの Apple ID で契約できるのは、サービスごとに 1 社です。この会社では、別の Apple ID でお申し込みください。`);

/** ストアがうまくいかなかったわけ（Android は応答の番号から・iPhone はプラグインの文） */
const storeWhy = (e: unknown): string => googleReason((e as { code?: unknown } | null)?.code) ?? (e instanceof Error ? e.message : '');

/** 購入を HP のサーバーへ渡す。つながらない・混んでいるときは、少し待ってもう 1 回だけ試す（お支払いが済んだ直後なので、1 回では諦めない） */
async function hand(path: string, body: Record<string, unknown>): Promise<Record<string, unknown>> {
  const send = () => api(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  try { return await send(); } catch (e) {
    if (!(e instanceof ApiError) || !(e.status === 0 || e.status === 429 || e.status >= 500)) throw e;
    await new Promise((r) => setTimeout(r, 1500));
    return send();
  }
}

/** 取引を HP のサーバーへ渡す。受け取れたら finish する */
export async function deliver(t: StoreTx): Promise<Delivered> {
  try {
    if (isAppleTx(t)) {
      // 更新の情報（自動更新が入っているか）も、あれば一緒に渡す
      const r = await hand('/api/laru/store/apple', { transaction: t.jws, ...(t.renewalJws ? { renewal: t.renewalJws } : {}) });
      await LaruStore.finish({ transactionId: t.transactionId }).catch(() => undefined);
      return { done: true, kind: String(r.kind ?? ''), sent: r.sent !== false, test: isTestOnly(r) };
    }
    if (t.state !== 'purchased') return { done: false, message: 'お支払いの承認を待っています。承認されると、自動で反映されます。' };
    const r = await hand('/api/laru/store/google', { product_id: t.productId, purchase_token: t.purchaseToken });
    return { done: true, kind: String(r.kind ?? ''), sent: r.sent !== false, test: isTestOnly(r) };
  } catch (e) {
    return { done: false, other: e instanceof ApiError && e.status === 409, message: serverMessage(e, '購入は完了しています。反映に時間がかかっています。少し待ってから「購入を復元」を押してください。') };
  }
}

/** 定期購入のこれから（この端末のストアの答え） */
export function renewalOf(t: StoreTx | null | undefined): Renewal | null {
  if (!t) return null;
  if (!isAppleTx(t)) return { end: null, on: t.autoRenewing, next: null };   // Google Play の期間の終わりは、サーバーが読む
  const next = t.renewsTo && t.renewsTo !== t.productId ? itemByStoreId(t.renewsTo) : null;
  return { end: t.expiresDate ? new Date(t.expiresDate).toISOString() : null, on: t.willAutoRenew ?? null, next };
}
/** この端末のストアのアカウントで続いている定期購入（自動更新を止めたものは入れない）の名前。アカウントの削除の前に、先に解約してもらうために使う */
export async function runningOnDevice(): Promise<string[]> {
  return [...await ownedOnDevice()].filter(([, t]) => renewalOf(t)?.on !== false)
    .map(([id]) => { const d = itemByStoreId(id); return d ? `${serviceProduct(d.service)}「${d.name}」` : id; });
}
const doneMessage = (d: ItemDef) => d === NUMBER_FEE
  ? '番号の用意代のお支払いを受け付けました。番号の用意を始めます（ふつうは数分）。用意ができたら、メールと通知でお知らせします。'
  : d.kind === 'extra'
  ? `${d.name}を追加しました。`
  : d.kind === 'option'
    ? `LARU CALL のオプション「${d.name}」のご契約を受け付けました。反映まで少しかかることがあります。`
    : `${serviceProduct(d.service)}「${d.name}」のご契約を受け付けました。反映まで少しかかることがあります。`;
const serviceProduct = (s: ServiceKey) => ({ hp: 'LARU HP', bot: 'LARUbot', seo: 'LARU SEO', call: 'LARU CALL' })[s];

/** 同じサービスの、この端末のアカウントで使っている定期購入（プランの変更のときに使う） */
/** いまこの端末のストアのアカウントで持っている、同時に 1 つしか持てない相手（同じサービスのプラン・同じまとまりの発信のオプション） */
async function sameServiceOnDevice(d: ItemDef): Promise<StoreTx | null> {
  if (d.kind === 'extra') return null;
  const owned = await ownedOnDevice();
  for (const [id, tx] of owned) {
    const other = itemByStoreId(id);
    if (other && id !== storeIdOf(d) && sameSlot(d, other)) return tx;
  }
  return null;
}

/** feeShown：番号の用意代がかかることを、画面に出している（出していないアプリには、サーバーが LARU CALL を売らない） */
export async function buy(d: ItemDef, o: { feeShown?: boolean } = {}): Promise<BuyOutcome> {
  const store = storeKind();
  if (!store) return { ok: false, message: 'アプリ内課金は、iPhone・Android のアプリで使えます。' };
  const productId = storeIdOf(d);
  let intent: Record<string, unknown>;
  try {
    intent = await api('/api/laru/store/intent', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ store, product_id: productId, ...(o.feeShown ? { number_fee_shown: true } : {}) }) });
  } catch (e) {
    return { ok: false, message: serverMessage(e, 'いまは購入の確かめができません。時間をおいてお試しください。') };
  }
  // 番号の用意代がかかるのに、この画面には出ていなかった（開いたあとに変わった・契約を読めていなかった）：読み直してから、選び直してもらう
  if (intent.reason === 'update_app') return { ok: false, changed: true, message: 'お支払いの内容が変わりました。内容を確かめてから、もう一度お選びください。' };
  if (intent.allowed !== true) return { ok: false, message: String(intent.message || 'いまは購入できません。') };
  const token = String(intent.account_token || '');
  // プランの変更：最初に買ったストアのアカウントでだけ（Apple はグループの中で自動で切り替わる。Google は前の購入を置き換える）
  let oldPurchaseToken: string | undefined;
  const cur = await sameServiceOnDevice(d).catch(() => null);
  if (intent.reason !== 'change_in_store' && cur) {
    // この会社にはストアのご契約が無いのに、このアカウントには同じ枠の定期購入がある：別の会社のものか、まだ反映されていない購入。
    // このまま買うと、その会社のプランが替わってしまうので、買わない（この会社のものなら、いま反映する）
    const got = await deliver(cur);
    if (got.done) return { ok: true, message: got.test ? TEST_ONLY : 'この端末にあった購入を、この会社に反映しました。プランを替えるときは、もう一度お選びください。' };
    return { ok: false, message: got.other ? otherCompanyMessage(serviceProduct(d.service)) : got.message };
  }
  if (intent.reason === 'change_in_store') {
    if (!cur) {
      const what = d.kind === 'option' ? 'オプション' : 'プラン';
      return { ok: false, message: store === 'apple'
        ? `${what}の変更は、いまの${what}を購入した Apple ID で行ってください。`
        : `${what}の変更は、いまの${what}を購入した Google アカウントで行ってください。` };
    }
    // 札が違う：この会社の購入ではないかもしれない（同じ Apple ID で、別の会社の契約を持っている）。サーバーに確かめてから
    if (cur.accountToken && cur.accountToken !== token) {
      const got = await deliver(cur);
      if (!got.done) return { ok: false, message: got.other ? otherCompanyMessage(serviceProduct(d.service)) : got.message };
    }
    if (!isAppleTx(cur)) oldPurchaseToken = cur.purchaseToken;
  }
  let r: Awaited<ReturnType<typeof LaruStore.purchase>>;
  try {
    r = await LaruStore.purchase({ productId, accountToken: token, oldPurchaseToken });
  } catch (e) {
    const why = storeWhy(e);
    return { ok: false, message: why.startsWith('購入') ? why : `購入できませんでした。${why}` };
  }
  if (r.status === 'cancelled') return { ok: false, cancelled: true, message: '' };
  if (r.status === 'pending') return { ok: true, message: 'お支払いの承認を待っています。承認されると、自動で反映されます。' };
  if (r.status === 'owned') return { ok: false, message: 'このアカウントで、すでに購入済みです。「購入を復元」を押してください。' };
  if (r.status !== 'purchased') return { ok: false, message: '購入の結果を確かめられませんでした。「購入を復元」を押してください。' };
  const txs: StoreTx[] = store === 'apple' ? [r as AppleTx] : (r.purchases ?? []);
  let firstError = '', testOnly = false;
  for (const t of txs) {
    const got = await deliver(t);
    if (!got.done && !firstError) firstError = got.message;
    if (got.done && got.test) testOnly = true;
  }
  if (firstError) return { ok: false, message: firstError };
  if (testOnly) return { ok: true, message: TEST_ONLY };
  // 安いプランへの変更は、次の更新日から（App Store は、それまで今のプランのまま）
  const later = store === 'apple' && d.kind !== 'extra' ? await waitingChange(d, r as AppleTx) : null;
  return { ok: true, message: later ?? doneMessage(d), started: !later };
}
/** 買った商品が「次の更新から」になったとき（App Store の、下のプランへの変更）の知らせ。すぐ替わったときは null */
async function waitingChange(d: ItemDef, got: AppleTx): Promise<string | null> {
  if (got.productId === d.apple) return null;
  const now = (await ownedOnDevice().catch(() => new Map<string, StoreTx>())).get(got.productId);
  const tx = now && isAppleTx(now) ? now : got;
  const until = jpDate(tx.expiresDate ? new Date(tx.expiresDate).toISOString() : null);
  return `${until ? `${until}の` : '次の'}更新から「${d.name}」に変わります。それまでは「${itemByStoreId(got.productId)?.name ?? '今のプラン'}」のまま使えます。`;
}

/** まだ HP のサーバーへ渡せていない取引を送り直す（起動・ログイン・会社の切り替えのあと）。送れた数を返す */
let pendingRun: Promise<number> | null = null;
export function deliverPending(): Promise<number> {
  if (!storeKind()) return Promise.resolve(0);
  pendingRun ??= (async () => {
    try {
      const { transactions } = await LaruStore.unfinished();
      let n = 0;
      for (const t of transactions) {
        if (!isAppleTx(t) && t.state !== 'purchased') continue;
        if ((await deliver(t)).done) n++;
      }
      return n;
    } catch { return 0; } finally { pendingRun = null; }
  })();
  return pendingRun;
}

/** 購入の復元：ストアと同期してから、使える定期購入とまだ渡せていない取引を、いま開いている会社へ渡し直す */
export async function restore(): Promise<{ message: string; ok: boolean }> {
  if (!storeKind()) return { ok: false, message: 'アプリ内課金は、iPhone・Android のアプリで使えます。' };
  let list: StoreTx[];
  try {
    const r = await LaruStore.sync();
    if (!r.synced && storeKind() === 'apple') return { ok: false, message: '' };
    list = r.transactions;
    const extra = (await LaruStore.unfinished()).transactions;
    for (const t of extra) if (!list.some((x) => sameTx(x, t))) list.push(t);
  } catch (e) {
    return { ok: false, message: `ストアと同期できませんでした。${storeWhy(e)}` };
  }
  const usable = list.filter((t) => (isAppleTx(t) ? !t.revoked : t.state === 'purchased'));
  if (usable.length === 0) return { ok: true, message: 'このアカウントで復元できる購入はありませんでした。' };
  let done = 0, testOnly = false;
  let firstError = '';
  for (const t of usable) {
    const got = await deliver(t);
    if (got.done && got.test) testOnly = true;
    else if (got.done) done++;
    else if (!firstError) firstError = got.message;
  }
  if (testOnly && !done && !firstError) return { ok: true, message: TEST_ONLY };
  return firstError
    ? { ok: false, message: done ? `${done} 件を復元しました。${firstError}` : firstError }
    : { ok: true, message: `${done} 件の購入を復元しました。` };
}

const sameTx = (a: StoreTx, b: StoreTx) => (isAppleTx(a) && isAppleTx(b) ? a.transactionId === b.transactionId
  : !isAppleTx(a) && !isAppleTx(b) ? a.purchaseToken === b.purchaseToken : false);

/**
 * サブスクリプションの管理（App Store・Google Play の画面）を開く。閉じたあと、自動更新を止めた・戻した・プランを替えたことがあれば、
 * HP のサーバーへも渡して（ストアの通知を待たない）、知らせる文を返す。何も変わっていなければ空。
 * Google Play は別のアプリで開くので、閉じたことは分からない（戻ったときの読み直しと、ストアの通知に任せる）
 */
export async function manageSubscriptions(productId?: string): Promise<string> {
  if (!storeKind()) return '';
  const before = await ownedOnDevice().catch(() => new Map<string, StoreTx>());
  await LaruStore.manage(productId ? { productId } : {});
  if (storeKind() !== 'apple') return '';
  const byOriginal = (m: Map<string, StoreTx>) => new Map([...m.values()].filter(isAppleTx).map((t) => [t.originalTransactionId, t]));
  const old = byOriginal(before);
  // 閉じた直後は、StoreKit の答えがまだ前のままのことがある。変わっていなければ、少しずつ間をあけて 3 回まで見る
  for (const wait of [400, 1500, 3000]) {
    await new Promise((r) => setTimeout(r, wait));
    const now = byOriginal(await ownedOnDevice().catch(() => new Map<string, StoreTx>()));
    if (now.size === 0) continue;
    const changed = [...now.values()].filter((t) => { const o = old.get(t.originalTransactionId); return !o || o.productId !== t.productId || o.willAutoRenew !== t.willAutoRenew || o.renewsTo !== t.renewsTo; });
    if (!changed.length) continue;
    for (const t of changed) await deliver(t);
    return changed.map((t) => {
      const item = itemByStoreId(t.productId);
      const text = renewalText(renewalOf(t));
      return item && text ? `${serviceProduct(item.service)}「${item.name}」：${text}。` : '';
    }).filter(Boolean).join('');
  }
  return '';
}

/**
 * ストアからの出来事（1 回だけ付ける）：
 * ・更新・ほかの端末での購入・保留が通った取引・自動更新の変化（止めた・戻した・次の商品が替わった）→ HP のサーバーへ渡す
 * ・App Store の画面からの購入の意思（PurchaseIntent）→ onIntent でプランの画面を開く（アプリの中で会社を確かめてから買う）
 */
let listening = false;
export function listenStore(o: { onIntent: (item: ItemDef | null) => void; onDelivered: () => void }): void {
  if (listening || !storeKind()) return;
  listening = true;
  const handle = async (t: StoreTx) => { if ((await deliver(t)).done) o.onDelivered(); };
  void LaruStore.addListener('transaction', (t) => { void handle(t); });
  void LaruStore.addListener('renewal', (t) => { void handle(t); });
  void LaruStore.addListener('purchase', (p: GooglePurchase) => { void handle(p); });
  void LaruStore.addListener('purchaseIntent', ({ productId }) => o.onIntent(itemByStoreId(productId)));
}
