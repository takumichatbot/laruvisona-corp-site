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

-- サイトは会社のもの（90 の 9）
select case when count(*) = 0 then 'OK|サイトにつながる決まりは、作った人ではなく会社（cid）で絞っている（本人だけの表を除く）'
            else 'NG|作った人（auth.uid()）で絞っている決まり|' || string_agg(polrelid::regclass::text || '.' || polname, ',') end
from pg_policy
where polrelid not in ('public.profiles'::regclass, 'public.hp_push_subscriptions'::regclass, 'public.referrals'::regclass)
  and (coalesce(pg_get_expr(polqual, polrelid), '') ~ 'auth\.uid\(\)'
    or coalesce(pg_get_expr(polwithcheck, polrelid), '') ~ 'auth\.uid\(\)');

select case when count(*) = 0 then 'OK|会社で絞る決まりは、どれも会社での権限（perm）も見ている（' ||
              (select count(*) from pg_policy q
                where coalesce(pg_get_expr(q.polqual, q.polrelid), '') || coalesce(pg_get_expr(q.polwithcheck, q.polrelid), '') ~ 'auth\.cid\(\)') || ' 個）'
            else 'NG|権限を見ていない|' || string_agg(polrelid::regclass::text || '.' || polname, ',') end
from pg_policy
where coalesce(pg_get_expr(polqual, polrelid), '') || coalesce(pg_get_expr(polwithcheck, polrelid), '') ~ 'auth\.cid\(\)'
  and not (coalesce(pg_get_expr(polqual, polrelid), '') ~ 'auth\.perm\(\)'
           and (polwithcheck is null or pg_get_expr(polwithcheck, polrelid) ~ 'auth\.perm\(\)'));

select case when count(*) = 0 then 'OK|会社で絞る決まりの権限の幅：見る＝3 つ・変える＝admin と member・消す＝admin'
            else 'NG|権限の幅が違う|' || string_agg(polrelid::regclass::text || '.' || polname, ',') end
from pg_policy
where coalesce(pg_get_expr(polqual, polrelid), '') || coalesce(pg_get_expr(polwithcheck, polrelid), '') ~ 'auth\.cid\(\)'
  and case polcmd
        when 'r' then coalesce(pg_get_expr(polqual, polrelid), '') !~ 'auth\.perm\(\)[^=]*\) IS NOT NULL'
        when 'd' then coalesce(pg_get_expr(polqual, polrelid), '') !~ 'auth\.perm\(\)[^=]*\) = ''admin''::text'
        else coalesce(pg_get_expr(polqual, polrelid), pg_get_expr(polwithcheck, polrelid)) !~ 'ARRAY\[''admin''::text, ''member''::text\]'
      end;

select case when count(*) = 0 then 'OK|サイトは会社を持つ（sites.company_public_id は空にできない）'
            else 'NG|sites.company_public_id が無いか、空にできる' end
from (select 1) x
where not exists (select 1 from pg_attribute
                  where attrelid = 'public.sites'::regclass and attname = 'company_public_id' and attnotnull);

select case when count(*) = 0 then 'OK|作った人の profiles を消しても、サイトとその中身は消えない（作った人を空にする）'
            else 'NG|作った人と一緒に消える|' || string_agg(conrelid::regclass::text, ',') end
from pg_constraint
where contype = 'f' and confrelid = 'public.profiles'::regclass and confdeltype <> 'n'
  and conrelid in ('public.sites'::regclass, 'public.hp_sequences'::regclass,
                   'public.newsletter_campaigns'::regclass, 'public.news_posts'::regclass);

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

select case when count(*) = 0 then 'OK|サーバーの関数は、持ち主を会社（p_company）で確かめる（p_owner が残っていない）'
            else 'NG|p_owner が残っている|' || string_agg(p.oid::regprocedure::text, ',') end
from pg_proc p
where p.pronamespace = 'public'::regnamespace
  and ('p_owner' = any(coalesce(p.proargnames, '{}'::text[])) or p.prosrc ~ '\mp_owner\M');

-- ── D. 振る舞い（HP サービスの内部トークンと同じ claims で動かす） ─────────────
begin;
do $$
declare
  a uuid := '11111111-1111-5111-8111-111111111111';  -- 会社 X の admin（サイトを作った人）
  b uuid := '22222222-2222-5222-8222-222222222222';  -- 会社 X の member。会社 Y では admin
  c uuid := '44444444-4444-5444-8444-444444444444';  -- 会社 X の readonly
  x1 uuid;
  y1 uuid;
  contact uuid;
  n int;
  t text;
  r jsonb;
