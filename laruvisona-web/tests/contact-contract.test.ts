import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  escapeContactHtml,
  foldCrm,
  followAt,
  followDay,
  followOver,
  oldCrm,
  parseContactUpdate,
  parseContactSubmission,
  readContactBody,
} from '../lib/contact-contract.ts';

const valid = {
  siteId: '11111111-1111-4111-8111-111111111111',
  name: '齋藤 匠',
  email: 'USER@example.com',
  phone: '090-0000-0000',
  message: '相談です',
  type: 'contact',
  extraFields: { company: '株式会社テスト' },
};

test('問い合わせ契約は値を整形し、余分な型を通さない', () => {
  assert.deepEqual(parseContactSubmission(valid), {
    ...valid,
    email: 'user@example.com',
    abVariant: null,   // A/B テストで見せた案（送られなければ null。2026-12-17）
    items: null,       // 項目を自分で決めた欄だけ（いままでの欄は null。2026-12-27）
  });
  assert.throws(() => parseContactSubmission({ ...valid, type: 'admin' }));
  assert.throws(() => parseContactSubmission({ ...valid, extraFields: { x: { nested: true } } }));
  assert.throws(() => parseContactSubmission({ ...valid, message: 'x'.repeat(10001) }));
});

test('Content-Lengthが無い分割本文でも上限を超えたら読み切らない', async () => {
  const req = new Request('https://example.test/api/contact', {
    method: 'POST',
    body: JSON.stringify({ message: 'x'.repeat(2000) }),
  });
  await assert.rejects(() => readContactBody(req, 1000), /too_large/);
});

