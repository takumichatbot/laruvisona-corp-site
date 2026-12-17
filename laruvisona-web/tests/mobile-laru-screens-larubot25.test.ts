import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { blankItem, bodyOf, initialValues, parseField, validate, type FieldOf, type Values } from '../mobile/src/laru-screens.ts';

// larubot の 25 回目（12/17 18:34 に本番）：ルールの項目に required。「なら」（to）と、ルールの部署から "" を外した。
// 例は fixtures/larubot-rules-fields-reply25-20261217.json（本物のコードの答え。ルールの 6 つの項目と、担当者の部署）
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const EX = JSON.parse(fs.readFileSync(new URL('./fixtures/larubot-rules-fields-reply25-20261217.json', import.meta.url), 'utf8')) as Record<string, any>;
const rules = parseField({ key: 'rules', type: 'repeat', label: 'ルール（上から順に見ます）', max: 20, item_label: 'label', fields: EX['rules.fields'], value: [] }) as FieldOf<'repeat'>;
const fields = [rules];

test('足したばかりのルール：もし・部署・印・なら は null（選んでいない）。送る前に「もし」だけを止める', () => {
  assert.ok(rules);
  const item = blankItem(rules);
  assert.deepEqual([item.kind, item.department, item.mark, item.to], [null, null, null, null], '"" の選び先が無いので、選んだことにしない');
  const v: Values = { rules: [item] };
  assert.deepEqual(validate(fields, v), { 'rules.0.kind': '選んでください。' }, 'ほかの項目は、まだ出ていない（show_if）ので止めない');
});

test('「もし」を選んだら、そのとき出る項目だけを止める（言葉・なら／部署／印）', () => {
  const row = (kind: string, extra: Values = {}) => ({ rules: [{ ...blankItem(rules), kind, ...extra }] });
  assert.deepEqual(validate(fields, row('keyword')), { 'rules.0.word': '入れてください。', 'rules.0.to': '選んでください。' });
  assert.deepEqual(validate(fields, row('department')), { 'rules.0.department': '選んでください。' });
  assert.deepEqual(validate(fields, row('escalation')), { 'rules.0.mark': '選んでください。', 'rules.0.to': '選んでください。' });
  assert.deepEqual(validate(fields, row('case_assignee')), {}, '案件の担当者：ほかに選ぶものは無い');
  const ok = row('keyword', { word: '見積', to: 'dept:受付' });
  assert.deepEqual(validate(fields, ok), {});
  assert.deepEqual(bodyOf(fields, ok).rules, [{ kind: 'keyword', word: '見積', to: 'dept:受付', label: '' }]);
});

test('担当者の部署は "" ＝「（なし）」のまま（選んでいない扱いにしない）', () => {
  const dept = parseField(EX['staff.fields の department']) as FieldOf<'select'>;
  assert.equal(dept.value, '', 'null で届いても、「（なし）」を選んだものとして扱う');
  assert.deepEqual(initialValues([dept]), { department: '' });
  assert.deepEqual(validate([dept], { department: '' }), {});
});
