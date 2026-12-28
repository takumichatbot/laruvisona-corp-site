import { requireBearer } from '@/lib/scheduled-email';
import { Resend } from 'resend';
import { createServiceClient } from '@/lib/supabase/server';
import { mailFrom } from '@/lib/mail-from';
import { reminderBookingMail, shopOf, type Shop, type ShopRow } from '@/lib/scheduling/mail';
import type { BookingReminder } from '@/lib/scheduling/reminders';
import { smsNotice } from '@/lib/scheduling/sms';
import { reply } from '@/lib/scheduling/server';

export const dynamic='force-dynamic';

export async function POST(req:Request){
  const secret=process.env.ADMIN_SECRET;
  if(!requireBearer(req,secret))return reply({error:'Unauthorized'},401);
  if(!process.env.RESEND_API_KEY)return reply({error:'Mail delivery unavailable'},503);
  const db=createServiceClient();
  const claimed=await db.rpc('hp_schedule_claim_reminders',{p_limit:20});
  if(claimed.error)return reply({error:'Reminder storage unavailable'},503);
  const resend=new Resend(process.env.RESEND_API_KEY);
  let sent=0,failed=0,skipped=0;
  // お店の名前・連絡先・何時間前まで変えられるか（同じサイトは 1 回だけ読む）
  const shops=new Map<string,Shop>();
  const shopFor=async(id:string)=>{
    const have=shops.get(id);if(have)return have;
    const [site,calendar]=await Promise.all([
      db.from('sites').select('id,name,slug,custom_domain,settings_json').eq('id',id).single<ShopRow>(),
      db.from('hp_booking_calendars').select('config').eq('site_id',id).maybeSingle(),
    ]);
    if(site.error||!site.data)throw new Error('site_unavailable');
    const shop=shopOf(site.data,calendar.data?.config);shops.set(id,shop);return shop;
  };
  for(const row of (claimed.data||[]) as BookingReminder[]){
    let ok=false;let reason='delivery_failed';
    try{
      // メールアドレスの無い予約（お店が電話で受けたもの）は、送るものが無いので済みにする
      // AI の電話が受けた方には、前の日に 1 回だけ、ショートメッセージで（lib/scheduling/sms.ts）
      if(!row.customer_email){
        const phone=row.kind==='24h'?(await db.from('hp_appointments').select('phone').eq('site_id',row.site_id).eq('id',row.appointment_id).maybeSingle()).data?.phone:'';
        const told=phone?await smsNotice(db,row.site_id,{id:row.appointment_id,phone,service_name:row.service_name,staff_name:row.staff_name,starts_at:row.starts_at},'reminder'):'none';
        ok=told!=='later';if(told==='none')skipped++;if(!ok)reason='sms_unavailable';
      }
      else{
        const shop=await shopFor(row.site_id);
        const message=reminderBookingMail({id:row.appointment_id,name:row.customer_name,email:row.customer_email,service_name:row.service_name,staff_name:row.staff_name,starts_at:row.starts_at},row.kind,shop);
        const response=await resend.emails.send({
          from:mailFrom(shop.name),to:row.customer_email,...message,
        },{idempotencyKey:`hp-booking-reminder-${row.reminder_id}`});
        ok=!response.error;reason=response.error?.message||reason;
      }
    }catch(error){reason=error instanceof Error?error.message:reason;}
    const finished=await db.rpc('hp_schedule_finish_reminder',{
      p_id:row.reminder_id,p_claim_token:row.claim_token,p_success:ok,p_error:ok?null:reason,
    });
    if(finished.error||finished.data!==true)return reply({error:'Could not save reminder result',sent,failed},503);
    if(ok)sent++;else failed++;
  }
  return reply({claimed:(claimed.data||[]).length,sent:sent-skipped,skipped,failed},failed?503:200);
}
