import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { exportToHTML } from '../lib/html-export';
import { createHpServerClient, SCHEDULES_SCOPE } from '../lib/laru-auth/hp-server-client';
import { MEETING_APP_SCREEN, MEETING_WEB, MEETINGS_LIVE, meetingBox, meetingChoices, meetingId, meetingLabel, meetingNote, meetingPatch, meetingsLive, parseMeetings, previewMeetings, withMeetings, type MeetingAnswer } from '../lib/meetings';
import { BLOCK_DEFS, defaultBlockData } from '../lib/studio-schema';
import type { Page, SEOSettings, SiteSettings } from '../types/laruHP';

const RAW = { items: [
  { id: 'lnk_A1b2C3', name: '30 分の打ち合わせ', minutes: 30, place: 'meet', member: { id: 12, name: '山田 太郎' }, active: true, url: 'https://larubot.tokyo/meet/mihon/30min' },
  { id: 'lnk_D4e5F6', name: 'じっくり相談', minutes: 60, place: 'visit', member: { id: 13, name: '見本 花子' }, active: false, url: 'https://larubot.tokyo/meet/mihon/60min' },
], max: 1, can_add: false };
const links = parseMeetings(RAW), answer = (o: Partial<MeetingAnswer> = {}): MeetingAnswer => ({ state: 'ok', ...links, ...o });
const SEO = { title: '', description: '' } as unknown as SEOSettings;
const page = (data: Record<string, unknown>, more: Page['blocks'] = []): Page[] => [{ id: 'p1', name: 'トップ', path: '/', seo: SEO, blocks: [{ id: 'm1', type: 'meeting', data } as Page['blocks'][number], ...more] }];
const html = (data: Record<string, unknown>, more: Page['blocks'] = []) => exportToHTML(page(data, more), SEO, {} as SiteSettings, '見本設計', { name: '見本設計', siteId: 'site-1', slug: 'mihon' } as never);
const chosen = { heading: '打ち合わせのご予約', subtext: 'ご都合のよい日時をどうぞ', ...meetingPatch(links.items[0]) };

