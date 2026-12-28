import { test } from 'node:test';
import assert from 'node:assert/strict';
import { addAds, newAffiliate, type Affiliate } from '../lib/affiliate/data';
import { affiliateNight, goneMail } from '../lib/affiliate/night';
import { parseAds } from '../lib/affiliate/parse';

const NOW = new Date('2026-12-28T17:00:00Z'), OLD = new Date('2026-12-01T00:00:00Z'), SITE = '11111111-1111-4111-8111-111111111111';
const link = (n: number) => `<a href="https://px.a8.net/svt/ejp?a8mat=X${n}*1*2&a8ejpredirect=https%3A%2F%2Fshop.example.com%2F${n}">道具 ${n}</a>`;
function store() {
  const settings: { affiliate: Affiliate; notifyEmail: string } = { affiliate: addAds(newAffiliate(OLD), parseAds([1, 2, 3].map(link).join('\n')).ads, OLD).next, notifyEmail: 'me@example.com' };
  const row = { id: SITE, name: 'ひとりの台所', user_id: null, slug: 'x', settings_json: settings as unknown, published: true, updated_at: '2026-12-01T00:00:00Z' };
  const q = () => { let patch: Record<string, unknown> | null = null; const c: Record<string, unknown> = { select: () => c, eq: () => c, not: () => c, is: () => c, limit: async () => ({ data: [row], error: null }), update: (v: Record<string, unknown>) => { patch = v; return c; }, maybeSingle: async () => ({ data: row, error: null }), single: async () => ({ data: row, error: null }), then: (f: (v: unknown) => unknown) => { if (patch) Object.assign(row, patch); return Promise.resolve({ data: [row], error: null }).then(f); } }; return c; };
  return { db: { from: q } as never, row };
}
test('見回り：無くなった商品だけを、1 通にまとめて知らせる。次の晩は、もう送らない', async () => {
  const { db, row } = store(), sent: Array<{ to: string; text: string; key: string }> = [], asked: string[] = [];
  const get = (async (url: string) => { asked.push(url); return { status: url.endsWith('/2') || url.endsWith('/3') ? 404 : 200, url, text: '' }; }) as never, send = async (to: string, m: { text: string }, key: string) => { sent.push({ to, text: m.text, key }); return true; };
  const r = await affiliateNight(db, NOW, { get, send });
  assert.deepEqual(r, { sites: 1, checked: 3, gone: 2, mails: 1 }); assert.equal(sent[0].to, 'me@example.com'); assert.match(sent[0].text, /2 件あります[\s\S]*道具 [23]\n道具 [23]/); assert.match(sent[0].text, /\/laruHP\/affiliate\?siteId=1111/); assert.equal(sent[0].key, `aff-gone-${SITE}-2026-12-28`);
  assert.equal((row.settings_json as { affiliate: Affiliate }).affiliate.items.filter((x) => x.check?.state === 'gone').length, 2);
  const again = await affiliateNight(db, new Date(NOW.getTime() + 86_400_000), { get, send }); assert.deepEqual([again.checked, sent.length], [0, 1], '1 週間は見に行かない');
  const week = await affiliateNight(db, new Date(NOW.getTime() + 9 * 86_400_000), { get, send }); assert.deepEqual([week.checked, week.gone, sent.length], [3, 0, 1], '前から無いものは、もう知らせない');
});
test('メールの文：サイトの名前は、そのままの文字で（HTML では逃がす）', () => { const m = goneMail({ id: SITE, name: '<b>台所</b>' }, ['鉢 & 皿']); assert.match(m.html, /&lt;b&gt;台所/); assert.match(m.html, /鉢 &amp; 皿/); assert.doesNotMatch(m.html, /<b>台所/); });
