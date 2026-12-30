import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { AUTO_KEY, autoNote, autoView, dueSlot, holdReason, MODES, nextSlot, NO_AUTO, readAuto, slotAfter, slotText, soonText, whenText, type AutoPost, type StockItem } from '../lib/affiliate/auto';
import { changeAuto, dropStock, firstStock, putStock, saveAuto, stopAuto } from '../lib/affiliate/auto-store';
import { autoMail, autoPostRun, type Tell } from '../lib/affiliate/auto-run';
import { AffRefusal, type Work } from '../lib/affiliate/service';
import { reviewTalk } from '../lib/affiliate/write';
import type { HpDb } from '../lib/hp-account/context';
import { LARU_ENV, memDb, withEnv, type MemRow } from './_mem-db';

/* アフィリエイト：自動で投稿（lib/affiliate/auto*.ts）。2026-12-28。日本時間の水・土 19:00 が、決めた回 */
const WED = '2026-12-30T10:00:00.000Z', SAT = '2027-01-02T10:00:00.000Z', at = (iso: string) => new Date(iso), h = (iso: string, n: number) => new Date(Date.parse(iso) + n * 3_600_000);
const story = (topic: string, o: Partial<StockItem> = {}): StockItem => ({ id: `s${topic.length}aaaaaa`.slice(0, 8), story: { topic, used: '3 年、週に 4 回くらい使っている' }, items: [], photo: '', at: WED, by: 'u1', admin: true, ...o });
const auto = (o: Partial<AutoPost> = {}): AutoPost => ({ ...NO_AUTO, mode: 'auto', days: [3, 6], hour: 19, by: 'u1', since: '2026-12-01T00:00:00.000Z', ...o });

test('いつ：曜日と時刻は日本時間。ひと押しは決めた時刻から 6 時間のうち、おまかせは 24 時間前から 2 時間前まで。同じ回は 1 回だけ', () => {
  assert.equal(slotAfter({ days: [3, 6], hour: 19 }, at('2026-12-28T00:00:00Z'))!.toISOString(), WED); assert.equal(slotAfter({ days: [3], hour: 19 }, h(WED, 0.01))!.toISOString(), '2027-01-06T10:00:00.000Z'); assert.equal(slotAfter({ days: [], hour: 19 }, at(WED)), null);
  assert.equal(slotAfter({ days: [4], hour: 3 }, at('2026-12-30T17:00:00Z'))!.toISOString(), '2026-12-30T18:00:00.000Z', '日本では、もう木曜');
  const due = (a: AutoPost, now: Date) => dueSlot(a, now)?.toISOString() ?? null, tap = auto({ mode: 'tap' });
  assert.deepEqual([due(tap, h(WED, -0.1)), due(tap, at(WED)), due(tap, h(WED, 5.9)), due(tap, h(WED, 6.1))], [null, WED, WED, null], 'ひと押し');
  assert.deepEqual([due(auto(), h(WED, -24.1)), due(auto(), h(WED, -24)), due(auto(), h(WED, -2)), due(auto(), h(WED, -1.9))], [null, WED, WED, null], 'おまかせ');
  assert.equal(due(auto({ mode: 'off' }), at(WED)), null); assert.equal(due(auto({ made: [{ slot: WED, topic: '', post: '', state: 'set', why: '' }] }), h(WED, -5)), null, 'もう作った回'); assert.equal(due(auto({ mode: 'tap', since: h(WED, 1).toISOString() }), h(WED, 2)), null, '決めるより前の回は、作らない');
  assert.equal(nextSlot(auto(), h(WED, -5))!.toISOString(), WED); assert.equal(nextSlot(auto({ made: [{ slot: WED, topic: '', post: '', state: 'set', why: '' }] }), h(WED, -5))!.toISOString(), SAT); assert.equal(nextSlot(auto(), h(WED, -1))!.toISOString(), SAT, '間に合わない回は、次へ');
  assert.deepEqual([slotText(WED), soonText(WED, h(WED, -5)), soonText(WED, h(WED, -22)), soonText(SAT, h(WED, -22)), whenText({ days: [3, 6], hour: 19 }), whenText({ days: [0, 1, 2, 3, 4, 5, 6], hour: 7 })], ['12/30（水）19:00', 'きょう 19:00', 'あす 19:00', '1/2（土）19:00', '水・土の 19:00', '毎日 7:00']);
});
test('控えを読む：こわれた分は無かったことに。止めて確かめる理由は、公開していない → 管理者でない → 言い切り → 同じ題 → 外した文 → 短い', () => {
  assert.deepEqual(readAuto(null), NO_AUTO); assert.deepEqual(readAuto({ [AUTO_KEY]: { mode: 'x', days: [9, 'a', 1, 1], hour: 99, stock: [{ id: '../x' }, { id: 'abcdef', story: { topic: 'a' } }], made: [{ slot: 1 }], busy: {} } }), { ...NO_AUTO, days: [1], stock: [{ id: 'abcdef', story: { topic: 'a' }, items: [], photo: '', at: '', by: '', admin: false }] });
  const w = { title: '鉢を 3 年', chars: 600, dropped: 0, care: false }, o = { titles: ['別の題'], admin: true, live: true };
  assert.equal(holdReason(w, o), ''); assert.equal(holdReason(w, { ...o, live: false }), 'closed'); assert.equal(holdReason(w, { ...o, admin: false }), 'member'); assert.equal(holdReason({ ...w, care: true }, o), 'care'); assert.equal(holdReason(w, { ...o, titles: ['「鉢を3年」'] }), 'same'); assert.equal(holdReason({ ...w, dropped: 4 }, o), 'dropped'); assert.equal(holdReason({ ...w, chars: 299 }, o), 'short');
  assert.deepEqual(MODES.map((m) => m.id), ['off', 'tap', 'auto']); assert.equal(autoNote({ state: 'off', why: 'closed', title: '', slot: at(WED), next: null, left: 0, site: 'x' }, at(WED))?.title, '自動で投稿を、休んでいます'); assert.equal(autoNote({ state: 'off', why: '', title: '', slot: at(WED), next: null, left: 0, site: 'x' }, at(WED)), null);
  assert.match(autoNote({ state: 'set', why: '', title: '鉢の話', slot: at(WED), next: null, left: 0, site: 'x' }, h(WED, -20))!.title, /^あす 19:00 に公開します$/); assert.match(autoNote({ state: 'draft', why: '', title: '鉢の話', slot: at(WED), next: null, left: 0, site: 'x' }, at(WED))!.body, /これで最後/);
});

