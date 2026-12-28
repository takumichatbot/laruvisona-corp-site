/** 端末の控えは、アカウント確認後にだけ復元する。匿名の控えを引き継げるのは新規作成だけ。 */
export function canRecoverStudioDraft(
  value: unknown,
  siteId: string | null,
  account: string | null,
  now = Date.now(),
): boolean {
  if (!value || typeof value !== "object") return false;
  const d = value as Record<string, unknown>;
  if (
    d.siteId !== siteId ||
    typeof d.at !== "number" ||
    !Number.isFinite(d.at) ||
    d.at > now + 60_000 ||
    now - d.at > 86_400_000
  )
    return false;
  if (
    d.account !== null &&
    (typeof d.account !== "string" || d.account !== account)
  )
    return false;
  if (siteId && !d.account) return false;
  if (!["intake", "mood", "edit"].includes(String(d.step))) return false;
  if (
    !d.site ||
    typeof d.site !== "object" ||
    !d.intake ||
    typeof d.intake !== "object"
  )
    return false;
  const s = d.site as Record<string, unknown>,
    i = d.intake as Record<string, unknown>;
  return (
    typeof s.name === "string" &&
    Array.isArray(s.pages) &&
    !!s.settings &&
    typeof s.settings === "object" &&
    ["name", "industry", "area", "audience", "description", "goal"].every(
      (k) => typeof i[k] === "string",
    )
  );
}

/**
 * 控えを自動で戻してよいか（2026-11-08）。
 *   restore … 戻す（控えの元にした版のまま、サーバーが変わっていない）
 *   hold    … 自動では戻さない（控えを作ったあとに、別の画面・端末で保存されている）。利用者が選んだときだけ開く
 *   skip    … 戻さない（サーバーの保存のほうが新しい、以前の形の控え）
 * 以前の控え（baseVersion なし）は、従来どおり時刻で比べる。
 */
export function draftRestoreDecision(
  draft: { at: number; baseVersion?: unknown },
  serverVersion: string | null,
  serverSavedAt: number,
): "restore" | "hold" | "skip" {
  if (typeof draft.baseVersion === "string" && draft.baseVersion && serverVersion) {
    return draft.baseVersion === serverVersion ? "restore" : "hold";
  }
  return draft.at <= serverSavedAt ? "skip" : "restore";
}

/**
 * 業種や見本を選んで来た人に、前の作りかけ（まだ保存していない新しいサイト）をどう出すか（2026-12-28）。
 *   open   … 作りかけをそのまま開く（読み直したとき・何も選ばずに来たとき・同じ業種の続き）
 *   follow … まだ質問に答えただけ。答えは残して、いま選んだ業種・見本で始める
 *   ask    … もう中身を作ってある。失くさないように作りかけを開いて、「新しく作る」のボタンを出す
 * 以前は、どれも open だった。見本を見比べて「この形で作りはじめる」を押すと、前に試した業種の画面が出ていた。
 */
export function arrivalDecision(
  draft: { intake: { industry: string }; site: { pages: Array<{ blocks?: unknown[] }> } },
  arrival: { fresh: boolean; industry: string | null; sample: string | null },
): "open" | "follow" | "ask" {
  if (!arrival.fresh || (!arrival.industry && !arrival.sample)) return "open";
  if (!draft.site.pages.some((p) => (p.blocks ?? []).length > 0)) return "follow";
  return arrival.sample || arrival.industry !== draft.intake.industry ? "ask" : "open";
}
