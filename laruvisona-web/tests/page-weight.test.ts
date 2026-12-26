import test from 'node:test';
import assert from 'node:assert/strict';
import { gzipSync } from 'node:zlib';
import { measurePage, photosIn, sizeText } from '../lib/page-weight.ts';

const B = 'https://img.example/company/c/1.w2000';
const html = `<html><body>
<section class="lhp-hero" style="background-color:#111;background-image:url(${B}.webp);--lhp-bg-sp:url(${B}-1320.webp);background-size:cover"></section>
<img class="lhp-hero-img" src="${B}.webp" srcset="${B}-640.webp 640w, ${B}-1320.webp 1320w, ${B}.webp 2000w" sizes="(max-width: 768px) 100vw, 62vw" loading="eager" fetchpriority="high">
<img src="${B}.webp" srcset="${B}-640.webp 640w, ${B}-1320.webp 1320w, ${B}.webp 2000w" sizes="(max-width:600px) 50vw, 370px" loading="lazy" />
<img loading="lazy" src="https://old.example/big.jpg?a=1&amp;b=2" />
<img src="data:image/png;base64,AA" /><img src="/studio/placeholders/hero.webp" />
<script>var x='<img src="https://script.example/x.jpg">';</script>
</body></html>`;

test('スマホが読む写真を数える：小さい版・地に敷く写真・あとから読む写真。スクリプトの中や、置き場所の無いものは数えない', () => {
  assert.deepEqual(photosIn(html), [
    { url: `${B}-1320.webp`, first: true },
    { url: `${B}-640.webp`, first: false },
    { url: 'https://old.example/big.jpg?a=1&b=2', first: false },
  ]);
});

test('ページの重さ：HEAD で大きさが分からなければ中身で数える。開けない写真は「分からない」に入れ、ページを開けなければ null', async () => {
  const sizes: Record<string, number> = { [`${B}-1320.webp`]: 180_000, [`${B}-640.webp`]: 60_000, 'https://site.example/studio/placeholders/hero.webp': 40_000 };
  const asked: string[] = [];
  const photo = async (url: string, init: RequestInit) => {
    asked.push(`${init.method} ${url}`);
    if (sizes[url]) return new Response(null, { status: 200, headers: { 'content-length': String(sizes[url]) } });
    return init.method === 'HEAD' ? new Response(null, { status: 405 }) : new Response(Buffer.alloc(1_800_000), { status: 200 });
  };
  const page = (async () => new Response(html, { status: 200 })) as unknown as typeof fetch;
  const w = await measurePage('https://site.example/hp/a', page, photo);
  assert.ok(w); assert.equal(w.htmlBytes, gzipSync(html).length); assert.equal(w.unknown, 0);
  assert.deepEqual(w.photos.map((p) => [p.bytes, p.first]), [[1_800_000, false], [180_000, true], [60_000, false], [40_000, true]], '重い順（「/」から始まる見本の写真も数える）');
  assert.equal(w.firstBytes, w.htmlBytes + 220_000); assert.equal(w.totalBytes, w.htmlBytes + 2_080_000);
  assert.ok(w.seconds >= 1.3 && w.seconds <= 1.6, String(w.seconds));
  assert.ok(asked.includes('GET https://old.example/big.jpg?a=1&b=2'));
  const broken = await measurePage('https://site.example/hp/a', page, async () => { throw new Error('x'); });
  assert.equal(broken?.unknown, 4); assert.equal(broken?.photos.length, 0);
  assert.equal(await measurePage('https://site.example/hp/a', (async () => new Response('', { status: 404 })) as unknown as typeof fetch, photo), null);
  assert.equal(await measurePage('https://site.example/hp/a', (async () => { throw new Error('x'); }) as unknown as typeof fetch, photo), null);
  assert.equal(sizeText(1_240_000), '1.2MB'); assert.equal(sizeText(340_400), '340KB'); assert.equal(sizeText(12), '1KB');
});
