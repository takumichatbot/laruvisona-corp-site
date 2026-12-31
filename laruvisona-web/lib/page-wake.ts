/**
 * 公開したページの中の動き（フォーム・予約・メニュー・スライドなど）を、React が動き出せない端末でも動かす（2026-12-31）。
 *
 * ページの中の <script> は、いったん眠らせて（type="text/lhp-inert"）、React が動き出してから起こしている（components/PublishedSite.tsx）。
 * そのため、React のコードを 1 つでも読めない端末（iOS 16.3 までの iPhone・iPad、古い Mac の Safari）や、
 * 読み込めなかったとき（電波・広告よけ）は、見た目は出るのに、フォームを送っても何も届かなかった。
 *
 * ・React のファイル（/_next/static/）を読めなかった・読み込めなかった知らせが来たら、すぐに起こす
 * ・知らせが来なくても、読み込みが済んで 2.5 秒たって、まだ眠ったままなら起こす
 * ・React があとから動いても、眠っているものはもう無いので、2 回は動かない
 * 古い端末でも読めるように、昔からある書き方だけで書く（var と function だけ。正規表現の新しい書き方・?. なども使わない）。
 */
export const WAKE_JS = `(function(){var d=document,done=0;
function wake(){if(done)return;done=1;var l=d.querySelectorAll('.laru-published script[type="text/lhp-inert"]');for(var i=0;i<l.length;i++){try{var o=l[i],s=d.createElement('script'),a=o.attributes,t=o.getAttribute('data-lhp-orig-type');for(var j=0;j<a.length;j++){if(a[j].name!=='type'&&a[j].name!=='data-lhp-orig-type')s.setAttribute(a[j].name,a[j].value)}if(t)s.setAttribute('type',t);if(!o.getAttribute('src'))s.text=o.textContent||'';o.parentNode.replaceChild(s,o)}catch(e){}}}
function ready(){setTimeout(wake,300)}
window.addEventListener('error',function(e){var t=e.target,u=String(e.filename||(t&&t.src)||'');if(u.indexOf('/_next/static/')<0)return;if(d.readyState==='loading')d.addEventListener('DOMContentLoaded',ready);else ready()},true);
function later(){setTimeout(wake,2500)}
if(d.readyState==='complete')later();else window.addEventListener('load',later)})();`;