/* ── DB を通して ── */
const SITE = '11111111-1111-4111-8111-111111111111', CONTENT = `## 毎日つかっています\n\n${'粉引きの鉢を、3 年つかっています。うどんにも丼にも合います。'.repeat(14)}\n\n## まとめ\n\n気に入っています。`;
function shop(a: AutoPost, o: { published?: boolean; plan?: string; posts?: MemRow[]; answer?: string | (() => string) } = {}) {
  const tables: Record<string, MemRow[]> = {
    sites: [{ id: SITE, name: 'ひとりの台所', user_id: 'u1', company_public_id: 'cmp_1', published: o.published !== false, settings_json: {}, data: { bookingConfig: { keep: 1 }, [AUTO_KEY]: a }, updated_at: 't0' }, { id: 'other', name: 'x', data: {}, updated_at: 't0' }],
    laruhp_company_plans: [{ cid: 'cmp_1', plan: o.plan ?? 'hp', subscription_status: 'active', is_suspended: false, features: {} }], profiles: [{ id: 'u1', email: 'mio@example.com' }], news_posts: o.posts ?? [],
  };
  const db = memDb(tables), told: Array<{ title: string; body: string; post: string }> = [];
  let asked = 0; const said = o.answer ?? JSON.stringify({ titles: ['粉引きの鉢を 3 年つかった話'], category: '器', content: CONTENT, missing: [] });
  const tell: Tell = async (_d, _s, note, x) => { told.push({ ...note, post: x.post }); return true; };
  const rpc = async (fn: string) => ({ data: fn === 'laruhp_claim_usage_budget' ? { ok: tables.limit === undefined } : null, error: null });
  const hp = Object.assign(db, { rpc }) as unknown as HpDb;
  const run = (now: Date) => autoPostRun(hp, now, { think: () => async () => { asked++; return typeof said === 'function' ? said() : said; }, tell });
  return { hp, tables, told, run, asked: () => asked, now: (): AutoPost => readAuto(tables.sites[0].data) };
}
const w = (s: ReturnType<typeof shop>, now: Date, can = { write: true, admin: true }): Work => ({ db: s.hp, service: s.hp, owner: { column: 'company_public_id', value: 'cmp_1' }, userId: 'u1', siteId: SITE, now, can });

