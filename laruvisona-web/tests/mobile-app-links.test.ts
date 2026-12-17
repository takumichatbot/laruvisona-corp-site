import test from 'node:test';
import assert from 'node:assert/strict';
import { PAYMENTS_RETURN_URL, isPaymentsReturn } from '../mobile/src/app-links.ts';

// 決済の口座の登録から、アプリへ戻る口（2026-12-17）。HP の戻りのページ（/api/laru/payments/return/app）と同じ URL
test('決済の登録からの戻り：jp.laruvisona.laru://payments/return だけ（末尾の /・クエリ・# は許す）', () => {
  assert.equal(PAYMENTS_RETURN_URL, 'jp.laruvisona.laru://payments/return');
  for (const ok of [PAYMENTS_RETURN_URL, `${PAYMENTS_RETURN_URL}/`, `${PAYMENTS_RETURN_URL}?x=1`, `${PAYMENTS_RETURN_URL}#a`, 'JP.LARUVISONA.LARU://payments/return']) {
    assert.equal(isPaymentsReturn(ok), true, ok);
  }
  for (const ng of ['jp.laruvisona.laru://payments/returned', 'jp.laruvisona.laru://payments/', 'jp.laruvisona.laru://evil/return',
    'https://laruvisona.jp/api/laru/payments/return/app', 'jp.laruvisona.laru:payments/return', `${PAYMENTS_RETURN_URL}/x`, '', null, 42,
    `${PAYMENTS_RETURN_URL}?${'a'.repeat(3000)}`]) {
    assert.equal(isPaymentsReturn(ng), false, String(ng).slice(0, 80));
  }
});
