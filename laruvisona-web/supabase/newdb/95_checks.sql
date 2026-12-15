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