test('メールHTMLへ利用者のHTML・属性を実行可能な形で入れない', () => {
  const escaped = escapeContactHtml(`</td><img src=x onerror="alert(1)">&'`);
  assert.equal(escaped, '&lt;/td&gt;&lt;img src=x onerror=&quot;alert(1)&quot;&gt;&amp;&#39;');
  assert.doesNotMatch(escaped, /<img|"alert/);
  const route = fs.readFileSync(new URL('../app/api/contact/route.ts', import.meta.url), 'utf8');
  assert.match(route, /escapeContactHtml\(value\)/);
  assert.match(route, /const safeSiteName = escapeContactHtml\(site\.name\)/);
  assert.match(route, /const safeMessage = escapeContactHtml\(message \|\| ''\)/);
});

test('CRM列と削除権限を再現可能なSQLで管理する', () => {
  const sql = fs.readFileSync(new URL('../supabase/contacts_crm.sql', import.meta.url), 'utf8');
  for (const column of ['extra_fields', 'crm_status', 'crm_tags', 'crm_note', 'crm_followup_at']) {
    assert.match(sql, new RegExp(`add column if not exists ${column}`));
  }
  assert.match(sql, /for delete to authenticated/);
  assert.match(sql, /site_id in \(select id from public\.sites where user_id = auth\.uid\(\)\)/);
});

test('問い合わせ管理APIはDB失敗と更新0件を成功扱いにしない', () => {
  const src = fs.readFileSync(new URL('../app/api/contacts/route.ts', import.meta.url), 'utf8');
  assert.match(src, /if \(sitesError\)/);
  assert.match(src, /if \(contactsError\)/);
  assert.match(src, /\.select\('id'\)/);
  assert.match(src, /updated\.length !== 1/);
  assert.match(src, /deleted\.length !== 1/);
  assert.match(src, /database_error/);
});

test('問い合わせ管理の更新は許可した値と上限だけを受け付ける', () => {
  const id = valid.siteId;
  assert.deepEqual(parseContactUpdate({ id, read: true, crm_status: 'done', crm_tags: ['VIP'], crm_note: '対応済み', crm_followup_at: null }), {
    id,
    updates: { read: true, crm_status: 'done', crm_tags: ['VIP'], crm_note: '対応済み', crm_followup_at: null },
  });
  assert.throws(() => parseContactUpdate({ id, crm_status: 'deleted' }));
  assert.throws(() => parseContactUpdate({ id, crm_tags: Array(21).fill('x') }));
  assert.throws(() => parseContactUpdate({ id }));
  assert.throws(() => parseContactUpdate({ id, extra_patch: { crm_note: 'メモ' } }), /変更内容がありません/, 'extra_fields は、画面から書けない');
});

test('対応状態・メモ・連絡する日は 1 か所。前の CRM の画面の値は、列に重ねて片づける', () => {
  const none = { crm_status: 'new', crm_note: null, crm_followup_at: null };
  assert.equal(oldCrm({ ...none, extra_fields: { slot_id: 's1' } }), null, '前の値が無い行は、そのまま');
  assert.equal(oldCrm({ ...none, extra_fields: null }), null);
  // 問い合わせの画面では何もしていない → 前の CRM の値を使う。関係のない項目は残す
  assert.deepEqual(oldCrm({ ...none, extra_fields: { crm_status: '成約', crm_note: ' 見積もり済み ', followup_at: '2026-12-30', replies: [1] } }),
    { crm_status: 'done', crm_note: '見積もり済み', crm_followup_at: '2026-12-30T00:00:00.000Z', extra_fields: { replies: [1] } });
  // 問い合わせの画面・アプリで決めた値がある → そちら。メモは、どちらも残す
  assert.deepEqual(oldCrm({ crm_status: 'in_progress', crm_note: '電話した', crm_followup_at: '2027-01-05T01:00:00+00:00', extra_fields: { crm_status: 'NG', crm_note: '見積もり済み', followup_at: '2026-12-30' } }),
    { crm_status: 'in_progress', crm_note: '電話した\n---\n見積もり済み', crm_followup_at: '2027-01-05T01:00:00+00:00', extra_fields: {} });
  assert.deepEqual(oldCrm({ ...none, extra_fields: { crm_status: '？', crm_note: null, followup_at: 'いつか' } }), { ...none, extra_fields: {} }, '形の違う値');
  const row = { id: 'x', name: '花', ...none, extra_fields: { crm_status: '対応中' } };
  assert.deepEqual(foldCrm(row), { ...row, crm_status: 'in_progress', extra_fields: {} });
  // 画面が、前の置き場所を読み書きしない
  const crm = fs.readFileSync(new URL('../app/laruHP/crm/page.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(crm, /extra_patch|extra_fields\?\.(crm_|followup)/);
});

test('連絡する日：日本の日付で出す・変えていなければ時刻も残す・終わったものは期限に数えない', () => {
  assert.equal(followDay('2026-12-29T23:00:00+00:00'), '2026-12-30', '日本では 12/30 の朝 8 時');
  assert.equal(followDay(null), ''); assert.equal(followDay('x'), '');
  assert.equal(followAt('2026-12-30', '2026-12-29T23:00:00+00:00'), '2026-12-29T23:00:00+00:00');
  assert.equal(followAt('2027-01-04', '2026-12-29T23:00:00+00:00'), '2027-01-04T09:00:00+09:00');
  assert.equal(followAt('', '2026-12-29T23:00:00+00:00'), null);
  const now = new Date('2026-12-28T06:00:00Z'), late = { crm_followup_at: '2026-12-27T00:00:00Z' };
  assert.deepEqual([undefined, 'new', 'in_progress', 'done', 'lost'].map((crm_status) => followOver({ ...late, crm_status }, now)), [true, true, true, false, false]);
  assert.equal(followOver({ crm_status: 'new', crm_followup_at: '2026-12-29T00:00:00Z' }, now), false);
  assert.equal(followOver({ crm_status: 'new', crm_followup_at: null }, now), false);
});

test('一括更新も問い合わせIDを本文へ入れ、失敗分を成功表示しない', () => {
  const page = fs.readFileSync(new URL('../app/laruHP/contacts/page.tsx', import.meta.url), 'utf8');
  assert.match(page, /JSON\.stringify\(\{ id, crm_status: newStatus \}\)/);
  assert.match(page, /JSON\.stringify\(\{ id, crm_tags:/);
  assert.match(page, /results\[index\]\?\.ok/);
  assert.match(page, /選択を残しています/);
  assert.match(page, /入力内容は残っています/);
});
