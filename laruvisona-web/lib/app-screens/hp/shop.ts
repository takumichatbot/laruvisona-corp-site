/*
  HP：ショップ・注文管理・ポイントカード（Web の /laruHP/shop・/laruHP/orders・/laruHP/loyalty と同じ仕事）。2026-12-17
  ・ショップ：お客様向けのショップの URL・売上の入金先（Stripe）・配送先住所を集める・商品の一覧（販売中／停止中）・追加・編集・削除
  ・注文管理：一覧（状態・金額）→ 1 件（商品・購入者・配送先）・状態の変更（発送済・完了）・全額返金（管理者だけ）
  ・ポイントカード：カード設定・カードの発行（QR コードは発行のときに 1 度だけ出る。なくした方には出し直す）・スタンプ・1 つ取り消す・特典を渡して 0 から・直す・消す（lib/loyalty-cards.ts。2026-12-27）
  読み書きは、今ある API（/api/products・/api/orders・/api/orders/refund・/api/loyalty・/api/sites/[id]）をそのまま使う。言葉は Web の画面と同じ。
  売上の入金先は、LARU アカウントでは会社の決済の口座（/api/laru/payments）、今の形ではその人の口座（/api/sites/[id]/shop/payments）。
*/
import { siteLink } from '@/lib/public-site-url';
import { PAYOUT_ADMIN_ONLY, PAYOUT_CONNECT, PAYOUT_RESUME, PAYOUT_SHOP_CLOSED, PAYOUT_TITLE, payoutText } from '@/lib/payout-words';
import { canWrite, failFrom, isAdmin, need, type Env, type Module, type OpEnv } from '../registry';
import type { ApiResult } from '../internal-api';
import {
  AppFail, count, doPath, fieldError, invalid, isUuid, notFound, oneLine, shortTime, toScreen, vBool, vItems, vNum, vText, yen,
  type Action, type Badge, type Block, type Field, type Row, type Screen,
} from '../wire';
import { loadSite, siteIdOf, siteSummary, type SiteRow } from './common';
import { placeNote } from './place';
import { productPhoto } from './photo-source';

/* ── 商品 ── */
type Variant = { id: string; name: string; priceDelta: number; stock: number | null };
type Product = {
  id: string; name: string; description: string; price: number; images: string[]; stock: number | null; active: boolean;
  category: string; createdAt: string; variantLabel?: string; variants?: Variant[];
};
/** lib/product-contract.ts の PRODUCT_CATEGORIES と同じ並び */
export const CATEGORIES = ['その他', 'サービス', '商品', 'デジタルコンテンツ', 'コース・講座', 'チケット'];
const PRODUCT_ID = /^[a-zA-Z0-9_-]{1,80}$/;

async function productsOf(e: Env, site: string): Promise<{ products: Product[]; collectShipping: boolean }> {
  const r = await e.api('GET', `/api/products?siteId=${site}`);
  if (r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, '商品の読み込みに失敗しました');
  return { products: Array.isArray(d.products) ? d.products as Product[] : [], collectShipping: d.collectShipping === true };
}

/** オンライン決済を受け付けられるか（サーバーの設定。app/api/shop/checkout と同じ条件） */
const sellable = () => process.env.HP_SHOP_PAYMENTS_ENABLED === '1' && !!process.env.STRIPE_SECRET_KEY && !!process.env.STRIPE_CONNECT_WEBHOOK_SECRET;

/** 売上の入金先の状態（読めないときは unknown。ショップの画面は、そのまま出す） */
type Pay = { state: 'none' | 'pending' | 'ready' | 'unknown'; canConnect: boolean; available: boolean };
export async function paymentsOf(e: Env, site: string): Promise<Pay> {
  if (e.ctx.scope.mode === 'larubot') {
    const r = await e.api('GET', '/api/laru/payments');
    if (!r.ok) return { state: 'unknown', canConnect: false, available: sellable() };
    const s = r.data?.state;
    const state = s === 'ready' ? 'ready' : s === 'none' ? 'none' : s === 'pending' || s === 'restricted' ? 'pending' : 'unknown';
    // つなぐ・続けるのは会社の管理者だけ。つないである口座は「続ける」を出してよいときだけ
    const canConnect = r.data?.can_connect === true && (state === 'none' || r.data?.can_continue === true);
    return { state, canConnect, available: sellable() };
  }
  const r = await e.api('GET', `/api/sites/${site}/shop/payments`);
  if (!r.ok) return { state: 'unknown', canConnect: false, available: false };
  const available = r.data?.available === true;
  const state = r.data?.ready === true ? 'ready' : r.data?.connected === true ? 'pending' : 'none';
  return { state, canConnect: available && isAdmin(e.ctx) && state !== 'ready', available };
}
function paymentsBlock(pay: Pay, site: string, admin: boolean): Block[] {
  // 管理者なのに続けるボタンが無い「途中」は、Stripe の確認を待っている間
  const text = payoutText(pay.state, pay.canConnect || !admin);
  const action: Action | undefined = pay.canConnect
    ? { label: pay.state === 'pending' ? PAYOUT_RESUME : PAYOUT_CONNECT, method: 'POST', path: doPath('shop.connect', { site }) }
    : undefined;
  const blocks: Block[] = [{ type: 'note', title: PAYOUT_TITLE, tone: pay.state === 'ready' ? 'ok' : pay.state === 'unknown' ? 'warn' : 'info', text, ...(action ? { action } : {}) }];
  if (pay.state !== 'ready' && pay.state !== 'unknown' && !admin) blocks.push({ type: 'note', tone: 'info', text: PAYOUT_ADMIN_ONLY });
  if (!pay.available) blocks.push({ type: 'note', tone: 'info', text: PAYOUT_SHOP_CLOSED });
  return blocks;
}

