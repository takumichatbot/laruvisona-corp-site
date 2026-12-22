import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { exportToHTML } from '../lib/html-export.ts';
import { mapPageSeo, pageSeoTexts, pageSwitchJs, replaceOldPageSwitch } from '../lib/page-switch.ts';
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
  assert.match(js, /function lhpPage\(e,id\)\{[\s\S]*?if\(window\.location\.hash\.slice\(1\)!==id\)window\.history\.pushState/);
  for (const ev of ['DOMContentLoaded', 'popstate', 'hashchange']) assert.ok(js.includes(`window.addEventListener('${ev}',lhpHash);`), ev);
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
  assert.equal(replaceOldPageSwitch(html(1)), html(1));
  assert.doesNotMatch(html(1), /lhpPage/);
  assert.match(fs.readFileSync(new URL('../app/hp/[slug]/page.tsx', import.meta.url), 'utf8'), /const withoutDeadChat = replaceOldPageSwitch\(/);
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
