import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AI_REPLIES_PER_MONTH } from '../lib/laruhp-facts.ts';

const read = (p: string) => fs.readFileSync(path.join(import.meta.dirname, '..', p), 'utf8');

test('チャットの AI の返事の月の回数：数字は 1 か所（lib/laruhp-facts.ts）。料金ページとプランの窓が、同じ数字を読む', () => {
  // larubot の「Web の返事 06」（2026-12-26）の 1 章：Bot Lite 200 回・Starter 500 回（HP + Bot・HP + Bot + SEO に付くのは starter）
  assert.deepEqual(AI_REPLIES_PER_MONTH, { lite: 200, hpBot: 500, hpBotSeo: 500 });
  const plans = read('app/laruHP/plans/page.tsx');
  for (const key of ['lite', 'hpBot', 'hpBotSeo']) assert.ok(plans.includes(`AI_REPLIES_PER_MONTH.${key}`), `料金ページの表：${key}`);
  assert.match(plans, /翌月1日までAIの返事を休みますが、お問い合わせはそのまま届き/, '達したあとに起きることも書く');
  for (const file of ['app/laruHP/builder/page.tsx', 'app/laruHP/dashboard/DashboardClient.tsx']) {
    const s = read(file);
    assert.ok(s.includes('AI_REPLIES_PER_MONTH.lite') && s.includes('AI_REPLIES_PER_MONTH.hpBot'), file);
    assert.doesNotMatch(s, /ボット[0-9]体/, `${file}：無い上限（ボットの数）は書かない`);
  }
});
