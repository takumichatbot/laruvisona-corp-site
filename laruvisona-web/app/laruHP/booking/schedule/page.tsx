import AppShell from "@/components/laruhp/AppShell";
import ScheduleManager from "@/components/scheduling/ScheduleManager";
import { accountModeOrInvalid } from "@/lib/hp-account/mode";
import { seatsReady } from "@/lib/scheduling/seats-ready";
import { createServiceClient } from "@/lib/supabase/server";
export const metadata = {
  title: "予約管理 | LARU HP",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";
/*
  道しるべ（AppShell）を着せる。

  サイドバーの「予約管理」が指しているのは、この画面。
  それなのにここだけ骨組みが無く、**開くとサイドバーが消えていた。**
  美容室にとって予約は一番よく開く所で、そこで道しるべが無くなる。
  戻る道はブラウザの戻るしかない。

  ログイン後で骨組みを着ていないのは、あとは制作スタジオ・ビルダー・
  スマホ編集の3つだけ。あれは全画面の編集画面なので、着せないのが正しい。
*/
export default async function Page() {
  // ホームページの無い会社が、予約だけ使いはじめる入口（lib/scheduling/booking-page.ts。DB の用意ができてから出す）
  const solo = accountModeOrInvalid() === "larubot" && (await seatsReady(createServiceClient()).catch(() => false));
  return (
    <AppShell title="予約管理" lead="担当者と席の空きに合わせて、お客さまの予約を受け付けます。">
      <ScheduleManager solo={solo} />
    </AppShell>
  );
}
