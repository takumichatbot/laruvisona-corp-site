import test from 'node:test';
import assert from 'node:assert/strict';
import { exportToHTML, videoSource } from '../lib/html-export.ts';
import { BLOCK_DEFS, BLOCK_GUIDES, defaultBlockData, isPhotoList } from '../lib/studio-schema.ts';
import { DESIGN_PRESETS } from '../lib/site-design.ts';
import { checkPublishReadiness } from '../lib/publish-readiness.ts';
import { aiFields } from '../lib/studio-ai.ts';

// 機能をサイトに出す節（お知らせ・商品・メールの登録・会員限定・動画・ビフォーアフター・Instagram）。2026-12-22
// 制作スタジオとアプリの「節を足す」から足せて、そのままで見られる形になること

const SID = '11111111-1111-4111-8111-111111111111';
type B = { id: string; type: string; data: Record<string, unknown> };
const b = (type: string, data: Record<string, unknown> = {}): B => ({ id: `b-${type}`, type, data: { ...defaultBlockData(type), ...data } });
const html = (blocks: B[], settings: Record<string, unknown> = {}) => exportToHTML([{ id: 'p', name: 'トップ', path: '/', blocks }] as never, { title: 't', description: 'd', keywords: '', ogTitle: '', ogDescription: '', ogImage: '' } as never, settings as never, 'さくら珈琲店', { siteId: SID, slug: 'sakura' } as never);
const design = { design: DESIGN_PRESETS[0].design };

test('足せる節は、どれも初めの中身があり、足した直後でも公開の HTML を作れる', () => {
  for (const type of Object.keys(BLOCK_DEFS)) {
    const data = defaultBlockData(type);
    assert.ok(Object.keys(data).length > 0, `${type}：初めの中身が無い`);
    // 項目にある色・文字・並びは、初めの中身にも置いてある（あとから足した項目の、入れ忘れを見つける）
    if (['news', 'shop-grid', 'newsletter', 'member-gate', 'video', 'before-after', 'instagram', 'slides', 'cards', 'steps', 'info-table'].includes(type)) {
      assert.deepEqual(BLOCK_DEFS[type].fields.map((f) => f.key).filter((k) => !(k in data)), [], type);
    }
    assert.match(html([b(type)]), /<\/html>/, type);
  }
});