begin
  -- 1. HP サービスが最初のログインで profiles を作る（service_role）
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  select email into t from public.laruhp_ensure_profile(a, 101, ' A@Example.com ', 'cmp_x', 'A さん');
  if t is distinct from 'a@example.com' then raise exception 'NG: email を小文字・前後の空白なしで持っていない (%)', t; end if;
  perform public.laruhp_ensure_profile(b, 102, 'b@example.com');
  perform public.laruhp_ensure_profile(c, 103, null);
  -- 2 回目のログイン：同じ人なら更新だけ。email が来ない（確かめていない）ときは前のものを残す
  perform public.laruhp_ensure_profile(a, 101, 'a2@example.com');
  perform public.laruhp_ensure_profile(a, 101, null);
  select count(*) into n from public.profiles where id = a and email = 'a2@example.com';
  if n <> 1 then raise exception 'NG: 2 回目のログインで email が更新されない（か、空で消えた）'; end if;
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

  -- 2. サイトは会社のもの。上限は会社ごとに数える。作った人は user_id に残る
  r := public.laruhp_create_site('cmp_x', a, 1, 'X のサイト', 'newdb-check-x', null, '[]', '{}', '{}');
  if r->>'ok' is distinct from 'true' then raise exception 'NG: 会社 X のサイトを作れない (%)', r; end if;
  x1 := (r->'site'->>'id')::uuid;
  if (select company_public_id || '/' || user_id::text from public.sites where id = x1) is distinct from 'cmp_x/' || a::text then
    raise exception 'NG: サイトに会社と作った人が入っていない';
  end if;
  r := public.laruhp_create_site('cmp_x', b, 1, 'X の 2 つ目', 'newdb-check-x2', null, '[]', '{}', '{}');
  if r->>'reason' is distinct from 'site_limit' then raise exception 'NG: 同じ会社の別の人が、上限を超えてサイトを作れた'; end if;
  r := public.laruhp_create_site('cmp_y', b, 1, 'Y のサイト', 'newdb-check-y', null, '[]', '{}', '{}');
  if r->>'ok' is distinct from 'true' then raise exception 'NG: 会社 Y のサイトを作れない (%)', r; end if;
  y1 := (r->'site'->>'id')::uuid;
  insert into public.contacts (site_id, name, email) values (x1, 'お客さま', 'guest@example.com') returning id into contact;
  -- サーバーの関数は、持ち主を会社で確かめる（別の会社を名乗っても通らない）
  r := public.laruhp_newsletter_set_paused(x1, 'cmp_x', true);
  if r->>'ok' is distinct from 'true' then raise exception 'NG: 会社の名でサーバーの関数が動かない'; end if;
  begin
    perform public.laruhp_newsletter_set_paused(x1, 'cmp_y', false);
    raise exception 'NG: 別の会社の名で、サイトの設定を変えられた';
  exception when others then
    if sqlerrm <> 'site_not_found' then raise; end if;
  end;
  execute 'reset role';

  -- 3. A（会社 X の admin）：X のサイトだけ見える。下書きを保存できる。会社・公開は変えられない
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims',
    json_build_object('sub', a, 'role', 'authenticated', 'cid', 'cmp_x', 'perm', 'admin')::text, true);
  if auth.uid() is distinct from a then raise exception 'NG: auth.uid() が sub を返さない'; end if;
  if auth.cid() is distinct from 'cmp_x' or auth.perm() is distinct from 'admin' then
    raise exception 'NG: auth.cid() / auth.perm() が claims を返さない';
  end if;
  select count(*) into n from public.sites;
  if n <> 1 or not exists (select 1 from public.sites where id = x1) then
    raise exception 'NG: A に会社 X のサイトだけが見えるのではない (%)', n;
  end if;
  update public.sites set settings_json = '{"draft":"a"}' where id = x1;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'NG: admin が下書きを保存できない'; end if;
  begin
    update public.sites set company_public_id = 'cmp_y' where id = x1;
    raise exception 'NG: 利用者のトークンでサイトの会社を変えられた';
  exception when others then
    if sqlerrm <> 'site_publication_server_only' then raise; end if;
  end;
  begin
    update public.sites set published = true where id = x1;
    raise exception 'NG: 利用者のトークンで公開できた';
  exception when others then
    if sqlerrm <> 'site_publication_server_only' then raise; end if;
  end;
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
    perform public.laruhp_create_site('cmp_x', a, 9, 'Z', 'newdb-check-z', null, '[]', '{}', '{}');
    raise exception 'NG: 利用者が laruhp_create_site を呼べた';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.increment_view_count('newdb-check-x');
    raise exception 'NG: 利用者が increment_view_count を呼べた';
  exception when insufficient_privilege then null;
  end;

  -- 4. B（会社 X の member）：X のサイトが見えて、下書きを保存できる。サイトも問い合わせも消せない
  perform set_config('request.jwt.claims',
    json_build_object('sub', b, 'role', 'authenticated', 'cid', 'cmp_x', 'perm', 'member')::text, true);
  select count(*) into n from public.sites where id = x1;
  if n <> 1 then raise exception 'NG: 同じ会社の member に、会社のサイトが見えない'; end if;
  update public.sites set settings_json = '{"draft":"b"}' where id = x1;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'NG: member が下書きを保存できない'; end if;
  update public.contacts set crm_status = 'in_progress' where id = contact;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'NG: member が問い合わせを更新できない'; end if;
  delete from public.contacts where id = contact;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'NG: member が問い合わせを消せた'; end if;
  delete from public.sites where id = x1;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'NG: member がサイトを消せた'; end if;
  -- 他の人の profiles は見えない（会社が同じでも）
  select count(*) into n from public.profiles;
  if n <> 1 then raise exception 'NG: B に自分以外の profiles が見えた (%)', n; end if;

  -- 5. C（会社 X の readonly）：見えるが、変えられない
  perform set_config('request.jwt.claims',
    json_build_object('sub', c, 'role', 'authenticated', 'cid', 'cmp_x', 'perm', 'readonly')::text, true);
  select count(*) into n from public.sites where id = x1;
  if n <> 1 then raise exception 'NG: readonly に会社のサイトが見えない'; end if;
  select count(*) into n from public.contacts where id = contact;
  if n <> 1 then raise exception 'NG: readonly に会社の問い合わせが見えない'; end if;
  update public.sites set settings_json = '{"draft":"c"}' where id = x1;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'NG: readonly がサイトを変えられた'; end if;
  update public.contacts set crm_status = 'done' where id = contact;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'NG: readonly が問い合わせを変えられた'; end if;

  -- 6. B が会社 Y を開いているとき：Y のサイトだけ見える（X のものは見えない）
  perform set_config('request.jwt.claims',
    json_build_object('sub', b, 'role', 'authenticated', 'cid', 'cmp_y', 'perm', 'admin')::text, true);
  select count(*) into n from public.sites;
  if n <> 1 or not exists (select 1 from public.sites where id = y1) then
    raise exception 'NG: 会社 Y を開いているのに、Y のサイトだけが見えるのではない (%)', n;
  end if;
  select count(*) into n from public.contacts where id = contact;
  if n <> 0 then raise exception 'NG: 会社 Y を開いているのに、会社 X の問い合わせが見えた'; end if;

  -- 7. 決めていない perm・会社なしのトークンには、会社のものは見えない（本人の profiles は見える）
  perform set_config('request.jwt.claims',
    json_build_object('sub', a, 'role', 'authenticated', 'cid', 'cmp_x', 'perm', 'owner')::text, true);
  select count(*) into n from public.sites;
  if n <> 0 then raise exception 'NG: 決めていない perm でサイトが見えた'; end if;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  select count(*) into n from public.sites;
  if n <> 0 then raise exception 'NG: 会社なしのトークンでサイトが見えた'; end if;
  select count(*) into n from public.profiles;
  if n <> 1 then raise exception 'NG: 会社なしのトークンで本人の profiles が見えない'; end if;

  -- 8. sub が UUID でないトークンは、読む前に失敗する（別の人の行を見せない）
  perform set_config('request.jwt.claims', '{"sub":"101","role":"authenticated","cid":"cmp_x","perm":"admin"}', true);
  begin
    select count(*) into n from public.sites;
    raise exception 'NG: UUID でない sub でサイトを読めてしまった';
  exception when invalid_text_representation then null;
  end;
  begin
    select count(*) into n from public.profiles;
    raise exception 'NG: UUID でない sub で profiles を読めてしまった';
  exception when invalid_text_representation then null;
  end;
  execute 'reset role';

  -- 9. ログインしていない要求（anon・claims なし）は何も見えない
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

  -- 10. 作った人（A）の profiles を消しても、サイトは残る（作った人は空になり、会社の人には見え続ける）
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  delete from public.profiles where id = a;
  select count(*) into n from public.sites where id = x1 and user_id is null and company_public_id = 'cmp_x';
  if n <> 1 then raise exception 'NG: 作った人の profiles を消すと、サイトが消えた（か、作った人が残った）'; end if;
  execute 'reset role';

  -- 11. 会社 X の admin（ここでは B）は、問い合わせもサイトも消せる
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims',
    json_build_object('sub', b, 'role', 'authenticated', 'cid', 'cmp_x', 'perm', 'admin')::text, true);
  select count(*) into n from public.sites where id = x1;
  if n <> 1 then raise exception 'NG: 作った人がいなくなったサイトが、会社の admin に見えない'; end if;
  delete from public.contacts where id = contact;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'NG: admin が問い合わせを消せない'; end if;
  delete from public.sites where id = x1;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'NG: admin がサイトを消せない'; end if;
  execute 'reset role';
end $$;
rollback;
select 'OK|振る舞い（profiles の作成・取り違えの防止・会社ごとのサイトと上限・admin／member／readonly・会社の切り替え・列の守り・関数の権限・anon・作った人を消してもサイトが残る）';

-- ── E. larubot からの知らせ（90 の 10）────────────────────────────────────────
begin;
do $$
declare
  a uuid := '55555555-5555-5555-8555-555555555555';  -- 会社 EX のサイトを作った人
  b uuid := '66666666-6666-5666-8666-666666666666';  -- 会社 EY の人
  x1 uuid;
  y1 uuid;
  r jsonb;
  n int;
