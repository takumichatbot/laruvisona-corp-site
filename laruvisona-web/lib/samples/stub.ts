/*
  見本のサイトでは、何も送らない。2026-12-28
  フォームなどがサーバーへ送る所（/api/…）を、送らずに「できました」と返す。送っていないことは、画面にそのまま出す（components/laruhp/SampleExtras.tsx）。
  サイトの部品が動きだす前に入れる必要があるので、React の部品ではなく、ページの頭のスクリプトにする
*/
export const SAMPLE_SENT_EVENT = 'laru-sample-sent';
export const SAMPLE_STUB_JS = `(function(){var real=window.fetch;window.fetch=function(u,o){var to;try{to=new URL(typeof u==='string'?u:u&&u.url?u.url:String(u),location.href)}catch(e){return real.apply(this,arguments)}
if(to.origin===location.origin&&to.pathname.indexOf('/api/')===0){if(o&&String(o.method||'GET').toUpperCase()!=='GET')setTimeout(function(){window.dispatchEvent(new Event('${SAMPLE_SENT_EVENT}'))},700);
return new Promise(function(ok){setTimeout(function(){ok(new Response('{"ok":true,"success":true}',{status:200,headers:{'Content-Type':'application/json'}}))},500)})}
return real.apply(this,arguments)}})();`;