test('おまかせ：前の日に 1 本作り、公開の時刻を入れて知らせる。話は 1 つ減り、ほかの控えはそのまま。同じ回では、もう作らない', () => withEnv(LARU_ENV, async () => {
  const s = shop(auto({ stock: [story('粉引きの鉢', { photo: 'https://example.com/bowl.jpg' }), story('鉄のフライパン')] }));
  assert.equal((await s.run(h(WED, -30))).due, 0); const r = await s.run(h(WED, -20)); assert.deepEqual([r.sites, r.due, r.set, r.told], [1, 1, 1, 1]);
  const [p] = s.tables.news_posts; assert.deepEqual([p.title, p.published, p.scheduled_at, p.published_at, p.image_url, p.user_id, p.category], ['粉引きの鉢を 3 年つかった話', false, WED, WED, 'https://example.com/bowl.jpg', 'u1', '器']);
  assert.deepEqual([s.now().stock.map((x) => x.story.topic), s.now().made[0].state, s.now().busy], [['鉄のフライパン'], 'set', null]); assert.deepEqual((s.tables.sites[0].data as { bookingConfig: unknown }).bookingConfig, { keep: 1 });
  assert.deepEqual([s.told[0].title, s.told[0].post === p.id], ['あす 19:00 に公開します', true]); assert.equal((await s.run(h(WED, -19))).due, 0); assert.equal(s.asked(), 1);
  const v = autoView(s.now(), s.tables.news_posts as never, { published: true, now: h(WED, -19) }); assert.deepEqual([v.wait?.at, v.next, v.made[0].state], [WED, SAT, 'set']); assert.equal(autoView(s.now(), [{ ...p, published: true, scheduled_at: null }] as never, { published: true, now: h(WED, 1) }).made[0].state, 'live'); assert.equal(autoView(s.now(), [], { published: true, now: h(WED, 1) }).made[0].state, 'gone');
}));
test('ひと押し：決めた時刻に下書きへ。公開の時刻は入れない。公開していない・無料の会社でも使える', () => withEnv(LARU_ENV, async () => {
  const s = shop(auto({ mode: 'tap', stock: [story('粉引きの鉢')] }), { published: false, plan: 'free' }); const r = await s.run(h(WED, 0.2)); assert.equal(r.draft, 1); const [p] = s.tables.news_posts; assert.deepEqual([p.published, p.scheduled_at], [false, null]); assert.equal(s.told[0].title, '記事ができました'); assert.match(s.told[0].body, /これで最後/);
}));
test('確かめてほしい記事は、公開しないで下書きに：管理者でない方の話・言い切り・同じ題・短い', () => withEnv(LARU_ENV, async () => {
  const held = async (o: { stock?: StockItem; posts?: MemRow[]; answer?: string }) => { const s = shop(auto({ stock: [o.stock ?? story('粉引きの鉢')] }), o); const r = await s.run(h(WED, -20)); assert.equal(r.held, 1); assert.equal(s.tables.news_posts.find((p) => p.site_id === SITE && p.id === s.now().made[0].post)!.scheduled_at, null); assert.match(s.told[0].title, /読んで確かめてほしい/); return s.now().made[0].why; };
  assert.equal(await held({ stock: story('粉引きの鉢', { admin: false }) }), 'member');
  assert.equal(await held({ posts: [{ id: 'p0', site_id: SITE, title: '粉引きの鉢を3年つかった話', category: '器', published: true, published_at: WED }] }), 'same');
  assert.equal(await held({ stock: story('今だけの鉢', { story: { topic: '今だけの鉢', used: '3 年つかっている。今だけ、と書いてあった' } }), answer: JSON.stringify({ titles: ['今だけの鉢の話'], category: '器', content: CONTENT, missing: [] }) }), 'care');
  assert.equal(await held({ answer: JSON.stringify({ titles: ['鉢の話'], category: '器', content: '3 年つかっています。'.repeat(8), missing: [] }) }), 'short');
}));
test('話が無い：2 回まで知らせて、あとは静かに。公開をやめたサイト・上限のときは、話を減らさずに休む', () => withEnv(LARU_ENV, async () => {
  const s = shop(auto()); for (const x of [WED, SAT, '2027-01-06T10:00:00.000Z']) assert.equal((await s.run(h(x, -20))).empty, 1); assert.equal(s.told.length, 2); assert.equal(s.now().empty, 3); assert.match(s.told[0].body, /次は、1\/2（土）19:00 です/);
  await putStock(w(s, at(SAT)), { story: { topic: '鉄のフライパン', used: '6 年、毎朝つかっている' } }); assert.equal(s.now().empty, 0, '話が入ったら、数え直す');
  const c = shop(auto({ stock: [story('粉引きの鉢')] }), { published: false }); assert.equal((await c.run(h(WED, -20))).off, 1); assert.equal((await c.run(h(SAT, -20))).off, 1); assert.deepEqual([c.told.map((t) => t.title), c.asked(), c.now().stock.length], [['自動で投稿を、休んでいます'], 0, 1]);
  const l = shop(auto({ stock: [story('粉引きの鉢')] })); l.tables.limit = []; assert.equal((await l.run(h(WED, -20))).failed, 1); assert.equal((await l.run(h(SAT, -20))).failed, 1); assert.deepEqual([l.told.length, l.now().made[0].why, l.now().stock.length], [1, 'limit', 1]);
}));
test('AI が答えない：10 分後にもう一度。3 回だめなら知らせて、話は残す。記事にならない話は印を付けて、次の話へ', () => withEnv(LARU_ENV, async () => {
  const s = shop(auto({ stock: [story('粉引きの鉢')] }), { answer: () => { throw new Error('timeout'); } }); for (let i = 0; i < 3; i++) assert.equal((await s.run(h(WED, -20 + i / 6))).later, 1); assert.equal((await s.run(h(WED, -19))).failed, 1); assert.deepEqual([s.asked(), s.now().stock.length, s.told.map((t) => t.title), s.tables.news_posts.length], [3, 1, ['記事を作れませんでした'], 0]);
  let n = 0; const t = shop(auto({ stock: [story('短い話'), story('粉引きの鉢の話')] }), { answer: () => (++n === 1 ? '{"titles":["x"],"content":"短い"}' : JSON.stringify({ titles: ['鉢の話'], category: '器', content: CONTENT, missing: [] })) }); assert.equal((await t.run(h(WED, -20))).set, 1); assert.deepEqual(t.now().stock.map((x) => [x.story.topic, x.short]), [['短い話', true]]);
  const u = shop(auto({ stock: [story('短い話')] }), { answer: '{}' }); assert.equal((await u.run(h(WED, -20))).failed, 1); assert.equal(u.now().made[0].why, 'story'); assert.equal((await u.run(h(SAT, -20))).empty, 1, '直すまで、使わない');
}));
test('ほかの所で作っている途中は、手を出さない。途中で止まったままなら、同じ番号で続きから', () => withEnv(LARU_ENV, async () => {
  const now = h(WED, -20), busy = (min: number) => ({ slot: WED, at: new Date(now.getTime() - min * 60_000).toISOString(), tries: 1, post: '22222222-2222-4222-8222-222222222222' });
  const s = shop(auto({ stock: [story('粉引きの鉢')], busy: busy(5) })); await s.run(now); assert.equal(s.asked(), 0);
  const t = shop(auto({ stock: [story('粉引きの鉢')], busy: busy(20) }), { posts: [{ id: '22222222-2222-4222-8222-222222222222', site_id: SITE, title: 'できていた記事', published: false, scheduled_at: WED }] }); assert.equal((await t.run(now)).set, 1); assert.deepEqual([t.asked(), t.tables.news_posts.length, t.now().stock.length], [0, 1, 0], '記事は、もうできていた');
}));
test('作っているあいだに止めた：公開の時刻は消える', () => withEnv(LARU_ENV, async () => {
  const s = shop(auto({ stock: [story('粉引きの鉢')] }), { answer: () => { const row = s.tables.sites[0], a = readAuto(row.data); row.data = { [AUTO_KEY]: { ...a, mode: 'off' } }; return JSON.stringify({ titles: ['鉢の話'], category: '器', content: CONTENT, missing: [] }); } });
  assert.equal((await s.run(h(WED, -20))).draft, 1); assert.deepEqual([s.tables.news_posts[0].scheduled_at, s.now().made[0].why], [null, 'stop']);
}));
test('決める・ためる・やめる：おまかせは管理者だけ・公開しているサイトだけ。止めると、公開を待っている記事も下書きへ', () => withEnv(LARU_ENV, async () => {
  const s = shop({ ...NO_AUTO }), now = h(WED, -20), admin = w(s, now), member = w(s, now, { write: true, admin: false });
  await assert.rejects(saveAuto(member, { mode: 'auto', days: [3], hour: 19 }), /管理者だけ/); await assert.rejects(saveAuto(admin, { mode: 'tap', days: [], hour: 19 }), (e: AffRefusal) => e.field === 'days'); await assert.rejects(saveAuto(w(shop({ ...NO_AUTO }, { published: false }), now), { mode: 'auto', days: [3], hour: 19 }), /サイトを公開すると/);
  await assert.rejects(saveAuto(w(s, now, { write: false, admin: false }), { mode: 'tap', days: [3], hour: 19 }), /閲覧のみ/);
  await saveAuto(admin, { mode: 'auto', days: [6, 3, 3], hour: 19 }); assert.deepEqual([s.now().mode, s.now().days, s.now().hour], ['auto', [3, 6], 19]);
  await assert.rejects(putStock(admin, { story: { topic: '鉢' } }), (e: AffRefusal) => e.field === 'used'); await assert.rejects(putStock(admin, { story: { topic: '鉢', used: '3 年つかっている鉢です' }, photo: 'javascript:1' }), (e: AffRefusal) => e.field === 'photo');
  const { ids } = await putStock(admin, { list: [{ story: { topic: '粉引きの鉢', used: '3 年、週に 4 回くらい' } }, { story: { topic: '鉄のフライパン', used: '6 年、毎朝つかっている' } }] }); assert.equal((await firstStock(admin, { id: ids[1] })).topic, '鉄のフライパン'); assert.deepEqual(s.now().stock.map((x) => x.story.topic), ['鉄のフライパン', '粉引きの鉢']);
  await putStock(admin, { id: ids[0], story: { topic: '粉引きの大きい鉢', used: '3 年、週に 4 回くらい' } }); assert.equal(s.now().stock[1].story.topic, '粉引きの大きい鉢'); assert.equal((await dropStock(admin, { id: ids[1] })).count, 1); await assert.rejects(firstStock(admin, { id: ids[1] }), /もう記事になったか/);
  assert.equal((await s.run(now)).set, 1); const id = s.now().made[0].post; assert.deepEqual(await stopAuto(member, { post: id }), { title: '粉引きの鉢を 3 年つかった話' }); assert.deepEqual([s.tables.news_posts[0].scheduled_at, s.now().made[0].why], [null, 'stop']); await assert.rejects(stopAuto(admin, { post: 'nai' }), /見つかりません/);
  s.tables.news_posts[0].scheduled_at = WED; await changeAuto(s.hp, SITE, null, (a) => ({ ...a, made: a.made.map((m) => ({ ...m, state: 'set' as const, why: '' as const })) })); assert.deepEqual(await saveAuto(admin, { mode: 'off' }), { back: ['粉引きの鉢を 3 年つかった話'] }); assert.deepEqual([s.tables.news_posts[0].scheduled_at, s.now().mode, s.now().days], [null, 'off', [3, 6]]);
}));
test('まとめて話す：話ごとに分ける。本人の話に出てこない文・数字は外す。言葉は、本人のまま', () => {
  const talk = '粉引きの鉢を 3 年使っています。うどんに合う。レンジに入れられないのが困る。あと鉄のフライパン、6 年目です。最初はくっついたけど、油をならしたら平気になった。';
  const got = reviewTalk({ stories: [{ topic: '粉引きの鉢', used: '3 年使っています。多くの人に人気です。', good: 'うどんに合う。', bad: 'レンジに入れられないのが困る。' }, { topic: '鉄のフライパン', used: '', more: '6 年目です。最初はくっついたけど、油をならしたら平気になった。10 万円しました。' }, { topic: '南部鉄器の急須', used: 'お茶がおいしい' }, { topic: '粉引きの鉢', used: '二重' }] }, talk);
  assert.deepEqual(got, [{ story: { topic: '粉引きの鉢', used: '3 年使っています。', good: 'うどんに合う。', bad: 'レンジに入れられないのが困る。' }, short: false }, { story: { topic: '鉄のフライパン', used: '6 年目です。最初はくっついたけど、油をならしたら平気になった。' }, short: false }]);
  assert.deepEqual(reviewTalk({ stories: [{ topic: '粉引きの鉢' }] }, talk), [{ story: { topic: '粉引きの鉢' }, short: true }]); assert.deepEqual(reviewTalk(null, talk), []);
});
test('知らせのメール・定期の仕事・通知の名前', () => {
  const m = autoMail({ id: SITE, name: 'ひとりの台所' }, { title: 'あす 19:00 に公開します', body: '『鉢の話』。それまでは、直すのも、やめるのもできます。' }, 'p1'); assert.match(m.subject, /あす 19:00 に公開します（ひとりの台所）/); assert.match(m.text, /laruHP\/affiliate\?siteId=11111111-1111-4111-8111-111111111111&post=p1/);
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8'); assert.match(src('server.js'), /setInterval\(triggerAutoPosts, 10 \* 60 \* 1000\)/); assert.match(src('app/api/cron/auto-post/route.ts'), /requireBearer\(req, process\.env\.ADMIN_SECRET\)/); assert.match(src('lib/affiliate/auto-run.ts'), /'article_ready'/); assert.match(src('lib/app-push-prefs.ts'), /記事ができた・もうすぐ公開（SEO・ブログ）/);
});
