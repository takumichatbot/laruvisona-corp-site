/*
  見本のサイトでは、何も送らない。2026-12-28
  フォームなどがサーバーへ送る所（/api/…）を、送らずに「できました」と返す。送っていないことは、画面にそのまま出す（components/laruhp/SampleExtras.tsx）。
  サイトの部品が動きだす前に入れる必要があるので、React の部品ではなく、ページの頭のスクリプトにする
*/
export const SAMPLE_SENT_EVENT = 'laru-sample-sent';
/** 見本の広告のリンクの行き先（どこへも開かない）と、押したときの知らせ */
export const SAMPLE_AD_HREF = '#laru-sample-ad', SAMPLE_AD_EVENT = 'laru-sample-ad';
/** 見本の中だけで答える口（予約の画面。components/laruhp/SampleReserve.tsx が入れる）。答えないときは null */
export const SAMPLE_API_HOOK = '__laruSampleApi';
export const SAMPLE_STUB_JS = `(function(){var real=window.fetch;window.fetch=function(u,o){var to;try{to=new URL(typeof u==='string'?u:u&&u.url?u.url:String(u),location.href)}catch(e){return real.apply(this,arguments)}
if(to.origin===location.origin&&to.pathname.indexOf('/api/')===0){var own=window.${SAMPLE_API_HOOK}?window.${SAMPLE_API_HOOK}(to,o):null;if(own)return own;
if(o&&String(o.method||'GET').toUpperCase()!=='GET')setTimeout(function(){window.dispatchEvent(new Event('${SAMPLE_SENT_EVENT}'))},700);
return new Promise(function(ok){setTimeout(function(){ok(new Response('{"ok":true,"success":true}',{status:200,headers:{'Content-Type':'application/json'}}))},500)})}
return real.apply(this,arguments)};
document.addEventListener('click',function(e){var a=e.target&&e.target.closest?e.target.closest('a[href="${SAMPLE_AD_HREF}"]'):null;if(!a)return;e.preventDefault();window.dispatchEvent(new Event('${SAMPLE_AD_EVENT}'))},true)})();`;
