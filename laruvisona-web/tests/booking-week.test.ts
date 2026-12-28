import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { markOf, weekOf } from '../components/scheduling/week-days';
import { defaultSchedule, defaultWeekly, type ScheduleConfig } from '../lib/scheduling/config';
import { openDays } from '../lib/scheduling/open-days';

/* お客さまの予約のページの、週の表（lib/scheduling/open-days.ts・components/scheduling）。2026-12-28 */
const config: ScheduleConfig = {
  ...defaultSchedule(), enabled: true, advanceDays: 10, daysOff: ['2027-01-06'],
  weekly: defaultWeekly().map((x, d) => (d === 0 ? [] : x)),
  staff: [{ id: 'a', name: '志野', weekly: defaultWeekly(), daysOff: [] }, { id: 'b', name: '早坂', weekly: defaultWeekly(), daysOff: ['2027-01-07'] }],
  services: [{ id: 's', name: 'カット', duration: 60, buffer: 0, price: 6600, staffIds: ['a', 'b'], resourceIds: [] }],
};
const row = (day: string, hm: string) => ({ starts_at: `${day}T${hm}:00.000Z`, ends_at: `${day}T${hm}:30.000Z` });
function db(rows: Record<string, ReturnType<typeof row>[]>, o: { fail?: string } = {}) {
  const asked: Array<Record<string, unknown>> = [];
  return { asked, from: undefined as never, rpc: (async (name: string, a: Record<string, unknown>) => { asked.push({ name, ...a }); return o.fail === a.p_day ? { data: null, error: { code: 'X' } } : { data: rows[String(a.p_day)] ?? [], error: null }; }) as never };
}

test('続きの何日か：お休みと期間の外は、問い合わせずに分かる。同じ時間は 1 つに', async () => {
  const d = db({ '2027-01-05': [row('2027-01-05', '01:00'), row('2027-01-05', '01:00'), row('2027-01-05', '02:00')], '2027-01-08': [] });
  const list = await openDays(d, 'site', config, { serviceId: 's', from: '2027-01-03', days: 9 }, '2027-01-04');   // 1/3 は日曜、今日は 1/4（月）
  assert.deepEqual(list.map((x) => `${x.day.slice(8)} ${x.state} ${x.slots.length}`), ['03 out 0', '04 open 0', '05 open 2', '06 closed 0', '07 open 0', '08 open 0', '09 open 0', '10 closed 0', '11 open 0']);
  assert.deepEqual(list[2].slots.map((s) => s.startsAt.slice(11, 16)), ['01:00', '02:00']); assert.deepEqual(d.asked.map((a) => a.p_day), ['2027-01-04', '2027-01-05', '2027-01-07', '2027-01-08', '2027-01-09', '2027-01-11'], 'お休みの日は問い合わせない');
  assert.ok(d.asked.every((a) => a.name === 'hp_schedule_slots' && a.p_site === 'site' && a.p_service === 's' && a.p_staff === null && a.p_ignore === null));
});
test('担当者をしぼると、その人のお休みは「お休み」。受け付ける期間の先は「期間の外」。読めないときは、空きが無いことにしない', async () => {
  const one = await openDays(db({}), 'site', config, { serviceId: 's', staffId: 'b', from: '2027-01-07', days: 2 }, '2027-01-04'); assert.deepEqual(one.map((x) => x.state), ['closed', 'open']);
  const far = await openDays(db({}), 'site', config, { serviceId: 's', from: '2027-01-14', days: 3 }, '2027-01-04'); assert.deepEqual(far.map((x) => x.state), ['open', 'out', 'out']);
  await assert.rejects(openDays(db({}, { fail: '2027-01-05' }), 'site', config, { serviceId: 's', from: '2027-01-04', days: 7 }, '2027-01-04'));
});
test('印：3 枠からは ○、1〜2 枠は △、無ければ ×。お休み・期間の外は、読み上げでも分かる', () => {
  const at = (state: 'open' | 'closed' | 'out', n: number) => markOf({ day: '2027-01-05', state, slots: Array.from({ length: n }, () => ({ startsAt: '', endsAt: '' })) });
  assert.deepEqual([at('open', 3), at('open', 2), at('open', 1), at('open', 0), at('closed', 0), at('out', 0)].map((x) => `${x.mark}${x.word}`), ['○空きあり', '△残りわずか', '△残りわずか', '×空きなし', '休お休み', '−受付の期間外']);
});
test('その日が入る週：今日から 7 日ずつ。過ぎた日は今週', () => {
  assert.deepEqual(['2027-01-04', '2027-01-10', '2027-01-11', '2027-01-25', '2027-01-01'].map((d) => weekOf(d, '2027-01-04')), ['2027-01-04', '2027-01-04', '2027-01-11', '2027-01-25', '2027-01-04']); assert.equal(weekOf('2027-01-01', '2026-12-28'), '2026-12-28', '年をまたぐ');
});
test('予約のページの言葉は、3 つの言葉の対応表に全部ある', () => {
  const words = fs.readFileSync(new URL('../lib/site-words.ts', import.meta.url), 'utf8'), src = ['PublicBooking.tsx', 'WeekPick.tsx', 'week-days.ts'].map((f) => fs.readFileSync(new URL(`../components/scheduling/${f}`, import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, '')).join('\n');
  const said = [...src.matchAll(/(?:"([^"\n]*[ぁ-んァ-ヶ一-龯][^"\n]*)"|>\s*([^<>{}\n]*[ぁ-んァ-ヶ一-龯][^<>{}\n]*?)\s*<)/g)].map((m) => (m[1] ?? m[2]).trim()).filter((t) => !/^(?:分|円|様)$/.test(t));
  const missing = [...new Set(said)].filter((t) => !words.includes(`'${t}'`) && !words.includes(`'@${t}'`)); assert.ok(said.length > 40, `見つけた言葉 ${said.length}`); assert.deepEqual(missing, []);
});