test('新しい節の色は、サイト全体の配色に合わせる（問い合わせ・予約も）。配色の設定が無いサイトでは、節の色で出す', () => {
  for (const type of ['contact', 'booking', 'newsletter', 'member-gate']) {
    assert.deepEqual((defaultBlockData(type).colorRoles as Record<string, string>).buttonColor, 'accent', type);
    assert.match(html([b(type)], design), /var\(--lhp-d-accent\)/, type);
  }
  assert.match(html([b('contact')]), /#2563eb/);
  assert.doesNotMatch(html([b('newsletter')], design), /background-color:#2563eb/);
});

test('会員限定：会員だけが読める文章は、公開の HTML に入らない。ログインの前の文・登録の入口は出る', () => {
  const out = html([b('member-gate', { teaser: '会員の方へ', content: '## 秘密の合言葉\nひみつ' })]);
  assert.doesNotMatch(out, /秘密の合言葉|ひみつ/);
  assert.match(out, /会員の方へ/);
  assert.match(out, /autocomplete="email"/);
  assert.match(out, /autocomplete="current-password"/);
  assert.doesNotMatch(out, /prompt\(/, 'メールアドレスは、画面の欄で聞く');
  assert.match(out, /mode==='signup'\?\{siteId:sid,email:email,password:pw,name:nm\}:\{siteId:sid,email:email,password:pw\}/, '名前を送るのは、登録のときだけ');
});

test('ビフォーアフター：両方の写真があるときだけ出す。動画：見られる URL のときだけ出す', () => {
  assert.doesNotMatch(html([b('before-after', { beforeImage: 'https://x.example/a.jpg' })]), /data-ba/);
  assert.match(html([b('before-after', { beforeImage: 'https://x.example/a.jpg', afterImage: 'https://x.example/b.jpg', beforeLabel: '' })]), /alt="ビフォー" data-ba/);
  assert.doesNotMatch(html([b('video', { url: 'https://evil.example/page' })]), /<iframe/);
  assert.match(html([b('video', { url: 'https://youtube.com/shorts/abcDEF12345?feature=share', aspectRatio: '9/16' })]), /lhp-video-tall[^>]*aspect-ratio:9\/16[\s\S]*youtube\.com\/embed\/abcDEF12345/);
});

test('動画の URL の読み取り', () => {
  const src = (u: string) => videoSource(u)?.src ?? null;
  assert.equal(src('https://www.youtube.com/watch?v=aqz-KE-bpKQ&t=10s'), 'https://www.youtube.com/embed/aqz-KE-bpKQ');
  assert.equal(src(' https://youtu.be/aqz-KE-bpKQ?si=x '), 'https://www.youtube.com/embed/aqz-KE-bpKQ');
  assert.equal(src('https://m.youtube.com/live/aqz-KE-bpKQ'), 'https://www.youtube.com/embed/aqz-KE-bpKQ');
  assert.equal(src('https://vimeo.com/123456789'), 'https://player.vimeo.com/video/123456789');
  assert.deepEqual(videoSource('https://cdn.example.com/shop.mp4'), { kind: 'file', src: 'https://cdn.example.com/shop.mp4' });
  for (const bad of ['', 'youtube', 'javascript:alert(1)', 'https://youtube.com/watch', 'https://www.youtube.com.evil.example/watch?v=aqz-KE-bpKQ', 'http://cdn.example.com/shop.mp4', 'https://vimeo.com/about']) assert.equal(videoSource(bad), null, bad);
});

test('Instagram：写真を選んであればそれを、無ければ新しい投稿を読む。ユーザー名は、行き先に使える文字だけ', () => {
  const own = html([b('instagram', { username: '@sakura.coffee', photos: ['https://x.example/a.jpg', ''], columns: '4' })]);
  assert.match(own, /<a href="https:\/\/www\.instagram\.com\/sakura\.coffee\/"[^>]*><img src="https:\/\/x\.example\/a\.jpg"/);
  assert.doesNotMatch(own, /api\/hp\/instagram/);
  const auto = html([b('instagram', { username: '"><script>x' })]);
  assert.match(auto, /\/api\/hp\/instagram\?siteId=/);
  assert.doesNotMatch(auto, /"><script>x/);
  assert.match(auto, /www\.instagram\.com\/scriptx\//);
});

test('お知らせ：ならべる数を選べる。編集画面のプレビューでは、何が出る所かを書く', () => {
  assert.match(html([b('news', { limit: '3' })]), /\.slice\(0,3\)/);
  assert.doesNotMatch(html([b('news', { limit: '0' })]), /\.slice\(0,0\)/);
  for (const type of ['news', 'shop-grid', 'instagram']) assert.match(html([b(type)]), /location\.protocol==='about:'/, type);
});

test('案内のある節・写真の並び・AI の文案・公開の確かめに、新しい節が入っている', () => {
  for (const type of Object.keys(BLOCK_GUIDES)) assert.ok(BLOCK_DEFS[type], type);
  assert.deepEqual(Object.values(BLOCK_DEFS).flatMap((d) => d.fields).filter(isPhotoList).map((f) => f.key), ['images', 'photos']);
  assert.deepEqual(Object.keys(aiFields(b('newsletter') as never)), ['heading', 'subtext', 'buttonText']);
  assert.equal('content' in aiFields(b('member-gate', { content: 'ひみつ' }) as never), false, '会員だけの文章は、AI に送らない');
  const items = checkPublishReadiness({ name: 'さくら', pages: [{ id: 'p', name: 'トップ', path: '/', blocks: [b('newsletter'), b('member-gate'), b('instagram')] }] as never });
  assert.equal(items.find((i) => i.id === 'placeholder')?.ok, true, '初めの中身は、例文の扱いにならない');
});
