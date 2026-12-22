import test from 'node:test';
import assert from 'node:assert/strict';
import sharp from 'sharp';
import { photoFor, photoVersions, PHOTO_FOR_JS, srcsetOf } from '../lib/photo-sizes.ts';
import { storePhoto } from '../lib/photo-store.ts';
import { exportToHTML } from '../lib/html-export.ts';
import type { BucketApi } from '../lib/storage.ts';

const B = 'https://laruvisona-hp-images.s3.ap-northeast-1.amazonaws.com/site-images/company/c/1766';

test('置いた写真の版：名前の幅から、小さい版の URL を決める。幅の無い写真・よその写真は 1 枚のまま', () => {
  assert.deepEqual(photoVersions(`${B}.w2000.webp`), [{ url: `${B}.w2000-640.webp`, w: 640 }, { url: `${B}.w2000-1320.webp`, w: 1320 }, { url: `${B}.w2000.webp`, w: 2000 }]);
  assert.deepEqual(photoVersions(`${B}-ai.w1100.webp`).map((v) => v.w), [640, 1100], 'あまり変わらない幅は作らない');
  for (const u of [`${B}.webp`, `${B}.w700.webp`, `${B}.w2000-640.webp`, 'https://example.com/a.jpg', '', '/studio/placeholders/hero.webp', `${B}.w2000.webp"onerror=x`]) assert.deepEqual(photoVersions(u), [], u);
  assert.equal(photoFor(`${B}.w2000.webp`, 300), `${B}.w2000-640.webp`); assert.equal(photoFor(`${B}.w2000.webp`, 1200), `${B}.w2000-1320.webp`); assert.equal(photoFor(`${B}.w2000.webp`, 1500), `${B}.w2000.webp`); assert.equal(photoFor(`${B}.webp`, 300), `${B}.webp`);
  assert.equal(srcsetOf(`${B}.w900.webp`), `${B}.w900-640.webp 640w, ${B}.w900.webp 900w`);
});

test('写真素材（Unsplash）は、URL の幅を変える。ほかの印は残す', () => {
  const u = 'https://images.unsplash.com/photo-1?ixid=abc&fm=jpg&w=1600&h=900&q=80';
  const v = photoVersions(u);
  assert.deepEqual(v.map((x) => x.w), [640, 1320, 1600]);
  assert.equal(new URL(v[0].url).searchParams.get('w'), '640'); assert.equal(new URL(v[0].url).searchParams.get('h'), '360'); assert.equal(new URL(v[0].url).searchParams.get('ixid'), 'abc'); assert.equal(v[2].url, u);
  assert.deepEqual(photoVersions('https://images.unsplash.com/photo-1?ixid=abc'), [], '幅の無いものは、そのまま');
  assert.deepEqual(photoVersions('https://evil.example/unsplash.com/?w=1600'), []);
});

test('公開ページのスクリプトの関数も、同じ版を選ぶ', () => {
  const f = new Function(`${PHOTO_FOR_JS};return lhpPhoto`)() as (u: unknown, w: number) => string;
  for (const u of [`${B}.w2000.webp`, `${B}.w1100.webp`, `${B}.w600.webp`, `${B}.webp`, 'https://example.com/a.jpg']) for (const w of [300, 700, 1200]) assert.equal(f(u, w), photoFor(u, w), `${u} ${w}`);
  assert.equal(f(undefined, 300), undefined);
});

function memory(fail: (path: string) => boolean = () => false) {
  const files = new Map<string, Buffer>();
  const bucket = {
    upload: async (path: string, body: Buffer) => { if (fail(path)) return { data: null, error: { message: 'だめ' } }; files.set(path, body); return { data: { path }, error: null }; },
    remove: async (paths: string[]) => { for (const p of paths) files.delete(p); return { data: paths.map((name) => ({ name })), error: null }; },
    getPublicUrl: (path: string) => ({ data: { publicUrl: `https://img.example/${path}` } }),
  } as unknown as BucketApi;
  return { bucket, files };
}
const picture = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#88aacc' } }).jpeg().toBuffer();