/** お客さま向けのショップの URL（Web の画面と同じ：サイトの URL の下の /shop。独自ドメインがあれば、そのドメイン） */
export function shopUrl(site: Pick<SiteRow, 'slug'> & { custom_domain?: string | null }): string | null {
  if (!site.slug) return null;
  const u = siteLink({ slug: site.slug, custom_domain: site.custom_domain ?? null }, '/shop');
  return /^https?:\/\//.test(u) ? u : null;
}
const stockText = (n: number | null | undefined) => (n === null || n === undefined ? '在庫は数えません' : `在庫 ${count(n)} 件`);

async function shopScreen(e: Env): Promise<Screen> {
  const { site } = await loadSite(e);
  const [{ products, collectShipping }, pay] = await Promise.all([productsOf(e, site.id), paymentsOf(e, site.id)]);
  const write = canWrite(e.ctx);
  const blocks: Block[] = [];
  const url = shopUrl(site);
  if (url) {
    blocks.push({ type: 'copy', label: 'ショップの URL（お客さま向け）', text: url, share: true });
    if (site.published) blocks.push({ type: 'buttons', items: [{ label: 'ショップを見る', open: { url } }, { label: '注文管理', open: toScreen('hp.orders', { site: site.id }) }] });
    else {
      blocks.push({ type: 'note', tone: 'warn', text: 'このサイトは、まだ公開していません。公開すると、上の URL でショップを開けるようになります。',
        action: { label: '公開の準備を見る', open: toScreen('hp.publish', { site: site.id }) } });
    }
  }
  blocks.push(...paymentsBlock(pay, site.id, isAdmin(e.ctx)));
  if (products.length) blocks.push(...placeNote(e, site, 'shop-grid'));
  blocks.push({
    type: 'form', id: 'shipping',
    fields: [{ key: 'collectShipping', label: '商品の送り先をうかがう', type: 'toggle', value: collectShipping, readonly: !write,
      help: '商品を発送するときは、オンにします。お支払いのときに、お客さまの住所と電話番号をうかがい、注文の画面に出します。来店やオンラインのサービスだけなら、オフのままで大丈夫です。' }],
    ...(write ? { submit: { label: '保存する', method: 'PATCH' as const, path: doPath('shop.settings', { site: site.id }) } } : {}),
  });
  const items: Row[] = products.map((p) => {
    const acts: Action[] = [];
    if (write) {
      acts.push({ label: p.active ? '販売を止める' : 'また販売する', method: 'POST', path: doPath('shop.active', { site: site.id, id: p.id, to: p.active ? 'off' : 'on' }) });
      acts.push({ label: '削除', style: 'danger', method: 'DELETE', path: doPath('shop.delete', { site: site.id, id: p.id }),
        confirm: { title: '商品を削除しますか？', text: `「${oneLine(p.name, 40)}」を削除します。元に戻せません。`, ok: '削除する' } });
    }
    return {
      id: p.id, title: p.name || '（名前なし）',
      // 小さな文は 1 行に収める（在庫と選択肢。カテゴリは、開いた先で見える）
      sub: [stockText(p.stock), p.variants?.length ? `${p.variantLabel || '種類'} ${p.variants.length}つ` : null].filter(Boolean).join('・'),
      meta: yen(p.price),
      badge: p.active ? { text: '販売中', tone: 'soft' as const } : { text: '止めています', tone: 'line' as const },
      open: toScreen('hp.product', { site: site.id, id: p.id }),
      ...(acts.length ? { actions: acts } : {}),
    };
  });
  blocks.push({
    type: 'list', id: 'products', title: `商品・サービス（${products.length}）`, items,
    empty: 'まだ商品がありません。商品のほかに、チケットやコースも売れます。',
    ...(write ? { add: { label: '商品・サービスを足す', open: toScreen('hp.product', { site: site.id, id: 'new' }) } } : {}),
  });
  blocks.push({
    type: 'text', title: 'ショップの使い方',
    text: ['商品を登録すると、お客さま向けのショップのページができます', 'お客さまは、カードなどで支払えます（決済の会社 Stripe の画面）', 'ショップの URL は、サイトのボタンや SNS から案内できます', '在庫の数を入れておくと、売り切れた商品はショップに出なくなります', '割引のコードは、お支払いの画面で使えます（コードは Stripe で作ります）'].map((s) => `・${s}`).join('\n'),
  });
  return { screen: 'hp.shop', title: 'ショップ', sub: site.name, blocks };
}

