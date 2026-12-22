import { test } from 'node:test';
import assert from 'node:assert/strict';
import { daysFromJa, formatHours, hoursFromRows, hoursLine, hoursText, parseHours, timesFromJa } from '../lib/opening-hours';

test('保存してある形（Mo-Fr 09:00-18:00）を、曜日と時刻に分けて、同じ意味で戻す', () => {
  assert.deepEqual(parseHours('Mo-Fr 09:00-18:00'), { days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '09:00', closes: '18:00' });
  assert.deepEqual(parseHours(' Sa,Su  9:30 - 24:00 '), { days: ['Sa', 'Su'], opens: '09:30', closes: '00:00' });
  assert.deepEqual(parseHours('Sa-Mo 18:00-02:00')?.days, ['Mo', 'Sa', 'Su'], '週をまたぐ');
  for (const s of ['Mo-Fr 09:00-18:00', 'Sa,Su 10:00-17:00', 'Mo,We-Fr 09:00-12:00', 'Mo-Su 00:00-23:59']) assert.equal(formatHours(parseHours(s)!), s);
  for (const bad of ['月〜金 9時から', 'Mo-Fr', '', null, 'Mo-Fr 09:00-09:00', 'Mo-Fr 24:30-25:00', 'Xx 09:00-18:00']) assert.equal(parseHours(bad), null, String(bad));
});

test('人が読む形：続いた曜日・毎日・夜中の 0 時を過ぎる店', () => {
  assert.equal(hoursText({ days: ['Mo', 'Tu', 'We', 'Th', 'Fr'], opens: '09:00', closes: '18:00' }), '月〜金 9:00〜18:00');
  assert.equal(hoursLine('Sa,Su 10:00-17:00'), '土・日 10:00〜17:00');
  assert.equal(hoursLine('Mo-Su 18:00-02:00'), '毎日 18:00〜翌2:00');
  assert.equal(hoursLine('Mo-Sa 17:00-00:00'), '月〜土 17:00〜24:00');
  assert.equal(hoursLine('Mo,We,Fr 09:00-12:00'), '月・水・金 9:00〜12:00');
  assert.equal(hoursLine('年末は休みます'), '年末は休みます', '読めない形は、そのまま');
});

test('サイトに書いてある営業時間を読む。読めないものは、推測しない', () => {
  assert.deepEqual(daysFromJa('月〜金'), ['Mo', 'Tu', 'We', 'Th', 'Fr']);
  assert.deepEqual(daysFromJa('月曜日・水曜・金'), ['Mo', 'We', 'Fr']);
  assert.deepEqual(daysFromJa('土日祝'), ['Sa', 'Su']);
  assert.deepEqual(daysFromJa('平日'), ['Mo', 'Tu', 'We', 'Th', 'Fr']);
  assert.deepEqual(daysFromJa('毎日')?.length, 7);
  assert.equal(daysFromJa('営業時間'), null); assert.equal(daysFromJa('祝日'), null); assert.equal(daysFromJa('第2月曜'), null);
  assert.deepEqual(timesFromJa('10:00〜19:00'), [{ opens: '10:00', closes: '19:00' }]);
  assert.deepEqual(timesFromJa('午前9時〜午後7時半'), [{ opens: '09:00', closes: '19:30' }]);
  assert.deepEqual(timesFromJa('9:00〜12:00／14:00〜18:30（最終受付 18:00）'), [{ opens: '09:00', closes: '12:00' }, { opens: '14:00', closes: '18:30' }]);
  assert.deepEqual(timesFromJa('18:00〜26:00'), [{ opens: '18:00', closes: '02:00' }]);
  assert.equal(timesFromJa('10時から売り切れまで'), null); assert.equal(timesFromJa('要予約'), null);
});

test('サイトの行をまとめる：同じ時間の曜日は 1 行に・休みは飛ばす・1 つでも読めなければ全部やめる', () => {
  const week = ['月', '火', '水', '木', '金'].map((day) => ({ day, hours: '10:00〜19:00', closed: false }));
  assert.deepEqual(hoursFromRows([...week, { day: '土', hours: '10:00〜17:00', closed: false }, { day: '日', hours: '', closed: true }]), ['Mo-Fr 10:00-19:00', 'Sa 10:00-17:00']);
  assert.deepEqual(hoursFromRows([{ day: '定休日', hours: '水曜日' }, { day: '木〜火', hours: '11:00〜20:00' }]), ['Mo,Tu,Th-Su 11:00-20:00']);
  assert.equal(hoursFromRows([{ day: '月〜金', hours: '10:00〜19:00' }, { day: '土', hours: 'ご相談ください' }]), null);
  assert.equal(hoursFromRows([]), null); assert.equal(hoursFromRows([{ day: '日', hours: '', closed: true }]), null);
});