begin
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.laruhp_ensure_profile(a, 201, 'a@example.com', 'cmp_ex');
  perform public.laruhp_ensure_profile(b, 202, 'b@example.com', 'cmp_ey');
  r := public.laruhp_create_site('cmp_ex', a, 5, 'EX のサイト', 'set-check-x', null, '[]', '{}', '{}');
  x1 := (r->'site'->>'id')::uuid;
  r := public.laruhp_create_site('cmp_ey', b, 5, 'EY のサイト', 'set-check-y', null, '[]', '{}', '{}');
  y1 := (r->'site'->>'id')::uuid;

  -- 1. 所属の変更：その会社で、知らせの時刻（toe）以前に出たトークンは受けない。あとで出たもの・ほかの会社は受ける
  if not public.laruhp_token_allowed(a, 'cmp_ex', now()) then raise exception 'NG: 知らせの前から、トークンを受けない'; end if;
  r := public.laruhp_security_event('jti-m1', 'membership-changed', now(), 'cmp_ex', a, null);
  if public.laruhp_token_allowed(a, 'cmp_ex', now() - interval '1 minute') then raise exception 'NG: 所属が変わる前に出たトークンを受けた'; end if;
  if not public.laruhp_token_allowed(a, 'cmp_ex', now() + interval '1 minute') then raise exception 'NG: 所属が変わったあとに出たトークンを受けない'; end if;
  if not public.laruhp_token_allowed(a, 'cmp_other', now() - interval '1 minute') then raise exception 'NG: ほかの会社のトークンまで受けなくなった'; end if;

  -- 2. 同じ jti の 2 回目は処理しない（答えは duplicate）
  r := public.laruhp_security_event('jti-m1', 'membership-changed', now(), 'cmp_ex', a, null);
  if (r->>'duplicate')::boolean is not true then raise exception 'NG: 同じ jti を 2 回処理した'; end if;

  -- 3. 利用者の削除（会社の削除より先に届いた）：プロフィールは消え、サイトは残る（作った人は空）。作り直せない・トークンを受けない
  r := public.laruhp_security_event('jti-u1', 'user-deleted', now(), null, a, null);
  if exists (select 1 from public.profiles where id = a) then raise exception 'NG: 利用者を消してもプロフィールが残った'; end if;
  if not exists (select 1 from public.sites where id = x1 and user_id is null) then raise exception 'NG: 利用者を消すとサイトも消えた（か、作った人が残った）'; end if;
  begin
    perform public.laruhp_ensure_profile(a, 201, 'a@example.com');
    raise exception 'NG: 消した利用者のプロフィールを作り直せた';
  exception when others then
    if sqlerrm <> 'profile_user_deleted' then raise; end if;
  end;
  if public.laruhp_token_allowed(a, 'cmp_ey', now() + interval '1 minute') then raise exception 'NG: 消した利用者のトークンを受けた'; end if;

  -- 4. 会社の削除：その会社のサイトだけ消え、控えが残る。その会社にはもう作れない。ほかの会社はそのまま
  r := public.laruhp_security_event('jti-c1', 'company-deleted', now(), 'cmp_ex', null, null);
  if exists (select 1 from public.sites where company_public_id = 'cmp_ex') then raise exception 'NG: 会社を消してもサイトが残った'; end if;
  if jsonb_array_length(r->'sites') <> 1 then raise exception 'NG: 消したサイトの一覧が返らない (%)', r; end if;
  if not exists (select 1 from public.laruhp_site_tombstones where site_id = x1 and slug = 'set-check-x') then raise exception 'NG: 消したサイトの控えが無い'; end if;
  if not exists (select 1 from public.sites where id = y1) then raise exception 'NG: ほかの会社のサイトまで消えた'; end if;
  begin
    perform public.laruhp_create_site('cmp_ex', b, 5, 'Z', 'set-check-z', null, '[]', '{}', '{}');
    raise exception 'NG: 消した会社にサイトを作れた';
  exception when others then
    if sqlerrm <> 'company_deleted' then raise; end if;
  end;
  if public.laruhp_token_allowed(b, 'cmp_ex', now() + interval '1 minute') then raise exception 'NG: 消した会社のトークンを受けた'; end if;
  if not public.laruhp_token_allowed(b, 'cmp_ey', now()) then raise exception 'NG: ほかの会社のトークンまで受けなくなった'; end if;
  -- 同じ会社の削除が別の jti でもう一度届いても、同じ結果（エラーにしない）
  r := public.laruhp_security_event('jti-c2', 'company-deleted', now(), 'cmp_ex', null, null);
  if (r->>'ok')::boolean is not true then raise exception 'NG: 2 度目の会社の削除で失敗した'; end if;

  -- 5. 知らない種類は控えるだけ。形の崩れた知らせは止める
  r := public.laruhp_security_event('jti-x1', 'unknown', now(), null, null, null, '{"type":"https://larubot.tokyo/events/new"}');
  if (r->>'ok')::boolean is not true then raise exception 'NG: 知らない種類の知らせを受けない'; end if;
  begin
    perform public.laruhp_security_event('jti-bad', 'company-deleted', now(), null, null, null);
    raise exception 'NG: 会社の無い会社の削除を受けた';
  exception when others then
    if sqlerrm <> 'invalid_security_event' then raise; end if;
  end;

  -- 6. 古い控えを消す（知らせは 30 日）
  update public.laruhp_security_events set received_at = now() - interval '31 days' where jti = 'jti-m1';
  r := public.laruhp_security_events_prune();
  if exists (select 1 from public.laruhp_security_events where jti = 'jti-m1') then raise exception 'NG: 30 日を過ぎた知らせの控えが消えない'; end if;
  if not exists (select 1 from public.laruhp_security_events where jti = 'jti-c1') then raise exception 'NG: 新しい控えまで消えた'; end if;
  execute 'reset role';

  -- 7. 利用者のトークンでは、知らせの表も関数も使えない
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims',
    json_build_object('sub', b, 'role', 'authenticated', 'cid', 'cmp_ey', 'perm', 'admin')::text, true);
  begin
    perform public.laruhp_security_event('jti-evil', 'company-deleted', now(), 'cmp_ey', null, null);
    raise exception 'NG: 利用者が知らせを作れた';
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from public.laruhp_token_revocations;
    raise exception 'NG: 利用者がトークンの取り消しの表を読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;
rollback;
select 'OK|larubot からの知らせ（同じ jti の 2 回目・届く順番の入れ替わり・会社の削除・所属の変更・利用者の削除・古い控えの掃除・利用者は使えない）';

-- ── F. HP の契約は会社のもの（90 の 11）───────────────────────────────────────
begin;
do $$
declare
  a uuid := '77777777-7777-5777-8777-777777777777';  -- 会社 PX の人
  n int;
  s text;
begin
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.laruhp_ensure_profile(a, 701, 'px@example.com', 'cmp_px');
  insert into public.laruhp_company_plans (cid, plan, subscription_status, billing_sub) values ('cmp_px', 'standard', 'active', a);
  insert into public.laruhp_company_plans (cid, plan, subscription_status) values ('cmp_py', 'premium', 'active');
  execute 'reset role';

  execute 'set local role authenticated';
  -- 1. 会社の人（readonly でも）は自分の会社の契約を読める。ほかの会社のものは見えない
  perform set_config('request.jwt.claims',
    json_build_object('sub', a, 'role', 'authenticated', 'cid', 'cmp_px', 'perm', 'readonly')::text, true);
  select count(*) into n from public.laruhp_company_plans;
  select subscription_status into s from public.laruhp_company_plans where cid = 'cmp_px';
  if n <> 1 or s is distinct from 'active' then raise exception 'NG: 会社の人に自分の会社の契約だけが見えるのではない (%)', n; end if;
  -- 2. 利用者のトークンでは、契約を書けない（admin でも）
  perform set_config('request.jwt.claims',
    json_build_object('sub', a, 'role', 'authenticated', 'cid', 'cmp_px', 'perm', 'admin')::text, true);
  begin
    update public.laruhp_company_plans set subscription_status = 'active', plan = 'premium' where cid = 'cmp_px';
    raise exception 'NG: 利用者が会社の契約を書き換えられた';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.laruhp_company_plans (cid, plan, subscription_status) values ('cmp_pz', 'premium', 'active');
    raise exception 'NG: 利用者が会社の契約を作れた';
  exception when insufficient_privilege then null;
  end;
  -- 3. 会社なしのトークンには何も見えない
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  select count(*) into n from public.laruhp_company_plans;
  if n <> 0 then raise exception 'NG: 会社なしのトークンで契約が見えた'; end if;
  execute 'reset role';

  -- 4. ログインしていない要求には見えない
  execute 'set local role anon';
  perform set_config('request.jwt.claims', '', true);
  begin
    select count(*) into n from public.laruhp_company_plans;
    if n <> 0 then raise exception 'NG: anon に会社の契約が見えた'; end if;
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;
rollback;
select 'OK|HP の契約は会社のもの（会社の人は自分の会社の分だけ読める・利用者は書けない・会社なし／anon には見えない）';

-- ── G. Web のログインのセッション（90 の 12）──────────────────────────────────
begin;
do $$
declare
  a uuid := '88888888-8888-5888-8888-888888888888';
  n int;
  r jsonb;
