import { NextResponse } from "next/server";
import { createServiceClient } from "@/lib/supabase/server";
import { canonicalBase, siteUrl } from "@/lib/public-site-url";
import { takesBookings } from "@/lib/scheduling/booking-only";
import { uuidPattern } from "@/lib/scheduling/config";
import { isTranslationLocale } from "@/lib/translate-apply";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("siteId") || "";
  if (!uuidPattern.test(id))
    return new NextResponse("Not found", { status: 404 });
  const { data, error } = await createServiceClient()
    .from("sites")
    .select("slug,custom_domain,published,only:settings_json->>bookingOnly")
    .eq("id", id)
    .maybeSingle();
  if (error)
    return new NextResponse("Service unavailable", { status: 503 });
  if (!data?.slug || !takesBookings(data)) return new NextResponse("Not found", { status: 404 });
  const to = new URL(siteUrl(canonicalBase(data), "reserve"));
  // 訳したページから来たとき：その言葉のまま、予約のページへ
  const lang = new URL(req.url).searchParams.get("lang");
  if (isTranslationLocale(lang)) to.searchParams.set("lang", lang);
  return NextResponse.redirect(to, 307);
}
