import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {
  newsletterBodyHtml, newsletterSecret, openPixelHtml, recordFromTrack, recordNewsletterEvent, signMailLink, signMailTrack, verifyMailLink, verifyMailTrack,
} from '../lib/newsletter-tracking.ts';

const secret = 's'.repeat(32);
const campaignId = '11111111-1111-4111-8111-111111111111';
const subscriberId = '22222222-2222-4222-9222-222222222222';
const appUrl = 'https://laruvisona.jp';
const token = signMailTrack({ campaignId, subscriberId }, secret);
const hrefs = (html: string) => [...html.matchAll(/<a href="([^"]+)"[^>]*>([^<]*)<\/a>/g)].map((m) => [m[1].replaceAll('&amp;', '&').replaceAll('&#39;', "'"), m[2]]);

test('札：どの送信の・どの登録者か、だけ。書き換え・別の鍵・短い鍵は受けない', () => {
  assert.deepEqual(verifyMailTrack(token, secret), { campaignId, subscriberId });
  assert.doesNotMatch(token, /@|1111/);
  assert.ok(token.length < 80);
  assert.equal(verifyMailTrack(`${token}x`, secret), null);
  assert.equal(verifyMailTrack(token.replace(/^./, (c) => (c === 'A' ? 'B' : 'A')), secret), null);
  assert.equal(verifyMailTrack(token, 'x'.repeat(32)), null);
  assert.equal(verifyMailTrack(token, 'short'), null);
  assert.equal(verifyMailTrack(`${token}.x`, secret), null);
  assert.equal(verifyMailTrack(null, secret), null);
  assert.throws(() => signMailTrack({ campaignId: 'x', subscriberId }, secret));
  assert.throws(() => signMailTrack({ campaignId, subscriberId }, 'short'));
});

test('行き先：送ったときの URL だけへ送る（書き換えた先・http(s) でない先・ほかの札の署名は受けない）', () => {
  const url = 'https://example.com/a?b=1&c=%E3%81%82';
  const s = signMailLink(token, url, secret);
  assert.equal(verifyMailLink(token, url, s, secret), true);
  assert.equal(verifyMailLink(token, 'https://evil.example/', s, secret), false);
  assert.equal(verifyMailLink(token, `${url}x`, s, secret), false);
  const other = signMailTrack({ campaignId: subscriberId, subscriberId: campaignId }, secret);
  assert.equal(verifyMailLink(other, url, s, secret), false);
  assert.equal(verifyMailLink(token, 'javascript:alert(1)', signMailLink(token, 'javascript:alert(1)', secret), secret), false);
  assert.equal(verifyMailLink(token, null, s, secret), false);
  assert.equal(verifyMailLink(token, url, null, secret), false);
});

