// 公開中のサイトで、保存した内容が、公開したときの内容と違うか（アプリの「保存した変更が、まだ公開されていません」の元）
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { exportToHTML } from '../lib/html-export';
import { readUnpublishedChanges, unpublishedChanges } from '../lib/unpublished-changes';
import type { Block, Page, SEOSettings, SiteSettings } from '../types/laruHP';

const pages = (heading: string): Page[] => [{ id: 'p', name: 'トップ', path: '/', seo: {} as SEOSettings, blocks: [
  { id: 'hero-1', type: 'hero', data: { heading, ctaText: '相談', ctaLink: '#c' } },
  { id: 'text-1', type: 'paragraph', data: { text: '本文' } },
] as Block[] }];
const seo = { title: '題名', description: '説明', keywords: '', ogTitle: 'OG題名', ogDescription: 'OG説明' } as SEOSettings;
const settings = (color = '#0369a1') => ({ designStyle: 'modern', primaryColor: color, businessInfo: { name: '事業者', phone: '03-0000-0000' }, notifyEmail: 'a@example.com' }) as unknown as SiteSettings;
const doc = (heading: string) => ({ v: 2, pages: pages(heading) });
const NAME = 'さくら珈琲店';
/** 公開（app/api/sites/[id]/publish/route.ts）と同じ呼び方 */
const publish = (heading: string, st = settings(), name = NAME) => exportToHTML(pages(heading), seo, st, name, { name, industry: 'cafe', siteId: 's1', slug: 'sakura' });
const site = (heading: string, o: { published?: boolean; html?: string | null; st?: SiteSettings; name?: string } = {}) => ({
  id: 's1', name: o.name ?? NAME, slug: 'sakura', industry: 'cafe', published: o.published ?? true,
  published_html: o.html === undefined ? publish(heading, o.st) : o.html,
  blocks_json: doc(heading), seo_json: seo, settings_json: o.st ?? settings(),
});
const version = (heading: string, st = settings()) => ({ blocks_json: doc(heading), seo_json: seo, settings_json: st });

test('公開したばかり：下書きは、公開HTML そのもの → 違わない（版が無くても言える）', () => {
  assert.equal(unpublishedChanges(site('見出しA'), version('見出しA')), false);
  assert.equal(unpublishedChanges(site('見出しA'), null), false);
});

test('保存したあと：文を変えた・写真や色だけを変えた → 違う', () => {
  const live = publish('見出しA');
  assert.equal(unpublishedChanges({ ...site('見出しB'), published_html: live }, version('見出しA')), true, '文');
  // 色だけ（本文の文字は同じ）：書き出したものは変わる
  const recolored = { ...site('見出しA', { st: settings('#b91c1c') }), published_html: live };
  assert.notEqual(publish('見出しA', settings('#b91c1c')), live, '試験の前提：色を変えると、書き出しが変わる');
  assert.equal(unpublishedChanges(recolored, version('見出しA')), true, '色');
});

test('公開のページに出ない設定だけを変えた（問い合わせの届け先）→ 違わない', () => {
  const st = { ...(settings() as unknown as Record<string, unknown>), notifyEmail: 'b@example.com' } as unknown as SiteSettings;
  assert.equal(publish('見出しA', st), publish('見出しA'), '試験の前提：届け先は、書き出しに出ない');
  assert.equal(unpublishedChanges({ ...site('見出しA', { st }), published_html: publish('見出しA') }, version('見出しA')), false);
});

test('公開のあとで仕組みが書く印（LARU SEO の公開先・プレビューの鍵など。lib/site-content.ts の NON_CONTENT_SETTING_KEYS）→ 違わない', async () => {
  // 公開のすぐあとに、記事の公開先の印（laruseoTarget・laruseoOwn）が設定に書かれる（lib/hp-account/article-target.ts）。
  // これで「まだ公開されていません」と出ると、何も直していない人に出てしまう
  const { NON_CONTENT_SETTING_KEYS } = await import('../lib/site-content');
  const marked = { ...(settings() as unknown as Record<string, unknown>) };
  for (const k of NON_CONTENT_SETTING_KEYS) {
    marked[k] = k.endsWith('Own') ? true : k === 'larubot' || k === 'laruseo' ? false : k === 'previewToken' ? 'tok_abcdefghijklmnop'
      : k.endsWith('PublicId') || k.endsWith('Plan') ? 'cmp_abc123' : { site: 's1', at: '2026-12-25T00:00:00Z', seo: true, redirects: true };
  }
  const st = marked as unknown as SiteSettings;
  assert.ok(NON_CONTENT_SETTING_KEYS.has('laruseoTarget') && NON_CONTENT_SETTING_KEYS.has('laruseoOwn'), '試験の前提：印の名前');
  assert.equal(publish('見出しA', st), publish('見出しA'), '試験の前提：印は、書き出しに出ない');
  assert.equal(unpublishedChanges({ ...site('見出しA', { st }), published_html: publish('見出しA') }, version('見出しA')), false);
});

