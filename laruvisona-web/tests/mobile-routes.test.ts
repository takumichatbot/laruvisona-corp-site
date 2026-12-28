import test from 'node:test';
import assert from 'node:assert/strict';
import { routeFromUrl } from '../mobile/src/routes';

// アプリの通知・リンクから開く先（2026-11-08・2 回目）：相対パスの決めた形だけ。独自のリンク（laruhp://）は受け付けない
const SITE = '11111111-1111-4111-8111-aaaaaaaaaaaa';

test('受付一覧・編集は、サイト ID 付きの相対パスだけ開く', () => {
  assert.deepEqual(routeFromUrl(`/laruHP/contacts?site=${SITE}`), { kind: 'contacts', siteId: SITE });
  assert.deepEqual(routeFromUrl(`/laruHP/studio?siteId=${SITE}`), { kind: 'site', siteId: SITE });
  // 会社の人みんなに届く HP の知らせには、会社の ID が付く（違う会社なら切り替えて開く。2026-12-22）。形の違う ID は捨てる
  assert.deepEqual(routeFromUrl(`/laruHP/contacts?site=${SITE}&cid=cmp_a`), { kind: 'contacts', siteId: SITE, cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl(`/laruHP/booking?siteId=${SITE}&cid=cmp_a`), { kind: 'hpScreen', screen: 'hp.booking', siteId: SITE, cid: 'cmp_a' });
  // その 1 件（2026-12-27 からの知らせ）。形の違う番号・日付は使わず、一覧を開く
  const ONE = '22222222-2222-4222-8222-222222222222';
  assert.deepEqual(routeFromUrl(`/laruHP/booking?siteId=${SITE}&date=2026-12-28&id=${ONE}&cid=cmp_a`), { kind: 'hpScreen', screen: 'hp.booking', siteId: SITE, id: ONE, date: '2026-12-28', cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl(`/laruHP/contacts?site=${SITE}&id=${ONE}`), { kind: 'contacts', siteId: SITE, id: ONE });
  assert.deepEqual(routeFromUrl(`/laruHP/orders?siteId=${SITE}&id=${ONE}`), { kind: 'hpScreen', screen: 'hp.orders', siteId: SITE, id: ONE });
  assert.deepEqual(routeFromUrl(`/laruHP/booking?siteId=${SITE}&date=x&id=../../y`), { kind: 'hpScreen', screen: 'hp.booking', siteId: SITE });
  assert.deepEqual(routeFromUrl(`/laruHP/orders?siteId=${SITE}&cid=${encodeURIComponent('<x>')}`), { kind: 'hpScreen', screen: 'hp.orders', siteId: SITE });
});

// 自動で投稿の知らせ（lib/affiliate/auto-run.ts。2026-12-28）：できた記事 1 本。記事の番号が無ければ、自動で投稿の画面
test('自動で投稿の知らせ：できた記事が開く。形の違うものは、HP のタブ', () => {
  const ONE = '22222222-2222-4222-8222-222222222222';
  assert.deepEqual(routeFromUrl(`/laru/hp?open=auto&site=${SITE}&id=${ONE}&cid=cmp_a`), { kind: 'hpScreen', screen: 'hp.aff.read', siteId: SITE, id: ONE, cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl(`/laru/hp?open=auto&site=${SITE}`), { kind: 'hpScreen', screen: 'hp.aff.auto', siteId: SITE });
  assert.deepEqual(routeFromUrl('/laru/hp?open=auto&site=../x&cid=cmp_a'), { kind: 'tab', tab: 'hp', cid: 'cmp_a' }); assert.deepEqual(routeFromUrl(`/laru/seo?open=auto&site=${SITE}`), { kind: 'tab', tab: 'seo', cid: null });
});
test('外部 URL・独自のリンク・形の違うものは開かない（ホームへ）', () => {
  for (const u of [`https://evil.example/laruHP/contacts?site=${SITE}`, `laruhp://open?path=${encodeURIComponent(`/laruHP/contacts?site=${SITE}`)}`,
    `//evil.example/laruHP/contacts?site=${SITE}`, '/laruHP/contacts?site=../../x', '/laruHP/plans', 'javascript:alert(1)', 42, null, 'x'.repeat(600)]) {
    assert.deepEqual(routeFromUrl(u), { kind: 'home' }, String(u));
  }
});

// larubot の知らせ（28 回目の 4 章。HP のサーバーが端末へ送る url）：受付・会話・記事の 1 件・予約表・タブ。cid＝知らせの会社
test('larubot の知らせ：受付・会話・記事の 1 件と予約表を、知らせの会社つきで開く', () => {
  assert.deepEqual(routeFromUrl('/laru/call/receptions/101?cid=cmp_a'), { kind: 'laru', target: 'call.reception', id: '101', cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl('/laru/chat/conversations/c_d2ViLXNhbXBsZQ?cid=cmp_a'), { kind: 'laru', target: 'chat.conversation', id: 'c_d2ViLXNhbXBsZQ', cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl('/laru/seo/articles/1?cid=cmp_a'), { kind: 'laru', target: 'seo.article', id: '1', cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl('/laru/call/bookings?cid=cmp_a'), { kind: 'laruScreen', screen: 'call.bookings', params: {}, cid: 'cmp_a' });
  // 予約 1 件・フォームの受付 1 件（larubot の 31 回目の 1-3）
  assert.deepEqual(routeFromUrl('/laru/call/bookings/123?cid=cmp_a'), { kind: 'laruScreen', screen: 'call.booking', params: { id: '123' }, cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl('/laru/chat/forms/r_45?cid=cmp_a'), { kind: 'laruScreen', screen: 'bot.crm.form_receipt', params: { id: 'r_45' }, cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl('/laru/chat/forms/a%2Fb?cid=cmp_a'), { kind: 'home' }, '形の違う id は開かない');
  assert.deepEqual(routeFromUrl('/laru/call/bookings/1/2'), { kind: 'home' });
  assert.deepEqual(routeFromUrl('/laru/chat?cid=cmp_a'), { kind: 'tab', tab: 'chat', cid: 'cmp_a' });
  // 月の上限の知らせ（「Web の返事 07」の 1 章）：そのサービスのプランの画面。知らない印なら、タブを開く
  assert.deepEqual(routeFromUrl('/laru/chat?cid=cmp_a&open=plans'), { kind: 'plans', service: 'bot', cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl('/laru/call?cid=cmp_a&open=plans'), { kind: 'plans', service: 'call', cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl('/laru/chat?cid=cmp_a&open=else'), { kind: 'tab', tab: 'chat', cid: 'cmp_a' });
  // 来店希望・予約の変更の知らせ（「Web の返事 08」の 4 章）：その 1 件。id が無い・形が違うときと、ほかのタブでは、タブを開く
  assert.deepEqual(routeFromUrl('/laru/chat?cid=cmp_a&open=visit&id=41'), { kind: 'laruScreen', screen: 'bot.crm.visit', params: { id: '41' }, cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl('/laru/chat?cid=cmp_a&open=visit'), { kind: 'tab', tab: 'chat', cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl('/laru/chat?cid=cmp_a&open=visit&id=..%2Fx'), { kind: 'tab', tab: 'chat', cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl('/laru/seo?cid=cmp_a&open=visit&id=41'), { kind: 'tab', tab: 'seo', cid: 'cmp_a' });
  // 連絡する日の朝（follow_day）：お客さまの名簿の、連絡する日が来ている方
  assert.deepEqual(routeFromUrl('/laru/chat?cid=cmp_a&open=follow'), { kind: 'laruScreen', screen: 'bot.crm.contacts', params: { follow: 'due' }, cid: 'cmp_a' });
  assert.deepEqual(routeFromUrl('/laru/call?cid=cmp_a&open=follow'), { kind: 'tab', tab: 'call', cid: 'cmp_a' });
  // 会社の無い知らせ（今までの形）は、いまの会社のまま
  assert.deepEqual(routeFromUrl('/laru/seo'), { kind: 'tab', tab: 'seo', cid: null });
  assert.deepEqual(routeFromUrl('/laru/call/receptions/7'), { kind: 'laru', target: 'call.reception', id: '7', cid: null });
});

test('larubot の知らせ：形の違う ID・会社は使わない（ID が違えばホーム、会社が違えば会社なし）', () => {
  for (const u of ['/laru/call/receptions/..%2F..%2Fx', '/laru/chat/conversations/a b', `/laru/seo/articles/${'x'.repeat(101)}`, '/laru/call/receptions/', '/laru/seo/articles/1/edit', '/laru/hp/sites/1']) {
    assert.deepEqual(routeFromUrl(u), { kind: 'home' }, u);
  }
  assert.deepEqual(routeFromUrl('/laru/call/receptions/9?cid=bad%20cid'), { kind: 'laru', target: 'call.reception', id: '9', cid: null });
  assert.deepEqual(routeFromUrl('https://evil.example/laru/call/receptions/9?cid=cmp_a'), { kind: 'home' });
});
