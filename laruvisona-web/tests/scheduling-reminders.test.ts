import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { reminderBookingMail, shopOf } from '../lib/scheduling/mail.ts';

const row={id:'a1a1a1a1-1111-4111-8111-111111111111',name:'齋藤',email:'s@example.com',service_name:'初回相談',staff_name:'青木',starts_at:'2026-09-15T01:00:00Z',ends_at:'2026-09-15T02:00:00Z'};
const shop=shopOf({id:'s',name:'相談室 まどか',slug:'madoka',custom_domain:null,settings_json:{businessInfo:{phone:'03-1234-5678',city:'東京都渋谷区',address:'神南1-2-3'}}},{cancelHours:24});

test('予約の前日・2 時間前のお知らせ：店舗・日時・担当・予約番号と、予約を確かめるリンク・お店の連絡先を伝える',()=>{
  process.env.BOOKING_LINK_SECRET='x'.repeat(40);
  const m=reminderBookingMail(row,'24h',shop,new Date('2026-09-14T00:50:00Z'));
  assert.equal(m.subject,'【明日のご予約】相談室 まどか');
  for(const re of [/齋藤 様/,/初回相談/,/青木/,/9月15日/,/10:00〜11:00/,/03-1234-5678/,/東京都渋谷区神南1-2-3/,/\/hp\/madoka\/reserve#booking=a1a1a1a1-1111-4111-8111-111111111111&key=[a-f0-9]{64}/])assert.match(m.text,re);
  assert.doesNotMatch(m.text,/<[^>]+>/);
  assert.match(m.text,/開始の24時間前まで/,'まだ変えられる時間なら、変え方を書く');
  assert.doesNotMatch(reminderBookingMail(row,'2h',shop,new Date('2026-09-14T23:00:00Z')).text,/時間前まで、上のページからできます/,'もう変えられない時間には、お店への連絡を書く');
  assert.equal(reminderBookingMail(row,'24h',shop,new Date('2026-09-14T15:30:00Z')).subject,'【本日のご予約】相談室 まどか','日付が変わってから届くときは「明日」と書かない');
  assert.equal(reminderBookingMail(row,'2h',{...shop,name:'店 Bcc: x'}).subject,'【まもなくのご予約】店 Bcc: x');
  assert.equal(shopOf({id:'s',name:'店\r\nBcc: x',slug:'a',custom_domain:null}).name,'店 Bcc: x','改行で、宛先を足せない');
});

test('配信APIは認証・事前設定・排他取得・冪等送信・結果確定を持つ',()=>{
  const route=fs.readFileSync(new URL('../app/api/cron/booking-reminders/route.ts',import.meta.url),'utf8');
  assert.match(route,/process\.env\.ADMIN_SECRET/);assert.match(route,/process\.env\.RESEND_API_KEY/);
  assert.match(route,/rpc\('hp_schedule_claim_reminders'/);assert.match(route,/idempotencyKey:`hp-booking-reminder-\$\{row\.reminder_id\}`/);
  // メールアドレスの無い予約：送るものが無ければ済み。AI の電話が受けた方には、前の日に 1 回だけ（tests/booking-sms.test.ts）。頼めないときだけ、送り直す
  assert.match(route,/ok=told!=='later';if\(told==='none'\)skipped\+\+;/,'メールアドレスの無い予約で、送り直しを続けない');
  assert.match(route,/rpc\('hp_schedule_finish_reminder'/);assert.match(route,/finished\.data!==true/);
  const server=fs.readFileSync(new URL('../server.js',import.meta.url),'utf8');
  assert.match(server,/api\/cron\/booking-reminders/);assert.match(server,/15\*60000/);
});

test('SQLは予約版ごとの一意性・期限順の排他取得・失効・有限再試行を持つ',()=>{
  const sql=fs.readFileSync(new URL('../supabase/hp_scheduling_reminders.sql',import.meta.url),'utf8');
  assert.match(sql,/unique \(appointment_id,appointment_revision,kind\)/i);
  assert.equal((sql.match(/on conflict do nothing/g)||[]).length,2);
  assert.doesNotMatch(sql,/on conflict \(appointment_id/i);
  assert.match(sql,/for update of r skip locked/i);assert.match(sql,/attempts<5/i);
  assert.match(sql,/a\.revision<>r\.appointment_revision/);assert.match(sql,/status='obsolete'/);
  assert.match(sql,/last_error='stale_claim'/);
  assert.match(sql,/claim_token=p_claim_token/);assert.match(sql,/revoke all on public\.hp_booking_reminders from public,anon,authenticated/i);
});
