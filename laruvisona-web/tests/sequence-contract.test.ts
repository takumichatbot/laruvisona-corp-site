import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  fillSequence, fromStored, parseSequenceCreate, parseSequencePatch, parseSequenceSteps, sequenceTemplates, toStored,
} from '../lib/sequence-contract.ts';

const siteId = '11111111-1111-4111-8111-111111111111';

test('ステップ配信の入力は件数・長さ・間隔・開始条件を制限する', () => {
  const value = parseSequenceCreate({ siteId, name: ' お礼 ', trigger: 'booking', steps: [{ delay: 0, subject: ' 件名 ', body: ' 本文 ' }] });
  assert.equal(value.name, 'お礼');
  assert.equal(value.trigger, 'booking');
  assert.deepEqual(value.steps, [{ delay: 0, subject: '件名', body: '本文' }]);
  assert.match(value.id, /^[0-9a-f-]{36}$/);
  assert.throws(() => parseSequenceSteps([{ delay: 1, subject: 'a', body: 'b' }]));
  assert.throws(() => parseSequenceSteps(Array.from({ length: 21 }, () => ({ delay: 0, subject: 'a', body: 'b' }))));
  assert.throws(() => parseSequenceCreate({ siteId, name: 'x', trigger: 'unknown', steps: [{ delay: 0, subject: 'a', body: 'b' }] }));
});

test('更新は許可した4項目だけを受け付け、IDなどを上書きさせない', () => {
  assert.deepEqual(parseSequencePatch({ active: true }), { active: true });
  assert.throws(() => parseSequencePatch({ id: 'other' }));
  assert.throws(() => parseSequencePatch({ enrolledCount: 99 }));
  assert.throws(() => parseSequencePatch({ active: 'yes' }));
});

test('お客さまのお名前：{{name}} を置き換える。お名前の無い方は「お客様」（「お客様様」にしない）', () => {
  assert.equal(fillSequence('{{name}}様\n{{ name }} さん', ' 山田  花 '), '山田 花様\n山田 花 さん');
  assert.equal(fillSequence('{{name}}様・{{name}}', null), 'お客様・お客様');
});

test('「来店の次の日」は、表では予約のものとして持ち、最初のメールに印を付ける。画面には、元の形で返す', () => {
  const steps = [{ delay: 0, subject: 'a', body: 'b' }, { delay: 48, subject: 'c', body: 'd' }];
  const row = toStored('visit', steps);
  assert.deepEqual(row, { trigger: 'booking', steps: [{ ...steps[0], after: 'visit' }, steps[1]] });
  assert.deepEqual(fromStored({ id: 'x', ...row }), { id: 'x', trigger: 'visit', steps });
  for (const t of ['booking', 'contact_form', 'manual'] as const) { assert.deepEqual(toStored(t, steps), { trigger: t, steps }); assert.equal(fromStored({ trigger: t, steps }).trigger, t); }
  assert.deepEqual(fromStored({ trigger: 'booking', steps: null }), { trigger: 'booking', steps: [] });
});

test('よく使う形：そのまま送っても困らない文だけ。予約のページと口コミの URL は、あるときだけ入る', () => {
  const list = sequenceTemplates({ shop: '結い庵', reserve: 'https://yuian.example/reserve', review: 'https://search.google.com/local/writereview?placeid=x' });
  assert.deepEqual(list.map((t) => t.trigger), ['visit', 'booking', 'contact_form']);
  for (const t of [...list, ...sequenceTemplates({ shop: '結い庵' })]) {
    parseSequenceSteps(t.steps);
    for (const x of t.steps) assert.doesNotMatch(`${x.subject}${x.body}`, /…|\.\.\.|（ここに|○○|undefined|false/, t.name);
  }
  assert.match(list[0].steps[0].body, /昨日は、結い庵へお越しいただき/); assert.match(list[0].steps[0].body, /writereview/); assert.match(list[0].steps[1].body, /yuian\.example\/reserve/);
  assert.doesNotMatch(JSON.stringify(sequenceTemplates({ shop: '結い庵' })), /https:|感想を|こちらから/);
});

