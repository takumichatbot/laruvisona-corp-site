import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { PLANS } from '../lib/laruhp-facts.ts';
import { siteLimitText } from '../lib/site-limit-text.ts';

test('サイトの数の上限の文：プランは、料金のページと同じ名前。中の名前（hp-bot-seo など）は出さない', () => {
  for (const p of PLANS) { const t = siteLimitText(p.id, 3); assert.ok(t.includes(`（${p.name}）`), t); assert.doesNotMatch(t, /hp-|agency/); assert.match(t, /3 件まで/); }
  assert.equal(siteLimitText('hp-bot-seo', 3), 'いまのプラン（HP + Bot + SEO）で作れるサイトは、3 件までです。使わないサイトを消すか、プランを変えると、続けて作れます。');
  assert.doesNotMatch(siteLimitText('agency', 999), /プランを変える/, 'いちばん上のプランに、上のプランをすすめない');
  assert.equal(siteLimitText(null, 1), 'いまのプランで作れるサイトは、1 件までです。使わないサイトを消すか、プランを変えると、続けて作れます。');
  for (const f of ['app/api/sites/route.ts', 'app/api/sites/[id]/duplicate/route.ts']) assert.match(readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /siteLimitText\(/, f);
});
