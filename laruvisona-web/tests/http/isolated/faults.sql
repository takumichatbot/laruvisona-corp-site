-- 隔離環境（手元の PostgreSQL）だけで使う、失敗の注入（2026-11-08）。本番には入れない。
-- test_faults に名前を入れている間だけ、決めた操作をわざと失敗させる。
create table if not exists public.test_faults (name text primary key);
revoke all on public.test_faults from anon, authenticated;

create or replace function public.test_fault_push_release() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.test_faults where name = 'push_release') then
    raise exception 'injected fault: push_release';
  end if;
  return old;
end $$;
drop trigger if exists test_fault_push_release on public.hp_push_subscriptions;
create trigger test_fault_push_release before delete on public.hp_push_subscriptions
for each row execute function public.test_fault_push_release();

-- アカウント削除の試験（2026-12-02・保留ブランチ hold/laruhp-account-deletion・tests/http/account-deletion-check.ts）：
-- 認証の利用者の削除（GoTrue の管理 API → auth.users の delete）を、わざと失敗させる。
create or replace function public.test_fault_auth_user_delete() returns trigger language plpgsql security definer set search_path = public as $$
begin
  if exists (select 1 from public.test_faults where name = 'auth_user_delete') then
    raise exception 'injected fault: auth_user_delete';
  end if;
  return old;
end $$;
drop trigger if exists test_fault_auth_user_delete on auth.users;
create trigger test_fault_auth_user_delete before delete on auth.users
for each row execute function public.test_fault_auth_user_delete();
