-- 通知の宛先の「持ち主は最後に登録した 1 人」を、1 回の処理（同じトランザクション）で行う（2026-11-08・ストアアプリ）。
-- 以前は API が「自分の登録」→「前の利用者の登録を消す」を別々に行い、後者が失敗しても成功を返していた。
-- 同時に登録すると、お互いを消して宛先が 0 件になることもあった（隔離環境で再現）。
-- 実行は API（service_role）からだけ。利用者のトークンからは呼べない。

create or replace function public.claim_hp_push_endpoint(p_user uuid, p_endpoint text, p_subscription jsonb)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('hp_push:' || p_endpoint));
  delete from public.hp_push_subscriptions where endpoint = p_endpoint and user_id <> p_user;
  insert into public.hp_push_subscriptions (user_id, endpoint, subscription, disabled_at)
  values (p_user, p_endpoint, p_subscription, null)
  on conflict (user_id, endpoint) do update set subscription = excluded.subscription, disabled_at = null;
end $$;
revoke all on function public.claim_hp_push_endpoint(uuid, text, jsonb) from public, anon, authenticated;
grant execute on function public.claim_hp_push_endpoint(uuid, text, jsonb) to service_role;

-- アプリ（iOS／Android）の端末トークン。1 つのトークンは 1 人にだけ結び付く（unique(token)）。
create table if not exists public.hp_app_push_tokens (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  token text not null unique,
  platform text not null check (platform in ('ios', 'android')),
  disabled_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (length(token) between 16 and 4096)
);
alter table public.hp_app_push_tokens enable row level security;
revoke all on public.hp_app_push_tokens from anon, authenticated;   -- 読み書きは API（service_role）だけ
create index if not exists hp_app_push_user_active on public.hp_app_push_tokens(user_id) where disabled_at is null;

create or replace function public.claim_hp_app_push_token(p_user uuid, p_token text, p_platform text)
returns void language plpgsql security definer set search_path = public as $$
begin
  perform pg_advisory_xact_lock(hashtext('hp_app_push:' || p_token));
  insert into public.hp_app_push_tokens (user_id, token, platform, disabled_at, updated_at)
  values (p_user, p_token, p_platform, null, now())
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, disabled_at = null, updated_at = now();
end $$;
revoke all on function public.claim_hp_app_push_token(uuid, text, text) from public, anon, authenticated;
grant execute on function public.claim_hp_app_push_token(uuid, text, text) to service_role;