async function productScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  const creating = e.params.id === 'new';
  let p: Product | null = null;
  if (!creating) {
    if (!PRODUCT_ID.test(e.params.id ?? '')) throw notFound('この商品は、見つかりませんでした。');
    p = (await productsOf(e, site.id)).products.find((x) => x.id === e.params.id) ?? null;
    if (!p) throw notFound('この商品は、見つかりませんでした（消されたか、別のサイトのものです）。');
  }
  const write = canWrite(e.ctx);
  const image = p?.images?.[0] ?? null;
  const fields: Field[] = [
    { key: 'name', label: '商品名', type: 'text', value: p?.name ?? '', required: true, max: 120, placeholder: '例：カットカラーセット', readonly: !write },
    { key: 'description', label: '説明', type: 'textarea', value: p?.description ?? '', max: 5000, placeholder: '例：髪質に合わせて、薬剤を選びます。', readonly: !write },
    { key: 'price', label: '価格（円）', type: 'number', value: p?.price ?? null, min: 50, max: 99_999_999, step: 1, unit: '円', required: true, readonly: !write },
    { key: 'stock', label: '在庫の数（空なら、数えません）', type: 'number', value: p?.stock ?? null, min: 0, max: 1_000_000, step: 1, readonly: !write },
    { key: 'category', label: 'カテゴリ', type: 'select', value: p && CATEGORIES.includes(p.category) ? p.category : 'その他', options: CATEGORIES.map((c) => ({ value: c, label: c })), readonly: !write },
    { key: 'image', label: '写真（なくても大丈夫）', type: 'image', file_id: image, url: image && /^https:\/\//.test(image) ? image : null, accept: 'image/*', max_mb: 10, readonly: !write, ...(write ? productPhoto() : {}),
      help: 'ショップのページと、決済の画面に出ます。' },
    { key: 'variantLabel', label: 'お客さまに選んでもらうこと（サイズ・色など）', type: 'text', value: p?.variantLabel ?? '', max: 40, placeholder: '例：サイズ', readonly: !write, help: 'ないときは、空のままで大丈夫です。' },
    { key: 'variants', label: '選ぶもの', type: 'repeat', item_label: '選ぶもの', add_label: '選ぶものを足す', max: 50, readonly: !write,
      help: 'S・M・L のように、1 つずつ足します。値段が違うものは、上の価格との差を入れます（500 円高いなら 500、500 円安いなら -500）。',
      value: (p?.variants ?? []).map((v) => ({ name: v.name, priceDelta: v.priceDelta, stock: v.stock })),
      fields: [
        { key: 'name', label: '名前', type: 'text', max: 80, placeholder: '例：M', required: true },
        { key: 'priceDelta', label: '価格との差', type: 'number', min: -99_999_998, max: 99_999_999, step: 1, unit: '円' },
        { key: 'stock', label: '在庫の数（空なら、数えません）', type: 'number', min: 0, max: 1_000_000, step: 1 },
      ] },
  ];
  const blocks: Block[] = [{
    type: 'form', id: 'product', fields,
    ...(write ? { submit: creating
      ? { label: '商品を足す', method: 'POST' as const, path: doPath('shop.add', { site: site.id }) }
      : { label: '保存する', method: 'PATCH' as const, path: doPath('shop.update', { site: site.id, id: p!.id }) } } : {}),
  }];
  if (p && write) {
    blocks.push({ type: 'buttons', items: [
      { label: p.active ? '販売を止める' : 'また販売する', method: 'POST', path: doPath('shop.active', { site: site.id, id: p.id, to: p.active ? 'off' : 'on' }) },
      { label: '削除', style: 'danger', method: 'DELETE', path: doPath('shop.delete', { site: site.id, id: p.id }), then: 'back',
        confirm: { title: '商品を削除しますか？', text: `「${oneLine(p.name, 40)}」を削除します。元に戻せません。`, ok: '削除する' } },
    ] });
  }
  return { screen: 'hp.product', title: creating ? '商品を足す' : '商品を直す', sub: p ? (p.active ? '販売中' : '販売を止めています') : undefined, blocks };
}

