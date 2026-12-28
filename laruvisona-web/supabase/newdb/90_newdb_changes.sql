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
-- larubot.tokyo 側と決めたこと：サイトは作った人ではなく会社のもの（9）。larubot からの知らせ（会社の削除など）を受ける（10）。
-- HP の契約（プラン）も会社のもの（11）。Web のログインのセッション（12）。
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
  -- larubot から「利用者の削除」が届いた人は作り直さない（消す前に出たトークンが残っていても。10 を参照）
  perform pg_advisory_xact_lock(hashtextextended('laruhp_profile:' || p_id::text, 0));
  if exists (select 1 from public.laruhp_deleted_users where sub = p_id) then
    raise exception 'profile_user_deleted';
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
  -- larubot から「会社の削除」が届いた会社には作らない（同じ鍵で、削除の処理と順番にする。10 を参照）
  if exists (select 1 from public.laruhp_deleted_companies where cid = p_company) then
    raise exception 'company_deleted';
  end if;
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

-- ── 10. larubot からの知らせ（2026-12-15・larubot.tokyo 側の 6 回目の返事の 2-1）──────────────
-- larubot が HP の受け口（app/api/laru/events）へ送る、署名つきの知らせ（Security Event Token）を控えて、その場で反映する。
--   company-deleted    … その会社のサイトを消す（公開はその場で終わる・独自ドメインは今の仕組み domain_release_queue で外す）。
--                        公開の URL で「公開を終了しました」を出すための控えを 30 日残す
--   membership-changed … その人のその会社での古いトークン（toe 以前に出たもの）を受けない。作ったものは会社に残す
--   user-deleted       … プロフィール（名前・メール）を消す。サイトは会社のものなので残る（作った人は空）
-- 同じ jti は 30 日控えて 2 回処理しない。届く順番は決まらないので、どれも「足すだけ・消すだけ」にして、どの順でも同じ結果にする。
-- 表はサーバー（service_role）だけが読み書きする（RLS は有効・決まりは置かない＝利用者には見えない）。
create table public.laruhp_security_events (
  jti text primary key check (length(jti) between 1 and 200),
  kind text not null check (kind in ('company-deleted', 'membership-changed', 'user-deleted', 'unknown')),
  toe timestamptz not null,
  payload jsonb not null default '{}'::jsonb,
  received_at timestamptz not null default now()
);
create table public.laruhp_deleted_companies (
  cid text primary key check (length(cid) between 1 and 200),
  deleted_at timestamptz not null,
  received_at timestamptz not null default now()
);
create table public.laruhp_deleted_users (
  sub uuid primary key,
  deleted_at timestamptz not null,
  received_at timestamptz not null default now()
);
-- その人（sub）の、その会社（cid。'' はすべての会社）のトークンのうち、revoked_before 以前に出たもの（iat）を受けない
create table public.laruhp_token_revocations (
  sub uuid not null,
  cid text not null default '' check (length(cid) <= 200),
  revoked_before timestamptz not null,
  primary key (sub, cid)
);
-- 会社の削除で消したサイトの控え（公開の URL・独自ドメインで「公開を終了しました」を出すため）
create table public.laruhp_site_tombstones (
  site_id uuid primary key,
  company_public_id text not null,
  slug text,
  custom_domain text,
  hosts text[] not null default '{}',
  ended_at timestamptz not null default now()
);
create index laruhp_site_tombstones_slug_idx on public.laruhp_site_tombstones (slug);
create index laruhp_site_tombstones_domain_idx on public.laruhp_site_tombstones (lower(custom_domain));

alter table public.laruhp_security_events enable row level security;
alter table public.laruhp_deleted_companies enable row level security;
alter table public.laruhp_deleted_users enable row level security;
alter table public.laruhp_token_revocations enable row level security;
alter table public.laruhp_site_tombstones enable row level security;
grant all on table public.laruhp_security_events, public.laruhp_deleted_companies, public.laruhp_deleted_users,
  public.laruhp_token_revocations, public.laruhp_site_tombstones to service_role;

-- 10-1. 知らせを 1 つ受け取る。HP の受け口が、署名などを確かめたあとに service_role で呼ぶ
create function public.laruhp_security_event(
  p_jti text, p_kind text, p_toe timestamptz, p_cid text default null, p_sub uuid default null,
  p_perm text default null, p_payload jsonb default '{}'::jsonb
) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  v_sites jsonb := '[]'::jsonb;
begin
  if p_jti is null or length(p_jti) < 1 or length(p_jti) > 200 or p_toe is null
     or p_kind is null or p_kind not in ('company-deleted', 'membership-changed', 'user-deleted', 'unknown')
     or (p_kind in ('company-deleted', 'membership-changed') and (p_cid is null or length(p_cid) < 1 or length(p_cid) > 200))
     or (p_kind in ('membership-changed', 'user-deleted') and p_sub is null)
     or (p_perm is not null and p_perm not in ('admin', 'member', 'readonly')) then
    raise exception 'invalid_security_event';
  end if;
  insert into public.laruhp_security_events (jti, kind, toe, payload)
  values (p_jti, p_kind, p_toe, coalesce(p_payload, '{}'::jsonb))
  on conflict (jti) do nothing;
  if not found then
    return jsonb_build_object('ok', true, 'duplicate', true);
  end if;

  if p_kind = 'company-deleted' then
    -- サイトを作る処理（laruhp_create_site）と同じ鍵で順番にする（消している間に作られない）
    perform pg_advisory_xact_lock(hashtextextended('laruhp_create_site:' || p_cid, 0));
    insert into public.laruhp_deleted_companies (cid, deleted_at) values (p_cid, p_toe)
    on conflict (cid) do update set deleted_at = least(laruhp_deleted_companies.deleted_at, excluded.deleted_at);
    insert into public.laruhp_site_tombstones (site_id, company_public_id, slug, custom_domain, hosts)
    select s.id, s.company_public_id, s.slug, s.custom_domain,
           coalesce((select array_agg(d.host order by d.host) from public.site_domains d where d.site_id = s.id), '{}')
      from public.sites s where s.company_public_id = p_cid
    on conflict (site_id) do nothing;
    with gone as (
      delete from public.sites where company_public_id = p_cid returning id, slug, custom_domain
    )
    select coalesce(jsonb_agg(jsonb_build_object('id', id, 'slug', slug, 'customDomain', custom_domain)), '[]'::jsonb)
      into v_sites from gone;
  elsif p_kind = 'membership-changed' then
    insert into public.laruhp_token_revocations (sub, cid, revoked_before) values (p_sub, p_cid, p_toe)
    on conflict (sub, cid) do update set revoked_before = greatest(laruhp_token_revocations.revoked_before, excluded.revoked_before);
  elsif p_kind = 'user-deleted' then
    -- プロフィールを作る処理（laruhp_ensure_profile）と同じ鍵で順番にする（消したあとに作り直されない）
    perform pg_advisory_xact_lock(hashtextextended('laruhp_profile:' || p_sub::text, 0));
    insert into public.laruhp_deleted_users (sub, deleted_at) values (p_sub, p_toe)
    on conflict (sub) do update set deleted_at = least(laruhp_deleted_users.deleted_at, excluded.deleted_at);
    insert into public.laruhp_token_revocations (sub, cid, revoked_before) values (p_sub, '', p_toe)
    on conflict (sub, cid) do update set revoked_before = greatest(laruhp_token_revocations.revoked_before, excluded.revoked_before);
    delete from public.profiles where id = p_sub;
  end if;
  return jsonb_build_object('ok', true, 'duplicate', false, 'kind', p_kind, 'sites', v_sites);
end $$;

-- 10-2. larubot のトークンを受けてよいか（HP サービスが、larubot のトークンを確かめたあと、内部トークンを作る前に呼ぶ）。
--       p_iat はトークンの iat。消した利用者・消した会社・所属が変わる前（toe 以前）に出たトークンは受けない
create function public.laruhp_token_allowed(p_sub uuid, p_cid text, p_iat timestamptz) returns boolean
language sql stable security definer set search_path = public as $$
  select p_sub is not null and p_iat is not null
     and not exists (select 1 from public.laruhp_deleted_users where sub = p_sub)
     and not exists (select 1 from public.laruhp_deleted_companies where p_cid is not null and cid = p_cid)
     and not exists (select 1 from public.laruhp_token_revocations r
                      where r.sub = p_sub and (r.cid = '' or r.cid = p_cid) and r.revoked_before >= p_iat)
$$;