test('足せる節の一覧に出す（公開の合図は 1 か所）。リンクが無いときは、日程調整の画面をすぐ開ける', () => {
  assert.equal(MEETINGS_LIVE, true); assert.equal(meetingsLive(), true); assert.equal(MEETING_WEB, 'https://larubot.tokyo/meetings'); assert.equal(MEETING_APP_SCREEN, 'bot.meetings');
  const src = (p: string) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8');
  assert.match(src('app/laruHP/studio/page.tsx'), /type !== 'meeting' \|\| meetingsLive\(\)/); assert.match(src('lib/app-screens/hp/editor.ts'), /type !== 'meeting' \|\| meetingsLive\(\)/);
  assert.ok(BLOCK_DEFS.meeting); assert.match(BLOCK_DEFS.meeting.purpose, /「予約」の節/, 'お店の予約との違いが、足すときに分かる');
});
test('リンクの一覧：larubot の形のとおりに読む。番号の形がちがう物は捨て、よその URL は持たない', () => {
  assert.deepEqual(links.items[0], { id: 'lnk_A1b2C3', name: '30 分の打ち合わせ', minutes: 30, place: 'meet', member: '山田 太郎', active: true, url: 'https://larubot.tokyo/meet/mihon/30min' });
  assert.deepEqual([links.max, links.canAdd], [1, false]);
  const odd = parseMeetings({ items: [{ id: '"><script>', name: 'x' }, { id: 'okokok', url: 'https://evil.example/meet/a/b', minutes: -5 }, null, 'x'] });
  assert.deepEqual(odd.items, [{ id: 'okokok', name: '打ち合わせ', minutes: null, place: '', member: '', active: true, url: '' }]); assert.deepEqual(parseMeetings({}), { items: [], max: null, canAdd: false });
});
test('選ぶときの名前：分は、名前に入っていなければ足す。だれの・どこで会うかも', () => {
  assert.equal(meetingLabel(links.items[0]), '30 分の打ち合わせ（山田 太郎・Google Meet）'); assert.equal(meetingLabel(links.items[1]), 'じっくり相談（60 分・見本 花子・来てもらう）：いまは受付を止めています');
});
test('選んである分は、読めないとき・見つからないときも、選び先に残す（保存しただけで外れない）。ひとことは、いまの様子に合わせる', () => {
  assert.equal(meetingChoices(links.items, {}).length, 2); assert.equal(meetingChoices(links.items, chosen).length, 2);
  assert.deepEqual(meetingChoices([], chosen), [{ value: 'lnk_A1b2C3', label: '30 分の打ち合わせ（いま選んでいます）' }]);
  assert.match(meetingNote(null, chosen)!.text, /読めません/); assert.match(meetingNote(answer({ state: 'down', items: [] }), {})!.text, /読めません/);
  assert.match(meetingNote(answer({ items: [] }), {})!.text, /「日程調整」/); assert.match(meetingNote(answer({ items: [] }), chosen)!.text, /見つかりません/);
  assert.match(meetingNote(answer(), meetingPatch(links.items[1]))!.text, /受付を止めています/); assert.equal(meetingNote(answer(), chosen), null); assert.equal(meetingNote(answer(), {}), null);
});
test('リンクを選ぶまでは、サイトに出ない。選ぶと、見出し・説明と、番号だけの箱が入る', () => {
  assert.equal(meetingBox({}), ''); assert.equal(meetingBox({ link: '"><b>' }), ''); assert.doesNotMatch(html(defaultBlockData('meeting')), /data-lhp-meet|id="meeting"/);
  const out = html(chosen); assert.match(out, /id="meeting"/); assert.match(out, /打ち合わせのご予約/); assert.match(out, /data-lhp-meet="lnk_A1b2C3" data-url="https:\/\/larubot\.tokyo\/meet\/mihon\/30min"/);
  const bad = html({ ...chosen, linkUrl: 'https://evil.example/"onload=x', linkName: '"><img src=x onerror=alert(1)>', minutes: '30"x' }); assert.match(bad, /data-url="" data-name="&quot;&gt;&lt;img src=x onerror=alert\(1\)&gt;" data-minutes="30"/); assert.doesNotMatch(bad, /evil\.example|<img src=x/);
});
test('公開ページ：箱を部品に替える。見本の空き時間は、残さない。部品の番号・言葉・動かないときの行き先', () => {
  const out = withMeetings(html(chosen)); assert.match(out, /<laru-schedule data-lhp link-id="lnk_A1b2C3" heading="off"><p class="lhp-meet-open"><a href="https:\/\/larubot\.tokyo\/meet\/mihon\/30min" rel="noopener">日時を選ぶページを開く<\/a><\/p><\/laru-schedule>/);
  assert.doesNotMatch(out, /data-lhp-meet[=-]|見本です/, '見る人に、見本の時間を見せない'); assert.equal(out.match(/larubot\.tokyo\/static\/schedule\.js/g)?.length, 1); assert.ok(out.lastIndexOf('schedule.js') < out.lastIndexOf('</body>') && out.lastIndexOf('schedule.js') > out.lastIndexOf('</section>'));
  assert.match(withMeetings(html(chosen), 'en'), /heading="off" lang="en"><p class="lhp-meet-open"><a href="https:\/\/larubot\.tokyo\/meet\/mihon\/30min\?lang=en" rel="noopener">Choose a date and time/); assert.doesNotMatch(withMeetings(html(chosen), 'fr'), /lang="fr"><p/);
  const two = withMeetings(html(chosen, [{ id: 'm2', type: 'meeting', data: { ...meetingPatch(links.items[1]) } } as Page['blocks'][number]])); assert.equal(two.match(/<laru-schedule data-lhp/g)?.length, 2); assert.equal(two.match(/schedule\.js/g)?.length, 1); assert.equal(two.match(/laru-schedule\[data-lhp\]\{display:block/g)?.length, 1);
  assert.doesNotMatch(withMeetings(html({ ...chosen, linkUrl: '' })), /lhp-meet-open"><a|<noscript><p class="lhp-meet-open/); assert.equal(withMeetings('<p>ほかのページ</p>'), '<p>ほかのページ</p>');
});
test('見本は、編集の画面のプレビューでだけ動く（公開したサイトの番号があって、about: でなければ、何も出さない）', () => {
  assert.match(html(chosen), /<script data-lhp-meet-sample>\(function\(\)\{\s*if\(window\.__LHPSID&&location\.protocol!=='about:'\)return;/); const p = previewMeetings(html(chosen)); assert.match(p, /el\.definition=\{title:/); assert.match(p, /setAttribute\('preview',''\)/); assert.match(p, /onload="lhpMeetShow\(\)"/);
  assert.equal(previewMeetings('<p>x</p>'), '<p>x</p>');
});
test('larubot の口：札は読むだけの scope。道は companies/{cid}/schedules', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' }), scopes: string[] = [], seen: string[] = [];
  const client = createHpServerClient({ issuer: 'https://larubot.tokyo', key: { kid: 'k', privateKey, publicJwk: {} } as never, fetchImpl: (async (url: string, init: RequestInit) => {
    if (url.endsWith('/oauth/token')) { scopes.push(new URLSearchParams(String(init.body)).get('scope') ?? ''); return Response.json({ access_token: 't', token_type: 'Bearer', expires_in: 300 }); }
    seen.push(`${init.method} ${url}`); return Response.json(RAW);
  }) as unknown as typeof fetch });
  assert.deepEqual((await client.meetings('cmp_a')).items.map((x) => x.id), ['lnk_A1b2C3', 'lnk_D4e5F6']); assert.deepEqual(seen, ['GET https://larubot.tokyo/api/hp/v1/companies/cmp_a/schedules']);
  assert.deepEqual(scopes, [SCHEDULES_SCOPE]); assert.match(SCHEDULES_SCOPE, /\.read$/, '読むだけの札');
});
test('larubot の口：日程調整の scope がまだ使えないときは、フォームの scope で読む。ほかの失敗は、そのまま伝える', async () => {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const make = (token: (scope: string) => Response, api: (n: number) => Response) => { const scopes: string[] = []; let n = 0; return { scopes, client: createHpServerClient({ issuer: 'https://larubot.tokyo', key: { kid: 'k', privateKey, publicJwk: {} } as never, fetchImpl: (async (url: string, init: RequestInit) => {
    if (url.endsWith('/oauth/token')) { const scope = new URLSearchParams(String(init.body)).get('scope') ?? ''; scopes.push(scope); return token(scope); } return api(++n);
  }) as unknown as typeof fetch }) }; };
  const good = () => Response.json({ access_token: 't', token_type: 'Bearer', expires_in: 300 }), no = Response.json({ error: 'invalid_scope' }, { status: 400 });
  const a = make((s) => (s === SCHEDULES_SCOPE ? no.clone() : good()), () => Response.json(RAW)); assert.equal((await a.client.meetings('cmp_a')).items.length, 2); assert.deepEqual(a.scopes, [SCHEDULES_SCOPE, 'hp.forms.write'], '札が出ないとき');
  const b = make(good, (n) => (n === 1 ? Response.json({ error: 'insufficient_scope' }, { status: 403 }) : Response.json(RAW))); assert.equal((await b.client.meetings('cmp_a')).items.length, 2); assert.deepEqual(b.scopes, [SCHEDULES_SCOPE, 'hp.forms.write'], '口が断ったとき');
  const c = make(good, () => Response.json({ error: 'server_error' }, { status: 503 })); await assert.rejects(c.client.meetings('cmp_a')); assert.deepEqual(c.scopes, [SCHEDULES_SCOPE], '落ちているときは、聞き直さない');
});
test('節に入れておく物：選び直すと、前のリンクの分が残らない', () => {
  assert.equal(meetingId(chosen), 'lnk_A1b2C3'); assert.deepEqual(meetingPatch(undefined), { link: '', linkUrl: '', linkName: '', minutes: '', place: '' }); assert.deepEqual(Object.keys(meetingPatch(links.items[0])).sort(), Object.keys(meetingPatch(undefined)).sort());
});