begin
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.laruhp_ensure_profile(a, 801, 'ws@example.com', 'cmp_ws');
  insert into public.laruhp_web_sessions (id, sub, cid, refresh_enc, expires_at)
  values (repeat('a', 64), a, 'cmp_ws', 'enc', now() + interval '1 day'),
         (repeat('b', 64), a, 'cmp_ws', 'enc', now() - interval '1 minute');
  -- 1. id は SHA-256 の形だけ（cookie の値そのものは置けない）
  begin
    insert into public.laruhp_web_sessions (id, sub, refresh_enc, expires_at) values ('raw-cookie-value', a, 'enc', now() + interval '1 day');
    raise exception 'NG: SHA-256 でない id でセッションを置けた';
  exception when check_violation then null;
  end;
  -- 2. 掃除で、期限の切れたセッションだけが消える
  r := public.laruhp_security_events_prune();
  if (r->>'web_sessions')::int <> 1 or not exists (select 1 from public.laruhp_web_sessions where id = repeat('a', 64)) then
    raise exception 'NG: 掃除で期限の切れたセッションだけが消えるのではない (%)', r;
  end if;
  execute 'reset role';

  -- 3. 利用者のトークン（本人でも）・anon は、セッションの表を読めない（トークンの控えを見せない）
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims',
    json_build_object('sub', a, 'role', 'authenticated', 'cid', 'cmp_ws', 'perm', 'admin')::text, true);
  begin
    select count(*) into n from public.laruhp_web_sessions;
    raise exception 'NG: 利用者がセッションの表を読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  execute 'set local role anon';
  perform set_config('request.jwt.claims', '', true);
  begin
    select count(*) into n from public.laruhp_web_sessions;
    raise exception 'NG: anon がセッションの表を読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';

  -- 4. 人の profiles を消すと、その人のセッションも消える（利用者の削除の知らせ）
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  delete from public.profiles where id = a;
  select count(*) into n from public.laruhp_web_sessions where sub = a;
  if n <> 0 then raise exception 'NG: profiles を消してもセッションが残った'; end if;
  execute 'reset role';
end $$;
rollback;
select 'OK|Web のログインのセッション（id は SHA-256 だけ・期限切れは掃除で消える・利用者と anon は読めない・人を消すとセッションも消える）';

-- ── H. 会社ごと・月ごとの利用の枠（90 の 13）─────────────────────────────────
begin;
do $$
declare
  a uuid := '99999999-9999-5999-8999-999999999999';
  r jsonb;
  n int;
begin
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  -- 1. 上限に届くまでは通して足す。届いたら（最後の 1 回で超えていても）足さずに断る
  r := public.laruhp_claim_usage_budget('cmp_fb', 'ai', 100, 150);
  if not (r->>'ok')::boolean or (r->>'used')::int <> 100 then raise exception 'NG: 1 回目が足せない (%)', r; end if;
  r := public.laruhp_claim_usage_budget('cmp_fb', 'ai', 100, 150);
  if not (r->>'ok')::boolean or (r->>'used')::int <> 200 then raise exception 'NG: 届く前の 1 回が通らない (%)', r; end if;
  r := public.laruhp_claim_usage_budget('cmp_fb', 'ai', 0, 150);
  if (r->>'ok')::boolean or (r->>'used')::int <> 200 then raise exception 'NG: 上限に届いたあとに通った (%)', r; end if;
  -- 2. 見るだけ（0）は足さない。使ったあとの実際の額は、上限に関係なく足す
  r := public.laruhp_claim_usage_budget('cmp_fb2', 'ai', 0, 150);
  if not (r->>'ok')::boolean or (r->>'used')::int <> 0 then raise exception 'NG: 見るだけで足した (%)', r; end if;
  perform public.laruhp_add_usage_budget('cmp_fb2', 'ai', 149);
  r := public.laruhp_claim_usage_budget('cmp_fb2', 'ai', 0, 150);
  if not (r->>'ok')::boolean or (r->>'used')::int <> 149 then raise exception 'NG: 使ったあとの額が足されていない (%)', r; end if;
  perform public.laruhp_add_usage_budget('cmp_fb2', 'ai', 30);
  r := public.laruhp_claim_usage_budget('cmp_fb2', 'ai', 0, 150);
  if (r->>'ok')::boolean or (r->>'used')::int <> 179 then raise exception 'NG: 実際の額で上限に届いたのに通った (%)', r; end if;
  -- 3. 上限が 0 なら行を作らずに断る
  r := public.laruhp_claim_usage_budget('cmp_fb4', 'ai', 0, 0);
  if (r->>'ok')::boolean or exists (select 1 from public.laruhp_usage_budget where cid = 'cmp_fb4') then raise exception 'NG: 上限 0 で通った (%)', r; end if;
  -- 4. 会社ごと・種類ごとに別に数える
  r := public.laruhp_claim_usage_budget('cmp_fb3', 'ai', 10, 150);
  if (r->>'used')::int <> 10 then raise exception 'NG: ほかの会社の分と混ざった (%)', r; end if;
  r := public.laruhp_claim_usage_budget('cmp_fb', 'upload', 1, 100);
  if not (r->>'ok')::boolean or (r->>'used')::int <> 1 then raise exception 'NG: 写真の枚数が AI の額と混ざった (%)', r; end if;
  -- 5. 月は日本時間の 1 日から。3 か月より前の行は、その会社が数えるときに消える
  if (r->>'month')::date <> date_trunc('month', now() at time zone 'Asia/Tokyo')::date then raise exception 'NG: 月が日本時間の 1 日でない (%)', r; end if;
  insert into public.laruhp_usage_budget (cid, month, kind, used) values ('cmp_fb', (date_trunc('month', now() at time zone 'Asia/Tokyo') - interval '6 months')::date, 'ai', 5);
  perform public.laruhp_claim_usage_budget('cmp_fb', 'upload', 1, 100);
  select count(*) into n from public.laruhp_usage_budget where cid = 'cmp_fb' and month < (date_trunc('month', now() at time zone 'Asia/Tokyo') - interval '3 months')::date;
  if n <> 0 then raise exception 'NG: 古い月の行が消えない'; end if;
  -- 6. おかしな値は受けない
  begin
    perform public.laruhp_claim_usage_budget('cmp_fb', 'other', 1, 100);
    raise exception 'NG: 知らない種類を受けた';
  exception when raise_exception then
    if sqlerrm <> 'invalid_budget' then raise; end if;
  end;
  begin
    perform public.laruhp_add_usage_budget('cmp_fb', 'ai', 0);
    raise exception 'NG: 使ったあとに 0 を足せた';
  exception when raise_exception then
    if sqlerrm <> 'invalid_budget' then raise; end if;
  end;
  begin
    perform public.laruhp_claim_usage_budget('cmp_fb', 'ai', -5, 100);
    raise exception 'NG: 負の額で減らせた';
  exception when raise_exception then
    if sqlerrm <> 'invalid_budget' then raise; end if;
  end;
  execute 'reset role';

  -- 7. 利用者のトークン・anon は、表も関数も使えない（会社の枠を自分で書き換えられない）
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims',
    json_build_object('sub', a, 'role', 'authenticated', 'cid', 'cmp_fb', 'perm', 'admin')::text, true);
  begin
    select count(*) into n from public.laruhp_usage_budget;
    raise exception 'NG: 利用者が枠の表を読めた';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.laruhp_claim_usage_budget('cmp_fb', 'ai', 0, 1000000);
    raise exception 'NG: 利用者が枠の関数を呼べた';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.laruhp_add_usage_budget('cmp_fb', 'ai', 1);
    raise exception 'NG: 利用者が枠に足せた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  execute 'set local role anon';
  perform set_config('request.jwt.claims', '', true);
  begin
    select count(*) into n from public.laruhp_usage_budget;
    raise exception 'NG: anon が枠の表を読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;
rollback;
select 'OK|会社ごと・月ごとの利用の枠（届くまで通す・届いたら断る・使ったあとの実際の額を足す・上限 0・会社と種類ごと・日本時間の月・古い月を消す・利用者と anon は使えない）';

-- ── I. アプリ内課金の控え（90 の 14）───────────────────────────────────────────
begin;
do $$
declare
  a uuid := 'aaaaaaaa-aaaa-5aaa-8aaa-aaaaaaaaaaaa';
  t1 uuid;
  t2 uuid;
  n int;
