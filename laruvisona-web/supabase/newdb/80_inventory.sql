-- 新しい DB の SQL を作るときの棚卸し（build.sh が、直す前と後の 2 回流す）。
-- 出力：種類|名前|中身。並びは毎回同じになるようにしている。

select 'table|' || c.relname || '|rls=' || c.relrowsecurity || ',force=' || c.relforcerowsecurity
from pg_class c join pg_namespace n on n.oid = c.relnamespace
where n.nspname = 'public' and c.relkind in ('r','p')
order by c.relname;

select 'function|' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')|'
  || case when p.prosecdef then 'definer' else 'invoker' end
  || ',returns=' || pg_get_function_result(p.oid)
  || ',search_path=' || coalesce((select string_agg(x, ',') from unnest(p.proconfig) x where x like 'search_path=%'), '-')
  || ',exec=' || coalesce((
       select string_agg(distinct case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end, ' ' order by case when a.grantee = 0 then 'PUBLIC' else pg_get_userbyid(a.grantee) end)
       from aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a
       where a.privilege_type = 'EXECUTE'), '-')
from pg_proc p join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('public', 'auth') and p.prokind = 'f'
  and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
order by n.nspname, p.proname, pg_get_function_identity_arguments(p.oid);

select 'policy|' || tablename || '.' || policyname || '|' || cmd || ' to ' || array_to_string(roles, ',')
  || ' using(' || regexp_replace(coalesce(qual, ''), '\s+', ' ', 'g') || ') check(' || regexp_replace(coalesce(with_check, ''), '\s+', ' ', 'g') || ')'
from pg_policies where schemaname = 'public'
order by tablename, policyname;

select 'fk_auth|' || c.conrelid::regclass || '|' || c.conname || '|' || pg_get_constraintdef(c.oid)
from pg_constraint c
where c.contype = 'f' and c.confrelid in (select oid from pg_class where relnamespace = 'auth'::regnamespace)
order by c.conrelid::regclass::text, c.conname;

select 'trigger|' || t.tgrelid::regclass || '.' || t.tgname || '|' || t.tgfoid::regproc
from pg_trigger t where not t.tgisinternal
order by t.tgrelid::regclass::text, t.tgname;

select 'table_grant|' || table_name || '|' || grantee || ':' || string_agg(privilege_type, ',' order by privilege_type)
from information_schema.role_table_grants
where table_schema = 'public' and grantee in ('anon', 'authenticated', 'service_role', 'PUBLIC')
group by table_name, grantee
order by table_name, grantee;