test('本文：URL は押せるリンクに・改行はそのまま・入力した HTML は動かない', () => {
  const html = newsletterBodyHtml('こんにちは。\n詳しくは https://example.com/news?id=1&x=2 をご覧ください。\r\n<b>太字</b>', null);
  assert.equal(html, 'こんにちは。<br>詳しくは <a href="https://example.com/news?id=1&amp;x=2" style="color:#0369a1">https://example.com/news?id=1&amp;x=2</a> をご覧ください。<br>&lt;b&gt;太字&lt;/b&gt;');
  // 日本語の文に続けて書いた URL・文の終わりの句読点・閉じかっこ
  assert.deepEqual(hrefs(newsletterBodyHtml('予約はhttps://example.com/reserveから。（https://example.com/a） https://example.com/b. (https://example.com/c) https://example.com/wiki/LARU_(1)', null)).map((x) => x[0]),
    ['https://example.com/reserve', 'https://example.com/a', 'https://example.com/b', 'https://example.com/c', 'https://example.com/wiki/LARU_(1)']);
  assert.equal(newsletterBodyHtml('URL はありません https://', null), 'URL はありません https://');
  assert.equal(newsletterBodyHtml('ftp://example.com javascript:alert(1)', null), 'ftp://example.com javascript:alert(1)');
  assert.doesNotMatch(newsletterBodyHtml('https://example.com/"onmouseover="alert(1)', null), /"onmouseover/);
});

test('本文：数えるときは、行き先を自分のサーバーに替える（見える文字は、書いた URL のまま）', () => {
  const html = newsletterBodyHtml("見る https://example.com/x?a=1&b='2' と https://example.com/y", { token, appUrl, secret });
  const links = hrefs(html);
  assert.equal(links.length, 2);
  for (const [i, want] of ["https://example.com/x?a=1&b='2", 'https://example.com/y'].entries()) {
    const u = new URL(links[i][0]);
    assert.equal(u.origin + u.pathname, `${appUrl}/api/newsletter/click/${token}`);
    assert.equal(u.searchParams.get('u'), want);
    assert.equal(verifyMailLink(token, u.searchParams.get('u'), u.searchParams.get('s'), secret), true);
  }
  assert.match(html, />https:\/\/example\.com\/y<\/a>/);
  assert.match(openPixelHtml(token, appUrl), new RegExp(`src="${appUrl}/api/newsletter/open/${token.replace('.', '\\.')}" width="1" height="1" alt=""`));
});

/** 表の代わり：控えと、送信ごとの数 */
function fakeDb(fail: { table?: string; op?: string } = {}) {
  const events = [{ campaign_id: campaignId, resend_email_id: 'em_1', recipient_email: 'a@example.com', event_type: 'sent' }];
  const campaign: Record<string, unknown> = { id: campaignId, open_count: 0, click_count: 0 };
  const subs = [{ id: subscriberId, email: 'a@example.com' }];
  const err = (table: string, op: string) => (fail.table === table && fail.op === op ? { message: 'x' } : null);
  const db = { from(table: string) {
    const where: Array<[string, unknown]> = [];
    const rows = () => ((table === 'newsletter_email_events' ? events : table === 'newsletter_subscribers' ? subs : [campaign]) as Array<Record<string, unknown>>).filter((r) => where.every(([k, v]) => r[k] === v));
    let head = false; let patch: Record<string, unknown> | null = null;
    const q = {
      select: (_c: string, o?: { head?: boolean }) => { head = Boolean(o?.head); return q; },
      eq: (k: string, v: unknown) => { where.push([k, v]); return q; },
      limit: () => q,
      maybeSingle: async () => ({ data: rows()[0] ?? null, error: err(table, 'select') }),
      update: (p: Record<string, unknown>) => { patch = p; return q; },
      upsert: async (row: typeof events[number]) => {
        const e = err(table, 'upsert'); if (e) return { error: e };
        if (!events.some((x) => x.resend_email_id === row.resend_email_id && x.event_type === row.event_type)) events.push(row);
        return { error: null };
      },
      then: (done: (v: unknown) => unknown) => {
        if (patch) { const e = err(table, 'update'); const hit = e ? [] : rows(); hit.forEach((r) => Object.assign(r, patch)); return Promise.resolve({ data: hit, error: e }).then(done); }
        return Promise.resolve({ data: head ? null : rows(), count: rows().length, error: err(table, 'count') }).then(done);
      },
    };
    return q;
  } };
  return { db, events, campaign };
}

test('控える：同じ人の 2 回目からは数えない・クリックした人は開封もしている', async () => {
  const f = fakeDb();
  assert.equal(await recordFromTrack(f.db, { campaignId, subscriberId }, ['opened']), true);
  assert.equal(await recordFromTrack(f.db, { campaignId, subscriberId }, ['opened']), true);
  assert.deepEqual([f.campaign.open_count, f.campaign.click_count], [1, 0]);
  assert.equal(await recordFromTrack(f.db, { campaignId, subscriberId }, ['opened', 'clicked']), true);
  assert.deepEqual([f.campaign.open_count, f.campaign.click_count], [1, 1]);
  assert.deepEqual(f.events.map((e) => e.event_type), ['sent', 'opened', 'clicked']);
});

test('控える：送っていない人・消した登録者・書けないときは、数えたことにしない', async () => {
  const none = fakeDb();
  assert.equal(await recordFromTrack(none.db, { campaignId: subscriberId, subscriberId }, ['opened']), false);
  assert.equal(await recordFromTrack(none.db, { campaignId, subscriberId: campaignId }, ['opened']), false);
  assert.equal(none.events.length, 1);
  const sent = { campaign_id: campaignId, resend_email_id: 'em_1', recipient_email: 'a@example.com' };
  assert.equal(await recordNewsletterEvent(fakeDb({ table: 'newsletter_email_events', op: 'upsert' }).db, sent, 'opened'), 'event');
  assert.equal(await recordNewsletterEvent(fakeDb({ table: 'newsletter_email_events', op: 'count' }).db, sent, 'opened'), 'count');
  assert.equal(await recordNewsletterEvent(fakeDb({ table: 'newsletter_campaigns', op: 'update' }).db, sent, 'clicked'), 'update');
  // 戻ってきた・苦情は、控えるだけ（開封・クリックの数は変えない）
  const b = fakeDb({ table: 'newsletter_campaigns', op: 'update' });
  assert.equal(await recordNewsletterEvent(b.db, sent, 'bounced'), null);
  assert.equal(b.events.at(-1)?.event_type, 'bounced');
});

test('送るとき：本文・画像・配信停止を入れ、控えはまとまりごとに置く。集計していることを、メールに書く', () => {
  const send = fs.readFileSync(new URL('../app/api/newsletter/send/route.ts', import.meta.url), 'utf8');
  assert.match(send, /newsletterBodyHtml\(input\.body, \{ token: track, appUrl, secret \}\)/);
  assert.match(send, /openPixelHtml\(track, appUrl\)/);
  assert.match(send, /開封とリンクのクリックを集計しています。/);
  const loop = send.slice(send.indexOf('for (let index = 0; index < subscribers.length; index += 50)'), send.indexOf('for (const variant of variants) {\n    const { error } = await service.from(\'newsletter_campaigns\').update'));
  assert.match(loop, /from\('newsletter_email_events'\)\.upsert\(emailEvents/);
  const open = fs.readFileSync(new URL('../app/api/newsletter/open/[token]/route.ts', import.meta.url), 'utf8');
  const click = fs.readFileSync(new URL('../app/api/newsletter/click/[token]/route.ts', import.meta.url), 'utf8');
  for (const [name, src] of [['open', open], ['click', click]] as const) {
    assert.match(src, /no-store/, name); assert.match(src, /export (async )?function HEAD/, name);
  }
  assert.match(click, /verifyMailLink\(token, url, q\.get\('s'\), secret\)/);
  const own = 'n'.repeat(32), admin = 'a'.repeat(32), db = 'd'.repeat(40);
  assert.equal(newsletterSecret({ ADMIN_SECRET: admin, NEWSLETTER_UNSUBSCRIBE_SECRET: own }), own, '専用の鍵が先');
  assert.equal(newsletterSecret({ ADMIN_SECRET: admin }), admin, '前から使っていた鍵は、そのまま（送ったメールの配信停止のリンクを無効にしない）');
  const made = newsletterSecret({ ADMIN_SECRET: 'short', LARUHP_PGRST_JWT_SECRET: db });
  assert.ok(made.length >= 32 && made !== db, '鍵が短い・無いときは、サーバーの強い鍵から作る（本番で送れない形になっていた。2026-12-22）');
  assert.equal(newsletterSecret({ ADMIN_SECRET: 'short' }), '', 'どれも無ければ送らない');
});