begin
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.laruhp_ensure_profile(a, 901, 'iap@example.com', 'cmp_iap');
  -- 1. 会社×人の札は 1 つ（2 回目は同じ札）
  insert into public.laruhp_store_accounts (cid, sub) values ('cmp_iap', a) returning token into t1;
  insert into public.laruhp_store_accounts (cid, sub) values ('cmp_iap', a) on conflict (cid, sub) do update set cid = excluded.cid returning token into t2;
  if t1 <> t2 then raise exception 'NG: 同じ会社×人の札が 2 つできた'; end if;
  -- 2. store_ref は SHA-256 の形だけ（ストアの ID そのものは置けない）
  begin
    insert into public.laruhp_store_subscriptions (store_ref, store, cid, owner, product, store_product, source_id, state, environment, event_at)
    values ('2000000000000001', 'apple', 'cmp_iap', 'larubot', 'bot.starter.monthly', 'jp.laruvisona.laru.bot.starter.monthly', '2000000000000001', 'active', 'sandbox', now());
    raise exception 'NG: SHA-256 でない store_ref を置けた';
  exception when check_violation then null;
  end;
  insert into public.laruhp_store_subscriptions (store_ref, store, cid, sub, owner, product, store_product, source_id, state, environment, event_at)
  values (repeat('c', 64), 'apple', 'cmp_iap', a, 'larubot', 'bot.starter.monthly', 'jp.laruvisona.laru.bot.starter.monthly', '2000000000000001', 'active', 'sandbox', now());
  -- 3. LARU HP の契約に、払われている所（既定は Stripe）
  insert into public.laruhp_company_plans (cid, plan, subscription_status) values ('cmp_iap', 'hp', 'active');
  select count(*) into n from public.laruhp_company_plans where cid = 'cmp_iap' and billing_source = 'stripe' and store_ref is null;
  if n <> 1 then raise exception 'NG: 契約の払われている所の既定が Stripe でない'; end if;
  -- 4. 買った人の profiles を消しても、定期購入の控えは残る（会社のもの）。札は消える
  delete from public.profiles where id = a;
  select count(*) into n from public.laruhp_store_subscriptions where store_ref = repeat('c', 64) and sub is null;
  if n <> 1 then raise exception 'NG: 人を消すと定期購入の控えが消えた'; end if;
  select count(*) into n from public.laruhp_store_accounts where token = t1;
  if n <> 0 then raise exception 'NG: 人を消しても札が残った'; end if;
  execute 'reset role';
  -- 5. 利用者のトークン・anon は読めない
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated', 'cid', 'cmp_iap', 'perm', 'admin')::text, true);
  begin
    select count(*) into n from public.laruhp_store_subscriptions;
    raise exception 'NG: 利用者が定期購入の控えを読めた';
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from public.laruhp_store_accounts;
    raise exception 'NG: 利用者が購入の札を読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  execute 'set local role anon';
  perform set_config('request.jwt.claims', '', true);
  begin
    select count(*) into n from public.laruhp_store_credits;
    raise exception 'NG: anon が追加の件数の控えを読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;
rollback;
select 'OK|アプリ内課金の控え（会社×人の札は 1 つ・store_ref は SHA-256 だけ・契約の払われている所・人を消しても控えは残る・利用者と anon は読めない）';

-- ── J. 予約の事前決済の入金先は、会社の口座（90 の 15）──────────────────────────────
begin;
do $$
declare
  a uuid := 'bbbbbbbb-bbbb-5bbb-8bbb-bbbbbbbbbbbb';
  r jsonb;
  site uuid;
  n int;
  def text;
begin
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.laruhp_ensure_profile(a, 902, 'book@example.com', 'cmp_book');
  r := public.laruhp_create_site('cmp_book', a, 1, '予約のサイト', 'newdb-check-book', null, '[]', '{}', '{}');
  site := (r->'site'->>'id')::uuid;
  -- 1. 会社の口座の控えが無いと、事前決済にできない（作った人の口座が使える状態でも、そちらは見ない）
  insert into public.hp_payment_accounts (user_id, account_id, livemode, charges_enabled, payouts_enabled) values (a, 'acct_person1', false, true, true);
  begin
    perform public.hp_schedule_configure(site, 'cmp_book', '{"paymentMode":"prepay","enabled":false}', 0);
    raise exception 'NG: 会社の口座が無いのに事前決済にできた';
  exception when raise_exception then
    if sqlerrm <> 'payment_unavailable' then raise; end if;
  end;
  -- 2. 会社の口座の控えが、決済も入金もできるときだけ、事前決済にできる
  insert into public.hp_company_payment_accounts (company_public_id, account_id, livemode, charges_enabled, payouts_enabled)
  values ('cmp_book', 'acct_company1', false, true, false);
  begin
    perform public.hp_schedule_configure(site, 'cmp_book', '{"paymentMode":"prepay","enabled":false}', 0);
    raise exception 'NG: 入金ができない会社の口座で、事前決済にできた';
  exception when raise_exception then
    if sqlerrm <> 'payment_unavailable' then raise; end if;
  end;
  update public.hp_company_payment_accounts set payouts_enabled = true where company_public_id = 'cmp_book';
  r := public.hp_schedule_configure(site, 'cmp_book', '{"paymentMode":"prepay","enabled":false}', 0);
  if (r->>'version')::int is distinct from 1 then raise exception 'NG: 会社の口座で事前決済にできない (%)', r; end if;
  -- 3. 口座の ID は acct_ の形だけ
  begin
    update public.hp_company_payment_accounts set account_id = 'not-an-account' where company_public_id = 'cmp_book';
    raise exception 'NG: acct_ の形でない口座の ID を置けた';
  exception when check_violation then null;
  end;
  -- 4. 予約の受付（hp_schedule_book）も、会社の口座の控えを読む（人ごとの口座は読まない）
  def := pg_get_functiondef('public.hp_schedule_book(uuid,jsonb,text,text)'::regprocedure);
  if strpos(def, 'from hp_company_payment_accounts k join sites s on s.company_public_id = k.company_public_id') = 0
     or strpos(def, 'hp_payment_accounts m') > 0 then
    raise exception 'NG: 予約の受付が、会社の口座の控えを読んでいない';
  end if;
  execute 'reset role';
  -- 5. 利用者のトークン・anon は読めない
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated', 'cid', 'cmp_book', 'perm', 'admin')::text, true);
  begin
    select count(*) into n from public.hp_company_payment_accounts;
    raise exception 'NG: 利用者が会社の口座の控えを読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  execute 'set local role anon';
  perform set_config('request.jwt.claims', '', true);
  begin
    select count(*) into n from public.hp_company_payment_accounts;
    raise exception 'NG: anon が会社の口座の控えを読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;
rollback;
select 'OK|予約の事前決済の入金先は会社の口座（控えが無い・入金できない口座では事前決済にできない・人ごとの口座は見ない・acct_ の形だけ・利用者と anon は読めない）';

-- ── K. 代理店の設定は会社ごと（90 の 16）──────────────────────────────
begin;
do $$
declare
  n int;
begin
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  -- 1. 会社ごとに 1 行。色は #rrggbb・ロゴは https・管理ドメインは小文字のホスト名だけ
  insert into public.laruhp_company_brand (cid, brand_name, logo_url, accent, admin_domain)
  values ('cmp_agency1', '〇〇制作所', 'https://example.com/logo.png', '#0369a1', 'admin.example.com');
  begin
    insert into public.laruhp_company_brand (cid, accent) values ('cmp_agency2', 'blue');
    raise exception 'NG: #rrggbb でない色を置けた';
  exception when check_violation then null;
  end;
  begin
    insert into public.laruhp_company_brand (cid, logo_url) values ('cmp_agency2', 'http://example.com/logo.png');
    raise exception 'NG: https でないロゴを置けた';
  exception when check_violation then null;
  end;
  begin
    insert into public.laruhp_company_brand (cid, admin_domain) values ('cmp_agency2', 'Admin.Example.com/path');
    raise exception 'NG: ホスト名でない管理ドメインを置けた';
  exception when check_violation then null;
  end;
  -- 2. 管理ドメインは、ほかの会社と重ならない
  begin
    insert into public.laruhp_company_brand (cid, admin_domain) values ('cmp_agency2', 'admin.example.com');
    raise exception 'NG: ほかの会社と同じ管理ドメインを置けた';
  exception when unique_violation then null;
  end;
  -- 3. 変えると updated_at が付け直される（同じトランザクションの中では now() が変わらないので、トリガーがあるかを見る）
  if not exists (select 1 from pg_trigger where tgrelid = 'public.laruhp_company_brand'::regclass and tgname = 'laruhp_company_brand_updated_at') then
    raise exception 'NG: updated_at のトリガーが無い';
  end if;
  -- 4. 管理ドメインのセッションの印（lock_cid）を置ける
  if not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'laruhp_web_sessions' and column_name = 'lock_cid') then
    raise exception 'NG: laruhp_web_sessions に lock_cid が無い';
  end if;
  execute 'reset role';
  -- 5. 利用者のトークン・anon は読めない
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', 'bbbbbbbb-bbbb-5bbb-8bbb-bbbbbbbbbbbb', 'role', 'authenticated', 'cid', 'cmp_agency1', 'perm', 'admin')::text, true);
  begin
    select count(*) into n from public.laruhp_company_brand;
    raise exception 'NG: 利用者が代理店の設定を読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  execute 'set local role anon';
  perform set_config('request.jwt.claims', '', true);
  begin
    select count(*) into n from public.laruhp_company_brand;
    raise exception 'NG: anon が代理店の設定を読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;
