import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { isCheckRef } from '../lib/scheduling/config';
import { isCheckCall } from '../lib/scheduling/notify';
import { memDb } from './_mem-db';

/* larubot の自動の確認の電話（ref が check: で始まる）：朝 4 時台に取って、同じ電話の中で取り消す。お店に知らせない。2027-01-01（larubot の「Web の返事 26」） */
const ID = 'aaaaaaaa-1111-4111-8111-111111111111', S = 's1';
const db = (first: Record<string, unknown>) => memDb({ hp_booking_events: [{ site_id: S, appointment_id: ID, revision: 1, snapshot: first }, { site_id: S, appointment_id: ID, revision: 2, snapshot: { via: 'web' } }] }) as never;

test('番号の見分け：check: で始まるものだけ。ふつうの電話・チャット・番号なしは、いままでどおり知らせる', () => {
  for (const x of ['check:call:20270101-1', 'check:']) assert.equal(isCheckRef(x), true, x);
  for (const x of ['call:abc', 'conv:1', 'call:check:1', 'CHECK:call:1', '', null, undefined, 1]) assert.equal(isCheckRef(x), false, String(x));
});
test('取り消し・日時の変更の知らせも：番号は、はじめの控えから読む', async () => {
  const on = db({ via: 'call', ref: 'check:call:1' }), off = db({ via: 'call', ref: 'call:1' });
  assert.equal(await isCheckCall(on, S, { appointment_id: ID, revision: 1, snapshot: { ref: 'check:call:1' } }), true);
  assert.equal(await isCheckCall(on, S, { appointment_id: ID, revision: 2, snapshot: {} }), true);
  assert.equal(await isCheckCall(off, S, { appointment_id: ID, revision: 1, snapshot: { ref: 'call:1' } }), false);
  assert.equal(await isCheckCall(off, S, { appointment_id: ID, revision: 2, snapshot: {} }), false);
  assert.equal(await isCheckCall(off, S, { appointment_id: 'ほかの予約', revision: 2, snapshot: null }), false);
});
test('知らせる処理の、いちばん前で止める（自動のメール・予定表・ショートメッセージより先）。済みの印は付ける（送り直しにも回さない）', () => {
  const src = readFileSync(new URL('../lib/scheduling/notify.ts', import.meta.url), 'utf8'), at = src.indexOf('if (await isCheckCall(db, siteId, event))');
  assert.ok(at > 0);
  for (const later of ['followBooking(db', 'customerSoon(db', 'calendarSoon(db', 'resend.emails.send(', 'smsNotice(db', 'sendSiteWebPush(db', 'sendSiteAppPush(db']) assert.ok(src.indexOf(later) > at, later);
  assert.match(src.slice(at, at + 420), /notified: true, owner_notified: true, customer_notified: true/);
});
