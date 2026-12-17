import test from 'node:test';
import assert from 'node:assert/strict';
import { BROWSER_RETURN_URL, PAYMENTS_RETURN_URL, isBrowserReturn } from '../mobile/src/app-links.ts';

// 決済の口座の登録から、アプリへ戻る口（2026-12-17）。HP の戻りのページ（/api/laru/payments/return/app）と同じ URL
test('アプリの中のブラウザからの戻り：payments/return と browser/return だけ（末尾の /・クエリ・# は許す）', () => {
  assert.equal(PAYMENTS_RETURN_URL, 'jp.laruvisona.laru://payments/return');
  assert.equal(BROWSER_RETURN_URL, 'jp.laruvisona.laru://browser/return');
  for (const ok of [PAYMENTS_RETURN_URL, `${PAYMENTS_RETURN_URL}/`, `${PAYMENTS_RETURN_URL}?x=1`, `${PAYMENTS_RETURN_URL}#a`, 'JP.LARUVISONA.LARU://payments/return', BROWSER_RETURN_URL, `${BROWSER_RETURN_URL}?gsc=1`]) {
    assert.equal(isBrowserReturn(ok), true, ok);
  }
  for (const ng of ['jp.laruvisona.laru://payments/returned', 'jp.laruvisona.laru://payments/', 'jp.laruvisona.laru://evil/return', 'jp.laruvisona.laru://browser/open',
    'https://laruvisona.jp/api/laru/payments/return/app', 'jp.laruvisona.laru:payments/return', `${PAYMENTS_RETURN_URL}/x`, '', null, 42,
    `${PAYMENTS_RETURN_URL}?${'a'.repeat(3000)}`]) {
    assert.equal(isBrowserReturn(ng), false, String(ng).slice(0, 80));
  }
});