rollback;
select 'OK|代理店の設定は会社ごと（色・ロゴ・ホスト名の形・管理ドメインはほかの会社と重ならない・updated_at・セッションの lock_cid・利用者と anon は読めない）';

-- ── L. 運営のメモは会社ごと・会社の人には見せない（90 の 17）──────────────────────────────
begin;
do $$
declare n int;
begin
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  insert into public.laruhp_company_admin_notes (cid, notes) values ('cmp_note1', '請求の相談あり');
  begin
    insert into public.laruhp_company_admin_notes (cid, notes) values ('cmp_note2', repeat('あ', 2001));
    raise exception 'NG: 2000 字を超えるメモを置けた';
  exception when check_violation then null;
  end;
  execute 'reset role';
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', 'bbbbbbbb-bbbb-5bbb-8bbb-bbbbbbbbbbbb', 'role', 'authenticated', 'cid', 'cmp_note1', 'perm', 'admin')::text, true);
  begin
    select count(*) into n from public.laruhp_company_admin_notes;
    raise exception 'NG: 会社の人が運営のメモを読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
  execute 'set local role anon';
  perform set_config('request.jwt.claims', '', true);
  begin
    select count(*) into n from public.laruhp_company_admin_notes;
    raise exception 'NG: anon が運営のメモを読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;
rollback;
select 'OK|運営のメモは会社ごと（2000 字まで・会社の人と anon は読めない）';

-- ── M. アプリの通知：端末ごとの会社（90 の 18）──────────────────────────────
begin;
do $$
declare n int; ok boolean; a uuid := 'aaaaaaaa-0018-5aaa-8aaa-aaaaaaaaaaaa'; b uuid := 'bbbbbbbb-0018-5bbb-8bbb-bbbbbbbbbbbb';
begin
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.laruhp_ensure_profile(a, 91801, 'push-a@example.com', 'cmp_p1');
  perform public.laruhp_ensure_profile(b, 91802, 'push-b@example.com', 'cmp_p2');
  perform public.claim_hp_app_push_token(a, 'tok-push-check-0001', 'ios');
  ok := public.laruhp_note_push_company(a, 'tok-push-check-0001', 'cmp_p1');
  if not ok then raise exception 'NG: 自分の端末に会社を控えられない'; end if;
  ok := public.laruhp_note_push_company(a, 'tok-push-check-0001', 'cmp_p1');   -- 2 回目は同じ 1 行
  ok := public.laruhp_note_push_company(a, 'tok-push-check-0001', 'cmp_p3');   -- 会社を切り替えたら足す
  select count(*) into n from public.laruhp_push_companies where user_id = a;
  if n <> 2 then raise exception 'NG: 会社の控えが % 行（2 のはず）', n; end if;
  if public.laruhp_note_push_company(a, 'tok-push-check-0001', 'bad cid') then raise exception 'NG: 形の違う会社を控えた'; end if;
  if public.laruhp_note_push_company(b, 'tok-push-check-0001', 'cmp_p2') then raise exception 'NG: 人の端末に会社を控えた'; end if;
  -- 別の人がその端末で入り直した：前の人の会社は外れる
  perform public.claim_hp_app_push_token(b, 'tok-push-check-0001', 'ios');
  ok := public.laruhp_note_push_company(b, 'tok-push-check-0001', 'cmp_p2');
  select count(*) into n from public.laruhp_push_companies where user_id = a;
  if n <> 0 then raise exception 'NG: 前の人の会社が残った（% 行）', n; end if;
  select count(*) into n from public.laruhp_push_companies where user_id = b and cid = 'cmp_p2';
  if n <> 1 then raise exception 'NG: 入り直した人の会社が無い'; end if;
  -- 通知の種類ごとの受け取り：決めた種類だけ。人を消すと消える
  insert into public.laruhp_push_prefs (user_id, muted) values (b, array['booking','hp_order']);
  begin
    insert into public.laruhp_push_prefs (user_id, muted) values (a, array['everything']);
    raise exception 'NG: 知らない種類を受け取りの設定に入れられた';
  exception when check_violation then null;
  end;
  -- 端末を外すと、会社の控えも消える
  delete from public.hp_app_push_tokens where token = 'tok-push-check-0001';
  select count(*) into n from public.laruhp_push_companies where user_id = b;
  if n <> 0 then raise exception 'NG: 端末を外しても会社の控えが残った'; end if;
  execute 'reset role';
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated', 'cid', 'cmp_p2', 'perm', 'admin')::text, true);
  begin
    select count(*) into n from public.laruhp_push_companies;
    raise exception 'NG: 利用者が端末の会社の控えを読めた';
  exception when insufficient_privilege then null;
  end;
  begin
    perform public.laruhp_note_push_company(b, 'tok-push-check-0002', 'cmp_p2');
    raise exception 'NG: 利用者が控えの関数を呼べた';
  exception when insufficient_privilege then null;
  end;
  begin
    select count(*) into n from public.laruhp_push_prefs;
    raise exception 'NG: 利用者が通知の受け取りの設定を読めた';
  exception when insufficient_privilege then null;
  end;
  execute 'reset role';
end $$;
rollback;
select 'OK|アプリの通知：端末ごとの会社（同じ会社は 1 行・切り替えで足す・別の人が入り直すと前の人の分は外す・端末を外すと消える）・種類ごとの受け取り（決めた種類だけ）・利用者は読めない';

