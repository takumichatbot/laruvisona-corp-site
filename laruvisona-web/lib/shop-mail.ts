/*
  ショップの注文のメール（買った人・お店）。2026-12-27
  前は、お店への知らせだけで、買った人には何も届いていなかった（ショップのページには「確認メールをお送りしました」と出ていた）。
  ・買った人へ：注文を受けたとき（控え）・発送したとき（追跡番号があれば一緒に）・返金が済んだとき。お店の名前で
  ・お店へ：買った人の連絡先と届け先。そのまま返信すると、買った人に届く
*/
import { singleLine } from './contact-contract';
import { buildMail, contactLine, shopFoot, type Mail, type ShopFacts } from './mail-layout';
import { appOrigin } from './public-site-url';

export type OrderItem = { name?: unknown; variant?: unknown; quantity?: unknown; unit?: unknown };
export type ShopOrder = {
  id: string; site_id: string; customer_name?: string | null; customer_email?: string | null; customer_phone?: string | null;
  amount: number; items: unknown; shipping?: unknown; status: string; created_at: string;
};
const yen = (n: unknown) => `${(Number(n) || 0).toLocaleString('ja-JP')}円`;
export const orderLines = (items: unknown): string[] => (Array.isArray(items) ? items as OrderItem[] : []).map((i) => {
  const n = Number.isInteger(i.quantity) ? Number(i.quantity) : 1;
  return `${typeof i.name === 'string' && i.name ? i.name : '商品'}${typeof i.variant === 'string' && i.variant ? `（${i.variant}）` : ''} × ${n}${typeof i.unit === 'number' ? `　${yen(i.unit * n)}` : ''}`;
});
export function shippingText(v: unknown): string {
  const s = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
  const t = (k: string) => (typeof s[k] === 'string' ? (s[k] as string).trim() : '');
  const place = [t('state'), t('city'), t('line1'), t('line2')].filter(Boolean).join(' ');
  return place ? [t('postal_code') ? `〒${t('postal_code')}` : '', place, t('name') ? `${t('name')} 様` : ''].filter(Boolean).join('\n') : '';
}
/** 注文の番号（長いので、画面とメールでは頭の 8 文字） */
export const orderNo = (id: string) => id.slice(0, 8).toUpperCase();
const day = (iso: string) => new Date(iso).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });

export type BuyerMailKind = 'paid' | 'shipped' | 'refunded';
export function buyerOrderMail(o: ShopOrder, kind: BuyerMailKind, shop: ShopFacts, tracking = ''): Mail {
  const tag = { paid: 'ご注文の控え', shipped: '商品の発送', refunded: 'ご返金' }[kind];
  const lead = {
    paid: o.status === 'review' ? 'ご注文とお支払いを受け付けました。いま、お店で在庫を確かめています。お店からの連絡をお待ちください。' : 'ご注文とお支払いを受け付けました。ありがとうございます。',
    shipped: 'ご注文の商品を発送しました。届くまで、もう少しお待ちください。',
    refunded: 'ご注文の代金を、全額お返ししました。カードの明細に出るまで、数日かかることがあります。',
  }[kind];
  return buildMail(`【${tag}】${shop.name}（ご注文 ${orderNo(o.id)}）`, {
    head: shop.name, lead: [`${singleLine(o.customer_name || 'お客さま')} 様`.replace('お客さま 様', 'お客さま'), lead],
    rows: [['配送', kind === 'shipped' ? tracking : ''], ['商品', orderLines(o.items).join('\n')], [kind === 'refunded' ? '返金した額' : '合計', yen(o.amount)], ['お届け先', kind === 'refunded' ? '' : shippingText(o.shipping)], ['ご注文の番号', orderNo(o.id)], ['ご注文の日時', day(o.created_at)]],
    after: [`ご注文についてのお問い合わせは、${contactLine(shop)}。`], foot: shopFoot(shop),
  });
}
export function ownerOrderMail(o: ShopOrder, shop: ShopFacts): Mail {
  return buildMail(`【ご注文】${shop.name} — 新しい注文が入りました（${yen(o.amount)}）`, {
    head: `${shop.name}の注文`, lead: [o.status === 'review' ? '新しい注文が入りました。お支払いは済んでいますが、在庫が足りない可能性があります。在庫を確かめて、お客さまへ連絡してください。' : '新しい注文が入りました。お支払いは済んでいます。'],
    rows: [['商品', orderLines(o.items).join('\n')], ['合計', yen(o.amount)], ['お名前', o.customer_name ? `${singleLine(o.customer_name)} 様` : ''], ['メールアドレス', o.customer_email ?? ''], ['電話番号', o.customer_phone ?? ''], ['お届け先', shippingText(o.shipping)], ['注文の番号', orderNo(o.id)], ['注文の日時', day(o.created_at)]],
    button: { label: '注文の一覧を開く', url: `${appOrigin()}/laruHP/orders?${new URLSearchParams({ siteId: o.site_id })}` },
    ...(o.customer_email ? { after: ['このメールにそのまま返信すると、お客さまに届きます。商品を送ったら、注文の画面で「発送済」にすると、お客さまへ発送のお知らせが届きます。'] } : {}),
    foot: ['LARU HP のショップから、自動でお送りしています。'],
  });
}
