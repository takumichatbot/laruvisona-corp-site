import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { withoutNotes } from '../lib/html-notes';
import { exportToHTML } from '../lib/html-export.ts';
import { mapPageSeo, pagePaths, pageSeoTexts, pageSwitchJs, publicPages, replaceOldPageSwitch, servePage } from '../lib/page-switch.ts';
import { applyTranslationToHtml } from '../lib/translate-apply.ts';
import { collectTexts } from '../lib/translate-site.ts';

// ページがいくつもあるサイトの切り替え（lib/page-switch.ts）。2026-12-22
// 動きそのものは、手元のブラウザで確かめた（# つきのボタン・戻るボタン・メニュー・# つきの URL）

const page = (id: string, name: string) => ({ id, name, path: `/${id}`, blocks: [{ id: `h-${id}`, type: 'hero', data: { heading: name, ctaText: '相談する', ctaLink: '#contact' } }] });
const html = (n: number) => exportToHTML([page('page-main', 'トップ'), page('page-about', '会社案内')].slice(0, n) as never, {} as never, {} as never, '見本の店');
/** 2026-12-22 までの公開 HTML に入っている形（最初の版から同じ） */
const OLD = `function lhpPage(e,id){
  if(e)e.preventDefault();
  document.querySelectorAll('.lhp-page').forEach(function(el){el.hidden=true;});
  var pg=document.getElementById(id);if(pg)pg.hidden=false;
  document.querySelectorAll('.lhp-nav-link').forEach(function(a){a.classList.remove('lhp-nav-active');});
  var lnk=document.querySelector('[data-page="'+id+'"]');if(lnk)lnk.classList.add('lhp-nav-active');
  document.getElementById('lhp-nav-menu').classList.remove('lhp-nav-open');
  window.scrollTo(0,0);
  window.history.pushState({},'','#'+id);
  var s=LHP_SEO[id];
  if(s){
    document.title=s.title;
    var m=document.querySelector('meta[name="description"]');
    if(m)m.setAttribute('content',s.desc);
  }
}
window.addEventListener('DOMContentLoaded',function(){
  var hash=window.location.hash.slice(1);
  var startId=hash||'page-main';
  lhpPage(null,startId);
});
window.addEventListener('popstate',function(){
  var hash=window.location.hash.slice(1)||'page-main';
  lhpPage(null,hash);
});`;