-- ── N. LARU の紹介（90 の 19）と、予約の入り口（90 の 20）──────────────────────────
begin;
do $$
declare v text; n int; j jsonb; m1 date := date_trunc('month', now() at time zone 'Asia/Tokyo')::date; a uuid := 'aaaaaaaa-0019-5aaa-8aaa-aaaaaaaaaaaa'; b uuid := 'bbbbbbbb-0019-5bbb-8bbb-bbbbbbbbbbbb';
begin
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.laruhp_ensure_profile(a, 91901, 'ref-a@example.com', 'cmp_r1');
  perform public.laruhp_ensure_profile(b, 91902, 'ref-b@example.com', 'cmp_r9');
  insert into public.laruhp_ref_members (cid, sub, name, email, terms) values ('cmp_r1', a, '紹介 はなこ', 'ref-a@example.com', 't1'), ('cmp_r2', null, '別の人', 'ref-c@example.com', 't1');
  -- 文字：取れる・ほかの人の文字は取れない・変えても前の文字は残る
  if public.laruhp_ref_set_code('cmp_r1', 'hanako') <> 'ok' or public.laruhp_ref_set_code('cmp_r2', 'hanako') <> 'taken' or public.laruhp_ref_set_code('cmp_r1', 'Bad Code') <> 'invalid'
     or public.laruhp_ref_set_code('cmp_none', 'nobody') <> 'no_member' then raise exception 'NG: 紹介リンクの文字の決まり'; end if;
  if public.laruhp_ref_set_code('cmp_r1', 'hanako-blog') <> 'ok' or public.laruhp_ref_set_code('cmp_r2', 'betsu') <> 'ok' then raise exception 'NG: 文字を変えられない'; end if;
  select count(*) into n from public.laruhp_ref_codes where cid = 'cmp_r1' and current; if n <> 1 then raise exception 'NG: いまの文字が % 個', n; end if;
  -- 押された：前の文字でも数える・知らない文字は null・数えないときは足さない
  if public.laruhp_ref_click('hanako', true) <> 'cmp_r1' or public.laruhp_ref_click('hanako-blog', true) <> 'cmp_r1' or public.laruhp_ref_click('hanako', false) <> 'cmp_r1' or public.laruhp_ref_click('nai', true) is not null then raise exception 'NG: 押された数'; end if;
  select x.n into n from public.laruhp_ref_clicks x where x.cid = 'cmp_r1'; if n <> 2 then raise exception 'NG: 押された数が %（2 のはず）', n; end if;
  -- 来た：自分・自分の会社・日がたちすぎ・前に払ったことのある会社は数えない。最後に押したリンクの人になる
  if public.laruhp_ref_join('cmp_r1', b, 'hanako', now(), 90) <> 'own' or public.laruhp_ref_join('cmp_x1', a, 'hanako', now(), 90) <> 'own' or public.laruhp_ref_join('cmp_x1', b, 'hanako', now() - interval '91 days', 90) <> 'expired'
     or public.laruhp_ref_join('cmp_x1', b, 'nai', now(), 90) <> 'no_member' then raise exception 'NG: 数えない相手'; end if;
  insert into public.laruhp_company_plans (cid, plan, subscription_status, contract_starts_at) values ('cmp_old', 'hp', 'canceled', now() - interval '400 days');
  if public.laruhp_ref_join('cmp_old', b, 'hanako', now(), 90) <> 'not_new' then raise exception 'NG: 前に払ったことのある会社を数えた'; end if;
  v := public.laruhp_ref_join('cmp_x1', b, 'hanako', now() - interval '3 days', 90); v := v || public.laruhp_ref_join('cmp_x1', b, 'betsu', now() - interval '1 day', 90) || public.laruhp_ref_join('cmp_x1', b, 'hanako', now() - interval '2 days', 90);
  if v <> 'okokok' or (select member_cid from public.laruhp_ref_customers where cid = 'cmp_x1') <> 'cmp_r2' then raise exception 'NG: 最後に押したリンクの人にならない'; end if;
  v := public.laruhp_ref_join('cmp_x1', b, 'hanako', now(), 90);
  -- 払った：20%・12 か月・同じ支払いは 1 回・払ったあとは紹介した人が替わらない
  if public.laruhp_ref_paid('cmp_nai', 'stripe', 'in_0', 'hp', 1980, now(), 20, 12) <> 'none' then raise exception 'NG: 紹介でない会社の支払い'; end if;
  if public.laruhp_ref_paid('cmp_x1', 'stripe', 'in_1', 'hp', 1980, now() - interval '40 days', 20, 12) <> 'ok' or public.laruhp_ref_paid('cmp_x1', 'stripe', 'in_1', 'hp', 1980, now(), 20, 12) <> 'same'
     or public.laruhp_ref_paid('cmp_x1', 'stripe', 'in_2', 'hp', 1980, now() + interval '11 months', 20, 12) <> 'ended' then raise exception 'NG: 支払いの数え方'; end if;
  if (select reward from public.laruhp_ref_rewards where source_ref = 'in_1') <> 396 then raise exception 'NG: 20%% の額'; end if;
  v := public.laruhp_ref_join('cmp_x1', b, 'betsu', now() + interval '1 minute', 90);
  if (select member_cid from public.laruhp_ref_customers where cid = 'cmp_x1') <> 'cmp_r1' then raise exception 'NG: 払ったあとに紹介した人が替わった'; end if;
  if public.laruhp_ref_paid('cmp_x1', 'app_store', 's1:2027', 'bot', 49818, now() - interval '35 days', 20, 12) <> 'ok' then raise exception 'NG: アプリの支払い'; end if;
  -- 返金：もとの額まで・同じ返金は 1 回
  if public.laruhp_ref_refund('stripe', 'in_1', 're_1', 990, now() - interval '34 days') <> 'ok' or public.laruhp_ref_refund('stripe', 'in_1', 're_1', 990, now()) <> 'same' or public.laruhp_ref_refund('stripe', 'in_1', 're_2', 5000, now() - interval '34 days') <> 'ok'
     or public.laruhp_ref_refund('stripe', 'in_1', 're_3', 100, now()) <> 'same' or public.laruhp_ref_refund('stripe', 'in_9', 're_9', 100, now()) <> 'none' then raise exception 'NG: 返金'; end if;
  if (select sum(reward) from public.laruhp_ref_rewards where source = 'stripe') <> 0 then raise exception 'NG: 全部返したのに報酬が残った'; end if;
  -- しめる：最低の額に届いた人だけ・2 回流しても 1 行・翌月末・止めている人は held
  select count(*) into n from public.laruhp_ref_close(m1, 10000); if n <> 0 then raise exception 'NG: 最低の額に届かないのに振込ができた'; end if;
  select count(*) into n from public.laruhp_ref_close(m1, 5000); if n <> 1 then raise exception 'NG: 振込の行が % 行', n; end if;
  select count(*) into n from public.laruhp_ref_close(m1, 1); if n <> 0 then raise exception 'NG: もう一度しめたら増えた'; end if;
  if (select amount from public.laruhp_ref_payouts where cid = 'cmp_r1') <> 9963 or (select due_on from public.laruhp_ref_payouts where cid = 'cmp_r1') <> (m1 + interval '2 months' - interval '1 day')::date then raise exception 'NG: 振込の額か日'; end if;
  j := public.laruhp_ref_summary('cmp_r1');
  if (j->>'waiting')::int <> 0 or (j->>'joined')::int <> 1 or (j->'clicks'->>'total')::int <> 2 or jsonb_array_length(j->'payouts') <> 1 or j::text like '%cmp_x1%' then raise exception 'NG: 画面に出す数 %', j; end if;
  begin
    update public.laruhp_ref_payouts set state = 'paid' where cid = 'cmp_r1'; raise exception 'NG: 払った日の無い「払った」';
  exception when check_violation then null; end;
  -- 参加者の会社が消えたら、控えは消える。払った記録は残る
  delete from public.laruhp_ref_members where cid = 'cmp_r1';
  select (select count(*) from public.laruhp_ref_rewards) + (select count(*) from public.laruhp_ref_customers) + (select count(*) from public.laruhp_ref_codes where code like 'hanako%') into n; if n <> 0 then raise exception 'NG: 参加者を消しても控えが % 行残った', n; end if;
  select count(*) into n from public.laruhp_ref_payouts where cid = 'cmp_r1'; if n <> 1 then raise exception 'NG: 払った記録が消えた'; end if;
  execute 'reset role';
  execute 'set local role authenticated';
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated', 'cid', 'cmp_r2', 'perm', 'admin')::text, true);
  begin
    select count(*) into n from public.laruhp_ref_members; raise exception 'NG: 利用者が参加者の一覧を読めた';
  exception when insufficient_privilege then null; end;
  begin
    perform public.laruhp_ref_summary('cmp_r1'); raise exception 'NG: 利用者が紹介の関数を呼べた';
  exception when insufficient_privilege then null; end;
  execute 'reset role';
end $$;
rollback;
select 'OK|LARU の紹介（文字・押された数・数えない相手・最後のリンクの人・20% を 12 か月・返金・月のしめ・会社の人には見えない・消えた会社の払った記録は残る）';
select case when exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'hp_appointments' and column_name = 'via' and is_nullable = 'NO') then 'OK|予約の入り口（web・shop・call・chat）' else 'NG|予約の入り口の列が無い' end;

-- ── P. 予約の人数と席の数・予約のページだけの会社（90 の 21）──────────────────────────────
begin;
do $$
declare
  a uuid := 'bbbbbbbb-bbbb-5bbb-8bbb-bbbbbbbbb021';
  day date := (now() at time zone 'Asia/Tokyo')::date + 2;
  week jsonb := '[[{"start":600,"end":720}],[{"start":600,"end":720}],[{"start":600,"end":720}],[{"start":600,"end":720}],[{"start":600,"end":720}],[{"start":600,"end":720}],[{"start":600,"end":720}]]';
  conf jsonb; r jsonb; site uuid; ten timestamptz; din uuid; blk uuid := gen_random_uuid(); k int := 0; said text;
  function_missing boolean;
