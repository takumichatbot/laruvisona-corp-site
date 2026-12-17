import test from 'node:test';
import assert from 'node:assert/strict';
import { PUSH_KINDS, isPushKind, mutedKinds, saveMuted, usersMuting } from '../lib/app-push-prefs.ts';
import { sendAppPushToUser } from '../lib/app-push.ts';

// アプリの通知：種類ごとの受け取り（90 の 18：laruhp_push_prefs）。SQL の check の種類と同じ 8 つ
test('種類：larubot の知らせの 5 つと HP の 3 つ（SQL の決まりと同じ）', () => {
  assert.deepEqual(PUSH_KINDS.map((k) => k.kind), ['reception', 'booking', 'needs_human', 'form', 'article_ready', 'hp_contact', 'hp_booking', 'hp_order']);
  assert.ok(isPushKind('hp_order') && !isPushKind('everything') && !isPushKind(null));
});

const db = (o: { muted?: unknown; error?: boolean; saved?: unknown[] }) => ({
  from: () => {
    const q = {
      select() { return q; }, eq() { return q; }, in() { return q; }, contains() { return q; }, limit() { return q; },
      upsert(v: unknown) { o.saved?.push(v); return Promise.resolve({ error: o.error ? { message: 'x' } : null }); },
      then(res: (v: unknown) => unknown) {
        if (o.error) return Promise.resolve({ data: null, error: { message: 'no table' } }).then(res);
        return Promise.resolve({ data: o.muted === undefined ? [] : [{ muted: o.muted, user_id: 'u1' }], error: null }).then(res);
      },
    };
    return q;
  },
}) as never;

test('止めている種類を読む：知らない値は捨てる。表が無い DB（今の形）では、どれも受け取る扱い', async () => {
  assert.deepEqual(await mutedKinds(db({ muted: ['booking', 'zzz', 'hp_order'] }), 'u1'), ['booking', 'hp_order']);
  assert.deepEqual(await mutedKinds(db({ error: true }), 'u1'), []);
  assert.deepEqual([...(await usersMuting(db({ error: true }), ['u1'], 'booking'))], []);
});

test('保存：重なりを除いて保存する', async () => {
  const saved: unknown[] = [];
  const r = await saveMuted(db({ saved }), 'u1', ['booking', 'booking', 'form']);
  assert.deepEqual(r, { ok: true, muted: ['booking', 'form'] });
  assert.deepEqual(saved, [{ user_id: 'u1', muted: ['booking', 'form'] }]);
});

test('HP の通知（問い合わせ・予約・注文）：その種類を止めている人へは送らない', async () => {
  let called = 0;
  const sender = async () => { called++; return 'sent' as const; };
  const r = await sendAppPushToUser('u1', { title: 't', body: 'b', url: '/laruHP/orders?siteId=x' }, db({ muted: ['hp_order'] }), sender, 'hp_order');
  assert.deepEqual(r, { sent: 0, failed: 0, skipped: 0, muted: true });
  assert.equal(called, 0);
});
