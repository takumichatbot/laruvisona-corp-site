import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bodyOf, changedBody, initialValues, isShown, parseScreen, validate, type BlockOf, type FieldOf } from '../mobile/src/laru-screens.ts';

// larubot.tokyo の 36 回目（出荷 366）：自動化のルールの添付ファイル（attachment＝files・1 つ／attachment_remove＝添付を外す）。
// 例は、添付の欄にかかわる所だけを抜き出したもの（欄の定義は元のまま）
const CID = 'cmp_a';
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Raw = Record<string, any>;
const R36 = JSON.parse(fs.readFileSync(new URL('./fixtures/larubot-screens-examples-reply36-excerpt-20261219.json', import.meta.url), 'utf8').replaceAll('{cid}', CID).replaceAll('{id}', '7')) as Raw;
const formOf = (i: number) => {
  const s = parseScreen(CID, R36.ship366[i].response.body);
  const f = s?.blocks.find((x): x is BlockOf<'form'> => x.type === 'form' && x.id === 'rule');
  assert.ok(f);
  return f;
};

test('新しいルール：添付ファイルは files（1 つ・8 MB・資料の形）で、「メールを送る」のときだけ出る。選ばなければ空の並びで送る', () => {
  const form = formOf(0);
  const att = form.fields.find((x): x is FieldOf<'files'> => x.key === 'attachment' && x.type === 'files');
  assert.ok(att);
  assert.equal(att.max, 1);
  assert.equal(att.maxMb, 8);
  assert.match(att.accept ?? '', /application\/pdf/);
  const v = { ...initialValues(form.fields), name: '資料のご案内', subject: '資料をお送りします' };
  assert.equal(isShown(att, v), true);
  assert.equal(isShown(att, { ...v, action_type: 'add_tag' }), false);
  assert.deepEqual(bodyOf(form.fields, v).attachment, [], '選ばなければ []（いまの添付のまま）');
  assert.deepEqual(bodyOf(form.fields, { ...v, attachment: ['f1'] }).attachment, ['f1']);
  assert.equal(validate(form.fields, { ...v, attachment: ['f1', 'f2'] }).attachment, '1 個までです。');
});

test('ルールを直す：添付を外すだけなら attachment_remove だけを送る（触っていない添付は送らない）', () => {
  const form = formOf(1);
  assert.ok(form.fields.some((x) => x.key === 'attachment_remove' && x.type === 'toggle'));
  assert.match(form.fields.find((x) => x.key === 'attachment')?.help ?? '', /いまの添付: 会社案内\.pdf/);
  const v = initialValues(form.fields);
  assert.deepEqual(changedBody(form.fields, v), {});
  assert.deepEqual(changedBody(form.fields, { ...v, attachment_remove: true }), R36.ship366[2].request.body.values);
  assert.deepEqual(changedBody(form.fields, { ...v, attachment: ['f9'] }), { attachment: ['f9'] });
});
