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
-- 今の RLS（auth.uid() を使う 29 の決まり）は、書き換えずにそのまま動く。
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

commit;
