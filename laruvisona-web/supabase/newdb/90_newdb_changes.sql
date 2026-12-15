-- ============================================================================
-- Supabase に依存している所を直して、新しい DB（Render Postgres）向けにする。
--
-- build.sh が、Supabase の写し（test-bootstrap.sql ＋ 移行の SQL）の上に当てる。
-- これを当てた DB を pg_dump したものが newdb_schema.sql（新しい DB の SQL の下書き）。
--
-- 直すのは、Supabase に依存している次の 3 か所と、それに付いてくるもの。
--   1. auth.uid()          … HP サービスの内部トークンの sub（利用者の UUID）を読む形にする
--   2. auth.users への参照 … 外部キーを profiles(id) へ付け替え、auth.users を消す
--   3. profiles を作るトリガー（on_auth_user_created）… 消す。
--      代わりに、HP サービスが最初のログインのときに laruhp_ensure_profile() で作る
-- あわせて、関数を呼べる人を「決めて書く」形にそろえる（既定は誰も呼べない）。
-- もう 1 つ、larubot.tokyo 側と決めたこと：サイトは作った人ではなく会社のもの（9）。
-- ============================================================================

begin;

-- ── 0. 本番にあって、リポジトリの SQL に無い列を足す ───────────────────────────
-- 表の写し（schema-snapshot.json）と突き合わせて見つけたもの。Supabase の画面で
-- 足したものと思われる。型は隔離環境の写し（tools/isolated/sql/20_public_schema.sql）に
-- あるものはそれに合わせた。どれも本番の型は未確認（本番の dump で確かめる）。
-- 今のコードが使っていない次のものは入れていない：
--   sites.preview_token・sites.site_type・sites.status、表 blog_posts
alter table public.profiles
  add column if not exists plan text,
  add column if not exists brand_logo_url text,
  add column if not exists google_refresh_token text,
  add column if not exists retention_emails_sent jsonb,
  add column if not exists search_console_site_url text;
alter table public.ai_sessions
  add column if not exists title text,
  add column if not exists updated_at timestamptz default now();