-- 10-3. 古い控えを消す（1 日 1 回の定期の処理で呼ぶ）。知らせ・消したサイトの控え・消した利用者と会社は 30 日、
--       トークンの取り消しは 1 日（アクセストークンは 15 分なので、それより古いものは要らない）
create function public.laruhp_security_events_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a int; b int; c int; d int; e int;
begin
  delete from public.laruhp_security_events where received_at < now() - interval '30 days'; get diagnostics a = row_count;
  delete from public.laruhp_site_tombstones where ended_at < now() - interval '30 days'; get diagnostics b = row_count;
  delete from public.laruhp_deleted_users where received_at < now() - interval '30 days'; get diagnostics c = row_count;
  delete from public.laruhp_deleted_companies where received_at < now() - interval '30 days'; get diagnostics d = row_count;
  delete from public.laruhp_token_revocations where revoked_before < now() - interval '1 day'; get diagnostics e = row_count;
  return jsonb_build_object('events', a, 'tombstones', b, 'users', c, 'companies', d, 'revocations', e);
end $$;

revoke all on function public.laruhp_security_event(text, text, timestamptz, text, uuid, text, jsonb),
                       public.laruhp_token_allowed(uuid, text, timestamptz),
                       public.laruhp_security_events_prune()
  from public, anon, authenticated, service_role;
grant execute on function public.laruhp_security_event(text, text, timestamptz, text, uuid, text, jsonb),
                          public.laruhp_token_allowed(uuid, text, timestamptz),
                          public.laruhp_security_events_prune()
  to service_role;

