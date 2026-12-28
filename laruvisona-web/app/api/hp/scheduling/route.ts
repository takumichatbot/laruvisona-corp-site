import { lateRule } from "@/lib/scheduling/mail";
import { seatsReady } from "@/lib/scheduling/seats-ready";
import { takesBookings } from "@/lib/scheduling/booking-only";
import { bookingReturnUrl, paymentService, paymentsAvailable } from "@/lib/scheduling/payments";
import { merchantStatus } from "@/lib/scheduling/merchant";
import { syncCompanyMerchant } from "@/lib/hp-account/company-merchant";
import { accountModeOrInvalid } from "@/lib/hp-account/mode";
import { notifyAppointment } from "@/lib/scheduling/notify";
import { createServiceClient } from "@/lib/supabase/server";
import { clientIp } from "@/lib/rate-limit";
import { claimPublicRate } from "@/lib/public-rate-limit";
import {
  parseSchedule,
  uuidPattern,
  tokenPattern,
  validDay,
} from "@/lib/scheduling/config";
import {
  fail,
  reply,
  hash,
  readBody,
  reserveInput,
  managementToken,
  noOwnerArg,
} from "@/lib/scheduling/server";
import { addDays } from "@/lib/scheduling/open-day";
import { nextOpenDay, openDays } from "@/lib/scheduling/open-days";
import { partyOf, readAnswers, type Answer } from "@/lib/scheduling/seats";
import { freeSlots, linkedPeople, staffFor } from "@/lib/scheduling/staff-calendar";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams,
    siteId = q.get("siteId") || "",
    day = q.get("day"),
    // from・days：続きの何日かを、まとめて（予約のページの、週の表）。day は 1 日分（前の画面を開いたままの人のために残す）
    from = q.get("from"),
    days = Number(q.get("days") || 7),
    service = q.get("serviceId");
  if (!uuidPattern.test(siteId) || (day !== null && !validDay(day)) || (from !== null && (!validDay(from) || !Number.isInteger(days) || days < 1 || days > 14)))
    return reply({ error: "日時・サイトを確認してください" }, 400);
  const db = createServiceClient();
  const limit = await claimPublicRate(db,"schedule-read",`${siteId}:${clientIp(req)}`,120,60);
  if (limit === "limited") return reply({ error: "少し待ってからお試しください" }, 429);
  if (limit === "unavailable") return reply({ error: "予約受付を確認できません" }, 503);
  const { data: site, error: se } = await db
    .from("sites")
    .select("name,published,only:settings_json->>bookingOnly")
    .eq("id", siteId)
    .maybeSingle();
  if (se) return fail(se);
  if (!takesBookings(site))
    return reply({ error: "予約ページが見つかりません" }, 404);
  const { data: calendar, error } = await db
    .from("hp_booking_calendars")
    .select("config,version")
    .eq("site_id", siteId)
    .maybeSingle();
  if (error) return fail(error);
  if (!calendar)
    return reply({ error: "オンライン予約はまだ受け付けていません" }, 404);
  let config;
  try {
    config = parseSchedule(calendar.config);
  } catch {
    return reply({ error: "予約設定を確認中です" }, 503);
  }
  if (!config.enabled)
    return reply({ error: "オンライン予約の受付を休止しています" }, 409);
  // Never publish staff working patterns, days off or resource inventory.
  const publicConfig = {
    version: calendar.version,
    paymentMode: config.paymentMode || "onsite",
    // 席の数・定員そのものは出さない（受け方だけ）
    services: config.services.map((x) => ({ ...x, kana: undefined, resourceIds: [], ...(x.seat ? { seat: { by: x.seat.by } } : {}) })),
    staff: config.staff.map(({ id, name }) => ({ id, name })),
    advanceDays: config.advanceDays,
    cancelHours: config.cancelHours,
    // 期限を過ぎた取り消しの決まり（お店が決めたときだけ）
    ...(lateRule(config) ? { cancelNote: lateRule(config) } : {}),
  };
  if ((!day && !from) || !service) return reply({ config: publicConfig, name: site!.name });
  const menu = config.services.find((x) => x.id === service);
  let ignore = null,
    party: number | null = null;
  try {
    if (menu) party = partyOf(menu, q.get("party"));
  } catch (e) {
    return reply({ error: (e as Error).message }, 400);
  }
  if (q.get("appointmentId")) {
    const id = q.get("appointmentId")!,
      token = uuidPattern.test(id) ? await managementToken(db, siteId, id, req) : null;
    if (!token)
      return reply({ error: "確認リンクを開き直してください" }, 404);
    const checked = await db.rpc("hp_schedule_change", {
      p_site: siteId,
      p_id: id,
      p_token_hash: token,
      ...noOwnerArg(),
      p_action: "lookup",
      p_start: null,
      p_staff: null,
      p_revision: null,
    });
    if (checked.error) return fail(checked.error);
    ignore = id;
  }
  if (from) {
    if (!menu) return reply({ error: "メニューを選び直してください" }, 400);
    const at = { serviceId: service, staffId: menu.seat ? "" : q.get("staffId") || "", ignore, party };
    try {
      const table = await openDays(db, siteId, config, { ...at, from, days });
      return reply({ days: table, ...(table.some((x) => x.slots.length) ? {} : { nextDay: await nextOpenDay(db, siteId, config, { ...at, from: addDays(from, days) }) }) });
    } catch (e) {
      return fail(e as { code?: string; message?: string });
    }
  }
  let slots;
  try {
    slots = await freeSlots(db, siteId, config, { serviceId: service, staffId: menu?.seat ? "" : q.get("staffId") || "", day: day!, ignore, party });
  } catch (e) {
    return fail(e as { code?: string; message?: string });
  }
  const seen = new Set<string>();
  // 空きの無い日：次に空いている日を、一緒に返す（lib/scheduling/open-days.ts）
  const nextDay = slots.length
    ? undefined
    : await nextOpenDay(db, siteId, config, { serviceId: service, staffId: menu?.seat ? "" : q.get("staffId") || "", from: day!, ignore, party });
  return reply({
    ...(nextDay !== undefined ? { nextDay } : {}),
    slots: slots
      .filter((s) => {
        if (seen.has(s.starts_at)) return false;
        seen.add(s.starts_at);
        return true;
      })
      .map((s) => ({
        startsAt: s.starts_at,
        endsAt: s.ends_at,
      })),
  });
}
/** もう入っている予約の送り直しか（同じ番号の予約があるか） */
async function again(db: ReturnType<typeof createServiceClient>, siteId: string, clientKey: string): Promise<boolean> {
  const r = await db.from("hp_appointments").select("id").eq("site_id", siteId).eq("client_key", clientKey).maybeSingle();
  if (r.error) throw r.error;
  return !!r.data;
}
export async function POST(req: Request) {
  let b;
  try {
    b = await readBody(req);
  } catch {
    return reply({ error: "入力を確認してください" }, 400);
  }
  if (typeof b.siteId !== "string" || !uuidPattern.test(b.siteId))
    return reply({ error: "サイトを確認してください" }, 400);
  const db = createServiceClient();
  const limit = await claimPublicRate(db,"schedule-write",`${b.siteId}:${clientIp(req)}`,30);
  if (limit === "limited") return reply({ error: "送信が続いています。時間をおいてお試しください" },429);
  if (limit === "unavailable") return reply({ error: "予約受付を確認できません" },503);
  if (b.action === "recover") {
    if (
      typeof b.clientKey !== "string" ||
      !uuidPattern.test(b.clientKey) ||
      typeof b.token !== "string" ||
      !tokenPattern.test(b.token)
    )
      return reply({ error: "確認情報が不足しています" }, 400);
    const r = await db
      .from("hp_appointments")
      .select(
        // 人数の列（DB の段 21）は、あるときだけ
        "id,service_id,service_name,staff_id,staff_name,resource_name,starts_at,ends_at,price,name,email,phone,status,revision,payment_status,hold_until" + ((await seatsReady(db)) ? ",party" : "") as "*",
      )
      .eq("site_id", b.siteId)
      .eq("client_key", b.clientKey)
      .eq("token_hash", hash(b.token))
      .maybeSingle();
    if (r.error) return fail(r.error);
    if (r.data?.payment_status && r.data.payment_status !== "onsite") {
      try { const a=await paymentService(db).reconcile(b.siteId,r.data.id); if(a) return reply({appointment:a}); } catch { /* Still return the durable pending state, never confirmed by a query parameter. */ }
    }
    return reply({ appointment: r.data });
  }
  if (b.action === "reserve") {
    let input;
    try {
      input = reserveInput(b);
    } catch (e) {
      return reply({ error: (e as Error).message }, 400);
    }
    const calendar = await db.from("hp_booking_calendars").select("config").eq("site_id",b.siteId).maybeSingle();
    if(calendar.error)return fail(calendar.error);
    if(calendar.data?.config?.paymentMode === "prepay") {
      // LARU アカウントの形：入金先はサイトの会社の口座（larubot が持つ）。控え（hp_schedule_book が見る）も今の状態にする
      const laru = accountModeOrInvalid() === "larubot";
      const site=await db.from("sites").select(laru ? "company_public_id" : "user_id").eq("id",b.siteId).maybeSingle<{ user_id?: string; company_public_id?: string }>();
      if(site.error)return fail(site.error);
      try {
        const ready = laru
          ? !!site.data?.company_public_id && (await syncCompanyMerchant(db, site.data.company_public_id)).ready
          : !!site.data?.user_id && (await merchantStatus(site.data.user_id)).ready;
        if (!ready) return reply({error:"事前決済を一時停止しています。お店へお問い合わせください"},409);
      } catch {return reply({error:"決済の状態を確認できませんでした"},503);}
    }
    // 担当者の予定表をつないでいるお店：決める直前に、いまの予定をもう一度見る（おまかせのときは、空いている人を選ぶ）
    let who: string | null = input.staffId, asked: { party?: number; answers?: Answer[] } = {};
    try {
      const config = calendar.data ? parseSchedule(calendar.data.config) : null, menu = config?.services.find((x) => x.id === input.serviceId);
      // 人数と、予約のときに聞くこと（決めてあるメニューだけ）
      try {
        const party = menu ? partyOf(menu, b.party) : null, answers = menu ? readAnswers(menu, b.answers, true) : [];
        asked = { ...(party ? { party } : {}), ...(answers.length ? { answers } : {}) };
      } catch (e) {
        // もう入っている予約の送り直しなら、下の関数が、その予約を返す（あいだにお店が設定を変えても、断らない）
        if (!(await again(db, b.siteId, input.clientKey))) return reply({ error: (e as Error).message }, 400);
      }
      if (menu?.seat) who = "";
      // もう入っている予約の送り直し（通信が切れたとき）は、DB の関数が、その予約を返す
      else if (config && linkedPeople(config, input.serviceId, input.staffId).length && !(await again(db, b.siteId, input.clientKey)))
        who = await staffFor(db, b.siteId, config, { ...input, party: asked.party });
    } catch (e) {
      return fail(e as { code?: string; message?: string });
    }
    if (who === null) return fail({ message: "slot_taken" });
    const result = await db.rpc("hp_schedule_book", {
      p_site: b.siteId,
      p_input: { ...input, staffId: who, ...asked },
      p_token_hash: hash(b.token as string),
      p_request_hash: hash(JSON.stringify({ ...input, ...asked })),
    });
    if (result.error) return fail(result.error);
    if (result.data.status === "pending_payment") return reply({appointment:result.data});
    const notified = await notifyAppointment(
      b.siteId,
      result.data.id,
      result.data.revision,
    );
    return reply({ appointment: result.data, notified });
  }
  if (["checkout","payment-refresh","payment-cancel"].includes(String(b.action))) {
    const token=typeof b.id==="string"&&uuidPattern.test(b.id)?await managementToken(db,b.siteId,b.id,req):null;
    if(typeof b.id!=="string"||!token)return reply({error:"予約確認リンクを開き直してください"},404);
    const found=await db.rpc("hp_schedule_change",{p_site:b.siteId,p_id:b.id,p_token_hash:token,...noOwnerArg(),p_action:"lookup",p_start:null,p_staff:null,p_revision:null});
    if(found.error)return fail(found.error);
    try {
      const payments=paymentService(db);
      if(b.action==="checkout"){
        if(!paymentsAvailable())return reply({error:"事前決済を一時停止しています"},503);
        const {data:site,error:siteError}=await db.from("sites").select("slug,custom_domain").eq("id",b.siteId).maybeSingle();
        if(siteError)return fail(siteError);
        if(!site)return reply({error:"サイトが見つかりません"},404);
        return reply(await payments.checkout(b.siteId,b.id,token,bookingReturnUrl(req.headers.get("origin"),site)));
      }
      const a=await payments.reconcile(b.siteId,b.id,b.action==="payment-cancel");
      return reply({appointment:a||found.data});
    } catch{return reply({error:"決済状態を確認できませんでした。再確認してください。状況が分かるまで二重にお支払いしないでください"},503);}
  }
  if (
    !["lookup", "cancel", "reschedule", "party"].includes(String(b.action)) ||
    typeof b.id !== "string" ||
    !uuidPattern.test(b.id)
  )
    return reply({ error: "予約を確認してください" }, 400);
  const token = await managementToken(db, b.siteId, b.id, req);
  if (!token)
    return reply({ error: "予約確認リンクを開き直してください" }, 404);
  if (
    b.action !== "lookup" &&
    (!Number.isInteger(b.revision) || Number(b.revision) < 1)
  )
    return reply({ error: "予約を読み直してください" }, 400);
  if (
    b.action === "reschedule" &&
    (typeof b.startsAt !== "string" ||
      !Number.isFinite(Date.parse(b.startsAt)) ||
      typeof b.staffId !== "string")
  )
    return reply({ error: "日時を選び直してください" }, 400);
  // 人数を変える（人数だけ・日時と一緒のどちらでも）
  const party = b.party === undefined || b.party === null ? null : Number(b.party);
  if ((party !== null && !(Number.isInteger(party) && party >= 1 && party <= 200)) || (b.action === "party" && party === null))
    return reply({ error: "人数を選び直してください" }, 400);
  let who = b.action === "reschedule" ? String(b.staffId) : null;
  if (b.action === "reschedule") {
    // 担当者の予定表をつないでいるお店：変える先の時間も、いまの予定を見てから
    try {
      const calendar = await db.from("hp_booking_calendars").select("config").eq("site_id", b.siteId).maybeSingle();
      const config = calendar.data ? parseSchedule(calendar.data.config) : null;
      if (config?.staff.some((p) => p.member)) {
        const a = await db.from("hp_appointments").select(((await seatsReady(db)) ? "service_id,party" : "service_id") as "*").eq("site_id", b.siteId).eq("id", b.id).maybeSingle();
        const was = a.data as { service_id: string; party?: number | null } | null;
        if (was) who = await staffFor(db, b.siteId, config, { serviceId: was.service_id, staffId: who ?? "", startsAt: String(b.startsAt), ignore: b.id, party: party ?? was.party });
      }
    } catch (e) {
      return fail(e as { code?: string; message?: string });
    }
    if (who === null) return fail({ message: "slot_taken" });
  }
  const result = await db.rpc("hp_schedule_change", {
    p_site: b.siteId,
    p_id: b.id,
    p_token_hash: token,
    ...noOwnerArg(),
    p_action: b.action,
    p_start: b.action === "reschedule" ? b.startsAt : null,
    p_staff: who,
    p_revision: b.revision || null,
    ...(party && b.action !== "lookup" && b.action !== "cancel" ? { p_party: party } : {}),
  });
  if (result.error) return fail(result.error);
  if (result.data.payment_status && result.data.payment_status !== "onsite") {
    try {const a=await paymentService(db).reconcile(b.siteId,result.data.id);if(a)result.data=a;} catch { /* Keep durable state for retry. */ }
  }
  const notified =
    b.action === "lookup"
      ? undefined
      : await notifyAppointment(b.siteId, result.data.id, result.data.revision);
  return reply({ appointment: result.data, notified });
}
