-- アカウント削除の進み具合（2026-12-02・保留ブランチ hold/laruhp-account-deletion）
-- 2026-12-02 に本番（Supabase）へ適用し、supabase/schema-snapshot.json も更新した（tests/schema-drift.test.ts）。
-- 適用の前に削除 API だけが本番へ出ても、削除は記録なしで進む（受付の停止が効かないだけ。lib/account-deletion.ts）。
--
-- 削除は「削除処理中の記録 → 新しいアップロード・サイトの作成・公開を止める → サイトを 1 件ずつ（外部の後始末のあと）消す
--   → 写真を消す → 利用者を消す → 完了の記録」の順に進める。
-- 途中で失敗したら state は deleting のまま。もう一度削除を押すと、続きから進む（どの段も、何度やっても同じ結果になる作り）。
--
-- user_id は auth.users への外部キーにしない（利用者を消したあとも、削除したことの記録を残すため）。
-- この表に残るのは、利用者 ID・日時・進み具合・消した写真の数・最後の失敗の要約だけ（氏名・メール等は置かない）。
-- 残す期間は未決（報告の「未決事項 2」）。
-- state = deleting かつ step = user_deleted の行は、利用者を消したあとの写真の片付けが残っている（運用で片付ける対象）。
create table if not exists public.account_deletions (
  user_id uuid primary key,
  state text not null check (state in ('deleting', 'completed')),
  step text not null default 'started' check (step in ('started', 'sites_removed', 'images_removed', 'user_deleted', 'completed')),
  removed_images integer not null default 0 check (removed_images >= 0),
  last_error text,
  started_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  completed_at timestamptz
);
alter table public.account_deletions enable row level security;
revoke all on public.account_deletions from anon, authenticated;   -- 読み書きは API（service_role）だけ
grant all on public.account_deletions to service_role;

-- 2026-12-02 追加：契約中の削除（方針 a：データはすぐ消す・請求は満了まで・満了の日に自動で解約。lib/account-deletion-billing.ts）。
-- 請求が続く日（Stripe に解約を予約した日）の控え。請求が続かなければ null。問い合わせ（削除のあとの請求）に答えるための日付だけを置く。
-- 列が無い（この行が未適用の）ときも削除は進む（この控えの記録だけが失敗する）。2026-12-02（2 回目）に本番へ適用した。
alter table public.account_deletions add column if not exists billing_ends_at timestamptz;
