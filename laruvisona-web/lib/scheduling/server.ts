import { createHash } from "node:crypto";
import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { hpContext } from "@/lib/hp-account/context";
import { accountModeOrInvalid } from "@/lib/hp-account/mode";
import {
  companyChangedRefusal,
  companyRefusal,
  ownerArg,
  siteAdminRefusal,
  siteOwner,
  siteWriteRefusal,
} from "@/lib/hp-account/scope";
import { uuidPattern, tokenPattern } from "./config";
import { isBookingMailKey } from "./mail-key";
export const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const privateHeaders = {
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
};
export function reply(body: unknown, status = 200) {
  return NextResponse.json(body, { status, headers: privateHeaders });
}
export function fail(error: { code?: string; message?: string } | null) {
  const message = error?.message || "";
  const names: Record<string, [number, string]> = {
    payment_pending: [409, "お支払い待ちです。決済または支払い待ちの取り消しへ進んでください"],
    refund_in_progress: [409, "返金状態を確認しています。完了するまで予約枠を保持します"],
    payment_unavailable: [409, "事前決済を利用できません。お店へお問い合わせください"],
    payment_amount_invalid: [400, "事前決済の金額を確認してください"],
    payment_expired: [409, "決済を開始できる時間を過ぎました。支払い待ちを取り消して予約し直してください"],
    quote_changed: [
      409,
      "メニューや料金の設定が変わりました。ページを読み直して内容をご確認ください",
    ],
    not_found: [404, "予約情報が見つかりません"],
    slot_taken: [409, "この時間は埋まりました。別の時間をお選びください"],
    party_invalid: [400, "人数を選び直してください"],
    party_full: [409, "この時間は、その人数で入れる席がありません。人数か日時を変えてください"],
    party_paid: [409, "お支払いが済んだご予約の人数は、変えられません。お店へお問い合わせください"],
    config_conflict: [
      409,
      "別の画面で設定が変わりました。読み直してから保存してください",
    ],
    booking_conflict: [
      409,
      "予約が更新されています。最新の内容を読み直してください",
    ],
    request_conflict: [
      409,
      "送信内容が変更されています。予約状況を確認してください",
    ],
    change_closed: [
      409,
      "オンライン変更の受付期限を過ぎています。お店へお問い合わせください",
    ],
    already_canceled: [409, "この予約はキャンセル済みです"],
    assigned_in_use: [
      409,
      "今後の予約があるメニュー・担当者・設備は削除できません",
    ],
    legacy_active: [
      409,
      "固定枠に今後の予約が残っています。対応を終えてから切り替えてください",
    ],
  };
  const mapped = names[message];
  if (mapped) return reply({ error: mapped[1] }, mapped[0]);
  if (["42P01", "42883", "PGRST202", "PGRST205"].includes(error?.code || ""))
    return reply(
      {
        error: "予約機能を準備中です。お店へ直接お問い合わせください",
        migrationPending: true,
      },
      503,
    );
  if (error?.code === "23P01")
    return reply(
      { error: "この時間は埋まりました。別の時間をお選びください" },
      409,
    );
  console.error("[scheduling] database error", error?.code || "unknown");
  return reply(
    { error: "予約情報を確認できませんでした。時間をおいてお試しください" },
    503,
  );
}
/**
 * 予約の管理（お店の人）の「だれが・どのサイトを」。
 *
 * 今の形（Supabase）では、サイトを作った人。LARU アカウントの形では、いま開いている会社の人（サイトは会社のもの）。
 * どちらも hpContext() で確かめる（アプリは Authorization: Bearer、Web はログインのセッション）。
 *   need なし   … 読む（会社の人ならだれでも。閲覧のみの人も）
 *   need "write" … 予約の設定の保存・予約の変更とキャンセル（admin と member）
 *   need "admin" … お金の受け取り口をつなぐ（admin だけ）
 * 書き込みのときは、画面を描いたときの会社が今の会社と違えば断る（req を渡す）。
 * ownerArg：DB の関数の「持ち主」の引数（今の形は p_owner＝人、LARU アカウントの形は p_company＝会社）。
 */