test('写真を置く：2000px までの 1 枚と、小さい版。名前の幅は、本当の幅', async () => {
  const m = memory();
  const r = await storePhoto(m.bucket, 'company/c/1', await picture(3000, 1500));
  assert.ok('url' in r); assert.equal(r.url, 'https://img.example/company/c/1.w2000.webp');
  assert.deepEqual([...m.files.keys()].sort(), ['company/c/1.w2000-1320.webp', 'company/c/1.w2000-640.webp', 'company/c/1.w2000.webp']);
  for (const v of photoVersions(r.url)) assert.equal((await sharp(m.files.get(v.url.replace('https://img.example/', ''))!).metadata()).width, v.w, v.url);
  // 縦の写真：長い辺が 2000。幅は 1000
  const tall = await storePhoto(memory().bucket, 't', await picture(1500, 3000));
  assert.ok('url' in tall); assert.equal(tall.url, 'https://img.example/t.w1000.webp'); assert.deepEqual(photoVersions(tall.url).map((v) => v.w), [640, 1000]);
  // 小さい写真は、大きくしない・小さい版も作らない
  const s = memory(); const small = await storePhoto(s.bucket, 's', await picture(320, 200));
  assert.ok('url' in small); assert.equal(small.url, 'https://img.example/s.webp'); assert.equal(s.files.size, 1);
});

test('写真を置く：小さい版を置けなければ 1 枚だけ（無い版を読みに行かせない）。大きいほうを置けなければ、小さい版も片付ける', async () => {
  const a = memory((p) => p.endsWith('-640.webp'));
  const r = await storePhoto(a.bucket, 'x', await picture(3000, 1500));
  assert.ok('url' in r); assert.equal(r.url, 'https://img.example/x.webp'); assert.deepEqual(photoVersions(r.url), []);
  const b = memory((p) => !/-\d+\.webp$/.test(p));
  const f = await storePhoto(b.bucket, 'y', await picture(3000, 1500));
  assert.deepEqual(f, { error: 'だめ' }); assert.equal(b.files.size, 0);
});

test('公開ページ：写真に、画面に合う版を選ぶ印が付く。最初の画面の地の写真は、スマホで小さい版になる', () => {
  const seo = { title: '', description: '', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' };
  const settings = { colorScheme: 'professional-blue', style: '', designStyle: 'modern', larubot: false, laruseo: false, fontFamily: 'noto', customCss: '', accentColor: '#f59e0b', heroLayout: 'center', headerStyle: 'solid', animLevel: 'subtle' };
  const photo = `${B}.w2000.webp`;
  const html = exportToHTML([{ id: 'page-main', name: 'トップ', path: '/', seo, blocks: [
    { id: 'h', type: 'hero', data: { heading: '結い庵', subheading: '', bgImage: photo, heroLayout: 'center' } },
    { id: 'h2', type: 'hero', data: { heading: '二つ目', subheading: '', bgImage: photo, heroLayout: 'split' } },
    { id: 'i', type: 'image', data: { src: photo, alt: '店内' } },
    { id: 'g', type: 'gallery', data: { heading: '写真', images: [photo, 'https://example.com/a.jpg'], columns: '3' } },
    { id: 't', type: 'team', data: { heading: 'スタッフ', items: [{ photo, name: '田中', role: '', bio: '' }] } },
    { id: 's', type: 'shop-grid', data: { heading: '商品' } },
  ] }] as never, seo as never, settings as never, '結い庵');
  assert.match(html, /style="[^"]*background-image:url\([^)]*\.w2000\.webp\);--lhp-bg-sp:url\([^)]*\.w2000-1320\.webp\)/);
  assert.match(html, /@media\(max-width:767px\)\{\.lhp-hero\[style\*="--lhp-bg-sp"\]\{background-image:var\(--lhp-bg-sp\)!important\}\}/);
  assert.match(html, /<img class="lhp-hero-img"[^>]*srcset="[^"]*-640\.webp 640w, [^"]*-1320\.webp 1320w, [^"]*\.w2000\.webp 2000w" sizes=/);
  assert.match(html, /<img [^>]*alt="店内" srcset="[^"]+" sizes="\(max-width:1100px\) 100vw, 1100px"/);
  assert.match(html, /<img [^>]*alt="ギャラリー画像 1" srcset="[^"]+" sizes="\(max-width:600px\) 50vw, 370px"[^>]*data-lhp-lb-src="[^"]*\.w2000\.webp"/);
  assert.match(html, /<img [^>]*src="https:\/\/example\.com\/a\.jpg" alt="ギャラリー画像 2" class=/, 'よその写真は、そのまま');
  assert.match(html, /<div class="lhp-team-photo"><img [^>]*src="[^"]*\.w2000-640\.webp"/);
  assert.match(html, /lhpPhoto\(p\.images\[0\],1000\)/); assert.match(html, /function lhpPhoto\(/);
});