test('書き出しの仕組みが新しくなっただけ（公開HTML は前の形・下書きは版と同じ）→ 違わない', () => {
  const old = publish('見出しA').replace('</body>', '<!-- 前の書き出し --></body>');
  assert.equal(unpublishedChanges({ ...site('見出しA'), published_html: old }, version('見出しA')), false);
});

test('確かめられないときは、言わない（null）：版が無い・版が、いまの公開HTML の元でない', () => {
  const live = publish('見出しA');
  // 版が無い（版の保存に失敗した・版の表ができる前の公開）。下書きは公開HTML と違うが、書き出しが変わっただけかも知れない
  assert.equal(unpublishedChanges({ ...site('見出しB'), published_html: live }, null), null);
  // いちばん新しい版が、いまの公開HTML の元でない（版の保存に失敗した公開のあと）：下書きは版と違うが、公開HTML とは同じかも知れない
  const old = live.replace('</body>', '<!-- 前の書き出し --></body>');
  assert.equal(unpublishedChanges({ ...site('見出しA'), published_html: old }, version('前の見出し')), null);
});

test('公開していない・公開HTML が無い・書き出せない → 言わない（null。画面は止めない）', () => {
  assert.equal(unpublishedChanges(site('見出しA', { published: false }), version('見出しA')), null);
  assert.equal(unpublishedChanges(site('見出しA', { html: null }), version('見出しA')), null);
  assert.equal(unpublishedChanges(site('見出しA', { html: '' }), version('見出しA')), null);
  // 書き出しの途中で例外が出ても、外へ出さない
  const broken = { ...site('見出しB'), published_html: publish('見出しA') };
  Object.defineProperty(broken, 'blocks_json', { get() { throw new Error('読めない'); } });
  assert.equal(unpublishedChanges(broken, version('見出しA')), null);
});

test('サイトの名前だけを変えたときは、見つけない（版に名前が無い）', () => {
  const renamed = { ...site('見出しA', { name: '新しい名前' }), published_html: publish('見出しA') };
  assert.equal(unpublishedChanges(renamed, version('見出しA')), false);
});

test('版を読む：いちばん新しい 1 つだけを読む。読めない・公開していないときは、読まずに null', async () => {
  const calls: string[] = [];
  const db = (rows: unknown[] | null, error: unknown = null) => {
    const q = {
      select: (c: string) => { calls.push(`select ${c}`); return q; }, eq: (c: string, v: string) => { calls.push(`eq ${c} ${v}`); return q; },
      order: (c: string, o: { ascending: boolean }) => { calls.push(`order ${c} ${o.ascending}`); return q; },
      limit: async (n: number) => { calls.push(`limit ${n}`); return { data: rows, error }; },
    };
    return { from: (t: string) => { calls.push(`from ${t}`); return q; } };
  };
  const live = publish('見出しA');
  assert.equal(await readUnpublishedChanges(db([version('見出しA')]), { ...site('見出しB'), published_html: live }), true);
  assert.deepEqual(calls, ['from site_versions', 'select blocks_json, seo_json, settings_json, created_at', 'eq site_id s1', 'order created_at false', 'limit 1']);
  assert.equal(await readUnpublishedChanges(db([]), { ...site('見出しB'), published_html: live }), null, '版が無い');
  assert.equal(await readUnpublishedChanges(db(null, { message: 'x' }), { ...site('見出しB'), published_html: live }), null, '読めない');
  calls.length = 0;
  assert.equal(await readUnpublishedChanges(db([version('見出しA')]), site('見出しA', { published: false })), null);
  assert.deepEqual(calls, [], '公開していないサイトでは、版を読まない');
  assert.equal(await readUnpublishedChanges({ from: () => { throw new Error('x'); } }, { ...site('見出しB'), published_html: live }), null, '例外');
});