/** 入力の値を、今ある API の形にする。選択肢の id は、同じ名前の今の選択肢から引き継ぐ */
function productBody(e: OpEnv, cur: Product | null): { product: Record<string, unknown>; image: string | null | undefined } {
  const name = (vText(e.values, 'name') ?? '').trim();
  if (!name) throw fieldError('name', '商品名を入れてください。');
  if (name.length > 120) throw fieldError('name', '120 字までです。');
  const description = (vText(e.values, 'description') ?? cur?.description ?? '').trim();
  if (description.length > 5000) throw fieldError('description', '5000 字までです。');
  const price = vNum(e.values, 'price');
  if (typeof price !== 'number' || !Number.isInteger(price) || price < 50 || price > 99_999_999) throw fieldError('price', '価格は、50円以上の整数で入れてください。');
  const stock = vNum(e.values, 'stock');
  if (stock !== undefined && stock !== null && (!Number.isInteger(stock) || stock < 0 || stock > 1_000_000)) throw fieldError('stock', '在庫の数は、0 以上の整数で入れてください（数えないときは空）。');
  const category = vText(e.values, 'category') ?? cur?.category ?? 'その他';
  const variantLabel = (vText(e.values, 'variantLabel') ?? '').trim();
  if (variantLabel.length > 40) throw fieldError('variantLabel', '40 字までです。');
  const rows = vItems(e.values, 'variants') ?? [];
  if (rows.length > 50) throw fieldError('variants', '選ぶものは 50 個までです。');
  const used = new Set<string>();
  const variants = rows.map((row, i) => {
    const vn = (typeof row.name === 'string' ? row.name : '').trim();
    if (!vn || vn.length > 80) throw fieldError('variants', `${i + 1} 番目の、選ぶものの名前を確かめてください（80 字まで）。`);
    const delta = row.priceDelta === null || row.priceDelta === undefined || row.priceDelta === '' ? 0 : row.priceDelta;
    if (typeof delta !== 'number' || !Number.isInteger(delta) || price + delta < 50) throw fieldError('variants', `「${oneLine(vn, 20)}」の「価格との差」を確かめてください（合わせて 50 円以上）。`);
    const vs = row.stock === null || row.stock === undefined || row.stock === '' ? null : row.stock;
    if (vs !== null && (typeof vs !== 'number' || !Number.isInteger(vs) || vs < 0 || vs > 1_000_000)) throw fieldError('variants', `「${oneLine(vn, 20)}」の在庫を確かめてください。`);
    const same = (cur?.variants ?? []).find((v) => v.name === vn && !used.has(v.id));
    if (same) used.add(same.id);
    return { ...(same ? { id: same.id } : {}), name: vn, priceDelta: delta, stock: vs };
  });
  if (variants.length && !variantLabel) throw fieldError('variantLabel', '何を選んでもらうかを入れてください（例：サイズ）。');
  let image: string | null | undefined;
  if ('image' in e.values) {
    const v = e.values.image;
    if (v === null || v === '') image = null;
    else if (typeof v === 'string' && /^https:\/\//.test(v) && v.length <= 2048) image = v;
    else throw fieldError('image', '画像を確かめてください。');
  }
  return { product: { name, description, price, stock: stock ?? null, category, ...(variants.length ? { variantLabel, variants } : {}) }, image };
}
function refuseProduct(r: ApiResult, fallback: string): never {
  const said = typeof r.data?.error === 'string' ? r.data.error as string : '';
  if (r.status === 400 && /画像/.test(said)) throw fieldError('image', said);
  if (r.status === 400 && /選択肢/.test(said)) throw fieldError('variants', said);
  if (r.status === 400 && /数値/.test(said)) throw fieldError('price', '価格・在庫の数字を確かめてください。');
  throw failFrom(r, fallback);
}
async function productOf(e: Env, site: string): Promise<Product> {
  if (!PRODUCT_ID.test(e.params.id ?? '')) throw notFound('この商品は、見つかりませんでした。');
  const p = (await productsOf(e, site)).products.find((x) => x.id === e.params.id);
  if (!p) throw notFound('この商品は、見つかりませんでした（消されたか、別のサイトのものです）。');
  return p;
}

/* ── 注文 ── */
type OrderItem = { name?: string; variant?: string; quantity?: number; unit?: number };
type Shipping = { name?: string; postal_code?: string; state?: string; city?: string; line1?: string; line2?: string };
type Order = {
  id: string; site_id: string; customer_name: string | null; customer_email: string | null; customer_phone: string | null;
  amount: number; items: OrderItem[] | null; shipping: Shipping | null; status: string; note: string | null; created_at: string;
};
/** Web の注文管理と同じ言葉 */
export const ORDER_LABEL: Record<string, string> = {
  paid: '入金済', review: '在庫を要確認', shipped: '発送済', completed: '完了', canceled: 'キャンセル',
  refund_pending: '返金確認中', refunded: '返金済', refund_review: '返金を要確認',
};
/** lib/order-contract.ts の NEXT_STATUS と同じ */
const NEXT: Record<string, string[]> = { paid: ['shipped', 'completed'], review: ['shipped', 'completed'], shipped: ['completed'] };
const REFUNDABLE = new Set(['paid', 'review', 'shipped', 'completed', 'refund_pending', 'refund_review']);
const orderBadge = (status: string): Badge => ({
  text: ORDER_LABEL[status] ?? status,
  tone: status === 'paid' || status === 'review' || status === 'refund_review' ? 'solid' : status === 'shipped' || status === 'refund_pending' ? 'soft' : 'line',
});
const itemLine = (it: OrderItem) => `${it.name ?? '商品'}${it.variant ? `（${it.variant}）` : ''} × ${it.quantity ?? 1}`;
const address = (s: Shipping | null) => (s ? [s.postal_code && `〒${s.postal_code}`, s.state, s.city, s.line1, s.line2].filter(Boolean).join(' ') : '');
const ORDER_FILTER: Record<string, string[]> = { todo: ['paid', 'review', 'refund_review'], shipped: ['shipped'], done: ['completed'], refund: ['refund_pending', 'refunded', 'refund_review', 'canceled'] };

async function ordersOf(e: Env, site: string): Promise<Order[]> {
  const r = await e.api('GET', `/api/orders?siteId=${site}`);
  if (r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, '注文を読み込めませんでした');
  return Array.isArray(d.orders) ? d.orders as Order[] : [];
}

async function ordersScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  const orders = await ordersOf(e, site.id);
  const status = e.params.status && ORDER_FILTER[e.params.status] ? e.params.status : '';
  const shown = orders.filter((o) => !status || ORDER_FILTER[status].includes(o.status));
  const todo = orders.filter((o) => ORDER_FILTER.todo.includes(o.status)).length;
  const items: Row[] = shown.map((o) => {
    const list = Array.isArray(o.items) ? o.items : [];
    return {
      id: o.id,
      title: list.length ? `${itemLine(list[0])}${list.length > 1 ? ` ほか${list.length - 1}点` : ''}` : '注文',
      sub: [o.customer_name || null, shortTime(o.created_at)].filter(Boolean).join('・'),
      meta: yen(o.amount),
      badge: orderBadge(o.status),
      unread: o.status === 'paid' || o.status === 'review' || o.status === 'refund_review',
      open: toScreen('hp.order', { site: site.id, id: o.id }),
    };
  });
  const blocks: Block[] = [];
  if (orders.length) blocks.push({ type: 'stats', items: [{ label: '対応が必要', value: count(todo), hint: '入金済・要確認' }, { label: '注文', value: count(orders.length), hint: orders.length >= 200 ? '新しい 200 件' : '合計' }] });
  blocks.push({
    type: 'list', id: 'orders', items,
    filters: [{ key: 'status', label: '状態', value: status, options: [{ value: '', label: 'すべて' }, { value: 'todo', label: '対応が必要' }, { value: 'shipped', label: '発送済' }, { value: 'done', label: '完了' }, { value: 'refund', label: '返金・キャンセル' }] }],
    empty: orders.length ? '条件に合う注文は、ありません。' : 'まだ注文はありません。ショップで買われると、ここにならびます。',
  });
  return { screen: 'hp.orders', title: '注文管理', sub: site.name, blocks };
}