begin
  execute 'set local role service_role';
  perform set_config('request.jwt.claims', '{"role":"service_role"}', true);
  perform public.laruhp_ensure_profile(a, 921, 'seat@example.com', 'cmp_seat');
  site := (public.laruhp_create_site('cmp_seat', a, 1, '席のお店', 'newdb-check-seat', null, '[]', '{}', '{}')->'site'->>'id')::uuid;
  ten := (day::text || ' 10:00:00+09')::timestamptz;
  conf := jsonb_build_object('enabled', true, 'advanceDays', 30, 'daysOff', '[]'::jsonb, 'leadMinutes', 0, 'step', 60, 'cancelHours', 1, 'weekly', week,
    'staff', jsonb_build_array(jsonb_build_object('id', 's', 'name', '佐藤', 'daysOff', '[]'::jsonb, 'weekly', week)),
    'resources', '[{"id":"t4","name":"4 名席","seats":4},{"id":"t2","name":"2 名席","seats":2,"count":2}]'::jsonb,
    'services', '[{"id":"din","name":"お席の予約","duration":60,"buffer":0,"price":3000,"per":"person","party":4,"staffIds":[],"resourceIds":["t2","t4"],"seat":{"by":"resource"}},
      {"id":"les","name":"教室","duration":60,"buffer":0,"price":1000,"party":3,"staffIds":[],"resourceIds":[],"seat":{"by":"people","max":5}},
      {"id":"grp","name":"貸し切り","duration":60,"buffer":0,"price":0,"staffIds":[],"resourceIds":[],"seat":{"by":"group","max":2}},
      {"id":"cut","name":"カット","duration":60,"buffer":0,"price":5000,"staffIds":["s"],"resourceIds":[]}]'::jsonb);
  r := public.hp_schedule_configure(site, 'cmp_seat', conf, 0);

  -- 1. 公開していないサイトは、受けない。予約のページだけを出すと、受ける
  if exists (select 1 from public.hp_schedule_slots(site, day, 'din', null, null, 2)) then raise exception 'NG: 公開していないのに、空きが出た'; end if;
  update public.sites set settings_json = '{"bookingOnly":true}' where id = site;
  if (select count(*) from public.hp_schedule_slots(site, day, 'din', null, null, 2)) <> 2 then raise exception 'NG: 予約のページだけのサイトで、空きが出ない'; end if;
  -- 前の呼び方（人数なし）でも、同じ答え
  if (select count(*) from public.hp_schedule_slots(p_site => site, p_day => day, p_service => 'cut', p_staff => null, p_ignore => null)) <> 2 then raise exception 'NG: 前の呼び方で読めない'; end if;

  -- 2. 人数に合う、いちばん小さい席から。埋まったら入らない
  create temp table seat_check (n int, svc text, party int, want text, unit text) on commit drop;
  insert into seat_check values (1, 'din', 3, 'ok', 't4'), (2, 'din', 3, 'slot_taken', null), (3, 'din', 2, 'ok', 't2'), (4, 'din', 1, 'ok', 't2#2'), (5, 'din', 1, 'slot_taken', null), (6, 'din', 5, 'party_invalid', null),
    (7, 'les', 3, 'ok', 'les#1,les#2,les#3'), (8, 'les', 3, 'slot_taken', null), (9, 'les', 2, 'ok', 'les#4,les#5'), (10, 'les', null, 'slot_taken', null),
    (11, 'grp', null, 'ok', 'grp#1'), (12, 'grp', 9, 'ok', 'grp#2'), (13, 'grp', null, 'slot_taken', null), (14, 'cut', null, 'ok', 's'), (15, 'cut', null, 'slot_taken', null);
  declare q record; got text; b jsonb;
  begin
    for q in select * from seat_check order by n loop
      begin
        b := public.hp_schedule_book(site, jsonb_build_object('clientKey', gen_random_uuid(), 'configVersion', 1, 'startsAt', ten, 'serviceId', q.svc, 'staffId', '', 'name', '客 ' || q.n, 'email', 'x@example.test', 'party', q.party,
          'answers', case when q.n = 1 then '[{"label":"アレルギー","value":"そば"}]'::jsonb end), repeat('a', 64), lpad(q.n::text, 64, '0'));
        got := 'ok';
      exception when raise_exception then got := sqlerrm; b := null; end;
      if got <> q.want then raise exception 'NG: % 番の答え % （期待 %）', q.n, got, q.want; end if;
      if got = 'ok' then
        select string_agg(unit_id, ',' order by unit_id) into said from public.hp_booking_allocations where appointment_id = (b->>'id')::uuid;
        if said <> q.unit then raise exception 'NG: % 番の席 % （期待 %）', q.n, said, q.unit; end if;
        if q.n = 1 then
          din := (b->>'id')::uuid;
          if (b->>'price')::int <> 9000 or (b->>'party')::int <> 3 or b->'answers'->0->>'value' <> 'そば' or b->>'staff_id' <> '' or b->>'resource_name' <> '4 名席' then raise exception 'NG: 予約の中身 %', b; end if;
        end if;
        if q.n = 12 and b->'party' <> 'null'::jsonb then raise exception 'NG: 人数を聞かないメニューに、人数が付いた'; end if;
      end if;
      k := k + 1;
    end loop;
  end;

  -- 3. 人数を変える：席も料金も変わる。大きい席が要るのに空いていなければ、断る。もとの予約は、そのまま
  r := public.hp_schedule_change(site, din, null, 'cmp_seat', 'party', null, null, 1, 4);
  if (r->>'party')::int <> 4 or (r->>'price')::int <> 12000 or (r->>'revision')::int <> 2 or r->>'resource_id' <> 't4' then raise exception 'NG: 人数の変更 %', r; end if;
  begin
    perform public.hp_schedule_change(site, (select appointment_id from public.hp_booking_allocations where unit_id = 't2#2'), null, 'cmp_seat', 'party', null, null, 1, 3);
    raise exception 'NG: 空いていない席に変わった';
  exception when raise_exception then if sqlerrm <> 'party_full' then raise; end if; end;
  if not exists (select 1 from public.hp_booking_allocations where unit_id = 't2#2') then raise exception 'NG: 断ったのに、席が外れた'; end if;
  -- 4. 日時と人数を一緒に変える（お客さまの鍵でも）
  r := public.hp_schedule_change(site, din, repeat('a', 64), null, 'reschedule', ten + interval '1 hour', '', 2, 2);
  if (r->>'party')::int <> 2 or (r->>'price')::int <> 6000 or r->>'resource_id' <> 't2' or (r->>'starts_at')::timestamptz <> ten + interval '1 hour' then raise exception 'NG: 日時と人数の変更 %', r; end if;
  if (select count(*) from public.hp_booking_events where appointment_id = din and action = 'party') <> 1 then raise exception 'NG: 人数の変更の控えが無い'; end if;
  -- 5. お店全体の「受け付けない時間」：どのメニューも出ない
  insert into public.hp_appointments (id, site_id, client_key, request_hash, token_hash, service_id, service_name, staff_id, staff_name, starts_at, ends_at, occupied_until, price, name, email, status)
  values (blk, site, gen_random_uuid(), repeat('b', 64), repeat('c', 64), 'laru-block', '受け付けない時間', '', '全員', ten + interval '1 hour', ten + interval '2 hours', ten + interval '2 hours', 0, '', '', 'expired');
  insert into public.hp_booking_allocations values (site, blk, 'shop', 'all', tstzrange(ten + interval '1 hour', ten + interval '2 hours', '[)'));
  if exists (select 1 from unnest(array['din', 'les', 'grp', 'cut']) s, lateral public.hp_schedule_slots(site, day, s, null, null, null) z where z.starts_at = ten + interval '1 hour') then raise exception 'NG: 受け付けない時間に、空きが出た'; end if;
  -- 6. 取り消すと、席が戻る。担当者を決めない予約があっても、担当者を消せる
  perform public.hp_schedule_change(site, din, null, 'cmp_seat', 'cancel', null, null, 3);
  if exists (select 1 from public.hp_booking_allocations where appointment_id = din) then raise exception 'NG: 取り消したのに、席が残った'; end if;
  perform public.hp_schedule_change(site, (select appointment_id from public.hp_booking_allocations where kind = 'staff'), null, 'cmp_seat', 'cancel', null, null, 1);
  r := public.hp_schedule_configure(site, 'cmp_seat', jsonb_set(jsonb_set(conf, '{staff}', '[]'), '{services}', (select jsonb_agg(x) from jsonb_array_elements(conf->'services') x where x->>'id' <> 'cut' or exists (select 1 from public.hp_appointments h where h.service_id = 'cut' and h.status = 'confirmed'))), 1);
  if (r->>'version')::int <> 2 then raise exception 'NG: 担当者を消せない'; end if;
  if k <> 15 then raise exception 'NG: 確かめの数 %', k; end if;
  execute 'reset role';
end $$;
rollback;
select 'OK|予約の人数と席（人数に合う小さい席から・同じ席がいくつも・教室の定員・組の数・1 名あたりの料金・人数の変更・お店全体の休み・予約のページだけの会社）';
