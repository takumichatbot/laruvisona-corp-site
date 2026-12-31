import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { AI_REPLIES_PER_MONTH } from '../lib/laruhp-facts.ts';
import { FAQ_PAGES } from '../lib/laruhp-faq.ts';

const read = (p: string) => fs.readFileSync(path.join(import.meta.dirname, '..', p), 'utf8');

test('チャットの AI の返事の月の回数：数字は 1 か所（lib/laruhp-facts.ts）。料金ページとプランの窓が、同じ数字を読む', () => {
  // larubot の「Web の返事 06」（2026-12-26）の 1 章：Bot Lite 200 回・Starter 500 回（HP + Bot・HP + Bot + SEO に付くのは starter）。
  // エージェンシーは、会社の全部のサイトを合わせて 2,000 回（「Web の返事 09」の 2 章）
  assert.deepEqual(AI_REPLIES_PER_MONTH, { lite: 200, hpBot: 500, hpBotSeo: 500, agency: 2000 });
  const plans = read('app/laruHP/plans/page.tsx');
  for (const key of ['lite', 'hpBot', 'hpBotSeo']) assert.ok(plans.includes(`AI_REPLIES_PER_MONTH.${key}`), `料金ページの表：${key}`);
  assert.match(plans, /翌月1日までAIの返事を休みますが、お問い合わせはそのまま届き/, '達したあとに起きることも書く');
  assert.match(plans, /AI_REPLIES_PER_MONTH\.agency\.toLocaleString\(\)}回まで（全部のサイトの合計）/, 'エージェンシーの枠：全部のサイトの合計だと分かる');
  assert.match(plans, /エージェンシーは全部のサイトを合わせて/);
  // 質問のページ：回数と、答えはクライアントごとに会社を分けると別々になることを書く（2026-12-27 から分けられる。それまでは「全部のサイトで共通」と書いていた）
  const agency = FAQ_PAGES.find((x) => x.slug === 'seisakugaisha-matomete');
  const words = agency!.sections.flatMap((x) => x.body).join('');
  assert.match(words, /全部のサイトを合わせて月2,000回まで/); assert.match(words, /クライアントごとに会社を分けると、AIに教える答え・会話の履歴・記事が、クライアントごとに別々になります/); assert.doesNotMatch(words, /全部のサイトで共通/);
  assert.doesNotMatch(words, /クライアントごとに使い分け/);
  // ホームの、プランを選ぶ窓は components/home/PlanModals.tsx（2026-12-31）
  assert.ok(read('components/home/PlanModals.tsx').includes('AI_REPLIES_PER_MONTH.agency'));
  for (const file of ['app/laruHP/builder/page.tsx', 'components/home/PlanModals.tsx']) {
    const s = read(file);
    assert.ok(s.includes('AI_REPLIES_PER_MONTH.lite') && s.includes('AI_REPLIES_PER_MONTH.hpBot'), file);
    assert.doesNotMatch(s, /ボット[0-9]体/, `${file}：無い上限（ボットの数）は書かない`);
  }
});