async function orderOf(e: Env, site: string): Promise<Order> {
  if (!isUuid(e.params.id)) throw notFound('この注文は、見つかりませんでした。');
  const o = (await ordersOf(e, site)).find((x) => x.id === e.params.id);
  if (!o) throw notFound('この注文は、見つかりませんでした。');
  return o;
}
async function orderScreen(e: Env): Promise<Screen> {
  const site = siteIdOf(e);
  const o = await orderOf(e, site);
  const write = canWrite(e.ctx);
  const admin = isAdmin(e.ctx);
  const list = Array.isArray(o.items) ? o.items : [];
  const blocks: Block[] = [];
  blocks.push({ type: 'kv', rows: [
    { label: '状態', value: ORDER_LABEL[o.status] ?? o.status, kind: 'badge' },
    { label: '注文日時', value: o.created_at, kind: 'datetime' },
    { label: '金額', value: yen(o.amount) },
  ] });
  // 商品は、名前が長くても金額が折れないように、行の並びで出す
  if (list.length) blocks.push({ type: 'list', id: 'items', title: '商品', items: list.map((it, i) => ({ id: `item-${i}`, title: itemLine(it), meta: yen((it.unit ?? 0) * (it.quantity ?? 1)) })) });
  const buyer: Array<{ label: string; value: string; kind?: 'tel' | 'email' }> = [{ label: 'お名前', value: o.customer_name || '—' }];
  if (o.customer_email) buyer.push({ label: 'メール', value: o.customer_email, kind: 'email' });
  if (o.customer_phone) buyer.push({ label: '電話', value: o.customer_phone, kind: 'tel' });
  const addr = address(o.shipping);
  if (addr) buyer.push({ label: '配送先', value: [o.shipping?.name, addr].filter(Boolean).join(' ') });
  blocks.push({ type: 'kv', title: '購入者', rows: buyer });
  if (addr) blocks.push({ type: 'copy', label: '配送先（コピー用）', text: [o.shipping?.name, addr].filter(Boolean).join('\n') });
  if (o.note) blocks.push({ type: 'text', title: 'メモ', text: o.note });
  const acts: Action[] = [];
  if (write) {
    for (const to of NEXT[o.status] ?? []) {
      acts.push({ label: to === 'shipped' ? '発送済にする' : '完了にする', style: to === 'shipped' ? 'primary' : 'secondary', method: 'PATCH', path: doPath('orders.status', { site, id: o.id, to }),
        ...(to === 'completed' ? { confirm: { title: 'この注文を完了にしますか？', text: '完了にすると、状態は戻せません。', ok: '完了にする' } }
          // 発送のお知らせは、お店の名前のメールで買った人へ届く（lib/shop-mail.ts）
          : { input: [{ key: 'tracking', label: '配送会社と、追跡番号（分かれば）', type: 'text' as const, max: 200, placeholder: '例：ヤマト運輸 1234-5678-9012', help: o.customer_email ? 'お客さまへ、発送のお知らせをメールで送ります。ここに入れた内容も書きます。' : 'メールアドレスの無い注文です。お客さまへの連絡は、お店からしてください。' }] }) });
    }
  }
  if (admin && REFUNDABLE.has(o.status)) {
    const checking = o.status === 'refund_pending' || o.status === 'refund_review';
    acts.push({ label: checking ? '返金状態を確認' : '全額返金', style: 'danger', method: 'POST', path: doPath('orders.refund', { site, id: o.id }),
      confirm: { title: '全額返金しますか？', text: 'お客さまへ、支払いの全額をお返しします。取り消せません。発送した商品の在庫の数は、自動では戻りません。', ok: '全額返金する' } });
  }
  if (acts.length) blocks.push({ type: 'buttons', items: acts });
  if (!admin && REFUNDABLE.has(o.status)) blocks.push({ type: 'note', tone: 'info', text: '返金は、会社の管理者だけができます。' });
  return { screen: 'hp.order', title: '注文', sub: shortTime(o.created_at), blocks };
}

/* ── ポイントカード ── */
type Card = { id: string; customer_name: string; customer_phone: string | null; stamps: number; max_stamps: number; reward: string | null; created_at: string | null; last_stamped_at: string | null };
type LoyaltyConfig = { maxStamps: number; reward: string; cardName: string };
/** 初めの値。特典は、お店の約束になるので、こちらで決めておかない（入れてもらう） */
const LOYALTY_DEFAULT: LoyaltyConfig = { maxStamps: 10, reward: '', cardName: 'スタンプカード' };

