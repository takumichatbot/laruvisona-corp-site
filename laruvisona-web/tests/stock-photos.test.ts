import test from 'node:test';
import assert from 'node:assert/strict';
import { englishQuery, searchStock, stockUsed, stockWords, STOCK_HOME, trackUrl } from '../lib/stock-photos.ts';
import { INDUSTRY_CHOICES } from '../lib/studio-schema.ts';

// 写真素材（Unsplash）。lib/stock-photos.ts・app/api/images/unsplash。2026-12-22

const reply = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const photo = {
  id: 'Dwu85P9SOIk', alt_description: 'a cup of coffee',
  urls: { regular: 'https://images.unsplash.com/photo-1?ixid=M3wx%3D%3D&ixlib=rb-4&w=1080', small: 'https://images.unsplash.com/photo-1?ixid=M3wx%3D%3D&w=400', thumb: 'https://images.unsplash.com/photo-1?w=200' },
  user: { name: 'Annie Spratt', links: { html: 'https://unsplash.com/@anniespratt' } },
  links: { download_location: 'https://api.unsplash.com/photos/Dwu85P9SOIk/download?ixid=M3wx%3D%3D' },
};

test('さがす言葉：日本語は英語にする・漢字 1 字は、つながった言葉の中では読まない・知らない言葉は、そのまま', () => {
  assert.equal(englishQuery('美容室 朝の光'), 'hair salon morning light');
  assert.equal(englishQuery('おしゃれなカフェの店内'), 'stylish cafe shop interior');
  assert.equal(englishQuery('ｃａｆｅ　東京'), 'cafe tokyo');
  assert.equal(englishQuery('木曜の定休'), '木曜の定休');
  assert.equal(englishQuery('木 テーブル'), 'wood');
  assert.equal(englishQuery('日本酒'), 'sake');
  assert.equal(englishQuery('hair salon'), 'hair salon');
  assert.equal(englishQuery('ゼンマイ'), 'ゼンマイ');
});

test('業種ごとの言葉：どの業種にもあり、全部、英語にできる', () => {
  for (const { value } of [...INDUSTRY_CHOICES, { value: 'unknown' }]) {
    const words = stockWords(value);
    assert.ok(words.length >= 5, value);
    for (const w of words) assert.doesNotMatch(englishQuery(w), /[\u3040-\u9fff]/, `${value}：${w}`);
  }
  assert.notDeepEqual(stockWords('beauty'), stockWords('restaurant'));
});

test('さがす：写真の URL は答えのまま（ixid も外さない）・撮った人へのリンク・知らせの口・続きがあるか', async () => {
  const calls: Array<{ url: URL; auth: string }> = [];
  const get = async (url: string, init: RequestInit) => { calls.push({ url: new URL(url), auth: new Headers(init.headers).get('authorization') ?? '' }); return reply(200, { total_pages: 3, results: [photo, { id: 'x', urls: { regular: 'http://evil.example/a.jpg' } }, null] }); };
  const r = await searchStock({ q: 'コーヒー', page: 1 }, 'KEY', get);
  assert.ok(r.ok);
  assert.equal(r.photos.length, 1, '写真の置き場所でない URL は出さない');
  assert.equal(r.photos[0].url, photo.urls.regular);
  assert.equal(r.photos[0].thumb, photo.urls.small);
  assert.equal(r.photos[0].credit, 'Annie Spratt');
  assert.equal(r.photos[0].credit_url, 'https://unsplash.com/@anniespratt?utm_source=laru_hp&utm_medium=referral');
  assert.equal(r.photos[0].track, photo.links.download_location);
  assert.equal(r.more, true);
  assert.equal(calls[0].url.searchParams.get('query'), 'coffee');
  assert.equal(calls[0].url.searchParams.get('content_filter'), 'high');
  assert.equal(calls[0].url.searchParams.get('lang'), null, '英語にできた言葉には付けない');
  assert.equal(calls[0].auth, 'Client-ID KEY');
  assert.match(STOCK_HOME, /utm_source=laru_hp&utm_medium=referral/);
  const last = await searchStock({ q: 'コーヒー', page: 3 }, 'KEY', get);
  assert.ok(last.ok && last.more === false);
});

test('さがす：鍵が無い・混み合っている・日本語の指定が使えない・つながらない', async () => {
  assert.deepEqual(await searchStock({ q: 'cafe', page: 1 }, undefined), { ok: false, reason: 'off' });
  assert.deepEqual(await searchStock({ q: 'cafe', page: 1 }, 'K', async () => reply(403, {})), { ok: false, reason: 'busy' });
  assert.deepEqual(await searchStock({ q: 'cafe', page: 1 }, 'K', async () => { throw new Error('net'); }), { ok: false, reason: 'failed' });
  const langs: Array<string | null> = [];
  const r = await searchStock({ q: 'ゼンマイ', page: 1 }, 'K', async (url) => { const l = new URL(url).searchParams.get('lang'); langs.push(l); return l ? reply(400, {}) : reply(200, { total_pages: 1, results: [photo] }); });
  assert.ok(r.ok);
  assert.deepEqual(langs, ['ja', null]);
});

test('選んだことの知らせ：Unsplash のダウンロードの口だけ。ほかの行き先・ほかの値へは、鍵を送らない', async () => {
  const seen: string[] = [];
  const get = async (url: string) => { seen.push(url); return reply(200, {}); };
  assert.equal(await stockUsed(photo.links.download_location, 'K', get), true);
  assert.deepEqual(seen, [photo.links.download_location]);
  for (const bad of ['https://evil.example/photos/abcd/download', 'https://api.unsplash.com/me', 'https://api.unsplash.com/photos/abcd/download/../../me', 'https://api.unsplash.com@evil.example/photos/abcd/download', 'http://api.unsplash.com/photos/abcd/download', null, 5]) {
    assert.equal(await stockUsed(bad, 'K', get), false, String(bad));
  }
  assert.equal(seen.length, 1);
  assert.equal(trackUrl('https://api.unsplash.com/photos/abcd/download?ixid=ab%3D&x=1'), 'https://api.unsplash.com/photos/abcd/download?ixid=ab%3D');
  assert.equal(await stockUsed(photo.links.download_location, undefined, get), false);
});