-- ── 1. auth.uid() / auth.role() / auth.jwt() ────────────────────────────────
-- HP サービスが larubot のトークン（ES256・JWKS）を確かめたあと、内部用のトークン
-- （HS256・60 秒・sub＝利用者の UUID・role＝authenticated か service_role）を作る。
-- PostgREST はそれを確かめて request.jwt.claims に入れる。その中身を読む。
-- 本人だけのもの（profiles など）の RLS は、書き換えずにそのまま動く。
-- サイトにつながるものは、9 で「会社（cid）と権限（perm）」で絞る形に付け替える。
create or replace function auth.jwt() returns jsonb
language sql stable set search_path = '' as $$
  select coalesce(nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;

create or replace function auth.uid() returns uuid
language sql stable set search_path = '' as $$
  -- sub が UUID でなければ、ここで失敗する（読み違えて別の人の行を見せない）
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;

create or replace function auth.role() returns text
language sql stable set search_path = '' as $$
  select nullif(auth.jwt() ->> 'role', '')
$$;

revoke all on function auth.jwt(), auth.uid(), auth.role() from public;
grant execute on function auth.jwt(), auth.uid(), auth.role() to anon, authenticated, service_role;

-- ── 2. profiles を larubot の利用者に結びつける列 ─────────────────────────────
-- これまで auth.users（Supabase のログイン）が持っていたものを、profiles に置く。
--   email             … larubot のトークンの email。ログインのたびに HP サービスが更新する
--                       （通知メールの宛先。今は admin.getUserById で取っている 14 か所の代わり）
--   larubot_user_id   … larubot の利用者の数字の ID（トークンの lb_uid）
--   larubot_company_public_id … larubot の会社の public_id（トークンの cid）
--   display_name      … 週次の報告の宛名（今は user_metadata.name）
--   acq_* / referred_by / signup_tracked_at / welcome_sent_at
--                     … 今は Supabase の user_metadata に置いているもの（9 か所）
-- referred_by は、コード（app/api/referral/stats）が profiles から読んでいるのに、
-- リポジトリの SQL にも表の写しにも無い。本番にあるかは未確認。
alter table public.profiles
  add column if not exists email text,
  add column if not exists larubot_user_id bigint,
  add column if not exists larubot_company_public_id text,
  add column if not exists display_name text,
  add column if not exists last_login_at timestamptz,
  add column if not exists referred_by uuid,
  add column if not exists acq_source text,
  add column if not exists acq_medium text,
  add column if not exists acq_campaign text,
  add column if not exists acq_landing text,
  add column if not exists signup_tracked_at timestamptz,
  add column if not exists welcome_sent_at timestamptz;

alter table public.profiles
  add constraint profiles_larubot_user_id_key unique (larubot_user_id),
  add constraint profiles_referred_by_fkey foreign key (referred_by) references public.profiles(id) on delete set null;
create index profiles_email_idx on public.profiles (lower(email));

-- ── 3. auth.users への外部キーを profiles(id) へ付け替える ─────────────────────
-- 消したときの動き（on delete cascade など）は、今と同じにする。
-- profiles 自身の外部キー（profiles.id → auth.users.id）は外すだけ。
do $$
declare r record;
begin
  for r in
    select c.conrelid::regclass as tbl, c.conname, a.attname as col,
           case c.confdeltype when 'c' then 'cascade' when 'n' then 'set null' when 'r' then 'restrict'
                              when 'd' then 'set default' else 'no action' end as on_delete
    from pg_constraint c
    join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
    where c.contype = 'f' and c.confrelid = 'auth.users'::regclass
    order by c.conrelid::regclass::text, c.conname
  loop
    execute format('alter table %s drop constraint %I', r.tbl, r.conname);
    if r.tbl <> 'public.profiles'::regclass then
      execute format('alter table %s add constraint %I foreign key (%I) references public.profiles(id) on delete %s',
                     r.tbl, r.conname, r.col, r.on_delete);
    end if;
  end loop;
end $$;

-- ── 4. Supabase のログインに付いていたものを消す ──────────────────────────────
drop trigger if exists on_auth_user_created on auth.users;
drop function if exists public.handle_new_user();
drop table auth.users;
-- gen_random_uuid() は PostgreSQL 本体のもの。pgcrypto は新しい DB では使わない
drop extension if exists pgcrypto;

-- ── 5. profiles は HP サービスが作る ─────────────────────────────────────────
-- 最初のログインのとき（と、以後のログインのたび）に、HP サービスが service_role で呼ぶ。
-- p_id は larubot の利用者の ID から作った UUID（UUID v5）。同じ人なら毎回同じになる。
-- 同じ p_id で別の larubot の利用者が来たら、取り違えなので止める。
create or replace function public.laruhp_ensure_profile(
  p_id uuid,
  p_larubot_user_id bigint,
  p_email text,
  p_company_public_id text default null,
  p_display_name text default null
) returns public.profiles
language plpgsql security definer set search_path = public as $$
declare v public.profiles;
begin
  if p_id is null or p_larubot_user_id is null then
    raise exception 'ensure_profile_requires_ids';
  end if;
  insert into public.profiles (id, larubot_user_id, email, larubot_company_public_id, display_name, last_login_at)
  values (p_id, p_larubot_user_id, nullif(lower(btrim(p_email)), ''), nullif(btrim(p_company_public_id), ''),
          nullif(btrim(p_display_name), ''), now())
  on conflict (id) do update set
    email = coalesce(excluded.email, profiles.email),
    larubot_company_public_id = coalesce(excluded.larubot_company_public_id, profiles.larubot_company_public_id),
    display_name = coalesce(excluded.display_name, profiles.display_name),
    last_login_at = now()
  where profiles.larubot_user_id = excluded.larubot_user_id
  returning * into v;
  if v.id is null then
    raise exception 'profile_larubot_user_mismatch';
  end if;
  return v;
end $$;

-- ── 6. 利用者が自分で変えてはいけない列を守る ─────────────────────────────────
-- 請求の列は、今の laruhp_guard_profile_billing が守っている。
-- 新しく足した「誰か」を表す列は、こちらで守る（service_role だけが変えられる）。
create or replace function public.laruhp_guard_profile_identity()
returns trigger language plpgsql set search_path = public as $$
begin
  if coalesce(auth.role(), '') in ('anon', 'authenticated') and (
       new.email is distinct from old.email
    or new.larubot_user_id is distinct from old.larubot_user_id
    or new.larubot_company_public_id is distinct from old.larubot_company_public_id
    or new.last_login_at is distinct from old.last_login_at
    or new.referred_by is distinct from old.referred_by
    or new.acq_source is distinct from old.acq_source
    or new.acq_medium is distinct from old.acq_medium
    or new.acq_campaign is distinct from old.acq_campaign
    or new.acq_landing is distinct from old.acq_landing
    or new.welcome_sent_at is distinct from old.welcome_sent_at
  ) then
    raise exception 'profile_identity_server_only';
  end if;
  return new;
end $$;

create trigger laruhp_guard_profile_identity_trg
  before update on public.profiles
  for each row execute function public.laruhp_guard_profile_identity();

-- ── 7. 関数を呼べる人を、決めて書く ─────────────────────────────────────────
-- Supabase では、新しく作った関数に anon・authenticated が呼べる権限が既定で付く。
-- 新しい DB では既定を「誰も呼べない」にして、ここで 1 つずつ決める。
--   - service_role：トリガー以外の関数は全部（HP サービスのサーバーと定期の処理）
--   - authenticated：コードが「ログイン中の人のトークン」で呼んでいるものだけ
--       laruhp_ai_claim_usage（lib/ai-access.ts。AI の回数を、本人の分として数える）
--   - anon：なし
-- トリガーの関数は、誰にも権限を付けない（トリガーとしては権限なしで動く）。
alter default privileges in schema public revoke execute on functions from public;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as sig, pg_get_function_result(p.oid) as ret
    from pg_proc p
    where p.pronamespace = 'public'::regnamespace and p.prokind = 'f'
      and not exists (select 1 from pg_depend d
                      where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f.sig);
    if f.ret <> 'trigger' then
      execute format('grant execute on function %s to service_role', f.sig);
    end if;
  end loop;
end $$;

grant execute on function public.laruhp_ai_claim_usage(text, integer) to authenticated;

-- ── 8. 既定の権限は 00_bootstrap.sql で付け直す ──────────────────────────────
-- test-bootstrap.sql が付けた「postgres が作る表の既定の権限」は、dump に
-- 「FOR ROLE postgres」として残り、Render（postgres という利用者が無い）で失敗する。
-- ここで外し、新しい DB では 00_bootstrap.sql が、当てる人の既定として付ける。
alter default privileges in schema public revoke all on tables from anon, authenticated, service_role;

-- ── 9. サイトは会社のもの（2026-12-15・larubot.tokyo 側の 5 回目の返事の 2-1）──────────────
-- お店のサイトは、作った人ではなく会社（larubot の会社の public_id＝トークンの cid）のもの。
-- 担当が替わっても（作った人の profiles を消しても）サイトと中身は残る。
-- 作った人は user_id に残す（意味は created_by。列の名前は、HP サービスをつなぎ替えるときに替える）。
-- 1 人が複数の会社に入っていることがあるので、いつも「いま開いている会社」（内部トークンの cid）で絞る。
-- 会社での権限（内部トークンの perm。larubot の会社の役割から決まる）：
--   admin    … すべて（公開・独自ドメイン・削除・請求の画面）
--   member   … 編集と下書きの保存（公開しない・消さない）
--   readonly … 見るだけ
-- cid と perm は、HP サービスが larubot のトークンからそのまま内部トークンに写す（lib/laru-auth/internal-token.ts）。
-- 公開・独自ドメイン・slug は、今も利用者のトークンでは変えられない（laruhp_guard_site_publication。
-- サーバーが service_role で変える）。だから「公開は admin だけ」は HP サービスの側で確かめる。
-- 本人だけのもの（profiles・hp_push_subscriptions・hp_app_push_tokens・referrals・hp_ai_usage）は、今のまま本人で絞る。

-- 9-1. 内部トークンの cid と perm を読む。
--      perm は、利用者（UUID の sub）と会社がそろっていて、3 つのどれかのときだけ返す（ほかは null）。
--      sub が UUID でなければ auth.uid() がここで失敗する（読み違えて別の人の行を見せない）
create or replace function auth.cid() returns text
language sql stable set search_path = '' as $$
  select nullif(auth.jwt() ->> 'cid', '')
$$;

create or replace function auth.perm() returns text
language sql stable set search_path = '' as $$
  select case when auth.uid() is not null and auth.cid() is not null
               and (auth.jwt() ->> 'perm') in ('admin', 'member', 'readonly')
              then auth.jwt() ->> 'perm' end
$$;

revoke all on function auth.cid(), auth.perm() from public;
grant execute on function auth.cid(), auth.perm() to anon, authenticated, service_role;

-- 9-2. sites に会社を持たせる。作った人を消しても、サイトとその中身は消さない（作った人を空にする）
alter table public.sites add column company_public_id text;
-- 今の形の DB を写すときだけ行がある（新しい DB は空から始める）。会社が無い人のサイトは「その人だけの会社」にする
update public.sites s
   set company_public_id = coalesce(p.larubot_company_public_id, 'user:' || s.user_id::text)
  from public.profiles p
 where p.id = s.user_id;
alter table public.sites alter column company_public_id set not null;
alter table public.sites add constraint sites_company_public_id_check
  check (length(company_public_id) between 1 and 200);
create index sites_company_public_id_idx on public.sites (company_public_id);

do $$
declare
  r record;
begin
  -- サイトの中身で「作った人」を持つ列。profiles を消すと一緒に消えていたものを、空にする形に替える
  for r in
    select * from (values ('sites', 'user_id', 'sites_user_id_fkey'),
                          ('hp_sequences', 'user_id', 'hp_sequences_user_id_fkey'),
                          ('newsletter_campaigns', 'user_id', 'newsletter_campaigns_user_id_fkey'),
                          ('news_posts', 'user_id', 'news_posts_user_id_fkey')) v(tbl, col, con)
  loop
    execute format('alter table public.%I alter column %I drop not null', r.tbl, r.col);
    execute format('alter table public.%I drop constraint %I', r.tbl, r.con);
    execute format('alter table public.%I add constraint %I foreign key (%I) references public.profiles(id) on delete set null',
                   r.tbl, r.con, r.col);
  end loop;
end $$;

-- 9-3. sites の決まり（RLS）：見る＝同じ会社の 3 つの権限・変える＝admin と member・消す＝admin。
--      利用者は直接は作れない（決まりを置かない＝断る。サーバーが laruhp_create_site で作る）
drop policy sites_select_own on public.sites;
drop policy sites_insert_own on public.sites;
drop policy sites_update_own on public.sites;
drop policy sites_delete_own on public.sites;
create policy sites_select_company on public.sites for select
  using (company_public_id = (select auth.cid()) and (select auth.perm()) is not null);
create policy sites_update_company on public.sites for update
  using (company_public_id = (select auth.cid()) and (select auth.perm()) in ('admin', 'member'))
  with check (company_public_id = (select auth.cid()) and (select auth.perm()) in ('admin', 'member'));
create policy sites_delete_company on public.sites for delete
  using (company_public_id = (select auth.cid()) and (select auth.perm()) = 'admin');

-- 9-4. 利用者のトークンで変えられない列に、会社（company_public_id）を足す。ほかは今と同じ
create or replace function public.laruhp_guard_site_publication() returns trigger
language plpgsql set search_path = public as $$
declare request_role text;
begin
  request_role:=coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role','');
  if request_role in ('anon','authenticated') and (
    new.user_id is distinct from old.user_id
    or new.company_public_id is distinct from old.company_public_id
    or new.slug is distinct from old.slug
    or new.published is distinct from old.published
    or new.published_html is distinct from old.published_html
    or new.custom_domain is distinct from old.custom_domain
  ) then
    raise exception 'site_publication_server_only';
  end if;
  return new;
end $$;

-- 9-5. サイトにつながる表の決まりも、作った人から会社へ付け替える。
--      見る＝同じ会社の 3 つの権限・変える／作る＝admin と member・消す＝admin
do $$
declare
  r record;
  q text;
  c text;
  extra text;
  in_company constant text := 'IN ( SELECT sites.id FROM public.sites WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))';
begin
  for r in
    select pol.polname, pol.polrelid::regclass as tbl, pol.polcmd,
           pg_get_expr(pol.polqual, pol.polrelid) as qual,
           pg_get_expr(pol.polwithcheck, pol.polrelid) as wcheck
    from pg_policy pol
    where pol.polrelid <> 'public.sites'::regclass
      and (coalesce(pg_get_expr(pol.polqual, pol.polrelid), '') ~ '\m(sites|s|newsletter_campaigns)\.user_id = auth\.uid\(\)'
        or coalesce(pg_get_expr(pol.polwithcheck, pol.polrelid), '') ~ '\m(sites|s|newsletter_campaigns)\.user_id = auth\.uid\(\)')
  loop
    extra := case r.polcmd
               when 'r' then '(( SELECT auth.perm() AS perm) IS NOT NULL)'
               when 'd' then '(( SELECT auth.perm() AS perm) = ''admin''::text)'
               else '(( SELECT auth.perm() AS perm) = ANY (ARRAY[''admin''::text, ''member''::text]))'
             end;
    q := r.qual;
    c := r.wcheck;
    -- newsletter_campaigns を先に（「s.user_id」が「…campaigns.user_id」の後ろに当たらないよう、語の頭で合わせる）
    q := regexp_replace(q, '\mnewsletter_campaigns\.user_id = auth\.uid\(\)', 'newsletter_campaigns.site_id ' || in_company, 'g');
    c := regexp_replace(c, '\mnewsletter_campaigns\.user_id = auth\.uid\(\)', 'newsletter_campaigns.site_id ' || in_company, 'g');
    q := regexp_replace(q, '\m(sites|s)\.user_id = auth\.uid\(\)', '\1.company_public_id = ( SELECT auth.cid() AS cid)', 'g');
    c := regexp_replace(c, '\m(sites|s)\.user_id = auth\.uid\(\)', '\1.company_public_id = ( SELECT auth.cid() AS cid)', 'g');
    if coalesce(q, '') ~ 'auth\.uid\(\)' or coalesce(c, '') ~ 'auth\.uid\(\)' then
      raise exception 'policy_rewrite_incomplete: % on %', r.polname, r.tbl;
    end if;
    if q is not null then execute format('alter policy %I on %s using ((%s) AND %s)', r.polname, r.tbl, q, extra); end if;
    if c is not null then execute format('alter policy %I on %s with check ((%s) AND %s)', r.polname, r.tbl, c, extra); end if;
  end loop;
end $$;

-- 表に作った人（user_id）を持っていて、それで絞っていたもの。サイトの中身なので、会社で絞る
alter policy "Owners see own sequences" on public.hp_sequences
  using (site_id in (select sites.id from public.sites where sites.company_public_id = (select auth.cid()))
         and (select auth.perm()) is not null);
alter policy news_posts_select_own on public.news_posts
  using (site_id in (select sites.id from public.sites where sites.company_public_id = (select auth.cid()))
         and (select auth.perm()) is not null);

-- 9-6. サイトを作る：会社ごとに上限を数える（同じ会社で同時に作っても上限を超えない）。作った人は user_id に残す
drop function public.laruhp_create_site(uuid, integer, text, text, text, jsonb, jsonb, jsonb);
create function public.laruhp_create_site(
  p_company text, p_user uuid, p_limit integer, p_name text, p_slug text, p_industry text,
  p_blocks jsonb, p_seo jsonb, p_settings jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $_$
declare
  existing_count integer;
  created public.sites;
begin
  if p_company is null or length(p_company) < 1 or length(p_company) > 200
     or p_user is null or p_limit is null or p_limit<1 or p_limit>999
     or p_name is null or length(p_name)<1 or length(p_name)>120
     or p_slug is null or p_slug !~ '^[a-z0-9ぁ-ん一-龯]([a-z0-9ぁ-ん一-龯-]{0,58}[a-z0-9ぁ-ん一-龯])?$'
     or p_industry is not null and length(p_industry)>80
     or not coalesce((
       jsonb_typeof(p_blocks)='array'
       or (jsonb_typeof(p_blocks)='object' and p_blocks->>'v'='2' and jsonb_typeof(p_blocks->'pages')='array')
     ),false) or jsonb_typeof(p_seo)<>'object'
     or jsonb_typeof(p_settings)<>'object' then
    raise exception 'invalid_site_input';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('laruhp_create_site:' || p_company, 0));
  select count(*) into existing_count from public.sites where company_public_id=p_company;
  if existing_count>=p_limit then
    return jsonb_build_object('ok',false,'reason','site_limit','count',existing_count,'limit',p_limit);
  end if;

  insert into public.sites(company_public_id,user_id,name,slug,industry,blocks_json,seo_json,settings_json)
  values(p_company,p_user,p_name,p_slug,p_industry,p_blocks,p_seo,p_settings)
  returning * into created;
  return jsonb_build_object('ok',true,'site',to_jsonb(created));
end $_$;
revoke all on function public.laruhp_create_site(text, uuid, integer, text, text, text, jsonb, jsonb, jsonb) from public, anon, authenticated, service_role;
grant execute on function public.laruhp_create_site(text, uuid, integer, text, text, text, jsonb, jsonb, jsonb) to service_role;

-- 9-7. サーバーの関数で「持ち主か」を作った人（p_owner）で確かめていたものを、会社（p_company）で確かめる形にする。
--      どれもサーバー（service_role）だけが呼ぶ。権限（admin・member）は、呼ぶ前に HP サービスが確かめる。
--      本文は今の SQL のまま、持ち主を確かめる所だけを置き換える（置き換える所が見つからなければ止める）。
--      予約の前払いの受け取り口座は、今はサイトを作った人のもの（hp_schedule_book と同じ）。会社ごとにするかは未決。
do $$
declare
  r record;
  def text;
  pair text[];
begin
  for r in
    select * from (values
      ('public.hp_schedule_change(uuid,uuid,text,uuid,text,timestamp with time zone,text,integer)', array[
        'exists(select 1 from sites where id=p_site and user_id=p_owner)',
        'exists(select 1 from sites where id=p_site and company_public_id=p_company)']),
      ('public.hp_schedule_configure(uuid,uuid,jsonb,bigint)', array[
        'perform 1 from sites where id=p_site and user_id=p_owner for update',
        'perform 1 from sites where id=p_site and company_public_id=p_company for update',
        'select 1 from hp_payment_accounts where user_id=p_owner and',
        'select 1 from hp_payment_accounts where user_id=(select s.user_id from sites s where s.id=p_site) and']),
      ('public.laruhp_loyalty_add_stamp(uuid,uuid)', array[
        'where c.id=p_card and s.user_id=p_owner',
        'where c.id=p_card and s.company_public_id=p_company']),
      ('public.laruhp_loyalty_configure(uuid,uuid,jsonb)', array[
        'from public.sites where id=p_site and user_id=p_owner for update',
        'from public.sites where id=p_site and company_public_id=p_company for update']),
      ('public.laruhp_newsletter_set_paused(uuid,uuid,boolean)', array[
        'from public.sites where id=p_site and user_id=p_owner for update',
        'from public.sites where id=p_site and company_public_id=p_company for update']),
      ('public.laruhp_sequence_delete(uuid,uuid,text)', array[
        'where site_id=p_site and user_id=p_owner and id=p_sequence',
        'where site_id=p_site and exists(select 1 from public.sites s where s.id=p_site and s.company_public_id=p_company) and id=p_sequence']),
      ('public.laruhp_sequence_set_active(uuid,uuid,text,boolean)', array[
        'where site_id=p_site and user_id=p_owner and id=p_sequence',
        'where site_id=p_site and exists(select 1 from public.sites s where s.id=p_site and s.company_public_id=p_company) and id=p_sequence'])
    ) v(sig, repl)
  loop
    def := pg_get_functiondef(r.sig::regprocedure);
    for i in 1 .. array_length(r.repl, 1) / 2 loop
      if strpos(def, r.repl[2 * i - 1]) = 0 then
        raise exception 'owner_check_not_found: % / %', r.sig, r.repl[2 * i - 1];
      end if;
      def := replace(def, r.repl[2 * i - 1], r.repl[2 * i]);
    end loop;
    if strpos(def, 'p_owner uuid') = 0 then
      raise exception 'owner_param_not_found: %', r.sig;
    end if;
    def := replace(def, 'p_owner uuid', 'p_company text');
    if def ~ '\mp_owner\M' then
      raise exception 'owner_check_left: %', r.sig;
    end if;
    execute format('drop function %s', r.sig);
    execute def;
  end loop;
end $$;

revoke all on function public.hp_schedule_change(uuid, uuid, text, text, text, timestamptz, text, integer),
                       public.hp_schedule_configure(uuid, text, jsonb, bigint),
                       public.laruhp_loyalty_add_stamp(uuid, text),
                       public.laruhp_loyalty_configure(uuid, text, jsonb),
                       public.laruhp_newsletter_set_paused(uuid, text, boolean),
                       public.laruhp_sequence_delete(uuid, text, text),
                       public.laruhp_sequence_set_active(uuid, text, text, boolean)
  from public, anon, authenticated, service_role;
grant execute on function public.hp_schedule_change(uuid, uuid, text, text, text, timestamptz, text, integer),
                          public.hp_schedule_configure(uuid, text, jsonb, bigint),
                          public.laruhp_loyalty_add_stamp(uuid, text),
                          public.laruhp_loyalty_configure(uuid, text, jsonb),
                          public.laruhp_newsletter_set_paused(uuid, text, boolean),
                          public.laruhp_sequence_delete(uuid, text, text),
                          public.laruhp_sequence_set_active(uuid, text, text, boolean)
  to service_role;

commit;
