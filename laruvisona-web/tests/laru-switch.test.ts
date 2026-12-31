import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { laruPatch, laruSwitchState, laruWay } from '../lib/hp-account/laru-switch';
import { laruForSettings } from '../lib/hp-account/site-laru';
import { laruEntitlement } from '../lib/laru-entitlement';

/** サイトに出すチャットの窓と記事の一覧の、出す・出さない（Web とアプリで同じ決まり）。2026-12-31 */
const FULL = laruEntitlement('hp-bot-seo', 'active'), HP = laruEntitlement('hp', 'active'), using = { bot: { plan: 'starter', source: 'web' }, seo: null };

test('押すと、いまと逆になる：プランに含まれるとき・この会社の LARUbot を出すとき', () => {
  for (const ent of [FULL, HP]) for (const start of [{}, { larubot: false, laruseo: false }, { larubotOwn: true, laruseoOwn: true }, { larubot: true, laruseo: true }]) {
    const s = laruSwitchState(start, ent, true, using), was = laruForSettings(start, ent);
    assert.deepEqual([s.chat.on, s.articles.on], [was.chat, was.blog]);
    assert.equal(laruForSettings({ ...start, ...s.chat.patch }, ent).chat, !was.chat, `チャット ${JSON.stringify([start, s.chat.patch])}`);
    assert.equal(laruForSettings({ ...start, ...s.chat.patch }, ent).blog, was.blog, '記事は、そのまま');
    assert.equal(laruForSettings({ ...start, ...s.articles.patch }, ent).blog, !was.blog, `記事 ${JSON.stringify([start, s.articles.patch])}`);
    assert.equal(laruForSettings({ ...start, ...s.articles.patch }, ent).chat, was.chat, 'チャットは、そのまま');
  }
});
test('触っていない入切は、書かない（あとで LARU SEO が付いたときに、記事が出るように）', () => {
  assert.deepEqual(laruPatch({}, FULL, { chat: true }), {}); assert.deepEqual(laruPatch({}, FULL, { chat: false }), { larubot: false, larubotOwn: false }); assert.deepEqual(laruPatch({}, HP, {}), {});
});
test('出せないプランでは、入切を出さない。使っているか読めないときは、出しておく', () => {
  assert.equal(laruWay(true, true, null), 'plan'); assert.equal(laruWay(false, true, null), 'none'); assert.equal(laruWay(false, true, undefined), 'own'); assert.equal(laruWay(false, true, { plan: 'starter', source: null }), 'own'); assert.equal(laruWay(false, false, undefined), 'none');
  assert.deepEqual([laruSwitchState({}, HP, true, using).chat.way, laruSwitchState({}, HP, true, using).articles.way], ['own', 'none']);
});
test('Web：チャットの画面と SEO設定に入切がある。アプリと同じ文・同じ決まり', () => {
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(src('app/laruHP/larubot-logs/page.tsx'), /<LaruSwitch [^>]*kind="chat"/); assert.match(src('app/laruHP/seo/page.tsx'), /<LaruSwitch [^>]*kind="articles"/);
  assert.match(src('lib/app-screens/hp/laru.ts'), /LARU_SWITCH\.chat/); assert.match(src('app/api/sites/[id]/laru/route.ts'), /companyRefusal/); assert.match(src('app/api/sites/[id]/laru/route.ts'), /eq\(owner\.column, owner\.value\)/);
});