test('設定APIはsettings_json全体を書き戻さず、更新0件とDB失敗を成功にしない', () => {
  const route = fs.readFileSync(new URL('../app/api/sequences/route.ts', import.meta.url), 'utf8');
  assert.match(route, /from\('hp_sequences'\)/);
  assert.doesNotMatch(route, /from\('sites'\)\.update|Date\.now\(\)\.toString/);
  assert.match(route, /data\?\.length !== 1/);
  assert.match(route, /parseSequencePatch/);
  assert.match(route, /rpc\('laruhp_sequence_set_active'/);
  assert.match(route, /rpc\('laruhp_sequence_delete'/);
});

test('配信実行はDBで排他取得し、同じ段を同じキーで送り、結果をDBへ確定する', () => {
  const route = fs.readFileSync(new URL('../app/api/sequences/execute/route.ts', import.meta.url), 'utf8');
  assert.match(route, /rpc\('laruhp_sequence_claim'/);
  assert.match(route, /idempotencyKey: `sequence-/);
  assert.match(route, /rpc\('laruhp_sequence_finish'/);
  assert.match(route, /sequenceMail\(/); assert.match(route, /List-Unsubscribe-Post/);
  assert.doesNotMatch(route, /limit\(500\)/);
  assert.doesNotMatch(route, /extra_fields/);
});

test('SQLは設定・進行・配信結果を分離し、期限順の排他取得と有限再試行を持つ', () => {
  const sql = fs.readFileSync(new URL('../supabase/hp_sequences.sql', import.meta.url), 'utf8');
  assert.match(sql, /create table if not exists public\.hp_sequences/);
  assert.match(sql, /create table if not exists public\.hp_sequence_enrollments/);
  assert.doesNotMatch(sql, /on conflict\(sequence_id,contact_id\)/);
  assert.match(sql, /on conflict\(site_id,sequence_id,contact_id\) do nothing returning id into v_id/);
  assert.match(sql, /create table if not exists public\.hp_sequence_deliveries/);
  assert.match(sql, /for update of e skip locked/i);
  assert.match(sql, /unique\(enrollment_id,step_index\)/);
  assert.match(sql, /v_attempt>=5/);
  assert.match(sql, /stale_claim/);
  assert.match(sql, /laruhp_sequence_set_active/);
  assert.match(sql, /deleted_at/);
  assert.match(sql, /revoke all on function public\.laruhp_sequence_claim/);
  const runner = fs.readFileSync(new URL('../supabase/run-sql-regression.sh', import.meta.url), 'utf8');
  assert.match(runner, /hp_sequences\.sql/);
  assert.match(runner, /hp_sequences_regression\.sql/);
});

test('問い合わせを保存したあとに送り始め、選んで送るのも、自分のサイトに閉じる', () => {
  const contact = fs.readFileSync(new URL('../app/api/contact/route.ts', import.meta.url), 'utf8');
  assert.match(contact, /enrollContact\(supabase, siteId, contactRow\.id, contactTrigger\)/);
  assert.doesNotMatch(contact, /_seq_id|_seq_next/);
  const manual = fs.readFileSync(new URL('../app/api/sequences/enroll/route.ts', import.meta.url), 'utf8');
  // 本人（会社）の絞り込みは siteOwner（今の形は user_id、LARU アカウントの形は company_public_id。2026-12-15 つなぎ替え）
  assert.match(manual, /\.eq\(owner\.column, owner\.value\)/);
  assert.match(manual, /from\('contacts'\)\.select\('id,email'\)\.eq\('id', contactId\)\.eq\('site_id', siteId\)/);
});

test('管理画面は端末依存の絵文字を使わず、手動登録を実際のAPIへ送る', () => {
  const page = fs.readFileSync(new URL('../app/laruHP/sequences/page.tsx', import.meta.url), 'utf8');
  assert.doesNotMatch(page, /🗑️|✉️|⚠️|⏸|▶/);
  assert.match(page, /fetch\('\/api\/sequences\/enroll'/);
  assert.match(page, /grid-cols-1 sm:grid-cols-2/);
});
