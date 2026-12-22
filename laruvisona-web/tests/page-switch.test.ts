import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { exportToHTML } from '../lib/html-export.ts';
import { pageSwitchJs, replaceOldPageSwitch } from '../lib/page-switch.ts';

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
