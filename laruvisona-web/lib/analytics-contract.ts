import { createHmac, timingSafeEqual } from 'node:crypto';
import { serverKey } from './server-key';
import { actPath, isAct, LINK_ACTS } from './site-numbers';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
function signingSecret(){
  const value=serverKey('analytics',[process.env.ANALYTICS_SIGNING_SECRET,process.env.SUPABASE_SERVICE_ROLE_KEY]);
  if(!value)throw new Error('analytics_unavailable');
  return value;
}
export function signAnalyticsSite(slug:string){return createHmac('sha256',signingSecret()).update(`laruhp-analytics:v1:${slug}`).digest('hex');}
export function verifyAnalyticsSite(slug:string,token:string){
  if(!/^[a-f0-9]{64}$/i.test(token))return false;
  const expected=signAnalyticsSite(slug);return timingSafeEqual(Buffer.from(expected,'hex'),Buffer.from(token,'hex'));
}
export async function readAnalyticsJson(req:Request,maxBytes=32768):Promise<unknown>{
  const declared=Number(req.headers.get('content-length')||0);if(declared>maxBytes)throw new Error('body_too_large');
  if(!req.body)return null;
  const reader=req.body.getReader();let size=0;const chunks:Uint8Array[]=[];
  try{for(;;){const {done,value}=await reader.read();if(done)break;size+=value.byteLength;if(size>maxBytes)throw new Error('body_too_large');chunks.push(value);}}
  finally{reader.releaseLock();}
  return JSON.parse(new TextDecoder().decode(Buffer.concat(chunks)));
}
/** 開かれたページの記録（深さ 0 の scroll）。形が読めないときは null（訪問の数だけを数える） */
export type PageSeen={path:string;viewport_w:number;viewport_h:number;session_id:string};
export function parsePageview(value:unknown):{slug:string;first:boolean;seen:PageSeen|null}{
  if(!value||typeof value!=='object')throw new Error('invalid_input');
  const v=value as Record<string,unknown>;const slug=typeof v.slug==='string'?v.slug.trim():'';const token=typeof v.token==='string'?v.token:'';
  if(!slug||slug.length>160||!verifyAnalyticsSite(slug,token))throw new Error('invalid_input');
  let seen:PageSeen|null=null;
  try{const [e]=parseHeatmapEvents([{...v,type:'scroll',scrollDepth:0}]);seen={path:e.path,viewport_w:e.viewport_w,viewport_h:e.viewport_h,session_id:e.session_id};}catch{}
  // first:false＝サイトの中で、別のページへ移っただけ（訪問の数には入れない）
  return {slug,first:v.first!==false,seen};
}
export type CleanHeatmapEvent={event_type:'click'|'scroll';x:number|null;y:number|null;scroll_depth:number|null;path:string;viewport_w:number;viewport_h:number;session_id:string};
export type StoredHeatmapEvent={x:number|null;y:number|null;scroll_depth:number|null;viewport_w:number;viewport_h:number;session_id:string|null};
function finiteInt(v:unknown,min:number,max:number){if(typeof v!=='number'||!Number.isFinite(v))throw new Error('invalid_event');const n=Math.round(v);if(n<min||n>max)throw new Error('invalid_event');return n;}
export function parseHeatmapEvents(value:unknown):CleanHeatmapEvent[]{
  if(!Array.isArray(value)||value.length<1||value.length>50)throw new Error('invalid_input');
  return value.map(raw=>{
    if(!raw||typeof raw!=='object')throw new Error('invalid_event');const e=raw as Record<string,unknown>;
    if((e.type!=='click'&&e.type!=='scroll'&&e.type!=='act')||typeof e.path!=='string'||!e.path.startsWith('/')||e.path.length>255||!UUID.test(String(e.sessionId||'')))throw new Error('invalid_event');
    if(!e.viewport||typeof e.viewport!=='object')throw new Error('invalid_event');const vp=e.viewport as Record<string,unknown>;
    const viewport_w=finiteInt(vp.w,200,10000),viewport_h=finiteInt(vp.h,200,200000);
    // 電話・LINE・地図が押された、つないだフォームが受け付けられた（lib/site-numbers.ts）。場所は、ふつうのクリックの記録の方にある
    if(e.type==='act'){if(!isAct(e.act))throw new Error('invalid_event');return {event_type:'click' as const,x:null,y:null,scroll_depth:null,path:actPath(e.act,e.path),viewport_w,viewport_h,session_id:String(e.sessionId).toLowerCase()};}
    if(e.type==='click')return {event_type:'click' as const,x:finiteInt(e.x,0,10000),y:finiteInt(e.y,0,200000),scroll_depth:null,path:e.path,viewport_w,viewport_h,session_id:String(e.sessionId).toLowerCase()};
    return {event_type:'scroll' as const,x:null,y:null,scroll_depth:finiteInt(e.scrollDepth,0,100),path:e.path,viewport_w,viewport_h,session_id:String(e.sessionId).toLowerCase()};
  });
}
/**
 * 公開ページに置く、計測のスクリプト。
 * ・開いたとき：訪問と、開かれたページを 1 回で送る（サイトの中でページを移っただけのときは first:false。訪問の数には入れない）
 * ・押された所・どこまで読まれたか（ヒートマップ）：ためて、30 秒ごと・離れるときに送る。深さは、画面に出す 25・50・75・100% の所だけ。
 *   1 画面に収まるページは、開いたときに全部見えているので 100%（前は 0% のままで「あまり読まれていません」と出た。2026-12-31）
 * ・電話・LINE・地図：押したらすぐ送る。1 回開いたあいだに、同じ物は 1 回だけ。つないだフォームが受け付けられたときは、その部品の側から lhpAct を呼ぶ
 */
