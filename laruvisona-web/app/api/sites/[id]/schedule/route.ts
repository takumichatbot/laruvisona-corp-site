import { merchantStatus } from "@/lib/scheduling/merchant";
import { syncCompanyMerchant } from "@/lib/hp-account/company-merchant";
import { paymentService } from "@/lib/scheduling/payments";
import { notifyAppointment } from "@/lib/scheduling/notify";
import { owner, readBody, reply, fail } from "@/lib/scheduling/server";
import {
  parseSchedule,
  firstSchedule,
  uuidPattern,
  validDay,
  jstDay,
  monthRange,
} from "@/lib/scheduling/config";
import { usesFixedSlots } from "@/lib/scheduling/setup";
import { onlyBooking } from "@/lib/scheduling/booking-site";
import { ownFacts } from "@/lib/site-own-facts";
import { blockRows, createBlock, createShopBooking, isBlock, removeBlock } from "@/lib/scheduling/shop-booking";
import { busyStaff, calendarsChanged } from "@/lib/scheduling/staff-calendar";
import { answersOf, viaOf } from "@/lib/scheduling/ai-booking";
import { applyPreset, presetFor, readAnswers, usesSeats } from "@/lib/scheduling/seats";
import { seatsReady } from "@/lib/scheduling/seats-ready";
import { meetingDays, meetingsOfMonth, meetingsOn } from "@/lib/scheduling/day-meetings";
export const dynamic = "force-dynamic";
type Context = { params: Promise<{ id: string }> };
/** サイトの営業時間：検索向けの情報（SEO設定）に入っていればそれを、無ければ「営業時間」の節を読む */
function siteHours(row: { blocks_json?: unknown; settings_json?: unknown } | null): string[] {
  const info = (row?.settings_json as { businessInfo?: { openingHours?: unknown } } | null)?.businessInfo?.openingHours;
  const set = Array.isArray(info) ? info.filter((x): x is string => typeof x === "string") : [];
  if (set.length) return set;
  const blocks = row?.blocks_json;
  const pages = Array.isArray(blocks) ? [{ blocks }] : (blocks as { pages?: Array<{ blocks?: unknown }> } | null)?.pages;
  return ownFacts(Array.isArray(pages) ? pages : []).hours;
}
export async function GET(req: Request, { params }: Context) {
  const { id } = await params;
  const auth = await owner(id);
  if (auth.response) return auth.response;
  const query = new URL(req.url).searchParams;
  let day = query.get("day") || jstDay();
  // ?appointment=<予約の番号>：その予約の日を読む（知らせから 1 件を開くとき。日時が変わっていても見つかるように）
  const one = query.get("appointment");
  if (one !== null) {
    if (!uuidPattern.test(one)) return reply({ error: "予約が見つかりません" }, 404);
    const found = await auth.db.from("hp_appointments").select("starts_at").eq("site_id", id).eq("id", one).maybeSingle();
    if (found.error) return fail(found.error);
    if (!found.data) return reply({ error: "予約が見つかりません" }, 404);
    day = jstDay(new Date(found.data.starts_at));
  }
  if (!validDay(day)) return reply({ error: "日付を確認してください" }, 400);
  const from = new Date(day + "T00:00:00+09:00"),
    to = new Date(from.getTime() + 86400000);
  // LARUbot の「日程調整」で入った打ち合わせ（読めなければ空。予約の画面は待たせない。lib/scheduling/day-meetings.ts）
  const meetings = meetingsOfMonth(auth.ctx, day.slice(0, 7));
  // 人数・席の数・聞くこと（DB の段 21）。まだ無い DB では、画面にも出さない
  const seats = await seatsReady(auth.db);
  const [calendar, appointments, events] = await Promise.all([
    auth.db
      .from("hp_booking_calendars")
      .select("config,version")
      .eq("site_id", id)
      .maybeSingle(),
    auth.db
      .from("hp_appointments")
      .select(
        ("id,service_id,service_name,staff_id,staff_name,resource_id,resource_name,starts_at,ends_at,price,name,email,phone,status,revision,payment_status,hold_until,request_hash" + (seats ? ",party,answers" : "")) as "*",
      )
      .eq("site_id", id)
      .gte("starts_at", from.toISOString())
      .lt("starts_at", to.toISOString())
      .order("starts_at"),
    auth.db
      .from("hp_booking_events")
      .select("id,appointment_id,revision,action,created_at,notified")
      .eq("site_id", id)
      .order("created_at", { ascending: false })
      .limit(30),
  ]);
  for (const result of [calendar, appointments, events])
    if (result.error) return fail(result.error);
  /*
    ?month=2026-12 を付けると、その月の「日ごとの予約の数」（キャンセル・期限切れを除く。日本の日付。打ち合わせも足す）も返す。
    アプリの予約の画面が、カレンダーに数を出すのに使う（1 日ずつ読むと、月の分だけ問い合わせが要るため）。
  */
  const monthParam = new URL(req.url).searchParams.get("month");
  let month: { month: string; days: Record<string, number> } | undefined;
  if (monthParam !== null) {
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(monthParam)) return reply({ error: "月を確認してください" }, 400);
    const [first, next] = monthRange(monthParam);
    const rows = await auth.db
      .from("hp_appointments")
      .select("starts_at,status")
      .eq("site_id", id)
      .gte("starts_at", first.toISOString())
      .lt("starts_at", next.toISOString())
      .limit(5000);
    if (rows.error) return fail(rows.error);
    const days: Record<string, number> = {};
    for (const r of (rows.data || []) as Array<{ starts_at: string; status: string }>) {
      if (r.status === "canceled" || r.status === "expired") continue;
      const d = jstDay(new Date(r.starts_at));
      days[d] = (days[d] || 0) + 1;
    }
    for (const [d, n] of Object.entries(meetingDays(await (monthParam === day.slice(0, 7) ? meetings : meetingsOfMonth(auth.ctx, monthParam))))) days[d] = (days[d] || 0) + n;
    month = { month: monthParam, days };
  }
  // まだ何も決めていないとき：サイトに書いてある営業時間を、初めの値にする（同じことを 2 回入れなくてよいように）
  let first: ReturnType<typeof firstSchedule> | null = null;
  if (!calendar.data?.config) {
    const own = await auth.db.from("sites").select("industry,blocks_json,settings_json").eq("id", id).maybeSingle();
    first = firstSchedule(own.error ? [] : siteHours(own.data));
    // 飲食店は席・教室は定員の受け方から始める（画面で、ほかの受け方に替えられる）
    const kind = seats ? presetFor((own.data as { industry?: string | null } | null)?.industry) : "staff";
    if (kind !== "staff") first = { ...first, config: applyPreset(first.config, kind, first.config) };
  }
  // ?old=1：前の「固定枠カレンダー」を使っているサイトか（Web の予約管理が、前の画面への入口を出すかを決める）。読めないときは、入口を隠さない
  let old: boolean | undefined, solo = false;
  if (query.get("old") === "1") {
    const own = await auth.db.from("sites").select("slot:data->bookingConfig->slots->0,blocks_json").eq("id", id).maybeSingle();
    const row = own.data as { slot?: unknown; blocks_json?: unknown } | null;
    old = !!own.error || !!row?.slot || usesFixedSlots(row?.blocks_json);
    // 予約のほかに、何も作っていないサイト（「予約だけ使う」で始めた）
    solo = !!row && onlyBooking(row.blocks_json);
  }
  // AI の電話・チャットが受けた予約の印（DB の段 20 が無いうちは空）
  const ids = (appointments.data || []).filter((a) => !isBlock(a)).map((a) => String(a.id));
  const [via, answers, meets] = await Promise.all([viaOf(auth.db, id, ids), answersOf(auth.db, id, ids), meetings]), met = meetingsOn(meets, day);
  return reply({
    site: auth.site,
    config: calendar.data?.config || first?.config,
    ...(first?.hoursFromSite ? { hoursFromSite: true } : {}),
    version: calendar.data?.version || 0,
    day,
    // request_hash は、受け付けない時間をまとめるためだけに読む（画面には渡さない）
    appointments: (appointments.data || []).filter((a) => !isBlock(a)).map((a) => ({ ...a, request_hash: undefined, ...(via[a.id] ? { via: via[a.id] } : {}), ...(answers[a.id] && !(a.answers?.length) ? { answers: answers[a.id] } : {}) })),
    // お店の人が決めた「受け付けない時間」（lib/scheduling/shop-booking.ts）
    blocks: blockRows(appointments.data || []),
    ...(met.length ? { meetings: met } : {}),
    events: events.data,
    ...(seats ? { seats: true } : {}),
    ...(month ? { month } : {}),
    ...(old === undefined ? {} : { old, solo }),
  });
}
export async function PUT(req: Request, { params }: Context) {
  const { id } = await params;
  const auth = await owner(id, { need: "write", req });
  if (auth.response) return auth.response;
  let config, version;
  try {
    const b = await readBody(req);
    config = parseSchedule(b.config);
    version = b.version;
    if (!Number.isSafeInteger(version) || Number(version) < 0)
      throw Error("設定を読み直してください");
  } catch (e) {
    return reply({ error: (e as Error).message }, 400);
  }
  // 新しい項目（人数・席の数・聞くこと）は、DB の用意ができてから
  if (usesSeats(config) && !(await seatsReady(auth.db)))
    return reply({ error: "人数と席の数の設定は、いま準備しています。もうしばらくお待ちください" }, 409);
  if (config.paymentMode === "prepay") {
    // LARU アカウントの形：入金先は会社の口座（ショップと同じ。larubot が持つ）。控え（DB の関数が見る）も今の状態にしてから保存する
    const scope = auth.ctx.scope;
    try {
      const status = auth.laru
        ? (scope.mode === "larubot" && scope.cid ? await syncCompanyMerchant(auth.db, scope.cid, { fresh: true }) : { ready: false })
        : await merchantStatus(auth.user.id);
      if (!status.ready) return reply({error:"先に、売上の入金先（Stripe の口座）の準備を済ませてください。済むと、予約のときの支払いを選べます。"},409);
    }
    catch { return reply({error:"Stripeの接続状態を確認できませんでした"},503); }
  }
  // 担当者の予定表（Google・Outlook）のつなぎ方が変わったかを、あとで比べる
  const old = await auth.db.from("hp_booking_calendars").select("config").eq("site_id", id).maybeSingle();
  const result = await auth.db.rpc("hp_schedule_configure", {
    p_site: id,
    ...auth.ownerArg,
    p_config: config,
    p_version: version,
  });
  if (result.error) return fail(result.error);
  await calendarsChanged(auth.db, id, (old.data?.config as typeof config | undefined) ?? null, config);
  return reply({ config, version: result.data.version });
}
/** お店の人が入れる予約（action: create）と、受け付けない時間（action: block） */
export async function POST(req: Request, { params }: Context) {
  const { id } = await params;
  const auth = await owner(id, { need: "write", req });
  if (auth.response) return auth.response;
  let b;
  try {
    b = await readBody(req);
  } catch {
    return reply({ error: "入力を確認してください" }, 400);
  }
  const calendar = await auth.db.from("hp_booking_calendars").select("config").eq("site_id", id).maybeSingle();
  if (calendar.error) return fail(calendar.error);
  let config;
  try {
    config = parseSchedule(calendar.data?.config);
  } catch {
    return reply({ error: "先に、「受付の設定」で、担当者とメニューを決めてください。" }, 409);
  }
  const t = (key: string) => (typeof b[key] === "string" ? (b[key] as string) : "");
  if (b.action === "block") {
    const r = await createBlock(auth.db, id, config, { staffId: t("staffId"), startsAt: t("startsAt"), endsAt: t("endsAt"), note: t("note") });
    return "error" in r ? reply({ error: r.error, field: r.field }, r.status) : reply(r);
  }
  if (b.action !== "create") return reply({ error: "入力を確認してください" }, 400);
  const service = config.services.find((x) => x.id === t("serviceId"));
  let answers;
  try {
    // お店の人が入れるときは、聞いていないことがあってもよい
    answers = service ? readAnswers(service, b.answers, false) : [];
  } catch (e) {
    return reply({ error: (e as Error).message }, 400);
  }
  const planned = service
    ? await busyStaff(auth.db, id, config, { startsAt: t("startsAt"), minutes: typeof b.duration === "number" ? b.duration : service.duration, staffIds: t("staffId") ? [t("staffId")] : service.staffIds })
    : new Set<string>();
  const r = await createShopBooking(auth.db, id, config, {
    serviceId: t("serviceId"), staffId: t("staffId"), startsAt: t("startsAt"), name: t("name"), phone: t("phone"), email: t("email"), party: b.party, answers,
    ...(typeof b.duration === "number" ? { duration: b.duration } : {}),
  }, new Date(), planned);
  if ("error" in r) return reply({ error: r.error, field: r.field }, r.status);
  // メールアドレスを入れたときだけ、お客さまへ確認のメールを送る（お店への知らせは出さない）
  const notified = await notifyAppointment(id, r.appointment.id, r.appointment.revision);
  return reply({ ...r, notified });
}
/** 受け付けない時間を消す（?block=…） */
export async function DELETE(req: Request, { params }: Context) {
  const { id } = await params;
  const auth = await owner(id, { need: "write", req });
  if (auth.response) return auth.response;
  const block = new URL(req.url).searchParams.get("block") || "";
  if (!uuidPattern.test(block)) return reply({ error: "消すものを確認してください" }, 400);
  const r = await removeBlock(auth.db, id, block);
  return r === true ? reply({ ok: true }) : reply({ error: r.error }, r.status);
}
export async function PATCH(req: Request, { params }: Context) {
  const { id } = await params;
  const auth = await owner(id, { need: "write", req });
  if (auth.response) return auth.response;
  let b;
  try {
    b = await readBody(req);
  } catch {
    return reply({ error: "入力を確認してください" }, 400);
  }
  if (b.action === "retry-notification") {
    if (
      typeof b.id !== "string" ||
      !uuidPattern.test(b.id) ||
      !Number.isInteger(b.revision)
    )
      return reply({ error: "通知を確認してください" }, 400);
    const notified = await notifyAppointment(id, b.id, Number(b.revision));
    return reply({ notified });
  }
  if (
    typeof b.id !== "string" ||
    !uuidPattern.test(b.id) ||
    !["cancel", "reschedule", "party"].includes(String(b.action)) ||
    !Number.isInteger(b.revision)
  )
    return reply({ error: "予約を読み直してください" }, 400);
  if (
    b.action === "reschedule" &&
    (typeof b.startsAt !== "string" ||
      !Number.isFinite(Date.parse(b.startsAt)) ||
      typeof b.staffId !== "string")
  )
    return reply({ error: "日時を確認してください" }, 400);
  // 人数を変える（人数だけ・日時と一緒のどちらでも）
  const party = b.party === undefined || b.party === null || b.action === "cancel" ? null : Number(b.party);
  if ((party !== null && !(Number.isInteger(party) && party >= 1 && party <= 200)) || (b.action === "party" && party === null))
    return reply({ error: "人数を確認してください" }, 400);
  const result = await auth.db.rpc("hp_schedule_change", {
    p_site: id,
    p_id: b.id,
    p_token_hash: null,
    ...auth.ownerArg,
    p_action: b.action,
    p_start: b.action === "reschedule" ? b.startsAt : null,
    p_staff: b.staffId || null,
    p_revision: b.revision,
    ...(party ? { p_party: party } : {}),
  });
  if (result.error) return fail(result.error);
  if (result.data.payment_status === "refund_pending") {
    try { const a = await paymentService(auth.db).reconcile(id, result.data.id); if(a) result.data=a; } catch { /* Durable refund_pending is retried by reconciliation. */ }
  }
  const notified = await notifyAppointment(
    id,
    result.data.id,
    result.data.revision,
  );
  return reply({ appointment: result.data, notified });
}
