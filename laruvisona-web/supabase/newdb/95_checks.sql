-- ============================================================================
-- 新しい DB の SQL を当てたあとの確かめ（build.sh が流す）。
-- 出力：OK|… か NG|…。振る舞いの確かめは、失敗すると例外で止まる。
-- 振る舞いの確かめは 1 つのトランザクションの中で行い、最後に取り消す（何も残さない）。
-- ============================================================================

-- ── A. Supabase への依存が残っていないか ──────────────────────────────────────
select case when count(*) = 0 then 'OK|auth スキーマの表への外部キーが無い'
            else 'NG|auth への外部キー|' || string_agg(conname, ',') end
from pg_constraint
where contype = 'f' and confrelid in (select oid from pg_class where relnamespace = 'auth'::regnamespace);

select case when to_regclass('auth.users') is null then 'OK|auth.users が無い' else 'NG|auth.users が残っている' end;

select case when count(*) = 0 then 'OK|関数の中に auth.users・storage・realtime の参照が無い'
            else 'NG|参照が残っている|' || string_agg(proname, ',') end
from pg_proc
where pronamespace in ('public'::regnamespace, 'auth'::regnamespace)
  and (prosrc ~* 'auth\.users' or prosrc ~* '\mstorage\.' or prosrc ~* 'supabase_realtime');

select case when count(*) = 0 then 'OK|handle_new_user（登録のトリガー）が無い' else 'NG|handle_new_user が残っている' end
from pg_proc where proname = 'handle_new_user';

select case when count(*) = 0 then 'OK|public に拡張が無い' else 'NG|public の拡張|' || string_agg(extname, ',') end
from pg_extension where extnamespace = 'public'::regnamespace;

select case when count(*) = 0 then 'OK|publication（Realtime の配信）が無い' else 'NG|publication|' || string_agg(pubname, ',') end
from pg_publication;

