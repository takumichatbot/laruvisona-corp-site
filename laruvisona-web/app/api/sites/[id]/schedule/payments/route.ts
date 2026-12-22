import { owner,reply } from '@/lib/scheduling/server';
import { merchantOnboarding,merchantStatus } from '@/lib/scheduling/merchant';
import { paymentsAvailable } from '@/lib/scheduling/payments';
import { claimPublicRate } from '@/lib/public-rate-limit';
import { syncCompanyMerchant } from '@/lib/hp-account/company-merchant';
import { openPaymentsConnect } from '@/lib/hp-account/payments-connect';
import { paymentsBackCookie } from '@/lib/hp-account/payments-back';
export const dynamic='force-dynamic';
type Context={params:Promise<{id:string}>};
export async function GET(req:Request,{params}:Context){
 const a=await owner((await params).id);if(a.response)return a.response;
 // LARU アカウントの形：予約時の支払い（事前決済）の入金先は、会社の口座（ショップと同じ。larubot が持つ）。2026-12-17
 // company：会社の口座である印。can_connect：つなぐ・続けるのは会社の管理者だけ。?fresh=1 は控えを使わずに larubot へ聞く
 if(a.laru){
  const scope=a.ctx.scope;
  if(scope.mode!=='larubot'||!scope.cid)return reply({ready:false,connected:false,available:false,company:true});
  try{
   const m=await syncCompanyMerchant(a.db,scope.cid,{fresh:new URL(req.url).searchParams.get('fresh')==='1'});
   return reply({...m,company:true,can_connect:scope.perm==='admin'});
  }catch{return reply({error:'入金先の状態を確認できませんでした'},503);}
 }
 try{return reply(await merchantStatus(a.user.id));}catch{return reply({error:'入金先の状態を確認できませんでした'},503);}
}
export async function POST(req:Request,{params}:Context){
 const a=await owner((await params).id,{need:'admin',req});if(a.response)return a.response;
 if(!paymentsAvailable())return reply({error:'Stripeとの接続を準備中です。来店時払いは引き続き利用できます'},503);
 // LARU アカウントの形：会社の口座をつなぐ（larubot の登録の画面）。戻ったら予約の画面へ戻す（戻り口は 1 つなので、印を残す）
 if(a.laru){
  const res=await openPaymentsConnect(req,a.ctx);
  if(res.ok)res.headers.append('set-cookie',paymentsBackCookie('booking'));
  return res;
 }
 const rate=await claimPublicRate(a.db,'booking-connect',a.user.id,5,60);
 if(rate==='limited')return reply({error:'少し待ってからお試しください'},429);
 if(rate==='unavailable')return reply({error:'接続受付を確認できません'},503);
 try{return reply(await merchantOnboarding({id:a.user.id},a.site.id,a.db));}
 catch{return reply({error:'接続の準備に失敗しました'},503);}
}
