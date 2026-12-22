-- ============================================================================
-- 新しい DB の最初に 1 回だけ当てる：役割（role）と拡張。
-- 当てる順：00_bootstrap.sql → newdb_schema.sql → 99_default_privileges.sql
-- どれも、DB を作った管理用の利用者で当てる。
--
-- 役割は Supabase と同じ名前にそろえる（RLS の決まりと GRANT を書き換えずに済む）。
--   anon          … ログインしていない要求。新しい形では HP サービスが使わない見込み
--   authenticated … ログイン中の利用者（内部トークンの role）
--   service_role  … HP サービスのサーバーと定期の処理（RLS を通らない）
--   authenticator … PostgREST がつなぐ役割。上の 3 つに切り替えて動く
--                   パスワードは配備のときに別に決める（ここには書かない）
-- ============================================================================

do $$
begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then
    create role anon nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then
    create role authenticated nologin;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then
    begin
      create role service_role nologin bypassrls;
    exception when insufficient_privilege then
      -- BYPASSRLS は superuser しか付けられない。Render Postgres で付けられるかは未確認。
      -- 付けられないときは、表の持ち主を service_role にする（README の「Render で当てるとき」）。
      create role service_role nologin;
      raise warning 'service_role に BYPASSRLS を付けられませんでした。README の手順で表の持ち主を service_role にしてください。';
    end;
  end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticator') then
    create role authenticator login noinherit;
  end if;
end $$;

grant anon, authenticated, service_role to authenticator;

-- 拡張：予約の重なりを防ぐ排他の決まり（hp_booking_allocations）に btree_gist が要る。
-- public に置くと PostgREST から見える場所に関数が並ぶので、extensions に置く
-- （Supabase も extensions に置いている）。uuid の既定の演算子クラスは場所によらず見つかる。
create schema if not exists extensions;
create extension if not exists btree_gist with schema extensions;
