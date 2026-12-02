import test from 'node:test';
import assert from 'node:assert/strict';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  DELETION_POLICY, deletionState, manualContractBlock, refuseWhileDeleting, removeUserImages, startDeletion, userAlreadyGone,
} from '../lib/account-deletion';

/*
  アカウント削除の部品（2026-12-02・保留ブランチ hold/laruhp-account-deletion）。
  通しの確認（実サーバー・失敗の注入・入れ違い・外部の後始末）は tests/http/account-deletion-check.ts（隔離環境）。
*/

type Result = { data?: unknown; error?: { code?: string; message?: string; status?: number } | null };
/** from(...).select/eq/upsert/update(...).maybeSingle()/single() だけを持つ、表 1 つ分の偽物（結果を並べると、呼ばれた順に返す） */
function fakeTable(results: Result | Result[]) {
  const queue = Array.isArray(results) ? [...results] : null;
  const calls: unknown[][] = [];
  const chain: Record<string, unknown> = {};
  for (const m of ['select', 'eq', 'upsert', 'update', 'order']) chain[m] = (...a: unknown[]) => { calls.push([m, ...a]); return chain; };
  chain.maybeSingle = async () => {
    const r = queue ? (queue.shift() ?? {}) : (results as Result);
    return { data: r.data ?? null, error: r.error ?? null, status: r.error ? 404 : 200 };
  };
  chain.single = chain.maybeSingle;
  return { client: { from: (t: string) => { calls.push(['from', t]); return chain; } } as unknown as SupabaseClient, calls };
}

/** Storage の偽物（list は offset・limit どおりに返す。フォルダの行も混ぜる） */
function fakeStorage(names: string[], opts: { failRemoveAt?: number; removeNothing?: boolean; listError?: boolean; stolenOnce?: boolean } = {}) {
  const files = new Set(names);
  let removes = 0;
  const removedBatches: string[][] = [];
  const bucket = {
    list: async (prefix: string, o: { limit: number; offset: number }) => {
      if (opts.listError) return { data: null, error: { message: 'list failed' } };
      const under = [...files].filter((f) => f.startsWith(`${prefix}/`)).map((f) => f.slice(prefix.length + 1)).sort();
      return { data: [{ name: 'folder', id: null }, ...under.slice(o.offset, o.offset + o.limit).map((name) => ({ name, id: `id-${name}` }))], error: null };
    },
    remove: async (paths: string[]) => {
      removes++;
      removedBatches.push(paths);
      if (opts.failRemoveAt !== undefined && removes >= opts.failRemoveAt) return { data: null, error: { message: 'remove failed' } };
      if (opts.removeNothing) return { data: [], error: null };
      if (opts.stolenOnce && removes === 1) { for (const p of paths) files.delete(p); return { data: [], error: null }; }   // 別の削除が先に消した
      return { data: paths.filter((p) => files.delete(p)).map((name) => ({ name })), error: null };
    },
  };
  return { client: { storage: { from: () => bucket } } as unknown as SupabaseClient, files, removedBatches };
}

const U = '11111111-2222-4333-8444-555555555555';

test('方針 3（手動の契約）：既定は今の動き（止めない）。contact_first のときだけ、Stripe の ID が無く契約が続いている人を止める', () => {
  assert.equal(DELETION_POLICY.manualContract, 'allow');
  const manual = { stripe_customer_id: null, stripe_subscription_id: null, subscription_status: 'active' };
  assert.equal(manualContractBlock(manual), null);
  const hold = { manualContract: 'contact_first' } as const;
  assert.equal(manualContractBlock(manual, hold)?.error, 'manual_contract');
  assert.equal(manualContractBlock({ ...manual, subscription_status: 'trialing' }, hold)?.error, 'manual_contract');
  assert.equal(manualContractBlock({ ...manual, subscription_status: 'past_due' }, hold)?.error, 'manual_contract');
  assert.equal(manualContractBlock({ ...manual, subscription_status: 'canceled' }, hold), null);
  assert.equal(manualContractBlock({ ...manual, subscription_status: null }, hold), null);
  assert.equal(manualContractBlock({ ...manual, stripe_customer_id: 'cus_x' }, hold), null, 'Stripe の契約は、削除 API の Stripe の確認で扱う');
  assert.equal(manualContractBlock(null, hold), null);
});

test('削除の記録：表が無い（SQL 未適用）なら記録なしとして今までどおり。ほかの読めない失敗は ok: false（受け付けない側に倒す）', async () => {
  assert.deepEqual(await deletionState(fakeTable({ error: { code: 'PGRST205', message: "Could not find the table 'public.account_deletions'" } }).client, U), { ok: true, state: 'none', installed: false });
  assert.deepEqual(await deletionState(fakeTable({ error: { code: '42P01' } }).client, U), { ok: true, state: 'none', installed: false });
  assert.deepEqual(await deletionState(fakeTable({ error: { code: '57014', message: 'timeout' } }).client, U), { ok: false });
  assert.deepEqual(await deletionState(fakeTable({ data: null }).client, U), { ok: true, state: 'none', installed: true });
  assert.deepEqual(await deletionState(fakeTable({ data: { state: 'deleting' } }).client, U), { ok: true, state: 'deleting', installed: true });
  assert.deepEqual(await deletionState(fakeTable({ data: { state: 'completed' } }).client, U), { ok: true, state: 'completed', installed: true });
});

