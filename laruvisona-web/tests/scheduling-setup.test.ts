import test from 'node:test';
import assert from 'node:assert/strict';
import { bookingPublicUrl, hasSchedule, installSchedule } from '../lib/scheduling/setup.ts';
import { bookingState, checkPublishReadiness } from '../lib/publish-readiness.ts';
import { BLOCK_DEFS, fieldShown, fieldValue, optionsOf } from '../lib/studio-schema.ts';
import type { Block } from '../types/laruHP.ts';

test('予約共有URLは主独自ドメイン、なければ日本語を符号化した公開パス', () => {
  assert.equal(bookingPublicUrl({slug:'日本語', custom_domain:'salon.example'}), 'https://salon.example/reserve');
  const path = new URL(bookingPublicUrl({slug:'日本語'}));
  assert.equal(decodeURIComponent(path.pathname), '/hp/日本語/reserve');
  assert.equal(path.search, '');
});
const page = (id: string, ...blocks: Block[]) => ({ id, name: id, path: '/', blocks, seo: {} as never });
const hero: Block = { id: 'h', type: 'hero', data: { heading: '残す文章' } };
const ask: Block = { id: 'b', type: 'booking', data: { mode: 'simple', heading: 'ご予約の相談', buttonColor: '#123456' } };

test('予約の欄を用意する：予約の節があれば、どのページのものでも、受け方だけを替える（文・色・場所はそのまま。元の配列は書き換えない）', () => {
  const pages = [page('top', hero), page('yoyaku', ask)], r = installSchedule(pages, 'new');
  assert.deepEqual(r.at, { page: 1, block: 'b' }); assert.equal(r.pages[0], pages[0]); assert.deepEqual(r.pages[1].blocks, [{ ...ask, data: { ...ask.data, mode: 'schedule' } }]);
  assert.equal(ask.data.mode, 'simple'); assert.equal(hasSchedule(pages), false); assert.equal(hasSchedule(r.pages), true); assert.deepEqual(installSchedule(r.pages, 'new2'), r, '何回押しても増えない');
  // 2 つのページにあるときは、どちらも同じ受け方に（片方だけ「希望の日時」のまま残らない）
  assert.ok(installSchedule([page('top', hero, { ...ask, id: 'b0' }), page('yoyaku', ask)], 'x').pages.every((p) => p.blocks.filter((b) => b.type === 'booking').every((b) => b.data.mode === 'schedule')));
});
test('予約の節が無いときは、1 ページ目の最後に足す。色は、サイトの配色に合わせる', () => {
  const pages = [page('top', hero), page('about')], r = installSchedule(pages, 'booking-new');
  assert.deepEqual(r.at, { page: 0, block: 'booking-new' }); assert.equal(r.pages[0].blocks.length, 2); assert.equal(r.pages[1], pages[1]);
  assert.equal(r.pages[0].blocks[1].data.mode, 'schedule'); assert.deepEqual((r.pages[0].blocks[1].data as { colorRoles?: { buttonColor?: string } }).colorRoles?.buttonColor, 'accent');
  assert.deepEqual(installSchedule(r.pages, 'another').pages, r.pages); assert.deepEqual(installSchedule([], 'x'), { pages: [], at: null });
});
test('公開の準備：空いている時間から選ぶ予約の欄があるのに、受け付けが始まっていなければ知らせる。その形でない・分からないときは、何も言わない', () => {
  const items = (blocks: Block[], booking?: Parameters<typeof checkPublishReadiness>[0]['booking']) => checkPublishReadiness({ name: '結い庵', pages: [page('top', ...blocks)] as never, booking }).filter((i) => i.id === 'booking');
  const open: Block = { ...ask, data: { ...ask.data, mode: 'schedule' } };
  assert.deepEqual(items([open], 'none').map((i) => [i.ok, i.level]), [[false, 'must']]); assert.match(items([open], 'none')[0].detail, /営業時間・担当者・メニューを決めて/); assert.match(items([open], 'off')[0].detail, /いまは止めています/); assert.equal(items([open], 'on')[0].ok, true);
  assert.deepEqual([items([ask], 'none'), items([open]), items([open], null), items([hero], 'off')], [[], [], [], []]);
  assert.deepEqual([bookingState({ version: 0, config: { enabled: false } }), bookingState({ version: 3, config: { enabled: true } }), bookingState({ version: 3, config: { enabled: false } }), bookingState({}), bookingState(null)], ['none', 'on', 'off', null, null]);
});
test('予約の受け方：前の「固定枠カレンダー」は、いま使っている節にだけ出る。書いていなければ「希望の日時」。使わない項目は出さない', () => {
  const mode = BLOCK_DEFS.booking.fields.find((f) => f.key === 'mode')!, values = (v: unknown) => optionsOf(mode, v).map((o) => o.value);
  assert.deepEqual(values('simple'), ['simple', 'schedule']); assert.deepEqual(values(undefined), ['simple', 'schedule']); assert.deepEqual(values('calendar'), ['simple', 'schedule', 'calendar']);
  assert.equal(fieldValue({ id: 'b', type: 'booking', data: {} }, mode), 'simple');
  const shown = (data: Record<string, unknown>) => BLOCK_DEFS.booking.fields.filter((f) => fieldShown(f, data)).map((f) => f.key);
  assert.deepEqual(shown({ mode: 'schedule' }), ['mode', 'heading', 'bgColor', 'buttonColor']); assert.deepEqual(shown({}), ['mode', 'heading', 'subtext', 'serviceTypes', 'timeSlots', 'buttonText', 'bgColor', 'buttonColor']); assert.deepEqual(shown({ mode: 'calendar' }), shown({}));
  // 前の「画面下の予約ボタン」は、使っている節にだけ（新しくは、サイト全体の「スマホの下に出すボタン」。lib/quick-bar.ts）
  assert.deepEqual(shown({ stickyCta: true }).filter((k) => k.startsWith('sticky')), ['stickyCta', 'stickyCtaText']);
});
