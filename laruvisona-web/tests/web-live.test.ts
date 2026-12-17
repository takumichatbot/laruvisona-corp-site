import test from 'node:test';
import assert from 'node:assert/strict';
import { diffRows, liveChannel, matchesFilter, type LivePayload } from '../lib/hp-account/web-live.ts';

// LARU アカウントの形の Web：Realtime の代わりの読み直し（lib/hp-account/web-live.ts）。2026-12-17

test('比べる：新しい行は古い順・変わった行は前の中身つき・消えた行は知らせない', () => {
  const first = diffRows(new Map(), [{ id: 'c2', n: 2 }, { id: 'c1', n: 1 }]);
  assert.deepEqual(first.inserted.map((r) => r.id), ['c1', 'c2']);
  const second = diffRows(first.next, [{ id: 'c4', n: 4 }, { id: 'c3', n: 3 }, { id: 'c2', n: 20 }]);
  assert.deepEqual(second.inserted.map((r) => r.id), ['c3', 'c4'], '古い順（画面は先頭に足すので、新しい順に並ぶ）');
  assert.deepEqual(second.updated.map((u) => [u.row.id, u.old?.n]), [['c2', 2]]);
  assert.equal(second.next.has('c1'), false);
});

test('filter：列=eq.値 だけを見る', () => {
  assert.equal(matchesFilter({ site_id: 's1' }, 'site_id=eq.s1'), true);
  assert.equal(matchesFilter({ site_id: 's2' }, 'site_id=eq.s1'), false);
  assert.equal(matchesFilter({ site_id: 's2' }), true);
});

test('channel：最初は覚えるだけ。次から新着と変わった行を、Realtime と同じ形で渡す。見えないときは読まない・止めたら読まない', async () => {
  let contacts: Array<Record<string, unknown>> = [{ id: 'c1', site_id: 's1', type: 'contact' }];
  let sites: Array<Record<string, unknown>> = [{ id: 's1', view_count: 10 }];
  const fetched: string[] = [];
  let visible = true;
  let ticker: (() => void) | null = null;
  const ch = liveChannel({
    fetchJson: async (url) => { fetched.push(url); return url.startsWith('/api/contacts') ? { contacts } : { sites }; },
    every: (fn) => { ticker = fn; return () => { ticker = null; }; },
    visible: () => visible,
    onVisible: () => () => {},
  });
  const got: LivePayload[] = [];
  const bookings: LivePayload[] = [];
  ch.on('postgres_changes', { event: 'INSERT', table: 'contacts' }, (p) => got.push(p))
    .on('postgres_changes', { event: 'INSERT', table: 'contacts', filter: 'site_id=eq.s2' }, (p) => bookings.push(p))
    .on('postgres_changes', { event: 'UPDATE', table: 'sites' }, (p) => got.push(p))
    .on('presence', { event: 'sync' }, () => assert.fail('postgres_changes 以外は受けない'))
    .subscribe();
  await ch._poll();
  assert.equal(got.length, 0, '最初は覚えるだけ');
  assert.deepEqual(fetched, ['/api/contacts?limit=50', '/api/sites']);

  contacts = [{ id: 'c3', site_id: 's2', type: 'booking' }, { id: 'c2', site_id: 's1', type: 'contact' }, ...contacts];
  sites = [{ id: 's1', view_count: 12 }];
  await ch._poll();
  assert.deepEqual(got.map((p) => [p.eventType, p.table, p.new.id]), [['INSERT', 'contacts', 'c2'], ['INSERT', 'contacts', 'c3'], ['UPDATE', 'sites', 's1']]);
  assert.equal(got[2].new.view_count, 12);
  assert.equal(got[2].old?.view_count, 10);
  assert.deepEqual(bookings.map((p) => p.new.id), ['c3'], 'filter に合う行だけ');

  visible = false;
  const before = fetched.length;
  await ch._poll();
  assert.equal(fetched.length, before, 'タブが見えていないときは読まない');
  visible = true;

  assert.ok(ticker, '間隔で読み直す');
  await ch.unsubscribe();
  assert.equal(ticker, null, '止めたら間隔の読み直しも止める');
  contacts = [{ id: 'c9', site_id: 's1' }, ...contacts];
  await ch._poll();
  assert.equal(got.length, 3, '止めたあとは知らせない');
});

test('channel：読めないとき（503・形の違い）は何もしない', async () => {
  let fail = true;
  const got: LivePayload[] = [];
  const ch = liveChannel({
    fetchJson: async () => { if (fail) throw new Error('503'); return { contacts: 'x' }; },
    every: () => () => {},
    visible: () => true,
    onVisible: () => () => {},
  });
  ch.on('postgres_changes', { event: 'INSERT', table: 'contacts' }, (p) => got.push(p)).subscribe();
  await ch._poll();
  fail = false;
  await ch._poll();
  assert.equal(got.length, 0);
});