-- ── B. 表 ────────────────────────────────────────────────────────────────────
select case when count(*) = 0 then 'OK|public の表はすべて RLS が有効（' || (select count(*) from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p')) || ' 表）'
            else 'NG|RLS が無効|' || string_agg(relname, ',') end
from pg_class where relnamespace = 'public'::regnamespace and relkind in ('r','p') and not relrowsecurity;

select case when count(*) = 0 then 'OK|利用者を指す列は profiles(id) への外部キー'
            else 'NG|profiles への外部キーが無い|' || string_agg(t, ',') end
from (values ('sites.user_id'), ('hp_ai_usage.user_id'), ('hp_app_push_tokens.user_id'), ('hp_payment_accounts.user_id'),
             ('hp_push_subscriptions.user_id'), ('hp_sequences.user_id'), ('news_posts.user_id'),
             ('newsletter_campaigns.user_id'), ('referrals.referrer_id'), ('site_members.user_id')) v(t)
where not exists (
  select 1 from pg_constraint c
  join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
  where c.contype = 'f' and c.confrelid = 'public.profiles'::regclass
    and c.conrelid::regclass::text || '.' || a.attname = v.t);

-- ── C. 関数を呼べる人 ────────────────────────────────────────────────────────
select case when count(*) = 0 then 'OK|anon が呼べる public の関数は無い'
            else 'NG|anon が呼べる|' || string_agg(p.oid::regprocedure::text, ',') end
from pg_proc p
where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and has_function_privilege('anon', p.oid, 'execute');

select case when coalesce(string_agg(p.proname, ',' order by p.proname), '') = 'laruhp_ai_claim_usage'
            then 'OK|authenticated が呼べるのは laruhp_ai_claim_usage だけ'
            else 'NG|authenticated が呼べる|' || coalesce(string_agg(p.oid::regprocedure::text, ',' order by p.proname), '(なし)') end
from pg_proc p
where p.pronamespace = 'public'::regnamespace and p.prokind = 'f' and has_function_privilege('authenticated', p.oid, 'execute');

select case when count(*) = 0 then 'OK|service_role はトリガー以外の関数を全部呼べる（' ||
              (select count(*) from pg_proc q where q.pronamespace = 'public'::regnamespace and q.prokind = 'f'
                 and pg_get_function_result(q.oid) <> 'trigger') || ' 個）'
            else 'NG|service_role が呼べない|' || string_agg(p.oid::regprocedure::text, ',') end
from pg_proc p
where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
  and pg_get_function_result(p.oid) <> 'trigger' and not has_function_privilege('service_role', p.oid, 'execute');

select case when count(*) = 0 then 'OK|security definer の関数は search_path を固定している'
            else 'NG|search_path が無い|' || string_agg(p.oid::regprocedure::text, ',') end
from pg_proc p
where p.pronamespace in ('public'::regnamespace, 'auth'::regnamespace) and p.prosecdef
  and not exists (select 1 from unnest(p.proconfig) c where c like 'search_path=%');

-- ── D. 振る舞い（HP サービスの内部トークンと同じ claims で動かす） ─────────────
begin;
do $$
declare
  a uuid := '11111111-1111-5111-8111-111111111111';
  b uuid := '22222222-2222-5222-8222-222222222222';
  n int;
  t text;
begin
  -- 1. HP サービスが最初のログインで profiles を作る（service_role）
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select email into t from public.laruhp_ensure_profile(a, 101, ' A@Example.com ', 'cmp_a', 'A さん');
  if t is distinct from 'a@example.com' then raise exception 'NG: email を小文字・前後の空白なしで持っていない (%)', t; end if;
  perform public.laruhp_ensure_profile(b, 102, 'b@example.com');
  -- 2 回目のログイン：同じ人なら更新だけ
  perform public.laruhp_ensure_profile(a, 101, 'a2@example.com');
  select count(*) into n from public.profiles where id = a and email = 'a2@example.com';
  if n <> 1 then raise exception 'NG: 2 回目のログインで email が更新されない'; end if;
  -- 同じ UUID に別の larubot の利用者 → 止める
  begin
    perform public.laruhp_ensure_profile(a, 999, 'x@example.com');
    raise exception 'NG: UUID の取り違えが止まらなかった';
  exception when others then
    if sqlerrm <> 'profile_larubot_user_mismatch' then raise; end if;
  end;
  -- 別の UUID に同じ larubot の利用者 → 止める
  begin
    perform public.laruhp_ensure_profile('33333333-3333-5333-8333-333333333333', 101, 'y@example.com');
    raise exception 'NG: larubot の利用者の重複が止まらなかった';
  exception when unique_violation then null;
  end;
  insert into public.sites (id, user_id, name, slug)
  values ('aaaaaaaa-0000-4000-8000-000000000001', a, 'A のサイト', 'newdb-check-a');
  execute 'reset role';

  -- 2. 利用者 A のトークン：自分のサイトだけ見える
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  if auth.uid() is distinct from a then raise exception 'NG: auth.uid() が sub を返さない'; end if;
  select count(*) into n from public.sites;
  if n <> 1 then raise exception 'NG: A に自分のサイトが見えない (%)', n; end if;
  -- 自分の表示名は変えられる
  update public.profiles set business_name = 'A 商店' where id = a;
  -- 「誰か」を表す列は変えられない
  begin
    update public.profiles set email = 'evil@example.com' where id = a;
    raise exception 'NG: 利用者が自分の email を変えられた';
  exception when others then
    if sqlerrm <> 'profile_identity_server_only' then raise; end if;
  end;
  begin
    update public.profiles set larubot_user_id = 102 where id = a;
    raise exception 'NG: 利用者が larubot の ID を変えられた';
  exception when others then
    if sqlerrm <> 'profile_identity_server_only' then raise; end if;
  end;
  -- サーバーだけの関数は呼べない
  begin
    perform public.laruhp_ensure_profile(a, 101, 'a@example.com');
    raise exception 'NG: 利用者が laruhp_ensure_profile を呼べた';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.increment_view_count('newdb-check-a');
    raise exception 'NG: 利用者が increment_view_count を呼べた';
  exception when insufficient_privilege then null;
  end;

  -- 3. 利用者 B のトークン：A のものは見えない
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  select count(*) into n from public.sites;
  if n <> 0 then raise exception 'NG: B に A のサイトが見えた'; end if;
  select count(*) into n from public.profiles;
  if n <> 1 then raise exception 'NG: B に自分以外の profiles が見えた (%)', n; end if;

  -- 4. sub が UUID でないトークンは、読む前に失敗する（別の人の行を見せない）
  perform set_config('request.jwt.claims', '{"sub":"101","role":"authenticated"}', true);
  begin
    select count(*) into n from public.sites;
    raise exception 'NG: UUID でない sub で読めてしまった';
  exception when invalid_text_representation then null;
  end;
  execute 'reset role';

  -- 5. ログインしていない要求（anon・claims なし）は何も見えない
  --    （表の権限が無くて断られるか、RLS で 0 行になるか、のどちらでもよい）
  execute 'set local role anon';
  perform set_config('request.jwt.claims', '', true);
  begin
    select count(*) into n from public.sites;
    if n <> 0 then raise exception 'NG: anon にサイトが見えた'; end if;
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from public.profiles;
    if n <> 0 then raise exception 'NG: anon に profiles が見えた'; end if;
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  -- 6. profiles を消すと、その人のサイトも消える（今の auth.users を消したときと同じ）
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  delete from public.profiles where id = a;
  select count(*) into n from public.sites where user_id = a;
  if n <> 0 then raise exception 'NG: profiles を消してもサイトが残った'; end if;
  execute 'reset role';
end $$;
rollback;
select 'OK|振る舞い（profiles の作成・取り違えの防止・RLS・列の守り・関数の権限・anon・消したときの連動）';