test('ページの切り替え：開いたとき・戻るときは履歴を足さない（戻るボタンで、前のサイトへ帰れる）', () => {
  const js = pageSwitchJs('page-main');
  assert.equal(js.match(/pushState/g)?.length, 1);
  assert.match(js, /function lhpPage\(e,to\)\{[\s\S]*?if\(lhpId\(\)!==id\)window\.history\.pushState/);
  for (const ev of ['DOMContentLoaded', 'popstate', 'hashchange']) assert.ok(js.includes(`window.addEventListener('${ev}',lhpHash);`), ev);
  assert.match(js, /else lhpHash\(\);/, '公開のページでは、読み終わったあとに動く（components/PublishedSite.tsx）');
  assert.ok(js.includes(`closest('.lhp-page')`), '# の後ろがページの中の場所なら、そのページを開く');
  assert.ok(!pageSwitchJs('</script><script>x').includes('</script>'));
});

test('公開済みの HTML に残っている以前の形は、配信のときに差し替える。ページが 1 つのサイト・いまの形は、そのまま', () => {
  const now = html(2);
  assert.ok(now.includes(pageSwitchJs('page-main')));
  assert.equal(replaceOldPageSwitch(now), now);
  const before = now.replace(pageSwitchJs('page-main'), () => OLD);
  assert.notEqual(before, now);
  assert.equal(replaceOldPageSwitch(before), now);
  assert.equal(replaceOldPageSwitch(withoutNotes(before)), now, '配信のときは、作る人のための注を外したあとに差し替える（lib/html-notes.ts）');
  assert.equal(replaceOldPageSwitch(html(1)), html(1));
  assert.doesNotMatch(html(1), /lhpPage/);
  assert.match(fs.readFileSync(new URL('../app/hp/[slug]/page.tsx', import.meta.url), 'utf8'), /const withoutDeadChat = withoutNumberCount\(replaceOldPageSwitch\(/);
});

test('ページごとの題と説明：「&」がそのまま出る・訳したページでは、これも訳に替わる', () => {
  const pages = [{ ...page('page-main', 'トップ'), seo: { title: 'A&B 工務店', description: '家の<こと>' } }, { ...page('page-about', '会社案内'), seo: { title: '会社案内｜A&B 工務店', description: '会社の説明' } }];
  const out = exportToHTML(pages as never, {} as never, {} as never, 'A&B 工務店');
  assert.deepEqual(pageSeoTexts(out), ['A&B 工務店', '家の<こと>', '会社案内｜A&B 工務店', '会社の説明']);
  assert.ok(!/var LHP_SEO=[^\n]*[<>&]/.test(out), 'スクリプトの中に、生の < > & を置かない');
  // 以前の形（&amp; と書いてあった）は、配信のときに直す
  const before = out.replace(/var LHP_SEO=[^\n]*\n/, () => `var LHP_SEO=${JSON.stringify({ 'page-main': { title: 'A&amp;B', desc: '&lt;x&gt;' } }).replace(/&/g, '\\u0026')};\n`).replace(pageSwitchJs('page-main'), () => OLD);
  assert.deepEqual(pageSeoTexts(replaceOldPageSwitch(before)), ['A&B', '<x>']);
  // 翻訳：もとの文に集める・公開のページで訳に替える
  assert.ok(collectTexts({ published_html: out }).includes('会社の説明'));
  const en = applyTranslationToHtml(out, { '会社案内｜A&B 工務店': 'About | A&B', 会社の説明: 'About us' });
  assert.deepEqual(pageSeoTexts(en), ['A&B 工務店', '家の<こと>', 'About | A&B', 'About us']);
  assert.equal(mapPageSeo('<p>x</p>', () => 'y'), '<p>x</p>');
});

test('ページの URL：最初は /・使えない名前と重なりは /page-2 の形・ほかの画面が使っている名前は使わない', () => {
  assert.deepEqual(pagePaths([{ path: '/x' }, { path: '/Menu/' }, { path: '/menu' }, { path: 'メニュー' }, { path: '/shop' }, { path: '/page-5' }]), ['/', '/menu', '/page-3', '/page-4', '/page-6', '/page-5']);
  assert.deepEqual(pagePaths([]), []);
  // 公開のサイトの下にある道は、全部よけてある
  const dirs = fs.readdirSync(new URL('../app/hp/[slug]/', import.meta.url), { withFileTypes: true }).filter((d) => d.isDirectory() && !d.name.startsWith('[') && !d.name.includes('.')).map((d) => `/${d.name}`);
  for (const d of dirs) assert.deepEqual(pagePaths([{}, { path: d }])[1], '/page-2', d);
});

test('配信：開かれたページだけを残し、ほかのページ（の中の場所）へは本物の URL でつなぐ', () => {
  const contact = { id: 'c', type: 'contact', data: { heading: 'お問い合わせ', fields: ['name'], buttonText: '送信' } };
  const top = { ...page('page-main', 'トップ'), blocks: [{ id: 'h1', type: 'hero', data: { heading: 'トップの見出し', ctaText: '会社案内へ', ctaLink: '#page-about' } }, contact], seo: { title: '見本の店', description: 'トップの説明' } };
  const about = { ...page('page-about', '会社 & 案内'), path: '/about', seo: { title: '会社案内｜見本の店', description: '会社の説明' } };
  const whole = exportToHTML([top, about] as never, {} as never, {} as never, '見本の店');
  assert.deepEqual(publicPages(whole).map((x) => [x.id, x.path, x.title]), [['page-main', '/', '見本の店'], ['page-about', '/about', '会社案内｜見本の店']]);
  const base = 'https://laruvisona.jp/hp/mihon';
  const one = servePage(whole, { page: '', base }) as { html: string; id: string };
  assert.equal(one.id, 'page-main');
  assert.ok(one.html.includes('トップの見出し') && !one.html.includes('id="h-page-about"') && !/<h1[^>]*>会社/.test(one.html));
  assert.ok(one.html.includes(`<a href="${base}/about" class="lhp-btn-primary">`), 'ボタン → 会社案内のページ');
  assert.ok(one.html.includes(`<a class="lhp-nav-link lhp-nav-active" data-page="page-main" aria-current="page" href="${base}">`));
  assert.ok(one.html.includes(`<a class="lhp-nav-link" data-page="page-about" href="${base}/about">会社 &amp; 案内</a>`));
  assert.doesNotMatch(one.html, /LHP_SEO|lhpPage/);
  const two = servePage(whole, { page: 'About', base, lang: 'en' }) as { html: string; path: string };
  assert.equal(two.path, '/about');
  assert.ok(!two.html.includes('トップの見出し') && !/class="lhp-page" hidden/.test(two.html));
  assert.ok(two.html.includes(`<a href="${base}?lang=en#contact" class="lhp-btn-primary">`), '2 ページ目のボタン → 1 ページ目のお問い合わせ');
  assert.equal(servePage(whole, { page: 'nai', base }), 'none');
  // ページが 1 つ・以前の形で公開した HTML
  assert.equal(servePage(html(1), { page: '', base }), null);
  assert.equal(servePage(whole.replace(/,"path":"[^"]*"/g, ''), { page: 'about', base }), null);
  // 開いたページにも同じ名前の場所があれば、そのページの中で動く
  const both = exportToHTML([top, { ...about, blocks: [...about.blocks, contact] }] as never, {} as never, {} as never, '見本の店');
  assert.ok((servePage(both, { page: 'about', base }) as { html: string }).html.includes('<a href="#contact" class="lhp-btn-primary">'));
});

test('言葉の切り替え：訳してある言葉があるサイトの、メニューの右に。見ているページのまま替わる（2026-12-28）', () => {
  const at = (page: string, lang: string | null, langs?: string[]) => { const r = servePage(html(2), { page, base: 'https://example.com', lang, langs }); assert.ok(r && r !== 'none'); return r.html; };
  const item = (h: string) => /<li class="(lhp-nav-langs[^"]*)"[^>]*>([\s\S]*?)<\/li>/.exec(h);
  assert.equal(item(at('page-about', null)), null, '訳した言葉が無ければ、出さない'); assert.equal(item(at('page-about', null, [])), null);
  const ja = item(at('page-about', null, ['en', 'ko']))!;
  assert.equal(ja[2], '<span lang="ja" aria-current="true">日本語</span><a href="https://example.com/page-about?lang=en" hreflang="en" lang="en">EN</a><a href="https://example.com/page-about?lang=ko" hreflang="ko" lang="ko">한국어</a>');
  const en = item(at('', 'en', ['en', 'ko']))!;
  assert.match(en[2], /<a href="https:\/\/example\.com" hreflang="ja" lang="ja">日本語<\/a><span lang="en" aria-current="true">EN<\/span>/, '最初のページは、サイトの住所そのもの');
  assert.ok(!at('', null, ['fr', '"><script>']).includes('lhp-nav-langs'), '知らない言葉は、出さない');
  // 名前の長いページがいくつもあって、横に置く余りが無いときは、スマホのメニューの中にだけ
  const many = exportToHTML(Array.from({ length: 9 }, (_, i) => page(`p-${i}`, `とても長い名前のページ ${i}`)) as never, {} as never, {} as never, '見本の店');
  const wide = servePage(many, { page: '', base: 'https://example.com', langs: ['en'] }); assert.ok(wide && wide !== 'none');
  assert.equal(item(wide.html)![1], 'lhp-nav-langs lhp-nav-langs-sp'); assert.equal(ja[1], 'lhp-nav-langs');
});