test('削除中・削除済みの記録があれば 423（409＝版の食い違い・403＝契約が要る、と重ねない）。読めなければ 503。記録が無ければ通す', async () => {
  assert.equal(await refuseWhileDeleting(fakeTable({ data: null }).client, U, '公開'), null);
  assert.equal(await refuseWhileDeleting(fakeTable({ error: { code: 'PGRST205' } }).client, U, '公開'), null);
  for (const state of ['deleting', 'completed']) {
    const res = await refuseWhileDeleting(fakeTable({ data: { state } }).client, U, '写真を追加');
    assert.equal(res?.status, 423);
    const body = await res!.json();
    assert.equal(body.code, 'account_deleting');
    assert.match(body.error, /アカウントの削除中のため、写真を追加できません/);   // 既存の画面は error をそのまま出す
  }
  const unknown = await refuseWhileDeleting(fakeTable({ error: { code: '57014' } }).client, U, 'サイトを作成');
  assert.equal(unknown?.status, 503);
  assert.equal((await unknown!.json()).code, 'deletion_state_unknown');
});

test('削除の開始：記録を書けたら続きの数を引き継ぐ。表が無ければ記録なしで進める。ほかの失敗では始めない', async () => {
  const ok = fakeTable({ data: { removed_images: 3 } });
  assert.deepEqual(await startDeletion(ok.client, U), { ok: true, tracked: true, removedImages: 3 });
  const upsert = ok.calls.find((c) => c[0] === 'upsert')!;
  assert.equal((upsert[1] as { state: string }).state, 'deleting');
  assert.deepEqual(upsert[2], { onConflict: 'user_id' });
  assert.deepEqual(await startDeletion(fakeTable({ error: { code: 'PGRST205' } }).client, U), { ok: true, tracked: false, removedImages: 0 });
  // 隔離環境の PostgREST 12.2.3：表が無いときの書き込みは 404 と空の本文（code なし）。読み出しで「表が無い」と確かめてから進める
  assert.deepEqual(await startDeletion(fakeTable([{ error: {} }, { error: { code: '42P01', message: 'relation "public.account_deletions" does not exist' } }]).client, U), { ok: true, tracked: false, removedImages: 0 });
  assert.deepEqual(await startDeletion(fakeTable([{ error: {} }, { data: null }]).client, U), { ok: false }, '表はあるのに書けない＝始めない');
  assert.deepEqual(await startDeletion(fakeTable({ error: { code: '23514' } }).client, U), { ok: false });
});

test('写真：利用者の場所（{利用者ID}/）の直下だけを、1000 件ずつ無くなるまで消す。フォルダの行は消す対象にしない', async () => {
  const names = Array.from({ length: 2500 }, (_, i) => `${U}/${String(i).padStart(5, '0')}.webp`);
  const other = 'aaaaaaaa-2222-4333-8444-555555555555/keep.webp';
  const s = fakeStorage([...names, other, 'library/construction/hero/0.webp']);
  assert.deepEqual(await removeUserImages(s.client, U), { ok: true, removed: 2500 });
  assert.deepEqual(s.removedBatches.map((b) => b.length), [1000, 1000, 500]);
  assert.ok(s.removedBatches.flat().every((p) => p.startsWith(`${U}/`) && !p.endsWith('/folder')));
  assert.deepEqual([...s.files].sort(), [other, 'library/construction/hero/0.webp'].sort(), 'ほかの利用者・共有の素材は残る');
  assert.deepEqual(await removeUserImages(s.client, U), { ok: true, removed: 0 }, '2 回目は何もしない（何度呼んでも同じ）');
});

test('写真：途中で失敗したら、それまでに消した数と ok: false を返す（次の呼び出しで続きから）', async () => {
  const names = Array.from({ length: 1500 }, (_, i) => `${U}/${i}.webp`);
  const s = fakeStorage(names, { failRemoveAt: 2 });
  assert.deepEqual(await removeUserImages(s.client, U), { ok: false, removed: 1000 });
  assert.equal(s.files.size, 500);
  assert.deepEqual(await removeUserImages(fakeStorage(names, { listError: true }).client, U), { ok: false, removed: 0 });
});

test('写真：消す指示が何も消さないときは、読み直して確かめる（別の削除が先に消した→成功・消えないまま→失敗。止まらずに回り続けない）', async () => {
  const names = [`${U}/a.webp`, `${U}/b.webp`];
  assert.deepEqual(await removeUserImages(fakeStorage(names, { stolenOnce: true }).client, U), { ok: true, removed: 0 });
  const stuck = fakeStorage(names, { removeNothing: true });
  assert.deepEqual(await removeUserImages(stuck.client, U), { ok: false, removed: 0 });
  assert.equal(stuck.removedBatches.length, 2);
});

test('利用者の削除が失敗に見えても、認証にもう居なければ（同時に押した別の削除が先に消した）消えたとみなす。分からないときは消えたとみなさない', async () => {
  const auth = (r: Result) => ({ auth: { admin: { getUserById: async () => r } } }) as unknown as SupabaseClient;
  assert.equal(await userAlreadyGone(auth({ data: { user: null }, error: { status: 404, code: 'user_not_found' } }), U), true);
  assert.equal(await userAlreadyGone(auth({ data: { user: { id: U } }, error: null }), U), false);
  assert.equal(await userAlreadyGone(auth({ data: { user: null }, error: { status: 500 } }), U), false);
});
