import test from 'node:test';
import assert from 'node:assert/strict';
import { COUNT_DAYS, dropOldEvents, PLACE_DAYS } from '../lib/event-retention.ts';
import { memDb, type MemRow } from './_mem-db.ts';

const NOW = new Date('2026-12-28T19:00:00Z'), ago = (d: number) => new Date(NOW.getTime() - d * 86_400_000).toISOString();
const ev = (id: string, days: number, o: MemRow = {}): MemRow => ({ id, site_id: 's', event_type: 'click', path: '/', scroll_depth: null, created_at: ago(days), ...o });

test('古い記録の片づけ：押した場所と深さは 60 日・画面が 90 日ずつ比べる数は 200 日。新しいものは消さない', async () => {
  const db = memDb({ heatmap_events: [
    ev('場所・新しい', 59), ev('場所・古い', 61), ev('下のページの場所・古い', 61, { path: '/menu' }),
    ev('深さ・新しい', 59, { event_type: 'scroll', scroll_depth: 75 }), ev('深さ・古い', 61, { event_type: 'scroll', scroll_depth: 75 }),
    ev('開いた・残す', 179, { event_type: 'scroll', scroll_depth: 0 }), ev('電話・残す', 180, { path: 'act:tel:/' }), ev('広告のリンク・残す', 61, { path: 'aff:x' }),
    ev('開いた・とても古い', 201, { event_type: 'scroll', scroll_depth: 0 }), ev('電話・とても古い', 201, { path: 'act:tel:/' }),
  ] });
  assert.deepEqual(await dropOldEvents(db, NOW), { removed: 5 });
  assert.deepEqual(db.tables.heatmap_events.map((r) => r.id), ['場所・新しい', '深さ・新しい', '開いた・残す', '電話・残す', '広告のリンク・残す']);
  assert.deepEqual(await dropOldEvents(db, NOW), { removed: 0 }, '2 回めは、何も消さない');
  // 画面が読む長さ（ヒートマップ 30 日・アクセス 90 日とその前の 90 日）より、長く残す
  assert.ok(PLACE_DAYS >= 30 * 2 && COUNT_DAYS >= 90 * 2 + 7);
});

test('古い記録の片づけ：表に届かないときは、そこで止めて知らせる', async () => {
  assert.deepEqual(await dropOldEvents(memDb({ heatmap_events: [ev('a', 300)] }, { fail: (t, op) => op === 'delete' }), NOW), { error: 'delete_failed' });
});
