import { Resend } from "resend";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceClient } from "@/lib/supabase/server";
import { dateLabel, isCheckRef, jstDay, viaText } from "./config";
import { mailFrom } from "../mail-from";
import { customerBookingMail, ownerBookingMail, shopOf, type BookingAction, type ShopRow } from "./mail";
import { customerSoon } from "../hp-account/customers-sync";
import { smsNotice } from "./sms";
import { calendarSoon } from "./staff-calendar";
import { followBooking } from "../sequences";
import { notifySiteColumns, sendSiteAppPush, sendSiteWebPush, siteNotifyEmail } from "../site-notify";
/** larubot の自動の確認の電話が取った予約か。番号（ref）は、はじめの知らせの控えにだけある（日時の変更・取り消しの控えには無いので、はじめの控えを読む） */
export async function isCheckCall(
  db: Pick<SupabaseClient, "from">,
  siteId: string,
  event: { appointment_id: string; revision: number; snapshot?: { ref?: unknown } | null },
): Promise<boolean> {
  if (isCheckRef(event.snapshot?.ref)) return true;
  if (event.revision === 1) return false;
  const first = await db
    .from("hp_booking_events")
    .select("snapshot")
    .eq("site_id", siteId)
    .eq("appointment_id", event.appointment_id)
    .eq("revision", 1)
    .maybeSingle();
  return isCheckRef((first.data?.snapshot as { ref?: unknown } | null | undefined)?.ref);
}
/** Saved events retain the exact booking revision. Separate receipts avoid resending to a successful recipient. */
export async function notifyAppointment(
  siteId: string,
  id: string,
  revision: number,
): Promise<boolean> {
  const db = createServiceClient();
  const { data: event, error } = await db
    .from("hp_booking_events")
    .select("*")
    .eq("site_id", siteId)
    .eq("appointment_id", id)
    .eq("revision", revision)
    .single();
  if (error || !event) return false;
  if (event.notified) return true;
  // 自動の確認の電話：お店にもお客さまにも知らせない（メール・プッシュ・ショートメッセージ・担当者の予定表・自動のメール）。朝 4 時台に鳴らさないため
  if (await isCheckCall(db, siteId, event)) {
    const quiet = await db
      .from("hp_booking_events")
      .update({ notified: true, owner_notified: true, customer_notified: true })
      .eq("id", event.id)
      .eq("site_id", siteId)
      .select("id");
    return !quiet.error && quiet.data?.length === 1;
  }
  if (!process.env.RESEND_API_KEY) return false;
  // 自動で送るメール（lib/sequences.ts）：予約が入った → 送り始める・取り消された → 残りを止める。ここで失敗しても、予約の知らせは出す
  await followBooking(db, siteId, event.action, event.snapshot).catch((e: unknown) => console.error("[scheduling] follow mail failed:", (e as Error)?.message));
  // LARU の「お客さま」の名簿にも（入った・日時が変わった・取り消された）
  await customerSoon(db, "hp_appointments", id);
  // 担当者の予定表（Google・Outlook）にも
  await calendarSoon(db, siteId, id);
  // Resend idempotency keys expire after 24h. Never blindly retry an old, uncertain delivery.
  if (Date.now() - Date.parse(event.created_at) > 23 * 3600000) return false;
  try {
    const { data: site } = await db
      .from("sites")
      .select(`${notifySiteColumns()}, slug, custom_domain` as "*")
      .eq("id", siteId)
      .single();
    if (!site) return false;
    // 何時間前まで変えられるかを、お客さまのメールに書く（読めなければ、初めの値の 24 時間）
    const { data: calendar } = await db
      .from("hp_booking_calendars")
      .select("config")
      .eq("site_id", siteId)
      .maybeSingle();
    const shop = shopOf(site as ShopRow, calendar?.config);
    // 店の届け先（設定の届け先 → 作った人 → 会社の人）。読めないときは例外 → 下の catch で、あとの送り直しに任せる
    const owner = await siteNotifyEmail(db, site);
    const a = event.snapshot;
    const action: BookingAction =
      event.action === "cancel" || event.action === "refund" || event.action === "reschedule" || event.action === "party"
        ? event.action
        : "created";
    // お店の人が自分で入れた予約（lib/scheduling/shop-booking.ts）：お店への知らせは出さない。お客さまには、メールアドレスがあれば確認を送る
    const byShop = event.action === "entered";
    const label = {
      // AI の電話・チャットが受けた予約は、そうと分かるように
      created: viaText(a.via) ? `新しい予約（${viaText(a.via)}）` : "新しい予約",
      reschedule: "予約の日時変更",
      party: "予約の人数の変更",
      cancel: "予約のキャンセル",
      refund: "予約のキャンセルと返金",
    }[action];
    const resend = new Resend(process.env.RESEND_API_KEY);
    for (const recipient of [
      { kind: "owner", to: owner, sent: event.owner_notified },
      { kind: "customer", to: a.email, sent: event.customer_notified },
    ]) {
      if (recipient.sent || (byShop && recipient.kind === "owner")) continue;
      // お店が電話などで受けた予約には、メールアドレスの無いお客さまもいる（送るものが無いので、済みにする）
      if (!recipient.to && recipient.kind === "owner") return false;
      if (recipient.to) {
        const response = await resend.emails.send(
          recipient.kind === "customer"
            ? { from: mailFrom(site.name), to: recipient.to, ...customerBookingMail(a, action, shop) }
            : {
                from: "LARU HP <noreply@laruvisona.jp>",
                to: recipient.to,
                ...(a.email ? { replyTo: a.email } : {}),
                ...ownerBookingMail(a, action, shop),
              },
          { idempotencyKey: `hp-schedule-${event.id}-${recipient.kind}` },
        );
        if (response.error) return false;
      } else if (action === "reschedule" || action === "cancel") {
        // AI の電話が受けた、メールの無い方：日時の変更と取り消しは、ショートメッセージで（./sms.ts。送るのは larubot）
        if ((await smsNotice(db, siteId, a, action === "cancel" ? "cancelled" : "changed")) === "later") return false;
      }
      const saved = await db
        .from("hp_booking_events")
        .update({ [recipient.kind + "_notified"]: true })
        .eq("id", event.id)
        .eq("site_id", siteId)
        .select("id");
      if (saved.error || saved.data?.length !== 1) return false;
    }
    const marked = await db
      .from("hp_booking_events")
      .update({ notified: true })
      .eq("id", event.id)
      .eq("site_id", siteId)
      .select("id");
    const completed = !marked.error && marked.data?.length === 1;
    if (completed && !byShop) {
      const day = jstDay(new Date(a.starts_at));
      await sendSiteWebPush(db, site, {
        title: `${site.name} — ${label}`,
        body: `${dateLabel(a.starts_at)}・${a.service_name}${a.party ? `・${a.party} 名` : ""}`,
        url: `/laruHP/booking/schedule?siteId=${encodeURIComponent(siteId)}&date=${day}`,
        tag: `booking-${event.id}`,
      });
      // アプリ（iOS／Android）にも知らせる（2026-12-17。それまでは問い合わせだけだった）。会社の人みんなの端末へ（2026-12-22）。行き先はアプリの予約の画面（mobile/src/routes.ts）。
      // 鍵（APNs・FCM）が無い OS へは送らない。送れなくても予約の知らせは済んだ扱いのまま（メール・ブラウザの通知と同じ）
      await sendSiteAppPush(db, site, {
        title: `${site.name} — ${label}`,
        body: `${dateLabel(a.starts_at)}・${a.service_name}${a.party ? `・${a.party} 名` : ""}`,
        // 予約の 1 件を開く（date・id を知らない前の版のアプリは、予約の一覧を開く）
        url: `/laruHP/booking?siteId=${encodeURIComponent(siteId)}&date=${day}&id=${a.id}`,
      }, 'hp_booking').catch(() => undefined);
    }
    return completed;
  } catch {
    return false;
  }
}
