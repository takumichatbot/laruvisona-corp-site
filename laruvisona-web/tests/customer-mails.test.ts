// 問い合わせの返信の控え・ショップの注文のメール・数え方の直し（2026-12-27）
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { repliesOf, REPLIES_KEPT, replyFailed, withReply, withReplyStatus } from '../lib/contact-replies.ts';
import { buyerOrderMail, orderLines, ownerOrderMail, shippingText } from '../lib/shop-mail.ts';
import { shopFacts } from '../lib/mail-layout.ts';
import { photosIn } from '../lib/page-weight.ts';
import { parseOrderUpdate } from '../lib/order-contract.ts';

const read = (p: string) => fs.readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');

test('返信の控え：新しい順に 10 件まで。ほかの項目は消さない。届いたかは、控え番号で 1 件だけに書く', () => {
  let extra: Record<string, unknown> = { owner_email_status: 'delivered' };
  for (let i = 0; i < 12; i++) extra = withReply(extra, { at: `2026-12-27T00:00:${String(i).padStart(2, '0')}Z`, text: `返信 ${i}`, by: 'me@example.com', id: `m${i}` });
  const list = repliesOf(extra);
  assert.deepEqual([list.length, list[0].text, list.at(-1)?.text, extra.owner_email_status, extra.last_replied_at], [REPLIES_KEPT, '返信 11', '返信 2', 'delivered', '2026-12-27T00:00:11Z']);
  const after = repliesOf(withReplyStatus(extra, 'm5', 'bounced'));
  assert.deepEqual(after.filter(replyFailed).map((r) => r.id), ['m5']);
  for (const bad of [null, [], 'x', { replies: 'x' }, { replies: [1, { text: 1 }] }]) assert.deepEqual(repliesOf(bad), []);
  assert.equal(repliesOf(withReply({}, { at: 'a', text: 'あ'.repeat(5000), by: '', id: '' }))[0].text.length, 2000);
});

test('返信の API と、届いたかの知らせ：送ったあとに控える・公開のフォームからは名乗らせない', () => {
  const reply = read('app/api/crm/reply/route.ts');
  assert.ok(reply.indexOf('emails.send') < reply.indexOf('withReply('), '送れなかった返信は控えない');
  assert.match(read('app/api/resend/webhook/route.ts'), /\.contains\('extra_fields', \{ replies: \[\{ id: emailId \}\] \}\)/);
  assert.match(read('app/api/contact/route.ts'), /RESERVED_EXTRA_KEYS = \[[^\]]*'replies'/);
});

const order = { id: '99999999-aaaa-4aaa-8aaa-aaaaaaaaaaaa', site_id: 's', customer_name: '山田', customer_email: 'y@example.com', customer_phone: null, amount: 3300, status: 'paid', created_at: '2026-12-27T01:00:00Z',
  items: [{ name: 'お茶', variant: '大', quantity: 2, unit: 1500 }, { name: '<b>x</b>', quantity: 1, unit: 300 }], shipping: { name: '山田', postal_code: '150-0001', state: '東京都', city: '渋谷区', line1: '1-2-3' } };
const shop = shopFacts({ id: 's', name: 'さくら', slug: 'a', custom_domain: null, settings_json: { businessInfo: { phone: '03-1234-5678' } } });

test('買った人へのメール：控え・発送（追跡番号）・返金。お店へのメールには連絡先と届け先', () => {
  assert.deepEqual(orderLines(order.items)[0], 'お茶（大） × 2　3,000円');
  assert.equal(shippingText(order.shipping), '〒150-0001\n東京都 渋谷区 1-2-3\n山田 様'); assert.equal(shippingText(null), '');
  const paid = buyerOrderMail(order, 'paid', shop);
  assert.equal(paid.subject, '【ご注文の控え】さくら（ご注文 99999999）');
  for (const re of [/山田 様/, /お茶（大） × 2/, /3,300円/, /〒150-0001/, /03-1234-5678/]) assert.match(paid.text, re);
  assert.ok(!paid.html.includes('<b>x</b>'));
  assert.match(buyerOrderMail({ ...order, status: 'review' }, 'paid', shop).text, /在庫を確かめています/);
  assert.match(buyerOrderMail(order, 'shipped', shop, 'ヤマト 1234').text, /配送：ヤマト 1234/); assert.doesNotMatch(paid.text, /配送：/);
  const back = buyerOrderMail(order, 'refunded', shop); assert.match(back.text, /全額お返ししました/); assert.doesNotMatch(back.text, /お届け先/);
  assert.match(buyerOrderMail({ ...order, customer_name: null }, 'paid', shop).text, /^お客さま\n/);
  const own = ownerOrderMail(order, shop); for (const re of [/y@example\.com/, /〒150-0001/, /\/laruHP\/orders\?siteId=s/]) assert.match(own.text, re);
});

test('注文：控えは同じ注文で 1 通だけ・お店の届け先が無くても送る。追跡番号は「発送済」のときだけ受ける', () => {
  const src = read('lib/shop-notification.ts');
  assert.match(src, /idempotencyKey: `hp-order-\$\{order\.id\}-buyer-\$\{kind\}`/);
  assert.ok(src.indexOf("await sendBuyerMail(db, order.id, 'paid')") < src.indexOf('const to = await siteNotifyEmail'));
  const id = order.id;
  assert.deepEqual(parseOrderUpdate({ id, status: 'shipped', tracking: ' ヤマト\n 1234 ' }), { id, status: 'shipped', tracking: 'ヤマト 1234' });
  assert.deepEqual(parseOrderUpdate({ id, status: 'completed', tracking: 'x' }), { id, status: 'completed' });
  assert.throws(() => parseOrderUpdate({ id, status: 'shipped', tracking: 'x'.repeat(201) }));
});

test('ページの重さ：「/」から始まる写真も、そのページの URL から数える。訪問は、日本の日付で数えて、日本の日付で読む', () => {
  const html = '<body><img src="/studio/a.webp" loading="lazy"><section style="background-image:url(/salon/b.webp)"></section><img src="data:image/png;base64,AA"></body>';
  assert.deepEqual(photosIn(html, 'https://laruvisona.jp/hp/x').map((p) => p.url), ['https://laruvisona.jp/studio/a.webp', 'https://laruvisona.jp/salon/b.webp']);
  assert.deepEqual(photosIn(html), []);
  assert.match(read('app/api/pageview/route.ts'), /setHeader\('Prefer','timezone=Asia\/Tokyo'\)/);
  assert.match(read('app/api/sites/analytics/route.ts'), /days\.push\(jstDay\(/); assert.match(read('app/api/digest/send/route.ts'), /const weekAgo = jstDay\(/);
});