async function loyaltyOf(e: Env, site: string): Promise<{ cards: Card[]; config: LoyaltyConfig; saved: boolean }> {
  const r = await e.api('GET', `/api/loyalty?siteId=${site}`);
  if (r.status === 404) throw notFound('サイトが見つかりませんでした。');
  const d = need(r, 'ポイントカードを読み込めませんでした。もう一度開いてください');
  const c = d.config && typeof d.config === 'object' ? d.config as Record<string, unknown> : null;
  const config: LoyaltyConfig = {
    maxStamps: c && Number.isInteger(c.maxStamps) && Number(c.maxStamps) >= 1 && Number(c.maxStamps) <= 50 ? Number(c.maxStamps) : LOYALTY_DEFAULT.maxStamps,
    reward: c && typeof c.reward === 'string' && c.reward.trim() ? c.reward : LOYALTY_DEFAULT.reward,
    cardName: c && typeof c.cardName === 'string' && c.cardName.trim() ? c.cardName : LOYALTY_DEFAULT.cardName,
  };
  return { cards: Array.isArray(d.cards) ? d.cards as Card[] : [], config, saved: !!c };
}
const done = (c: Card) => c.stamps >= c.max_stamps;
const cardFields = (name: string, phone: string): Field[] => [
  { key: 'customerName', label: 'お名前', type: 'text', value: name, required: true, max: 100, placeholder: '山田 太郎' },
  { key: 'customerPhone', label: '電話番号（任意）', type: 'text', input: 'tel', value: phone, max: 40, placeholder: '090-0000-0000' },
];
/** 入れてもらったお名前と電話番号（発行・直すで共通） */
function cardPerson(e: OpEnv): { customerName: string; customerPhone: string } {
  const customerName = (vText(e.values, 'customerName') ?? '').trim();
  if (!customerName) throw fieldError('customerName', 'お名前を入れてください。');
  if (customerName.length > 100) throw fieldError('customerName', '100 字までです。');
  const customerPhone = (vText(e.values, 'customerPhone') ?? '').trim();
  if (customerPhone.length > 40) throw fieldError('customerPhone', '40 字までです。');
  return { customerName, customerPhone };
}
/** このサイトのカードか（別のサイトのカードには触らない） */
async function cardOf(e: Env): Promise<{ site: string; card: Card }> {
  const site = (await siteSummary(e)).id;
  const card = isUuid(e.params.id) ? (await loyaltyOf(e, site)).cards.find((c) => c.id === e.params.id) : undefined;
  if (!card) throw notFound('カードが見つかりません');
  return { site, card };
}

async function loyaltyScreen(e: Env): Promise<Screen> {
  const site = await siteSummary(e);
  const { cards, config, saved } = await loyaltyOf(e, site.id);
  const write = canWrite(e.ctx);
  const q = (e.params.q ?? '').trim().toLowerCase();
  const shown = cards.filter((c) => !q || `${c.customer_name} ${c.customer_phone ?? ''}`.toLowerCase().includes(q));
  const blocks: Block[] = [];
  if (!saved && write) blocks.push({ type: 'note', tone: 'info', text: 'はじめに、下の「カードの内容」を決めて保存してください。保存すると、カードを発行できるようになります。' });
  if (cards.length) blocks.push({ type: 'stats', items: [{ label: '発行したカード', value: count(cards.length) }, { label: 'たまった人', value: count(cards.filter(done).length) }] });
  const items: Row[] = shown.map((c) => {
    const full = done(c);
    const at = { site: site.id, id: c.id };
    // 行を押す：たまっていなければスタンプ、たまっていれば「特典を渡した」（0 に戻して、次の回を始める）
    const press: Action | undefined = !write ? undefined : full ? {
      label: '特典を渡した', method: 'PATCH', path: doPath('loyalty.redeem', at),
      confirm: { title: '特典を渡しましたか？', text: `${c.customer_name} さんの特典は「${oneLine(c.reward ?? '', 60)}」です。渡したら、スタンプを 0 に戻します。次の回は、いまの「カードの内容」（${config.maxStamps} 個で「${oneLine(config.reward, 40)}」）で始まります。`, ok: '渡した' },
    } : {
      label: 'スタンプ', method: 'PATCH', path: doPath('loyalty.stamp', at),
      confirm: { title: 'スタンプを押しますか？', text: `${c.customer_name} さん：${c.stamps}/${c.max_stamps}枚 → ${c.stamps + 1}/${c.max_stamps}枚`, ok: 'スタンプを押す' },
    };
    const more: Action[] = !write ? [] : [
      ...(c.stamps > 0 ? [{ label: 'スタンプを 1 つ取り消す', method: 'PATCH' as const, path: doPath('loyalty.undo', at), confirm: { title: 'スタンプを 1 つ取り消しますか？', text: `${c.customer_name} さん：${c.stamps}/${c.max_stamps}枚 → ${c.stamps - 1}/${c.max_stamps}枚`, ok: '取り消す' } }] : []),
      { label: 'お名前・電話番号を直す', method: 'PATCH', path: doPath('loyalty.edit', at), input: cardFields(c.customer_name, c.customer_phone ?? '') },
      { label: 'QR コードを出し直す', method: 'POST', path: doPath('loyalty.reissue', at), confirm: { title: 'QR コードを出し直しますか？', text: `${c.customer_name} さんのカードの、新しい QR コードと URL を出します。スタンプの数は、そのままです。前の QR コードは、使えなくなります。`, ok: '出し直す' } },
      { label: 'カードを消す', style: 'danger', method: 'DELETE', path: doPath('loyalty.delete', at), confirm: { title: 'このカードを消しますか？', text: `${c.customer_name} さんのお名前・電話番号・スタンプ（${c.stamps} 個）を消します。元に戻せません。`, ok: '消す' } },
    ];
    return {
      id: c.id, title: c.customer_name,
      sub: [c.customer_phone || null, c.last_stamped_at ? `最後のスタンプ ${shortTime(c.last_stamped_at)}` : c.created_at ? `発行 ${shortTime(c.created_at)}` : null].filter(Boolean).join('・') || undefined,
      meta: `${c.stamps}/${c.max_stamps}`,
      ...(full ? { badge: { text: 'たまりました', tone: 'solid' as const } } : {}),
      ...(press ? { press } : {}), ...(more.length ? { actions: more } : {}),
    };
  });
  blocks.push({
    type: 'list', id: 'cards', title: `発行したカード（${cards.length}）`, items,
    search: { key: 'q', placeholder: 'お名前・電話番号', value: e.params.q ?? '' },
    empty: cards.length ? '条件に合うカードは、ありません。' : 'まだカードを発行していません。',
    ...(write && saved ? { add: {
      label: 'カードを発行する', method: 'POST' as const, path: doPath('loyalty.issue', { site: site.id }),
      input: cardFields('', ''),
    } } : {}),
  });
  if (write && items.length) blocks.push({ type: 'note', tone: 'info', text: 'カードの行を押すと、スタンプを 1 つ押せます。たまったカードは、押すと「特典を渡した」にできます。取り消し・QR コードの出し直しは、右の「…」から。' });
  // 1 度に出すのは、新しい 100 枚まで（アプリの並びの上限）
  if (shown.length > 100) blocks.push({ type: 'note', tone: 'info', text: '新しい 100 枚を出しています。ほかのカードは、お名前か電話番号でさがせます。' });
  blocks.push({
    type: 'form', id: 'config', title: 'カードの内容', help: '変えた内容は、これから発行するカードに使います。もう発行したカードは、変わりません。',
    fields: [
      { key: 'cardName', label: 'カードの名前', type: 'text', value: config.cardName, required: true, max: 80, placeholder: 'スタンプカード', readonly: !write },
      { key: 'maxStamps', label: 'スタンプがいくつたまったら特典か', type: 'number', value: config.maxStamps, min: 1, max: 50, step: 1, required: true, readonly: !write },
      { key: 'reward', label: 'たまったときの特典', type: 'text', value: config.reward, required: true, max: 200, placeholder: '例：次のご来店で 10% 引き', readonly: !write },
    ],
    ...(write ? { submit: { label: '保存する', method: 'POST' as const, path: doPath('loyalty.configure', { site: site.id }) } } : {}),
  });
  return { screen: 'hp.loyalty', title: 'ポイントカード', sub: site.name, blocks };
}