-- ── 11. HP の契約は会社のもの（2026-12-15・larubot.tokyo 側の 6 回目の返事：プランは会社ごと）──────────────
-- 今の形では、契約（Stripe）の控えを profiles（人）に持っている。LARU アカウントの形では会社（cid）ごとに持つ。
-- 列は profiles の契約の列と同じ意味（同じ判定の道具をそのまま使えるように）。
-- 書くのは HP サービスの決済の処理（service_role）だけ。会社の人（admin・member・readonly）は自分の会社の行を読める。
-- 申し込んだ人（billing_sub）は請求の連絡先の控え。その人が会社を離れても契約は会社に残る。
create table public.laruhp_company_plans (
  cid text primary key check (length(cid) between 1 and 200),
  plan text,
  subscription_status text not null default 'inactive'
    check (subscription_status in ('inactive', 'trialing', 'active', 'past_due', 'canceled')),
  features jsonb not null default '{"ai": true, "builder": true, "publish": true}'::jsonb,
  is_suspended boolean not null default false,
  stripe_customer_id text unique,
  stripe_subscription_id text unique,
  contract_starts_at timestamptz,
  contract_ends_at timestamptz,
  billing_sub uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.laruhp_company_plans enable row level security;
create policy laruhp_company_plans_select_company on public.laruhp_company_plans for select
  using (cid = (select auth.cid()) and (select auth.perm()) is not null);
revoke all on table public.laruhp_company_plans from public, anon, authenticated;
grant select on table public.laruhp_company_plans to authenticated;
grant all on table public.laruhp_company_plans to service_role;
create trigger laruhp_company_plans_updated_at before update on public.laruhp_company_plans
  for each row execute function public.update_updated_at();

-- ── 12. Web のログインのセッション（2026-12-15・larubot.tokyo 側の 7 回目の返事：laru-hp-web）──────────────
-- ブラウザの管理画面は、larubot のログインの画面で入って戻ってくる（アプリは、アプリの中で完結する形のまま）。
-- ブラウザには意味のないランダムな値（cookie）だけを渡し、ここにはその SHA-256（id）だけを置く（DB の写しから cookie を作れない）。
-- larubot のトークン（更新・アクセス・ID）は、HP サービスが暗号にしてから置く（LARU_HP_SESSION_KEY。DB だけでは読めない）。
-- 更新は同時に 1 本だけ：refreshing_until を取れた要求だけが larubot に更新を頼む（larubot は更新トークンを毎回入れ替え、
-- 使い終わった更新トークンが使われると系列ごと取り消すため。同じ画面から同時に来る要求で、ログアウトにならないように）。
-- 読み書きは service_role（HP サービス）だけ。
create table public.laruhp_web_sessions (
  id text primary key check (id ~ '^[0-9a-f]{64}$'),
  sub uuid not null references public.profiles(id) on delete cascade,
  cid text check (cid is null or length(cid) between 1 and 200),
  refresh_enc text not null,
  access_enc text,
  access_exp timestamptz,
  id_token_enc text,
  refreshing_until timestamptz,
  created_at timestamptz not null default now(),
  refreshed_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index laruhp_web_sessions_sub_idx on public.laruhp_web_sessions (sub);
create index laruhp_web_sessions_expires_idx on public.laruhp_web_sessions (expires_at);
alter table public.laruhp_web_sessions enable row level security;
revoke all on table public.laruhp_web_sessions from public, anon, authenticated;
grant all on table public.laruhp_web_sessions to service_role;

-- 1 日 1 回の掃除（10-3）で、期限の切れたセッションも消す
create or replace function public.laruhp_security_events_prune() returns jsonb
language plpgsql security definer set search_path = public as $$
declare a int; b int; c int; d int; e int; f int;
begin
  delete from public.laruhp_security_events where received_at < now() - interval '30 days'; get diagnostics a = row_count;
  delete from public.laruhp_site_tombstones where ended_at < now() - interval '30 days'; get diagnostics b = row_count;
  delete from public.laruhp_deleted_users where received_at < now() - interval '30 days'; get diagnostics c = row_count;
  delete from public.laruhp_deleted_companies where received_at < now() - interval '30 days'; get diagnostics d = row_count;
  delete from public.laruhp_token_revocations where revoked_before < now() - interval '1 day'; get diagnostics e = row_count;
  delete from public.laruhp_web_sessions where expires_at < now(); get diagnostics f = row_count;
  return jsonb_build_object('events', a, 'tombstones', b, 'users', c, 'companies', d, 'revocations', e, 'web_sessions', f);
end $$;
revoke all on function public.laruhp_security_events_prune() from public, anon, authenticated, service_role;
grant execute on function public.laruhp_security_events_prune() to service_role;

-- ── 13. 会社ごと・月ごとの利用の枠（2026-12-16・オーナーの方針：一定まで無料＋有料プラン）──────────────
-- 会社ごとに、月に使える量を決める（全体の上限は置かない）。額と上限は lib/hp-account/usage-budget.ts。
--   ai     … AI の原価（1/100 円）。無料も有料も。使う前に「今月の分が上限に届いていないか」を見て、
--             使ったあとに実際の原価（トークンの数から）を足す。サイトの大きさで 1 回の額が変わる
--   upload … 写真の追加の枚数（無料の会社だけ）
-- 上限に届いたら、その月は断る（最後の 1 回で少し超えることはある）。利用者には回数や額を見せず、上限に来たことだけを出す。
-- 1 時間あたりの回数（laruhp_ai_claim_usage・使う人ごと）は今のまま。
-- 月は日本時間の 1 日から。月が替われば新しい行になる（その会社の 3 か月より前の行は、数えるときに消す）。
-- 読み書きは HP サービスのサーバー（service_role）だけ。会社（cid）は、サーバーが確かめたトークンの cid を渡す。
create table public.laruhp_usage_budget (
  cid text not null check (length(cid) between 1 and 200),
  month date not null check (extract(day from month) = 1),
  kind text not null check (kind in ('ai', 'upload')),
  used integer not null default 0 check (used >= 0),
  updated_at timestamptz not null default now(),
  primary key (cid, month, kind)
);
alter table public.laruhp_usage_budget enable row level security;
revoke all on table public.laruhp_usage_budget from public, anon, authenticated;
grant all on table public.laruhp_usage_budget to service_role;

-- 使う前：今月の分が上限に届いていなければ p_amount を足して {ok:true, used, budget, month}。届いていれば足さずに {ok:false, ...}
-- （p_amount は 0 でもよい＝見るだけ。AI は使ったあとに laruhp_add_usage_budget で実際の額を足す）
create or replace function public.laruhp_claim_usage_budget(p_cid text, p_kind text, p_amount integer, p_budget integer)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  m date := date_trunc('month', now() at time zone 'Asia/Tokyo')::date;
  v integer;
begin
  if p_cid is null or length(p_cid) not between 1 and 200 or p_kind is null or p_kind not in ('ai', 'upload')
     or p_amount is null or p_amount < 0 or p_amount > 100000 or p_budget is null or p_budget < 0 or p_budget > 1000000000 then
    raise exception 'invalid_budget';
  end if;
  if p_budget > 0 then
    insert into laruhp_usage_budget as b (cid, month, kind, used) values (p_cid, m, p_kind, p_amount)
    on conflict (cid, month, kind) do update set used = b.used + p_amount, updated_at = now()
      where b.used < p_budget
    returning b.used into v;
  end if;
  if v is null then
    select b.used into v from laruhp_usage_budget b where b.cid = p_cid and b.month = m and b.kind = p_kind;
    return jsonb_build_object('ok', false, 'used', coalesce(v, 0), 'budget', p_budget, 'month', m);
  end if;
  delete from laruhp_usage_budget where cid = p_cid and month < (m - interval '3 months')::date;
  return jsonb_build_object('ok', true, 'used', v, 'budget', p_budget, 'month', m);
end $$;
revoke all on function public.laruhp_claim_usage_budget(text, text, integer, integer) from public, anon, authenticated, service_role;
grant execute on function public.laruhp_claim_usage_budget(text, text, integer, integer) to service_role;

-- 使ったあと：実際の額を今月の分に足す（上限は見ない。見るのは使う前の claim）
create or replace function public.laruhp_add_usage_budget(p_cid text, p_kind text, p_amount integer)
returns void language plpgsql security definer set search_path = public as $$
declare
  m date := date_trunc('month', now() at time zone 'Asia/Tokyo')::date;
begin
  if p_cid is null or length(p_cid) not between 1 and 200 or p_kind is null or p_kind not in ('ai', 'upload')
     or p_amount is null or p_amount < 1 or p_amount > 100000 then
    raise exception 'invalid_budget';
  end if;
  insert into laruhp_usage_budget as b (cid, month, kind, used) values (p_cid, m, p_kind, p_amount)
  on conflict (cid, month, kind) do update set used = b.used + p_amount, updated_at = now();
end $$;
revoke all on function public.laruhp_add_usage_budget(text, text, integer) from public, anon, authenticated, service_role;
grant execute on function public.laruhp_add_usage_budget(text, text, integer) to service_role;

-- ── 14. アプリ内課金（2026-12-16・LARU アプリで全サービスを売る。窓口は HP のサーバー）──────────────────────
-- 決まりは larubot.tokyo 側の 14〜16 回目の返事。LARUbot・LARU SEO・LARU CALL の権利の正本は larubot、LARU HP は 11 の会社の契約の表。
-- どれも読み書きは HP サービスのサーバー（service_role）だけ（ストアの確かめ・通知の受け取り・毎日の読み直しはサーバーの仕事）。
-- 14-1. 買う人と会社の札（Apple の appAccountToken・Google の obfuscatedExternalAccountId に付ける UUID）。会社×人で 1 つ
create table public.laruhp_store_accounts (
  token uuid primary key default gen_random_uuid(),
  cid text not null check (length(cid) between 1 and 200),
  sub uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (cid, sub)
);
-- 14-2. 定期購入。1 つの定期購入の続き（更新・段の変更・猶予・解約）は同じ store_ref（Apple は originalTransactionId、Google は購入トークンの SHA-256）
create table public.laruhp_store_subscriptions (
  store_ref text primary key check (store_ref ~ '^[0-9a-f]{64}$'),
  store text not null check (store in ('apple', 'google')),
  cid text not null check (length(cid) between 1 and 200),
  sub uuid references public.profiles(id) on delete set null,
  owner text not null check (owner in ('hp', 'larubot')),
  product text not null check (length(product) between 1 and 200),
  store_product text not null check (length(store_product) between 1 and 200),
  source_id text not null check (length(source_id) between 1 and 4096),
  state text not null check (state in ('trial', 'active', 'grace', 'billing_retry', 'expired', 'revoked', 'pending')),
  period_end timestamptz,
  auto_renew boolean not null default false,
  environment text not null check (environment in ('production', 'sandbox', 'xcode')),
  event_at timestamptz not null,
  replaced_by text check (replaced_by is null or replaced_by ~ '^[0-9a-f]{64}$'),
  sent_at timestamptz,
  send_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index laruhp_store_subscriptions_cid on public.laruhp_store_subscriptions (cid);
create index laruhp_store_subscriptions_live on public.laruhp_store_subscriptions (state) where state in ('trial', 'active', 'grace', 'billing_retry', 'pending');
-- 14-3. 消耗型（LARU CALL の追加の件数）。1 回の購入で 1 行（Apple は transactionId、Google は購入トークンの SHA-256）
create table public.laruhp_store_credits (
  store_ref text primary key check (store_ref ~ '^[0-9a-f]{64}$'),
  store text not null check (store in ('apple', 'google')),
  cid text not null check (length(cid) between 1 and 200),
  sub uuid references public.profiles(id) on delete set null,
  product text not null check (length(product) between 1 and 200),
  quantity integer not null check (quantity between 1 and 10),
  state text not null check (state in ('purchased', 'revoked')),
  environment text not null check (environment in ('production', 'sandbox', 'xcode')),
  source_id text not null check (length(source_id) between 1 and 4096),
  event_at timestamptz not null,
  sent_at timestamptz,
  send_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index laruhp_store_credits_cid on public.laruhp_store_credits (cid);
do $$
declare t text;
begin
  foreach t in array array['laruhp_store_accounts', 'laruhp_store_subscriptions', 'laruhp_store_credits'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;
create trigger laruhp_store_subscriptions_updated_at before update on public.laruhp_store_subscriptions
  for each row execute function public.update_updated_at();
create trigger laruhp_store_credits_updated_at before update on public.laruhp_store_credits
  for each row execute function public.update_updated_at();
-- 14-4. LARU HP の契約が、どこで払われているか（Stripe・App Store・Google Play・運営の手入力）。ストアの契約は store_ref で 14-2 を指す
alter table public.laruhp_company_plans
  add column billing_source text not null default 'stripe' check (billing_source in ('stripe', 'app_store', 'google_play', 'manual')),
  add column store_ref text check (store_ref is null or store_ref ~ '^[0-9a-f]{64}$');

-- ── 15. 予約の事前決済の入金先は、会社の口座（2026-12-17・ショップと同じく、larubot が持つ会社の口座）──────────────────────
-- 15-1. 会社の口座の控え。HP のサーバーだけが書く（口座の ID は larubot から、決済・入金ができるかは Stripe から。
--       lib/hp-account/company-merchant.ts）。予約の関数は、ここを見る（人ごとの口座 hp_payment_accounts は見ない）
create table public.hp_company_payment_accounts (
  company_public_id text primary key check (length(company_public_id) between 1 and 200),
  account_id text check (account_id is null or account_id ~ '^acct_[A-Za-z0-9_]{1,120}$'),
  livemode boolean,
  charges_enabled boolean not null default false,
  payouts_enabled boolean not null default false,
  updated_at timestamptz not null default now()
);
create index hp_company_payment_accounts_account on public.hp_company_payment_accounts (account_id);
alter table public.hp_company_payment_accounts enable row level security;
revoke all on table public.hp_company_payment_accounts from public, anon, authenticated;
grant all on table public.hp_company_payment_accounts to service_role;
-- 15-2. 予約の受付（hp_schedule_book）と設定の保存（hp_schedule_configure）の、入金先を読む所だけを置き換える
--       （見つからなければ止める）。引数は同じなので、権限はそのまま。予約の控え（hp_booking_payments）には、会社の口座が入る
do $$
declare
  r record;
  def text;
begin
  for r in
    select * from (values
      ('public.hp_schedule_book(uuid,jsonb,text,text)',
       'select m.* into merchant from hp_payment_accounts m join sites s on s.user_id=m.user_id where s.id=p_site;',
       'select null::uuid,c.account_id,c.livemode,c.charges_enabled,c.payouts_enabled,c.updated_at into merchant from hp_company_payment_accounts c join sites s on s.company_public_id=c.company_public_id where s.id=p_site;'),
      ('public.hp_schedule_configure(uuid,text,jsonb,bigint)',
       'select 1 from hp_payment_accounts where user_id=(select s.user_id from sites s where s.id=p_site) and',
       'select 1 from hp_company_payment_accounts where company_public_id=(select s.company_public_id from sites s where s.id=p_site) and')
    ) v(sig, old_text, new_text)
  loop
    def := pg_get_functiondef(r.sig::regprocedure);
    if strpos(def, r.old_text) = 0 then
      raise exception 'merchant_lookup_not_found: %', r.sig;
    end if;
    execute replace(def, r.old_text, r.new_text);
  end loop;
end $$;

-- ── 16. 代理店の設定は会社ごと（2026-12-17・エージェンシーのプラン：ブランド・編集の画面のロゴ・管理画面の独自ドメイン）──────────
-- 16-1. 会社の代理店の設定。HP のサーバーだけが読み書きする（lib/hp-account/company-brand.ts。変えるのは会社の admin）。
--       今の形では人の profiles（agency_brand_name・agency_logo_url・agency_accent・agency_admin_domain・brand_logo_url）に持っていた。
--       admin_domain は、管理画面を開く独自ドメイン（ほかの会社の管理ドメインと重ならない。サイトの独自ドメインとの重なりは API が見る）
create table public.laruhp_company_brand (
  cid text primary key check (length(cid) between 1 and 200),
  brand_name text check (brand_name is null or length(brand_name) between 1 and 80),
  logo_url text check (logo_url is null or (length(logo_url) <= 2048 and logo_url ~ '^https://')),
  accent text check (accent is null or accent ~ '^#[0-9a-f]{6}$'),
  builder_logo_url text check (builder_logo_url is null or (length(builder_logo_url) <= 2048 and builder_logo_url ~ '^https://')),
  admin_domain text unique check (admin_domain is null or (length(admin_domain) <= 253
    and admin_domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.laruhp_company_brand enable row level security;
revoke all on table public.laruhp_company_brand from public, anon, authenticated;
grant all on table public.laruhp_company_brand to service_role;
create trigger laruhp_company_brand_updated_at before update on public.laruhp_company_brand
  for each row execute function public.update_updated_at();
-- 16-2. 管理画面の独自ドメインで入ったセッションは、そのドメインの会社だけに閉じる（会社を切り替えられない。
--       lib/hp-account/web-routes.ts）。ふつうのログイン（laruvisona.jp）は null のまま
alter table public.laruhp_web_sessions
  add column lock_cid text check (lock_cid is null or length(lock_cid) between 1 and 200);

-- ── 17. 運営のメモは会社ごと（2026-12-17・運営の画面 /laruHP/admin。lib/hp-account/operator.ts）──────────────────────
-- 今の形では人の profiles.admin_notes。LARU アカウントの形では会社（cid）ごと。会社の人には見せない（service_role だけ）
create table public.laruhp_company_admin_notes (
  cid text primary key check (length(cid) between 1 and 200),
  notes text not null default '' check (length(notes) <= 2000),
  updated_at timestamptz not null default now()
);
alter table public.laruhp_company_admin_notes enable row level security;
revoke all on table public.laruhp_company_admin_notes from public, anon, authenticated;
grant all on table public.laruhp_company_admin_notes to service_role;
create trigger laruhp_company_admin_notes_updated_at before update on public.laruhp_company_admin_notes
  for each row execute function public.update_updated_at();


-- ── 18. アプリの通知：端末ごとに、アプリで使っている会社（2026-12-18・larubot の知らせ events/activity）──────────────
-- larubot の知らせ（電話の受付・予約・担当者の呼び出し・フォーム・記事ができた）は、会社（cid）ごとに届く。
-- 送り先は「その会社を、そのアプリで使った人の端末」。アプリが端末を結び付ける（/api/app-push）たびに、
-- そのときの会社（larubot で確かめたアクセストークンの cid）を、ここに控える（会社を切り替えるたびに足す）。
-- 別の人がその端末で入り直したら、前の人の会社は外す。会社から外れた・会社が消えた知らせ（/api/laru/events）でも外す。
create table public.laruhp_push_companies (
  token_id uuid not null references public.hp_app_push_tokens(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  cid text not null check (cid ~ '^[A-Za-z0-9_:.-]{1,200}$'),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (token_id, cid)
);
create index laruhp_push_companies_cid on public.laruhp_push_companies (cid);
create index laruhp_push_companies_user on public.laruhp_push_companies (user_id, cid);
alter table public.laruhp_push_companies enable row level security;
revoke all on table public.laruhp_push_companies from public, anon, authenticated;
grant all on table public.laruhp_push_companies to service_role;
create trigger laruhp_push_companies_updated_at before update on public.laruhp_push_companies
  for each row execute function public.update_updated_at();

-- 端末（その人に結び付いていて、止めていないもの）に、いまの会社を控える。別の人の控えは外す
create or replace function public.laruhp_note_push_company(p_user uuid, p_token text, p_cid text)
returns boolean language plpgsql security definer set search_path = public as $$
declare v_id uuid;
begin
  if p_user is null or p_token is null or p_cid is null or p_cid !~ '^[A-Za-z0-9_:.-]{1,200}$' then return false; end if;
  perform pg_advisory_xact_lock(hashtext('hp_app_push:' || p_token));
  select id into v_id from public.hp_app_push_tokens where token = p_token and user_id = p_user and disabled_at is null;
  if v_id is null then return false; end if;
  delete from public.laruhp_push_companies where token_id = v_id and user_id <> p_user;
  insert into public.laruhp_push_companies (token_id, user_id, cid) values (v_id, p_user, p_cid)
  on conflict (token_id, cid) do update set user_id = excluded.user_id, updated_at = now();
  return true;
end $$;
revoke all on function public.laruhp_note_push_company(uuid, text, text) from public, anon, authenticated;
grant execute on function public.laruhp_note_push_company(uuid, text, text) to service_role;

-- 通知の種類ごとの受け取り（人ごと。アプリの「通知」の設定）。muted に入れた種類は、その人の端末へ出さない。
-- 種類：larubot の知らせの 5 つ（電話の受付・予約・担当者の呼び出し・フォーム・記事ができた）と、HP の 3 つ（問い合わせ・予約・注文）
create table public.laruhp_push_prefs (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  muted text[] not null default '{}' check (muted <@ array['reception','booking','needs_human','form','article_ready','hp_contact','hp_booking','hp_order']::text[]),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.laruhp_push_prefs enable row level security;
revoke all on table public.laruhp_push_prefs from public, anon, authenticated;
grant all on table public.laruhp_push_prefs to service_role;
create trigger laruhp_push_prefs_updated_at before update on public.laruhp_push_prefs
  for each row execute function public.update_updated_at();

-- ── 19. LARU の紹介（2026-12-28・オーナーの決定：紹介した人に、お客さまが払った額の 20% を 12 か月）──────────────────
-- 参加するのは LARU アカウントの会社（cid。無料のままでよい）。紹介リンク（laruhp.com/r/<文字>）から来た会社を控え、
-- その会社が払った月額・年額の料金（税別）から報酬の明細を作り、月末でしめて、翌月末に振り込む。割合・期間・日数・最低額は lib/referral/rules.ts。
-- 読み書きは HP サービスのサーバー（service_role）だけ（lib/referral/store.ts）。お客さまの名前は、どこにも置かない（会社の番号だけ）。
-- 19-1. 参加している人（会社ごとに 1 つ）。振込先は暗号にして置く（LARU_HP_SESSION_KEY。DB だけでは読めない）。bank_hint は画面に出す分（銀行の名前と末尾 3 けた）
create table public.laruhp_ref_members (
  cid text primary key check (cid ~ '^[A-Za-z0-9_:.-]{1,200}$'),
  sub uuid references public.profiles(id) on delete set null,
  name text not null check (length(name) between 1 and 80),
  email text not null check (length(email) between 3 and 254),
  places text not null default '' check (length(places) <= 1000),
  terms text not null check (length(terms) between 1 and 40),
  agreed_at timestamptz not null default now(),
  state text not null default 'active' check (state in ('active', 'stopped', 'left')),
  note text not null default '' check (length(note) <= 1000),
  bank_enc text check (bank_enc is null or length(bank_enc) <= 4000),
  bank_hint text check (bank_hint is null or length(bank_hint) <= 120),
  checked_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index laruhp_ref_members_sub on public.laruhp_ref_members (sub);
-- 19-2. 紹介リンクの文字。変えても、前の文字のリンクから来た人も数える（ほかの人が同じ文字を取れない）
create table public.laruhp_ref_codes (
  code text primary key check (code ~ '^[a-z0-9][a-z0-9-]{2,29}$'),
  cid text not null references public.laruhp_ref_members(cid) on delete cascade,
  current boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index laruhp_ref_codes_current on public.laruhp_ref_codes (cid) where current;
create index laruhp_ref_codes_cid on public.laruhp_ref_codes (cid);
-- 19-3. 押された数（日本時間の日ごと。だれが押したかは控えない）
create table public.laruhp_ref_clicks (
  cid text not null references public.laruhp_ref_members(cid) on delete cascade,
  day date not null,
  n integer not null default 0 check (n >= 0),
  primary key (cid, day)
);
-- 19-4. 紹介された会社（会社ごとに 1 人の紹介者）。支払いの前に、別の人のリンクから来たら替わる。はじめての支払い（first_paid_at）のあとは替わらない
create table public.laruhp_ref_customers (
  cid text primary key check (cid ~ '^[A-Za-z0-9_:.-]{1,200}$'),
  member_cid text not null references public.laruhp_ref_members(cid) on delete cascade,
  code text not null check (length(code) <= 30),
  clicked_at timestamptz not null,
  joined_at timestamptz not null default now(),
  first_paid_at timestamptz,
  void_note text check (void_note is null or length(void_note) between 1 and 300),
  check (cid <> member_cid)
);
create index laruhp_ref_customers_member on public.laruhp_ref_customers (member_cid);
-- 19-5. 振込（しめた月ごとに 1 人 1 行）。参加者の会社が消えても、払った記録は残す（外部キーは付けない）
create table public.laruhp_ref_payouts (
  id uuid primary key default gen_random_uuid(),
  cid text not null check (length(cid) between 1 and 200),
  name text not null check (length(name) between 1 and 80),
  month date not null check (extract(day from month) = 1),
  amount integer not null check (amount > 0),
  due_on date not null,
  state text not null default 'due' check (state in ('due', 'paid', 'held')),
  paid_on date,
  note text not null default '' check (length(note) <= 1000),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (cid, month),
  check ((state = 'paid') = (paid_on is not null))
);
create index laruhp_ref_payouts_state on public.laruhp_ref_payouts (state, due_on);
-- 19-6. 報酬の明細：お客さまの支払い 1 回に 1 行（返金は負の数）。(source, source_ref) で、同じ支払いを 2 回数えない
create table public.laruhp_ref_rewards (
  id uuid primary key default gen_random_uuid(),
  member_cid text not null references public.laruhp_ref_members(cid) on delete cascade,
  customer_cid text not null check (length(customer_cid) between 1 and 200),
  source text not null check (source in ('stripe', 'app_store', 'google_play', 'larubot', 'manual')),
  source_ref text not null check (length(source_ref) between 1 and 200),
  service text not null check (service in ('hp', 'bot', 'call', 'seo')),
  paid integer not null check (paid <> 0),
  reward integer not null,
  paid_at timestamptz not null,
  month date not null check (extract(day from month) = 1),
  payout_id uuid references public.laruhp_ref_payouts(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (source, source_ref),
  check ((paid > 0 and reward >= 0) or (paid < 0 and reward <= 0))
);
create index laruhp_ref_rewards_member on public.laruhp_ref_rewards (member_cid, month);
create index laruhp_ref_rewards_waiting on public.laruhp_ref_rewards (member_cid) where payout_id is null;
create index laruhp_ref_rewards_customer on public.laruhp_ref_rewards (customer_cid);
do $$
declare t text;
begin
  foreach t in array array['laruhp_ref_members', 'laruhp_ref_codes', 'laruhp_ref_clicks', 'laruhp_ref_customers', 'laruhp_ref_payouts', 'laruhp_ref_rewards'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on table public.%I from public, anon, authenticated', t);
    execute format('grant all on table public.%I to service_role', t);
  end loop;
end $$;
create trigger laruhp_ref_members_updated_at before update on public.laruhp_ref_members
  for each row execute function public.update_updated_at();
create trigger laruhp_ref_payouts_updated_at before update on public.laruhp_ref_payouts
  for each row execute function public.update_updated_at();

-- 紹介リンクの文字を決める・変える（取られていれば taken）。前の文字は、その人のまま残す（10 個まで）
create or replace function public.laruhp_ref_set_code(p_cid text, p_code text)
returns text language plpgsql security definer set search_path = public as $$
declare v_owner text;
begin
  if p_code is null or p_code !~ '^[a-z0-9][a-z0-9-]{2,29}$' then return 'invalid'; end if;
  perform pg_advisory_xact_lock(hashtext('laruhp_ref_code:' || p_code));
  perform 1 from laruhp_ref_members where cid = p_cid for update;
  if not found then return 'no_member'; end if;
  select cid into v_owner from laruhp_ref_codes where code = p_code;
  if v_owner is not null and v_owner <> p_cid then return 'taken'; end if;
  if v_owner is null and (select count(*) from laruhp_ref_codes where cid = p_cid) >= 10 then return 'too_many'; end if;
  update laruhp_ref_codes set current = false where cid = p_cid and current and code <> p_code;
  insert into laruhp_ref_codes (code, cid, current) values (p_code, p_cid, true) on conflict (code) do update set current = true;
  return 'ok';
end $$;

-- 紹介リンクが押された：その日の数に 1 を足す（p_count が偽なら足さない）。知らない文字・参加をやめた人のリンクは null
create or replace function public.laruhp_ref_click(p_code text, p_count boolean)
returns text language plpgsql security definer set search_path = public as $$
declare v_cid text;
begin
  select m.cid into v_cid from laruhp_ref_codes c join laruhp_ref_members m on m.cid = c.cid where c.code = p_code and m.state = 'active';
  if v_cid is null then return null; end if;
  if p_count then
    insert into laruhp_ref_clicks as k (cid, day, n) values (v_cid, (now() at time zone 'Asia/Tokyo')::date, 1)
    on conflict (cid, day) do update set n = k.n + 1;
  end if;
  return v_cid;
end $$;

-- 会社が、紹介リンクから来た。はじめて払う前の会社だけ。最後に押したリンクの人になる
-- own：自分・自分の会社。not_new：前に有料プランを使ったことがある。expired：押してから日がたちすぎ
create or replace function public.laruhp_ref_join(p_customer text, p_sub uuid, p_code text, p_clicked timestamptz, p_days integer)
returns text language plpgsql security definer set search_path = public as $$
declare v_member laruhp_ref_members%rowtype;
begin
  if p_customer is null or p_customer !~ '^[A-Za-z0-9_:.-]{1,200}$' or p_days is null or p_days not between 1 and 400 then return 'invalid'; end if;
  if p_clicked is null or p_clicked > now() + interval '5 minutes' or p_clicked < now() - make_interval(days => p_days) then return 'expired'; end if;
  select m.* into v_member from laruhp_ref_codes c join laruhp_ref_members m on m.cid = c.cid where c.code = p_code and m.state = 'active';
  if not found then return 'no_member'; end if;
  if v_member.cid = p_customer or (p_sub is not null and (v_member.sub = p_sub
     or exists (select 1 from profiles where id = p_sub and larubot_company_public_id = v_member.cid))) then return 'own'; end if;
  if exists (select 1 from laruhp_company_plans where cid = p_customer and contract_starts_at is not null)
     or exists (select 1 from laruhp_store_subscriptions where cid = p_customer and environment = 'production' and state <> 'pending') then return 'not_new'; end if;
  insert into laruhp_ref_customers as r (cid, member_cid, code, clicked_at) values (p_customer, v_member.cid, p_code, p_clicked)
  on conflict (cid) do update set member_cid = excluded.member_cid, code = excluded.code, clicked_at = excluded.clicked_at,
      joined_at = case when r.member_cid = excluded.member_cid then r.joined_at else now() end
    where r.first_paid_at is null and r.void_note is null and r.clicked_at < excluded.clicked_at;
  return 'ok';
end $$;

-- お客さまが払った（p_paid：税別の円）。紹介された会社の、はじめての支払いから p_months か月のあいだだけ、p_rate % を明細に足す
create or replace function public.laruhp_ref_paid(p_customer text, p_source text, p_ref text, p_service text, p_paid integer, p_at timestamptz, p_rate integer, p_months integer)
returns text language plpgsql security definer set search_path = public as $$
declare v_row laruhp_ref_customers%rowtype; v_state text; v_first timestamptz; n integer;
begin
  if p_paid is null or p_paid <= 0 or p_paid > 100000000 or p_at is null or p_rate is null or p_rate not between 1 and 100 or p_months is null or p_months not between 1 and 120 then return 'invalid'; end if;
  select * into v_row from laruhp_ref_customers where cid = p_customer for update;
  if not found then return 'none'; end if;
  if v_row.void_note is not null then return 'void'; end if;
  select state into v_state from laruhp_ref_members where cid = v_row.member_cid;
  if v_state is distinct from 'active' then return 'member_off'; end if;
  v_first := least(coalesce(v_row.first_paid_at, p_at), p_at);
  if v_row.first_paid_at is distinct from v_first then update laruhp_ref_customers set first_paid_at = v_first where cid = p_customer; end if;
  if p_at >= v_first + make_interval(months => p_months) then return 'ended'; end if;
  insert into laruhp_ref_rewards (member_cid, customer_cid, source, source_ref, service, paid, reward, paid_at, month)
  values (v_row.member_cid, p_customer, p_source, p_ref, p_service, p_paid, floor(p_paid::numeric * p_rate / 100)::integer, p_at, date_trunc('month', p_at at time zone 'Asia/Tokyo')::date)
  on conflict (source, source_ref) do nothing;
  get diagnostics n = row_count;
  return case when n = 1 then 'ok' else 'same' end;
end $$;

-- お客さまに返金した：もとの支払い（p_of）の明細を、返した額の分だけ引く。もとの明細が無ければ none
create or replace function public.laruhp_ref_refund(p_source text, p_of text, p_ref text, p_amount integer, p_at timestamptz)
returns text language plpgsql security definer set search_path = public as $$
declare v_row laruhp_ref_rewards%rowtype; v_left integer; v_paid integer; n integer;
begin
  select * into v_row from laruhp_ref_rewards where source = p_source and source_ref = p_of and paid > 0 for update;
  if not found then return 'none'; end if;
  -- 同じ支払いへの返金を足しても、もとの額を超えない
  select v_row.paid + coalesce(sum(paid), 0) into v_left from laruhp_ref_rewards where source = p_source and paid < 0 and starts_with(source_ref, p_of || ':r:');
  v_paid := least(coalesce(p_amount, v_row.paid), v_left);
  if v_paid <= 0 then return 'same'; end if;
  insert into laruhp_ref_rewards (member_cid, customer_cid, source, source_ref, service, paid, reward, paid_at, month)
  values (v_row.member_cid, v_row.customer_cid, p_source, p_of || ':r:' || p_ref, v_row.service, -v_paid, -ceil(v_row.reward::numeric * v_paid / v_row.paid)::integer, p_at, date_trunc('month', p_at at time zone 'Asia/Tokyo')::date)
  on conflict (source, source_ref) do nothing;
  get diagnostics n = row_count;
  return case when n = 1 then 'ok' else 'same' end;
end $$;

-- 月をしめる：p_month までの、まだ振込に入れていない明細の合計が p_min 円以上の人に、振込の行を作る。何度流しても同じ
-- 参加を止めている人（stopped）の分は held（確かめてから払う）。p_only：その人だけ（参加をやめるときの残り）
create or replace function public.laruhp_ref_close(p_month date, p_min integer, p_only text default null)
returns setof public.laruhp_ref_payouts language plpgsql security definer set search_path = public as $$
declare r record; v_row laruhp_ref_payouts%rowtype;
begin
  if p_month is null or extract(day from p_month) <> 1 or p_min is null or p_min < 1 then raise exception 'invalid_close'; end if;
  perform pg_advisory_xact_lock(hashtext('laruhp_ref_close'));
  for r in
    select w.member_cid as cid, m.name, m.state, sum(w.reward)::integer as amount
    from laruhp_ref_rewards w join laruhp_ref_members m on m.cid = w.member_cid
    where w.payout_id is null and w.month <= p_month and (p_only is null or w.member_cid = p_only)
    group by w.member_cid, m.name, m.state having sum(w.reward) >= p_min
  loop
    insert into laruhp_ref_payouts (cid, name, month, amount, due_on, state)
    values (r.cid, r.name, p_month, r.amount, (p_month + interval '2 months' - interval '1 day')::date, case when r.state = 'stopped' then 'held' else 'due' end)
    on conflict (cid, month) do nothing returning * into v_row;
    if found then
      update laruhp_ref_rewards set payout_id = v_row.id where member_cid = r.cid and payout_id is null and month <= p_month;
      return next v_row;
    end if;
  end loop;
end $$;

-- 参加している人の画面に出す数（お客さまの名前や番号は返さない）
create or replace function public.laruhp_ref_summary(p_cid text)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare m date := date_trunc('month', now() at time zone 'Asia/Tokyo')::date;
begin
  return jsonb_build_object(
    'month', m,
    'clicks', jsonb_build_object(
      'month', (select coalesce(sum(n), 0) from laruhp_ref_clicks where cid = p_cid and day >= m),
      'total', (select coalesce(sum(n), 0) from laruhp_ref_clicks where cid = p_cid)),
    'joined', (select count(*) from laruhp_ref_customers where member_cid = p_cid and void_note is null),
    'paying', (select count(*) from laruhp_ref_customers c where c.member_cid = p_cid and c.void_note is null and c.first_paid_at is not null and (
      exists (select 1 from laruhp_company_plans p where p.cid = c.cid and p.subscription_status in ('active', 'trialing', 'past_due'))
      or exists (select 1 from laruhp_store_subscriptions s where s.cid = c.cid and s.environment = 'production' and s.state in ('active', 'grace', 'billing_retry'))
      or exists (select 1 from laruhp_ref_rewards w where w.customer_cid = c.cid and w.paid > 0 and w.source = 'larubot' and w.paid_at > now() - interval '40 days'))),
    'waiting', (select coalesce(sum(reward), 0) from laruhp_ref_rewards where member_cid = p_cid and payout_id is null),
    'months', (select coalesce(jsonb_agg(jsonb_build_object('month', x.month, 'paid', x.paid, 'reward', x.reward, 'count', x.n) order by x.month desc), '[]'::jsonb)
      from (select month, sum(paid) as paid, sum(reward) as reward, count(*) filter (where paid > 0) as n from laruhp_ref_rewards where member_cid = p_cid group by month order by month desc limit 36) x),
    'payouts', (select coalesce(jsonb_agg(jsonb_build_object('month', y.month, 'amount', y.amount, 'due_on', y.due_on, 'state', y.state, 'paid_on', y.paid_on) order by y.month desc), '[]'::jsonb)
      from (select * from laruhp_ref_payouts where cid = p_cid order by month desc limit 36) y));
end $$;
do $$
declare f text;
begin
  foreach f in array array['laruhp_ref_set_code(text, text)', 'laruhp_ref_click(text, boolean)', 'laruhp_ref_join(text, uuid, text, timestamptz, integer)',
    'laruhp_ref_paid(text, text, text, text, integer, timestamptz, integer, integer)', 'laruhp_ref_refund(text, text, text, integer, timestamptz)',
    'laruhp_ref_close(date, integer, text)', 'laruhp_ref_summary(text)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

-- ── 20. 予約が、どこから入ったか（2026-12-28・AI の電話とチャットからも、LARU HP の予約を取れるように。文書 034）──────────
-- web：お客さまがサイトから・shop：お店の人が入れた・call：LARU CALL の AI が電話で・chat：LARUbot のチャットで
alter table public.hp_appointments
  add column via text not null default 'web' check (via in ('web', 'shop', 'call', 'chat'));

-- ── 21. 予約の人数と、席の数（2026-12-28・飲食店や教室でも使える予約。ホームページを出していない会社の、予約のページも）──────────
-- メニューの受け方（config.services[].seat。無ければ、いままでどおり、担当者ごとに 1 組）
--   {"by":"resource"}          選んだ席・部屋の、空いている数だけ（飲食店・貸し部屋）
--   {"by":"group","max":3}     同じ時間に 3 組まで
--   {"by":"people","max":10}   同じ時間に、合わせて 10 名まで（教室・体験）
-- 人数を聞くメニュー（config.services[].party）は、1 回の予約で何名まで。price が 1 名あたりのときは per:"person"
-- 席・部屋（config.resources[]）：seats は何名まで・count は同じものがいくつ
-- 21-1. 予約の行：人数と、予約のときに伺ったこと（[{"label":"…","value":"…"}]）
alter table public.hp_appointments
  add column party integer check (party between 1 and 200),
  add column answers jsonb check (answers is null or jsonb_typeof(answers) = 'array');
-- 21-2. 押さえるもの：1 件で、いくつもの席を押さえる（前は、担当者 1 人と設備 1 つまで）。seat：メニューごとの枠・shop：お店全体の「受け付けない時間」
alter table public.hp_booking_allocations drop constraint hp_booking_allocations_pkey;
alter table public.hp_booking_allocations add constraint hp_booking_allocations_pkey primary key (appointment_id, kind, unit_id);
alter table public.hp_booking_allocations drop constraint hp_booking_allocations_kind_check;
alter table public.hp_booking_allocations add constraint hp_booking_allocations_kind_check check (kind in ('staff', 'resource', 'seat', 'shop'));

-- 21-3. 予約を受けてよいサイトか：公開しているサイトと、予約のページだけを出しているもの（settings_json.bookingOnly）
create function public.hp_takes_bookings(p_site uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (select 1 from sites where id = p_site and (published or coalesce(settings_json->>'bookingOnly', '') = 'true'));
$$;

-- 21-4. その時間に使える席と部屋。足りなければ null。要らないメニューは、空の並び
create function public.hp_schedule_units(p_site uuid, p_config jsonb, p_service jsonb, p_span tstzrange, p_party integer, p_ignore uuid)
returns jsonb language plpgsql stable security definer set search_path = public as $$
declare
  by_what text := p_service->'seat'->>'by';
  party integer := greatest(coalesce(p_party, 1), 1);
  need integer;
  held integer[];
  units jsonb := '[]'::jsonb;
  r record;
  uid text;
begin
  if by_what in ('group', 'people') then
    need := case when by_what = 'group' then 1 else party end;
    select array_agg(x.k order by x.k) into held from (
      select k from generate_series(1, (p_service->'seat'->>'max')::integer) k
      where not exists (select 1 from hp_booking_allocations a where a.site_id = p_site and a.kind = 'seat' and a.unit_id = (p_service->>'id') || '#' || k
        and (p_ignore is null or a.appointment_id <> p_ignore) and a.span && p_span)
      order by k limit need) x;
    if coalesce(array_length(held, 1), 0) < need then return null; end if;
    select jsonb_agg(jsonb_build_object('kind', 'seat', 'id', (p_service->>'id') || '#' || k)) into units from unnest(held) k;
  end if;
  if jsonb_array_length(p_service->'resourceIds') = 0 then return units; end if;
  -- 人数に合う席の、小さいほうから（同じなら、設定の並びの先から）。1 つ目の番号は前のまま（あとから数を増やしても、入っている予約と合う）
  for r in
    select x.value->>'id' as id, x.value->>'name' as name, coalesce((x.value->>'count')::integer, 1) as n
    from jsonb_array_elements(p_config->'resources') with ordinality x(value, ord)
    where (p_service->'resourceIds') ? (x.value->>'id') and ((x.value->>'seats') is null or (x.value->>'seats')::integer >= party)
    order by (x.value->>'seats')::integer nulls last, x.ord
  loop
    for i in 1..r.n loop
      uid := case when i = 1 then r.id else r.id || '#' || i end;
      if not exists (select 1 from hp_booking_allocations a where a.site_id = p_site and a.kind = 'resource' and a.unit_id = uid
        and (p_ignore is null or a.appointment_id <> p_ignore) and a.span && p_span) then
        return units || jsonb_build_array(jsonb_build_object('kind', 'resource', 'id', uid, 'resource', r.id, 'name', r.name));
      end if;
    end loop;
  end loop;
  return null;
end $$;

-- 21-5. 空いている時間。人数（p_party）を渡すと、その人数で入れる時間だけ。units：その予約で押さえるもの（担当者のほか）
drop function public.hp_schedule_slots(uuid, date, text, text, uuid);
create function public.hp_schedule_slots(p_site uuid, p_day date, p_service text, p_staff text default null, p_ignore uuid default null, p_party integer default null)
returns table (starts_at timestamptz, ends_at timestamptz, occupied_until timestamptz, staff_id text, staff_name text, resource_id text, resource_name text, units jsonb)
language plpgsql stable security definer set search_path = public as $$
declare
  c jsonb; svc jsonb; person jsonb; w jsonb; n integer; dow integer; room jsonb;
  t timestamptz; finish timestamptz; occupied timestamptz; v_span tstzrange; got jsonb; people integer; today date := (now() at time zone 'Asia/Tokyo')::date;
begin
  select config into c from hp_booking_calendars where site_id = p_site;
  if c is null or not (c->>'enabled')::boolean or not hp_takes_bookings(p_site) then return; end if;
  if p_day < today or p_day > today + (c->>'advanceDays')::integer or (c->'daysOff') ? p_day::text then return; end if;
  select value into svc from jsonb_array_elements(c->'services') where value->>'id' = p_service;
  if svc is null then return; end if;
  if svc ? 'party' then
    people := coalesce(p_party, 1);
    if people < 1 or people > (svc->>'party')::integer then return; end if;
  end if;
  dow := extract(dow from p_day)::integer;
  for w in select value from jsonb_array_elements(c->'weekly'->dow) loop
    for n in select generate_series((w->>'start')::integer, (w->>'end')::integer - (svc->>'duration')::integer - (svc->>'buffer')::integer, (c->>'step')::integer) loop
      t := (p_day::timestamp + make_interval(mins => n)) at time zone 'Asia/Tokyo';
      finish := t + make_interval(mins => (svc->>'duration')::integer);
      occupied := finish + make_interval(mins => (svc->>'buffer')::integer);
      if t < now() + make_interval(mins => (c->>'leadMinutes')::integer) then continue; end if;
      v_span := tstzrange(t, occupied, '[)');
      if exists (select 1 from hp_booking_allocations a where a.site_id = p_site and a.kind = 'shop' and (p_ignore is null or a.appointment_id <> p_ignore) and a.span && v_span) then continue; end if;
      if svc ? 'seat' then
        -- 担当者を決めない受け方：席・枠の数だけ
        got := hp_schedule_units(p_site, c, svc, v_span, people, p_ignore);
        if got is null then continue; end if;
        person := null;
      else
        got := null;
        for person in select value from jsonb_array_elements(c->'staff') where (svc->'staffIds') ? (value->>'id') and (p_staff is null or value->>'id' = p_staff) loop
          if (person->'daysOff') ? p_day::text then continue; end if;
          if not exists (select 1 from jsonb_array_elements(person->'weekly'->dow) x where (x->>'start')::integer <= n and (x->>'end')::integer >= n + (svc->>'duration')::integer + (svc->>'buffer')::integer) then continue; end if;
          if exists (select 1 from hp_booking_allocations a where a.site_id = p_site and a.kind = 'staff' and a.unit_id = person->>'id' and (p_ignore is null or a.appointment_id <> p_ignore) and a.span && v_span) then continue; end if;
          got := hp_schedule_units(p_site, c, svc, v_span, people, p_ignore);
          exit when got is not null; -- 1 つの始まりの時刻に 1 つでよい（予約を入れるときに、鍵をかけて、もう一度数える）
        end loop;
        if got is null then continue; end if;
      end if;
      select value into room from jsonb_array_elements(got) where value->>'kind' = 'resource' limit 1;
      starts_at := t; ends_at := finish; occupied_until := occupied;
      staff_id := coalesce(person->>'id', ''); staff_name := coalesce(person->>'name', '');
      resource_id := room->>'resource'; resource_name := room->>'name'; units := got;
      return next;
    end loop;
  end loop;
end $$;

-- 21-6. 予約を入れる
create or replace function public.hp_schedule_book(p_site uuid, p_input jsonb, p_token_hash text, p_request_hash text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a hp_appointments; slot record; svc jsonb; c jsonb; t timestamptz; prepaid boolean; merchant hp_payment_accounts; people integer; total bigint;
begin
  perform 1 from sites where id = p_site for update;
  if not found or not hp_takes_bookings(p_site) then raise exception 'not_found'; end if;
  select * into a from hp_appointments where site_id = p_site and client_key = (p_input->>'clientKey')::uuid;
  if found then
    if a.token_hash is distinct from p_token_hash or a.request_hash is distinct from p_request_hash then raise exception 'request_conflict'; end if;
    return (to_jsonb(a) - 'token_hash' - 'request_hash' - 'client_key') || jsonb_build_object('replayed', true);
  end if;
  select config into c from hp_booking_calendars where site_id = p_site and version = (p_input->>'configVersion')::bigint;
  if c is null then raise exception 'quote_changed'; end if;
  select value into svc from jsonb_array_elements(c->'services') where value->>'id' = p_input->>'serviceId';
  if svc is null then raise exception 'slot_taken'; end if;
  if svc ? 'party' then
    people := coalesce(nullif(p_input->>'party', '')::integer, 1);
    if people < 1 or people > (svc->>'party')::integer then raise exception 'party_invalid'; end if;
  end if;
  t := (p_input->>'startsAt')::timestamptz;
  select * into slot from hp_schedule_slots(p_site, (t at time zone 'Asia/Tokyo')::date, p_input->>'serviceId', nullif(p_input->>'staffId', ''), null, people) s where s.starts_at = t limit 1;
  if not found then raise exception 'slot_taken'; end if;
  total := (svc->>'price')::bigint * case when svc->>'per' = 'person' then coalesce(people, 1) else 1 end;
  if total > 99999999 then raise exception 'payment_amount_invalid'; end if;
  prepaid := c->>'paymentMode' = 'prepay' and total > 0;
  if prepaid then
    select null::uuid, k.account_id, k.livemode, k.charges_enabled, k.payouts_enabled, k.updated_at into merchant from hp_company_payment_accounts k join sites s on s.company_public_id = k.company_public_id where s.id = p_site;
    if merchant.account_id is null or not merchant.charges_enabled or not merchant.payouts_enabled then raise exception 'payment_unavailable'; end if;
    if total < 50 then raise exception 'payment_amount_invalid'; end if;
  end if;
  insert into hp_appointments (site_id, client_key, request_hash, token_hash, service_id, service_name, staff_id, staff_name, resource_id, resource_name, starts_at, ends_at, occupied_until, price, name, email, phone, party, answers)
  values (p_site, (p_input->>'clientKey')::uuid, p_request_hash, p_token_hash, svc->>'id', svc->>'name', slot.staff_id, slot.staff_name, slot.resource_id, slot.resource_name, slot.starts_at, slot.ends_at, slot.occupied_until, total,
    p_input->>'name', p_input->>'email', coalesce(p_input->>'phone', ''), people, case when jsonb_typeof(p_input->'answers') = 'array' and jsonb_array_length(p_input->'answers') > 0 then p_input->'answers' end)
  returning * into a;
  if prepaid then
    update hp_appointments set status = 'pending_payment', payment_status = 'pending', hold_until = now() + interval '60 minutes' where id = a.id returning * into a;
    insert into hp_booking_payments (appointment_id, site_id, account_id, livemode) values (a.id, p_site, merchant.account_id, merchant.livemode);
  end if;
  perform hp_schedule_hold(a, slot.units);
  if not coalesce(prepaid, false) then
    insert into hp_booking_events (site_id, appointment_id, revision, action, snapshot) values (p_site, a.id, a.revision, 'created', to_jsonb(a) - 'token_hash' - 'request_hash' - 'client_key');
  end if;
  return (to_jsonb(a) - 'token_hash' - 'request_hash' - 'client_key') || jsonb_build_object('replayed', false);
end $$;
-- その予約の時間を押さえる（担当者がいれば担当者も）
create function public.hp_schedule_hold(a public.hp_appointments, p_units jsonb)
returns void language sql security definer set search_path = public as $$
  insert into hp_booking_allocations (site_id, appointment_id, kind, unit_id, span)
  select a.site_id, a.id, 'staff', a.staff_id, tstzrange(a.starts_at, a.occupied_until, '[)') where a.staff_id <> ''
  union all
  select a.site_id, a.id, x->>'kind', x->>'id', tstzrange(a.starts_at, a.occupied_until, '[)') from jsonb_array_elements(p_units) x;
$$;

-- 21-7. 日時を変える・人数を変える・取り消す。p_party：新しい人数（日時の変更と一緒でも、party だけでもよい）
drop function public.hp_schedule_change(uuid, uuid, text, text, text, timestamptz, text, integer);
create function public.hp_schedule_change(p_site uuid, p_id uuid, p_token_hash text, p_company text, p_action text, p_start timestamptz, p_staff text, p_revision integer, p_party integer default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  a hp_appointments; slot record; c jsonb; svc jsonb; shop boolean; people integer; got jsonb; room jsonb; total integer;
begin
  perform 1 from sites where id = p_site for update;
  select * into a from hp_appointments where site_id = p_site and id = p_id for update;
  shop := exists (select 1 from sites where id = p_site and company_public_id = p_company);
  if a.id is null or not (coalesce(a.token_hash = p_token_hash, false) or shop) then raise exception 'not_found'; end if;
  if p_action = 'lookup' then return to_jsonb(a) - 'token_hash' - 'request_hash' - 'client_key'; end if;
  if p_action not in ('cancel', 'reschedule', 'party') then raise exception 'invalid_action'; end if;
  if a.revision <> p_revision then raise exception 'booking_conflict'; end if;
  if a.status in ('canceled', 'expired') then raise exception 'already_canceled'; end if;
  if a.status = 'pending_payment' then raise exception 'payment_pending'; end if;
  if a.payment_status in ('refund_pending', 'review') then raise exception 'refund_in_progress'; end if;
  select config into c from hp_booking_calendars where site_id = p_site;
  if not shop and a.starts_at <= now() + make_interval(hours => coalesce((c->>'cancelHours')::integer, 24)) then raise exception 'change_closed'; end if;
  if p_action <> 'cancel' then
    select value into svc from jsonb_array_elements(c->'services') where value->>'id' = a.service_id;
    people := case when svc ? 'party' then coalesce(p_party, a.party, 1) else a.party end;
    if svc ? 'party' and (people < 1 or people > (svc->>'party')::integer) then raise exception 'party_invalid'; end if;
    -- 1 名あたりの料金のメニューは、予約したときの 1 名分で数え直す。お支払いが済んでいれば、人数は変えられない（差額の受け取りと返金ができないため）
    total := case when svc->>'per' = 'person' then a.price / greatest(coalesce(a.party, 1), 1) * coalesce(people, 1) else a.price end;
    if total <> a.price and a.payment_status <> 'onsite' then raise exception 'party_paid'; end if;
  end if;
  if p_action = 'reschedule' then
    select * into slot from hp_schedule_slots(p_site, (p_start at time zone 'Asia/Tokyo')::date, a.service_id, nullif(p_staff, ''), a.id, people) s where s.starts_at = p_start limit 1;
    if not found then raise exception 'slot_taken'; end if;
  elsif p_action = 'party' then
    if svc is null or not (svc ? 'party') then raise exception 'party_invalid'; end if;
    got := hp_schedule_units(p_site, c, svc, tstzrange(a.starts_at, a.occupied_until, '[)'), people, a.id);
    if got is null then raise exception 'party_full'; end if;
  end if;
  if p_action = 'cancel' then
    if a.payment_status = 'paid' then
      -- 返金が済んだと Stripe が示すまで、席は空けない（返金が失敗したときに、二重に入らないように）
      update hp_appointments set payment_status = 'refund_pending', revision = revision + 1, updated_at = now() where id = a.id returning * into a;
      update hp_booking_payments set active = true, last_checked_at = null where appointment_id = a.id;
    else
      delete from hp_booking_allocations where appointment_id = a.id;
      update hp_appointments set status = 'canceled', revision = revision + 1, updated_at = now() where id = a.id returning * into a;
    end if;
  elsif p_action = 'party' then
    select value into room from jsonb_array_elements(got) where value->>'kind' = 'resource' limit 1;
    delete from hp_booking_allocations where appointment_id = a.id;
    update hp_appointments set party = people, price = total, resource_id = room->>'resource', resource_name = room->>'name', revision = revision + 1, updated_at = now() where id = a.id returning * into a;
    perform hp_schedule_hold(a, got);
  else
    -- 消してから入れ直すまでが 1 つのまとまり：入らなければ、前の席に戻る
    delete from hp_booking_allocations where appointment_id = a.id;
    update hp_appointments set staff_id = slot.staff_id, staff_name = slot.staff_name, resource_id = slot.resource_id, resource_name = slot.resource_name, starts_at = slot.starts_at, ends_at = slot.ends_at, occupied_until = slot.occupied_until,
      party = people, price = total, revision = revision + 1, updated_at = now() where id = a.id returning * into a;
    perform hp_schedule_hold(a, slot.units);
  end if;
  if a.payment_status <> 'refund_pending' then
    insert into hp_booking_events (site_id, appointment_id, revision, action, snapshot) values (p_site, a.id, a.revision, p_action, to_jsonb(a) - 'token_hash' - 'request_hash' - 'client_key');
  end if;
  return to_jsonb(a) - 'token_hash' - 'request_hash' - 'client_key';
end $$;

-- 21-8. 設定を保存するとき：これからの予約がある担当者・メニュー・設備は消せない（担当者を決めないメニューの予約は、担当者を見ない）
do $$
declare
  def text := pg_get_functiondef('public.hp_schedule_configure(uuid,text,jsonb,bigint)'::regprocedure);
  old_text text := 'not exists(select 1 from jsonb_array_elements(p_config->''staff'') x where x->>''id''=a.staff_id) or';
  new_text text := '(a.staff_id<>'''' and not exists(select 1 from jsonb_array_elements(p_config->''staff'') x where x->>''id''=a.staff_id)) or';
begin
  if strpos(def, old_text) = 0 then raise exception 'configure_staff_check_not_found'; end if;
  execute replace(def, old_text, new_text);
end $$;
do $$
declare f text;
begin
  foreach f in array array['hp_takes_bookings(uuid)', 'hp_schedule_units(uuid, jsonb, jsonb, tstzrange, integer, uuid)', 'hp_schedule_slots(uuid, date, text, text, uuid, integer)',
    'hp_schedule_hold(public.hp_appointments, jsonb)', 'hp_schedule_change(uuid, uuid, text, text, text, timestamptz, text, integer, integer)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
  end loop;
end $$;

commit;
