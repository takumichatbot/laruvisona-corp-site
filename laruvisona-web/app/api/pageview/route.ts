import { NextResponse } from 'next/server';
import { createServiceClient } from '@/lib/supabase/server';
import { parsePageview, readAnalyticsJson } from '@/lib/analytics-contract';
import { clientIp } from '@/lib/rate-limit';
import { claimPublicRate } from '@/lib/public-rate-limit';

export async function POST(req:Request){
  let input:ReturnType<typeof parsePageview>;
  try{input=parsePageview(await readAnalyticsJson(req,2048));}catch{return NextResponse.json({error:'Invalid request'},{status:400});}
  const db=createServiceClient();
  const rate=await claimPublicRate(db,'pageview',`${input.slug}:${clientIp(req)}`,120);
  if(rate==='limited')return NextResponse.json({error:'Too many requests'},{status:429});
  if(rate==='unavailable')return NextResponse.json({error:'Analytics unavailable'},{status:503});
  const site=await db.from('sites').select('id').eq('slug',input.slug).eq('published',true).maybeSingle();
  if(site.error)return NextResponse.json({error:'Analytics unavailable'},{status:503});
  if(!site.data)return NextResponse.json({ok:true});
  // 訪問：サイトの中でページを移っただけのときは数えない（ページが 5 枚あるサイトで、1 人が 5 回にならないように。2026-12-28）。
  // 日ごとの数は、日本の日付で数える（DB の関数は current_date を使う。前は世界標準時の日付で、朝 9 時までの訪問が前の日に入っていた。2026-12-27）
  if(input.first){
    const result=await db.rpc('increment_view_count',{site_slug:input.slug}).setHeader('Prefer','timezone=Asia/Tokyo');
    if(result.error)return NextResponse.json({error:'Analytics unavailable'},{status:503});
  }
  // 開かれたページ（ヒートマップの「読まれた所」・見られたページ・記事の読まれた数）。前は、読んだ人の画面が閉じるときに送っていて、スマホでは届かないことがあった
  if(input.seen){
    const saved=await db.from('heatmap_events').insert({site_id:site.data.id,event_type:'scroll',scroll_depth:0,x:null,y:null,...input.seen,created_at:new Date().toISOString()});
    if(saved.error)console.error('[pageview] opened page was not recorded:',saved.error.code);
  }
  return NextResponse.json({ok:true});
}