/** 発行したあとの画面：お客様に渡す QR コード（カードの URL は、発行のときにだけ分かる） */
function issuedScreen(site: string, name: string, url: string, title = 'カードを発行しました'): Screen {
  return {
    screen: 'hp.loyalty.card', title, sub: `${name} さん`,
    blocks: [
      { type: 'note', tone: 'warn', text: 'この QR コードと URL は、この画面でだけ出ます。お客様に読み取ってもらうか、保存・共有してお渡しください。' },
      { type: 'qr', text: url, caption: `${name} さんのカード` },
      { type: 'copy', label: 'カードの URL', text: url, share: true },
      { type: 'buttons', items: [{ label: 'ポイントカードへ戻る', open: toScreen('hp.loyalty', { site }) }] },
    ],
  };
}

/* ── 操作 ── */
const ops: Module['ops'] = {
  'shop.settings': {
    method: 'PATCH',
    async run(e) {
      const site = await siteSummary(e);
      const v = vBool(e.values, 'collectShipping');
      if (v === undefined) throw invalid('変更内容がありません。');
      need(await e.api('PATCH', `/api/sites/${site.id}`, { settings_patch: { shopCollectShipping: v } }), '設定の保存に失敗しました');
      return { message: '保存しました。' };
    },
  },
  'shop.connect': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const r = e.ctx.scope.mode === 'larubot' ? await e.api('POST', '/api/laru/payments/connect', {}) : await e.api('POST', `/api/sites/${site.id}/shop/payments`, {});
      const url = r.ok && typeof r.data?.url === 'string' ? r.data.url as string : '';
      if (!/^https:\/\//.test(url)) throw failFrom(r.ok ? { status: 503, ok: false, data: {} } : r, 'Stripe を開けませんでした。時間をおいて、もう一度お試しください。');
      return { open: { url } };
    },
  },
  'shop.add': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const b = productBody(e, null);
      const r = await e.api('POST', '/api/products', { siteId: site.id, ...b.product, ...(b.image ? { image: b.image } : {}) });
      if (!r.ok) refuseProduct(r, '商品を足せませんでした。時間をおいて、もう一度お試しください。');
      // 追加のあとは、ショップの一覧へ戻る（続けて、次の商品を足せる）
      return { message: '商品を足しました。', back: true };
    },
  },
  'shop.update': {
    method: 'PATCH',
    async run(e) {
      const site = siteIdOf(e);
      const cur = await productOf(e, site);
      const b = productBody(e, cur);
      const r = await e.api('PATCH', `/api/products?siteId=${site}&productId=${encodeURIComponent(cur.id)}`, { product: b.product, ...(b.image !== undefined ? { image: b.image } : {}) });
      if (!r.ok) refuseProduct(r, '更新に失敗しました');
      return { message: '保存しました。' };
    },
  },
  'shop.active': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const cur = await productOf(e, site);
      if (e.params.to !== 'on' && e.params.to !== 'off') throw invalid('販売の状態を確かめてください。');
      const active = e.params.to === 'on';
      need(await e.api('PATCH', `/api/products?siteId=${site}&productId=${encodeURIComponent(cur.id)}`, { active }), '更新に失敗しました');
      return { message: active ? `「${oneLine(cur.name, 30)}」の販売を再開しました。` : `「${oneLine(cur.name, 30)}」の販売を停止しました。` };
    },
  },
  'shop.delete': {
    method: 'DELETE',
    async run(e) {
      const site = siteIdOf(e);
      const cur = await productOf(e, site);
      need(await e.api('DELETE', `/api/products?siteId=${site}&productId=${encodeURIComponent(cur.id)}`), '削除に失敗しました');
      return { message: '削除しました。' };
    },
  },
  'orders.status': {
    method: 'PATCH',
    async run(e) {
      const site = siteIdOf(e);
      const o = await orderOf(e, site);
      const to = e.params.to;
      if (to !== 'shipped' && to !== 'completed') throw invalid('変える先の状態を確かめてください。');
      const tracking = (vText(e.values, 'tracking') ?? '').trim();
      if (tracking.length > 200) throw fieldError('tracking', '200 字までです。');
      const d = need(await e.api('PATCH', '/api/orders', { id: o.id, status: to, ...(tracking ? { tracking } : {}) }), '注文状態を変更できませんでした');
      if (to === 'completed') return { message: '完了にしました。' };
      return { message: `発送済にしました。${d.mailed === true ? 'お客さまへ、発送のお知らせを送りました。' : o.customer_email ? 'お客さまへのお知らせのメールは、送れませんでした。' : ''}` };
    },
  },
  'orders.refund': {
    method: 'POST',
    async run(e) {
      const site = siteIdOf(e);
      const o = await orderOf(e, site);
      const d = need(await e.api('POST', '/api/orders/refund', { id: o.id }), '返金を開始できませんでした');
      const status = typeof d.order?.status === 'string' ? d.order.status as string : '';
      return { message: status === 'refunded' ? `返金しました。${d.mailed === true ? 'お客さまへ、お知らせのメールを送りました。' : ''}` : `返金の状態：${ORDER_LABEL[status] ?? '確認中'}` };
    },
  },
  'loyalty.configure': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const cardName = (vText(e.values, 'cardName') ?? '').trim();
      if (!cardName) throw fieldError('cardName', 'カードの名前を入れてください。');
      if (cardName.length > 80) throw fieldError('cardName', '80 字までです。');
      const maxStamps = vNum(e.values, 'maxStamps');
      if (typeof maxStamps !== 'number' || !Number.isInteger(maxStamps) || maxStamps < 1 || maxStamps > 50) throw fieldError('maxStamps', 'スタンプの数は、1〜50 で入れてください。');
      const reward = (vText(e.values, 'reward') ?? '').trim();
      if (!reward) throw fieldError('reward', 'たまったときの特典を入れてください。');
      if (reward.length > 200) throw fieldError('reward', '200 字までです。');
      need(await e.api('POST', '/api/loyalty', { action: 'configure', siteId: site.id, maxStamps, reward, cardName }), '保存できませんでした。時間をおいて、もう一度お試しください。');
      return { message: '保存しました。' };
    },
  },
  'loyalty.issue': {
    method: 'POST',
    async run(e) {
      const site = await siteSummary(e);
      const { customerName, customerPhone } = cardPerson(e);
      const d = need(await e.api('POST', '/api/loyalty', { action: 'issue', siteId: site.id, customerName, customerPhone }), 'カードを発行できませんでした');
      const url = typeof d.cardUrl === 'string' ? d.cardUrl as string : '';
      if (!/^https?:\/\//.test(url)) return { message: 'カードを発行しました。画面を読み込み直してください。' };
      return { message: 'カードを発行しました。', screen: issuedScreen(site.id, customerName, url) };
    },
  },
  'loyalty.stamp': {
    method: 'PATCH',
    async run(e) {
      const { card } = await cardOf(e);
      if (done(card)) throw new AppFail(409, 'このカードは、もうたまっています。');
      const d = need(await e.api('PATCH', `/api/loyalty?cardId=${card.id}`, {}), 'スタンプを押せませんでした。時間をおいて、もう一度お試しください。');
      return { message: d.completed ? `スタンプがたまりました${d.reward ? `。特典：${oneLine(d.reward, 40)}` : '。'}` : `スタンプを押しました（${d.stamps}/${d.maxStamps}枚）` };
    },
  },
  'loyalty.undo': {
    method: 'PATCH',
    async run(e) {
      const { card } = await cardOf(e);
      const d = need(await e.api('PATCH', `/api/loyalty?cardId=${card.id}`, { action: 'undo' }), '取り消せませんでした。時間をおいて、もう一度お試しください。');
      return { message: `スタンプを 1 つ取り消しました（${d.stamps}/${d.maxStamps}枚）` };
    },
  },
  'loyalty.redeem': {
    method: 'PATCH',
    async run(e) {
      const { card } = await cardOf(e);
      need(await e.api('PATCH', `/api/loyalty?cardId=${card.id}`, { action: 'redeem' }), '記録できませんでした。時間をおいて、もう一度お試しください。');
      return { message: `${oneLine(card.customer_name, 30)} さんのカードを、0 に戻しました。` };
    },
  },
  'loyalty.edit': {
    method: 'PATCH',
    async run(e) {
      const { card } = await cardOf(e);
      need(await e.api('PATCH', `/api/loyalty?cardId=${card.id}`, { action: 'edit', ...cardPerson(e) }), '直せませんでした。時間をおいて、もう一度お試しください。');
      return { message: '直しました。' };
    },
  },
  'loyalty.reissue': {
    method: 'POST',
    async run(e) {
      const { site, card } = await cardOf(e);
      const d = need(await e.api('PATCH', `/api/loyalty?cardId=${card.id}`, { action: 'reissue' }), 'QR コードを出し直せませんでした。時間をおいて、もう一度お試しください。');
      const url = typeof d.cardUrl === 'string' ? d.cardUrl as string : '';
      return { message: 'QR コードを出し直しました。', screen: issuedScreen(site, card.customer_name, url, '新しい QR コード') };
    },
  },
  'loyalty.delete': {
    method: 'DELETE',
    async run(e) {
      const { card } = await cardOf(e);
      need(await e.api('DELETE', `/api/loyalty?cardId=${card.id}`), '消せませんでした。時間をおいて、もう一度お試しください。');
      return { message: 'カードを消しました。' };
    },
  },
};

export const shopModule: Module = {
  screens: { 'hp.shop': shopScreen, 'hp.product': productScreen, 'hp.orders': ordersScreen, 'hp.order': orderScreen, 'hp.loyalty': loyaltyScreen },
  ops,
};