export function analyticsTrackingScript(slug:string,token:string,path='/'){
  if(!path.startsWith('/')||path.length>255)throw new Error('invalid_analytics_path');
  const config=JSON.stringify({slug,token,path}).replace(/</g,'\\u003c').replace(/>/g,'\\u003e').replace(/&/g,'\\u0026');
  return `(function(){var C=${config},D=document;window.__LHPA={slug:C.slug,token:C.token};
var I=(crypto.randomUUID?crypto.randomUUID():([1e7]+-1e3+-4e3+-8e3+-1e11).replace(/[018]/g,function(c){return(c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>c/4).toString(16)})),Q=[],mx=0,done={};
function E(o){o.path=C.path;o.viewport={w:innerWidth,h:Math.max(D.documentElement.scrollHeight,D.body.scrollHeight,innerHeight)};o.sessionId=I;return o}
var P=location.pathname,B=location.origin+(P.indexOf('/hp/')===0?P.split('/').slice(0,3).join('/'):''),r=D.referrer,inner=!!r&&r.indexOf(B)===0&&/^([\\/?#]|$)/.test(r.slice(B.length));
fetch('/api/pageview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(E({slug:C.slug,token:C.token,first:!inner})),keepalive:true}).catch(function(){});
function flush(){if(!Q.length)return;var b=Q;Q=[];fetch('/api/heatmap?slug='+encodeURIComponent(C.slug),{method:'POST',headers:{'Content-Type':'application/json','x-laruhp-analytics':C.token},body:JSON.stringify(b),keepalive:true}).catch(function(){Q=b.concat(Q).slice(-50)})}
window.lhpAct=function(k){if(done[k])return;done[k]=1;Q.push(E({type:'act',act:k}));flush()};
var L={${Object.entries(LINK_ACTS).map(([k,re])=>`${k}:${re}`).join(',')}};
function link(e){if(e.type==='auxclick'&&e.button!==1)return;var a=e.target&&e.target.closest?e.target.closest('a[href]'):null;if(!a)return;for(var k in L)if(L[k].test(a.href)){lhpAct(k);return}}
D.addEventListener('click',link,true);D.addEventListener('auxclick',link,true);
D.addEventListener('click',function(e){Q.push(E({type:'click',x:e.clientX,y:e.clientY+scrollY}));if(Q.length>=25)flush()});
addEventListener('scroll',function(){var h=Math.max(D.documentElement.scrollHeight,D.body.scrollHeight,innerHeight),d=Math.floor(Math.min(100,Math.round((scrollY/(h-innerHeight||1))*100))/25)*25;if(d>mx){mx=d;Q.push(E({type:'scroll',scrollDepth:d}))}},{passive:true});
function short(){if(Math.max(D.documentElement.scrollHeight,D.body.scrollHeight)<=innerHeight+40&&!mx){mx=100;Q.push(E({type:'scroll',scrollDepth:100}))}}D.readyState==='complete'?short():addEventListener('load',short);
addEventListener('pagehide',flush);setInterval(flush,30000)})()`;
}
/** 公開ページに置く計測。署名の鍵が用意できないときは空（計測だけを諦めて、お客さまのページは出す） */
export function trackingFor(slug:unknown,path:string):string{
  if(typeof slug!=='string'||!slug)return '';
  try{return analyticsTrackingScript(slug,signAnalyticsSite(slug),path.length<=255?path:'/');}
  catch{console.error('[hp] アクセス計測の署名鍵が使えないため、計測を止めて表示します');return '';}
}

/** 押された所を、ページ全体の中の割合（%）にする。小数 2 桁まで：長いページ（8,000px）でも、1px くらいの細かさで、どのボタンかが分かる */
export function normalizeHeatmapClicks(events:StoredHeatmapEvent[]){
  const pct=(v:number|null,of:number)=>Math.max(0,Math.min(100,Math.round((v||0)/of*10000)/100));
  return events.filter(e=>e.x!==null&&e.y!==null&&e.viewport_w>0&&e.viewport_h>0).map(e=>({x:pct(e.x,e.viewport_w),y:pct(e.y,e.viewport_h)}));
}
export function aggregateScrollSessions(events:StoredHeatmapEvent[]){
  const sessions=new Map<string,number>();events.forEach((e,index)=>{if(e.scroll_depth===null)return;const key=e.session_id||`legacy-${index}`;sessions.set(key,Math.max(sessions.get(key)||0,e.scroll_depth));});
  const depths=[...sessions.values()];
  return {total:depths.length,histogram:[0,25,50,75,100].map(depth=>{const count=depths.filter(d=>d>=depth).length;return{depth,count,pct:depths.length?Math.round(count/depths.length*100):0};})};
}
