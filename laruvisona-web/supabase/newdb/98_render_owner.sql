-- ============================================================================
-- BYPASSRLS を付けられない DB（Render Postgres はこちらの見込み・未確認）で、
-- 99_default_privileges.sql のあとに当てる。
--
-- Supabase では service_role が BYPASSRLS を持ち、RLS を通らずに読み書きしている。
-- BYPASSRLS は superuser しか付けられないので、代わりに
-- 「表・関数の持ち主を service_role にする」。持ち主は RLS を通らない
-- （FORCE ROW LEVEL SECURITY はどの表にも付けていない）ので、同じ動きになる。
--   - HP サービスのサーバー（内部トークンの role＝service_role）は、今までどおり全部の行を扱える
--   - security definer の関数は持ち主（service_role）として動くので、今までどおり
--   - ログイン中の利用者（authenticated）は、今までどおり RLS で自分の行だけ
-- 当てる人は、00_bootstrap.sql で service_role を作った人（ADMIN の権限がある）。
-- 隔離環境 v2 の --render-like で、この形が動くことを確かめている。
-- ============================================================================

-- 持ち主を service_role に替えるには、当てる人が service_role の一員であり、
-- service_role がスキーマに物を作れる必要がある（PostgreSQL の決まり）
grant service_role to current_user;
grant usage, create on schema public to service_role;

do $$
declare r record;
begin
  -- 表・ビュー（表に付いた連番は、表と一緒に替わる）
  for r in
    select c.oid::regclass as obj, c.relkind
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p', 'v', 'm', 'f')
  loop
    execute format('alter %s %s owner to service_role',
                   case r.relkind when 'v' then 'view' when 'm' then 'materialized view'
                                  when 'f' then 'foreign table' else 'table' end, r.obj);
  end loop;
  -- 表に付いていない連番
  for r in
    select c.oid::regclass as obj
    from pg_class c
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'S'
      and not exists (select 1 from pg_depend d
                      where d.classid = 'pg_class'::regclass and d.objid = c.oid and d.deptype in ('a', 'i'))
  loop
    execute format('alter sequence %s owner to service_role', r.obj);
  end loop;
  -- 関数（拡張のものは除く）
  for r in
    select p.oid::regprocedure as obj
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind in ('f', 'p')
      and not exists (select 1 from pg_depend d
                      where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('alter routine %s owner to service_role', r.obj);
  end loop;
  -- 表に付いていない型（enum・domain など）
  for r in
    select t.oid::regtype as obj
    from pg_type t
    where t.typnamespace = 'public'::regnamespace and t.typtype in ('e', 'd', 'r', 'm')
  loop
    execute format('alter type %s owner to service_role', r.obj);
  end loop;
end $$;

-- 確かめ：public の表で、持ち主が service_role でないものが残っていないか
do $$
declare n int;
begin
  select count(*) into n from pg_class
  where relnamespace = 'public'::regnamespace and relkind in ('r', 'p') and relowner <> 'service_role'::regrole;
  if n > 0 then raise exception '持ち主が service_role でない表が % 個あります', n; end if;
end $$;
