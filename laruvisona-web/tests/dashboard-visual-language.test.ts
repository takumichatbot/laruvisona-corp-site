import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

const source = readFileSync(
  new URL('../app/laruHP/dashboard/DashboardClient.tsx', import.meta.url),
  'utf8',
);

const home = ['SiteHomeView', 'SiteTools', 'SiteGrid', 'PlanCard', 'PlanModals', 'SearchSeen']
  .map((name) => readFileSync(new URL(`../components/home/${name}.tsx`, import.meta.url), 'utf8')).join('\n');

const pictographs = /\p{Extended_Pictographic}/u;

test('管理ダッシュボードは端末依存の絵文字を操作や状態の表示に使わない', () => {
  assert.doesNotMatch(source, pictographs);
  assert.doesNotMatch(home, pictographs);
  assert.match(source, /label: 'サイト\|作成'/);   // | は、狭い画面で折り返してよい所
});

test('公開・警告・通知の状態は文字だけに依存しない', () => {
  assert.match(source, /publishToast\.type === 'warn' \? <IcAlert \/> : <IcCheck \/>/);
  assert.match(source, /soundEnabled \? <IcSound \/> : <IcSoundOff \/>/, '通知音は、端末の通知（ベル）と区別のつく絵');
  assert.match(source, /pushEnabled \? <IcBell \/> : <IcBellOff \/>/);
  // 公開しているかは、点の色だけでなく文字で（公開中・非公開・予約のページだけ公開中）
  assert.match(home, /s\.published \? '公開中' : isBookingOnly\(s\.settings_json\) \? '予約のページだけ公開中' : '非公開'/);
  assert.match(home, /className="hm-state" data-on=\{live \? 1 : 0\}>\{stateText\(/);
  // ご契約に付いている・いないも、しるしだけにしない（読み上げに「含まれます・含まれません」）
  assert.match(home, /has \? '（含まれます）' : '（含まれません）'/);
});