export async function owner(
  siteId: string,
  o: { need?: "write" | "admin"; req?: Request } = {},
) {
  if (!uuidPattern.test(siteId))
    return { response: reply({ error: "サイトが見つかりません" }, 404) };
  const c = await hpContext();
  if (!c.ok)
    return {
      response:
        c.response.status === 401
          ? reply({ error: "ログインしてください" }, 401)
          : c.response,
    };
  const { ctx } = c;
  const refused =
    (o.need === "admin"
      ? siteAdminRefusal(ctx.scope)
      : o.need === "write"
        ? siteWriteRefusal(ctx.scope)
        : companyRefusal(ctx.scope)) ??
    (o.need && o.req ? companyChangedRefusal(o.req, ctx.scope) : null);
  if (refused) return { response: refused };
  const own = siteOwner(ctx.scope);
  const { data: site, error } = await ctx.db
    .from("sites")
    .select("id,name,slug,custom_domain,published,only:settings_json->>bookingOnly")
    .eq("id", siteId)
    .eq(own.column, own.value)
    .maybeSingle();
  if (error) return { response: fail(error) };
  if (!site)
    return { response: reply({ error: "サイトが見つかりません" }, 404) };
  return {
    db: createServiceClient(),
    user: ctx.user,
    // bookingOnly：ホームページは公開せずに、予約のページだけを出している（./booking-page.ts）
    site: ownSite(site as OwnSite & { only?: string | null }),
    ctx,
    ownerArg: ownerArg(ctx.scope),
    laru: ctx.scope.mode === "larubot",
  };
}
export type OwnSite = { id: string; name: string; slug: string | null; custom_domain: string | null; published: boolean; bookingOnly?: true };
const ownSite = ({ only, ...s }: OwnSite & { only?: string | null }): OwnSite => (only === "true" && !s.published ? { ...s, bookingOnly: true } : s);
/**
 * お客さま（予約した人）の操作で、DB の関数に渡す「持ち主なし」の引数。
 * 関数の引数の名前が、今の形（p_owner）と LARU アカウントの形（p_company）で違うため。
 */
export function noOwnerArg(): { p_owner: null } | { p_company: null } {
  return accountModeOrInvalid() === "larubot" ? { p_company: null } : { p_owner: null };
}
/**
 * お客さまが持っている鍵を、DB の関数に渡す照合用の値（token_hash）にする。鍵は 2 つある：
 *   ・予約したときにブラウザが作った鍵（予約完了画面のリンク）
 *   ・メールに入れた鍵（lib/scheduling/mail-key.ts）。その予約の照合用の値を読んで渡す
 */
export async function managementToken(
  db: ReturnType<typeof createServiceClient>,
  siteId: string,
  id: string,
  req: Request,
): Promise<string | null> {
  const token = req.headers.get("authorization")?.replace(/^Bearer /, "") || "";
  if (!tokenPattern.test(token)) return null;
  if (!isBookingMailKey(id, token)) return hash(token);
  const { data } = await db
    .from("hp_appointments")
    .select("token_hash")
    .eq("site_id", siteId)
    .eq("id", id)
    .maybeSingle();
  return typeof data?.token_hash === "string" ? data.token_hash : null;
}
export async function readBody(req: Request): Promise<Record<string, unknown>> {
  if (Number(req.headers.get("content-length")) > 100000)
    throw Error("入力が長すぎます");
  const reader = req.body?.getReader();
  if (!reader) throw Error("入力がありません");
  const decoder = new TextDecoder();
  let s = "",
    size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 100000) {
      await reader.cancel();
      throw Error("入力が長すぎます");
    }
    s += decoder.decode(value, { stream: true });
  }
  s += decoder.decode();
  const b = JSON.parse(s);
  if (!b || typeof b !== "object" || Array.isArray(b))
    throw Error("入力の形式が正しくありません");
  return b;
}
export function reserveInput(b: Record<string, unknown>) {
  if (
    typeof b.clientKey !== "string" ||
    !uuidPattern.test(b.clientKey) ||
    typeof b.token !== "string" ||
    !tokenPattern.test(b.token)
  )
    throw Error("予約の確認情報が不足しています");
  if (typeof b.name !== "string" || !b.name.trim() || b.name.length > 100)
    throw Error("お名前を入力してください（100文字以内）");
  if (
    typeof b.email !== "string" ||
    b.email.length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(b.email)
  )
    throw Error("メールアドレスを確認してください");
  if (typeof b.phone !== "string" || b.phone.length > 40)
    throw Error("電話番号を確認してください");
  if (typeof b.serviceId !== "string" || !/^[\w-]{1,64}$/.test(b.serviceId))
    throw Error("メニューを選んでください");
  if (
    typeof b.staffId !== "string" ||
    (b.staffId !== "" && !/^[\w-]{1,64}$/.test(b.staffId))
  )
    throw Error("担当者を選び直してください");
  if (
    typeof b.startsAt !== "string" ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?(Z|\+00:00|\+09:00)$/.test(
      b.startsAt,
    ) ||
    !Number.isFinite(Date.parse(b.startsAt))
  )
    throw Error("日時を選び直してください");
  if (!Number.isSafeInteger(b.configVersion) || Number(b.configVersion) < 1)
    throw Error("メニューを読み直してください");
  return {
    configVersion: Number(b.configVersion),
    clientKey: b.clientKey,
    name: b.name.trim(),
    email: b.email.trim().toLowerCase(),
    phone: b.phone.trim(),
    serviceId: b.serviceId,
    staffId: b.staffId,
    startsAt: new Date(b.startsAt).toISOString(),
  };
}
