-- ============================================================================
-- LARU HP の新しい DB（Render Postgres 向け）の SQL の下書き。手で直さないこと。
-- 作り方: supabase/newdb/build.sh（supabase/*.sql ＋ 90_newdb_changes.sql から作る）
-- 当てる順: 00_bootstrap.sql（役割・拡張）→ このファイル → 99_default_privileges.sql
-- ============================================================================
--
-- PostgreSQL database dump
--

\restrict Golpzyf1gZApUejtFQYvvtTcqnuX3hdQBFnKjWjAZczkiUWSNnH3VvMb3XD0ovC


SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: auth; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS auth;


--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS public;


--
-- Name: cid(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.cid() RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select nullif(auth.jwt() ->> 'cid', '')
$$;


--
-- Name: jwt(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.jwt() RETURNS jsonb
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select coalesce(nullif(pg_catalog.current_setting('request.jwt.claims', true), '')::jsonb, '{}'::jsonb)
$$;


--
-- Name: perm(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.perm() RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select case when auth.uid() is not null and auth.cid() is not null
               and (auth.jwt() ->> 'perm') in ('admin', 'member', 'readonly')
              then auth.jwt() ->> 'perm' end
$$;


--
-- Name: role(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.role() RETURNS text
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  select nullif(auth.jwt() ->> 'role', '')
$$;


--
-- Name: uid(); Type: FUNCTION; Schema: auth; Owner: -
--

CREATE FUNCTION auth.uid() RETURNS uuid
    LANGUAGE sql STABLE
    SET search_path TO ''
    AS $$
  -- sub が UUID でなければ、ここで失敗する（読み違えて別の人の行を見せない）
  select nullif(auth.jwt() ->> 'sub', '')::uuid
$$;


--
-- Name: claim_hp_app_push_token(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_hp_app_push_token(p_user uuid, p_token text, p_platform text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform pg_advisory_xact_lock(hashtext('hp_app_push:' || p_token));
  insert into public.hp_app_push_tokens (user_id, token, platform, disabled_at, updated_at)
  values (p_user, p_token, p_platform, null, now())
  on conflict (token) do update set user_id = excluded.user_id, platform = excluded.platform, disabled_at = null, updated_at = now();
end $$;


--
-- Name: claim_hp_push_endpoint(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.claim_hp_push_endpoint(p_user uuid, p_endpoint text, p_subscription jsonb) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  perform pg_advisory_xact_lock(hashtext('hp_push:' || p_endpoint));
  delete from public.hp_push_subscriptions where endpoint = p_endpoint and user_id <> p_user;
  insert into public.hp_push_subscriptions (user_id, endpoint, subscription, disabled_at)
  values (p_user, p_endpoint, p_subscription, null)
  on conflict (user_id, endpoint) do update set subscription = excluded.subscription, disabled_at = null;
end $$;


--
-- Name: guard_sites_custom_domain(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.guard_sites_custom_domain() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_role text;
begin
  v_role := coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'role', '');
  -- service_role（サーバー側処理）と、JWTの無い直接SQL（移行・運用）は通す
  if v_role in ('authenticated', 'anon') then
    if tg_op = 'INSERT' and new.custom_domain is not null then
      raise exception 'custom_domain は直接設定できません。独自ドメインの確認手順を使ってください';
    end if;
    if tg_op = 'UPDATE' and new.custom_domain is distinct from old.custom_domain then
      raise exception 'custom_domain は直接変更できません。独自ドメインの確認手順を使ってください';
    end if;
  end if;
  return new;
end;
$$;


--
-- Name: hp_claim_scheduled_email(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_claim_scheduled_email(p_profile_id uuid, p_kind text, p_period_key text) RETURNS TABLE(delivery_id uuid, claim_token uuid, attempts integer)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_id uuid;
  v_token uuid := gen_random_uuid();
begin
  if p_kind not in ('weekly_digest','retention_day1','retention_day7','retention_day25')
     or p_period_key is null or char_length(p_period_key) not between 1 and 32 then
    raise exception 'invalid scheduled email key';
  end if;

  insert into public.hp_scheduled_email_deliveries(profile_id, kind, period_key)
  values (p_profile_id, p_kind, p_period_key)
  on conflict (profile_id, kind, period_key) do nothing;

  update public.hp_scheduled_email_deliveries d
  set status = 'claimed', claim_token = v_token, claimed_until = now() + interval '10 minutes',
      attempts = d.attempts + 1, last_error = null, updated_at = now()
  where d.profile_id = p_profile_id and d.kind = p_kind and d.period_key = p_period_key
    and d.attempts < 5 and d.status <> 'sent'
    and (d.status in ('pending','failed') or (d.status = 'claimed' and d.claimed_until <= now()))
  returning d.id into v_id;

  if v_id is null then return; end if;
  return query select v_id, v_token, d.attempts
    from public.hp_scheduled_email_deliveries d where d.id = v_id;
end;
$$;


--
-- Name: hp_finish_scheduled_email(uuid, uuid, boolean, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_finish_scheduled_email(p_delivery_id uuid, p_claim_token uuid, p_success boolean, p_provider_id text DEFAULT NULL::text, p_error text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_updated integer;
begin
  update public.hp_scheduled_email_deliveries
  set status = case when p_success then 'sent' else 'failed' end,
      provider_id = case when p_success then left(p_provider_id, 255) else provider_id end,
      last_error = case when p_success then null else left(coalesce(p_error, 'send failed'), 1000) end,
      sent_at = case when p_success then now() else null end,
      claim_token = null, claimed_until = null, updated_at = now()
  where id = p_delivery_id and status = 'claimed' and claim_token = p_claim_token;
  get diagnostics v_updated = row_count;
  return v_updated = 1;
end;
$$;


--
-- Name: hp_legacy_claim_reminders(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_legacy_claim_reminders(p_limit integer DEFAULT 20) RETURNS TABLE(reservation_id uuid, claim_token uuid, site_id uuid, customer_name text, customer_email text, service_name text, starts_at timestamp with time zone, site_name text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_limit<1 or p_limit>100 then raise exception 'invalid_limit'; end if;
  update hp_reservations
  set reminder_status='failed',reminder_claimed_until=null,reminder_claim_token=null,
      reminder_next_attempt_at=now(),reminder_last_error='stale_claim'
  where reminder_status='sending' and reminder_claimed_until<=now() and not reminded;

  return query
  with picked as (
    select r.id from hp_reservations r
    where r.status='confirmed' and not r.reminded and r.email<>''
      and r.slot_datetime>now() and r.slot_datetime<now()+interval '36 hours'
      and r.reminder_status in ('pending','failed') and r.reminder_attempts<5
      and r.reminder_next_attempt_at<=now()
    order by r.slot_datetime,r.created_at for update of r skip locked limit p_limit
  ), claimed as (
    update hp_reservations r set reminder_status='sending',reminder_attempts=r.reminder_attempts+1,
      reminder_claimed_until=now()+interval '10 minutes',reminder_claim_token=gen_random_uuid(),reminder_last_error=null
    from picked p where r.id=p.id returning r.*
  )
  select c.id,c.reminder_claim_token,c.site_id,c.name,c.email,coalesce(c.service,''),c.slot_datetime,s.name
  from claimed c join sites s on s.id=c.site_id;
end $$;


--
-- Name: hp_legacy_finish_reminder(uuid, uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_legacy_finish_reminder(p_id uuid, p_claim_token uuid, p_success boolean, p_error text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare changed integer;
begin
  update hp_reservations set
    reminded=case when p_success then true else reminded end,
    reminder_status=case when p_success then 'sent' else 'failed' end,
    reminder_next_attempt_at=case when p_success or reminder_attempts>=5 then reminder_next_attempt_at
      else now()+make_interval(mins=>least(60,5*(2^greatest(reminder_attempts-1,0))::integer)) end,
    reminder_last_error=case when p_success then null else left(coalesce(p_error,'delivery_failed'),500) end,
    reminder_claimed_until=null,reminder_claim_token=null
  where id=p_id and reminder_status='sending' and reminder_claim_token=p_claim_token;
  get diagnostics changed=row_count;
  return changed=1;
end $$;


--
-- Name: hp_legacy_protect_reminder_state(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_legacy_protect_reminder_state() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if current_user in ('anon','authenticated') and (
    new.reminded is distinct from old.reminded or
    new.reminder_status is distinct from old.reminder_status or
    new.reminder_attempts is distinct from old.reminder_attempts or
    new.reminder_next_attempt_at is distinct from old.reminder_next_attempt_at or
    new.reminder_claimed_until is distinct from old.reminder_claimed_until or
    new.reminder_claim_token is distinct from old.reminder_claim_token or
    new.reminder_last_error is distinct from old.reminder_last_error
  ) then
    raise exception 'reminder_state_managed_by_server';
  end if;
  return new;
end $$;


--
-- Name: hp_payment_attach(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_payment_attach(p_site uuid, p_id uuid, p_session text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
 perform 1 from sites where id=p_site for update;
 update hp_booking_payments set session_id=p_session where site_id=p_site and appointment_id=p_id and (session_id is null or session_id=p_session);
 if not found then raise exception 'payment_mismatch'; end if;
end $$;


--
-- Name: hp_payment_prepare(uuid, uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_payment_prepare(p_site uuid, p_id uuid, p_token_hash text, p_return text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare a hp_appointments; p hp_booking_payments;
begin
 perform 1 from sites where id=p_site for update;
 select * into a from hp_appointments where id=p_id and site_id=p_site for update;
 if not found or a.token_hash is distinct from p_token_hash then raise exception 'not_found'; end if;
 select * into p from hp_booking_payments where appointment_id=p_id for update;
 if not found or a.status<>'pending_payment' then raise exception 'payment_pending'; end if;
 -- A stable body/idempotency key is persisted before making the Stripe request.
 if p.attempted_at is null then
  if a.hold_until<now()+interval '31 minutes' then raise exception 'payment_expired'; end if;
  update hp_booking_payments set attempted_at=now(),return_url=p_return where appointment_id=p_id returning * into p;
 end if;
 return to_jsonb(p)||jsonb_build_object('appointment',to_jsonb(a)-'token_hash'-'request_hash'-'client_key');
end $$;


--
-- Name: hp_payment_settle(uuid, uuid, text, text, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_payment_settle(p_site uuid, p_id uuid, p_state text, p_session text, p_intent text, p_amount integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare a hp_appointments; p hp_booking_payments; action_name text;
begin
 perform 1 from sites where id=p_site for update;
 select * into a from hp_appointments where id=p_id and site_id=p_site for update;
 select * into p from hp_booking_payments where appointment_id=p_id and site_id=p_site for update;
 if a.id is null or p.appointment_id is null then raise exception 'not_found'; end if;
 if p_state='abandoned' then
  -- 押さえが続いているうちは外さない（お客様がまだ払える時間）
  if a.hold_until>now() then raise exception 'payment_mismatch'; end if;
  -- セッションが作られていれば、支払われた可能性がある。勝手に捨てない。
  --
  -- ここを attempted_at で見ていたため、**立ち往生した予約だけが
  -- 永久に解放できなかった。** attempted_at は「決済に進もうとした」印で、
  -- 押さえを作った時点で必ず立つ。つまり解放したい状態では必ず立っている。
  --
  -- 守りたいのは「支払われたかもしれないものを捨てないこと」。
  -- それを決めるのは session_id。1つも作られていなければ請求は起こりえない。
  if p.session_id is not null then raise exception 'payment_mismatch'; end if;
 elsif p_state='review' then
  null;
 elsif p.session_id is null or p.session_id is distinct from p_session then raise exception 'payment_mismatch';
 end if;
 if p_state='paid' then
  if p_amount is distinct from a.price or p_intent is null then raise exception 'payment_mismatch'; end if;
  if p.intent_id is not null and p.intent_id<>p_intent then raise exception 'payment_mismatch'; end if;
  update hp_booking_payments set intent_id=p_intent where appointment_id=p_id;
  if a.status='pending_payment' then
   update hp_appointments set status='confirmed',payment_status='paid',revision=revision+1,updated_at=now() where id=p_id returning * into a;
   update hp_booking_payments set active=false where appointment_id=p_id;
   action_name:='created';
  elsif a.status in ('expired','canceled') and a.payment_status='pending' then
   update hp_appointments set payment_status='refund_pending',revision=revision+1,updated_at=now() where id=p_id returning * into a;
   update hp_booking_payments set active=true where appointment_id=p_id;
  end if;
 elsif p_state in ('expired','abandoned') then
  if a.status='pending_payment' then
   delete from hp_booking_allocations where appointment_id=p_id;
   update hp_appointments set status='expired',revision=revision+1,updated_at=now() where id=p_id returning * into a;
   update hp_booking_payments set active=false where appointment_id=p_id;
  end if;
 elsif p_state='refunded' then
  if p_amount is distinct from a.price or p.intent_id is distinct from p_intent then raise exception 'payment_mismatch'; end if;
  if a.payment_status<>'refunded' then
   delete from hp_booking_allocations where appointment_id=p_id;
   update hp_appointments set status='canceled',payment_status='refunded',revision=revision+1,updated_at=now() where id=p_id returning * into a;
   update hp_booking_payments set active=false where appointment_id=p_id;
   action_name:='refund';
  end if;
 elsif p_state='review' then
  update hp_appointments set payment_status='review',updated_at=now() where id=p_id returning * into a;
  update hp_booking_payments set active=false where appointment_id=p_id;
 else raise exception 'invalid_action';
 end if;
 update hp_booking_payments set last_checked_at=now() where appointment_id=p_id;
 if action_name is not null then
  insert into hp_booking_events(site_id,appointment_id,revision,action,snapshot) values(p_site,p_id,a.revision,action_name,to_jsonb(a)-'token_hash'-'request_hash'-'client_key');
 end if;
 return to_jsonb(a)-'token_hash'-'request_hash'-'client_key';
end $$;


--
-- Name: hp_schedule_book(uuid, jsonb, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_schedule_book(p_site uuid, p_input jsonb, p_token_hash text, p_request_hash text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: hp_schedule_change(uuid, uuid, text, text, text, timestamp with time zone, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_schedule_change(p_site uuid, p_id uuid, p_token_hash text, p_company text, p_action text, p_start timestamp with time zone, p_staff text, p_revision integer, p_party integer DEFAULT NULL::integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: hp_schedule_claim_notifications(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_schedule_claim_notifications(p_limit integer DEFAULT 20) RETURNS TABLE(site_id uuid, appointment_id uuid, revision integer, claim_token uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
 if p_limit<1 or p_limit>100 then raise exception 'invalid_limit'; end if;
 update hp_booking_events set notification_claim_token=null,notification_claimed_until=null,
   next_notification_at=now(),notification_last_error='stale_claim'
 where notified=false and notification_claimed_until<=now();
 return query
 with picked as (
   select e.id from hp_booking_events e
   where e.notified=false and e.notification_attempts<5 and e.next_notification_at<=now()
     and e.created_at>now()-interval '23 hours' and e.notification_claim_token is null
   order by e.next_notification_at,e.created_at for update of e skip locked limit p_limit
 ),claimed as (
   update hp_booking_events e set notification_attempts=e.notification_attempts+1,
     notification_claim_token=gen_random_uuid(),notification_claimed_until=now()+interval '10 minutes'
   from picked p where e.id=p.id returning e.*
 ) select c.site_id,c.appointment_id,c.revision,c.notification_claim_token from claimed c;
end $$;


--
-- Name: hp_schedule_claim_reminders(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_schedule_claim_reminders(p_limit integer DEFAULT 20) RETURNS TABLE(reminder_id uuid, claim_token uuid, kind text, site_id uuid, appointment_id uuid, appointment_revision integer, customer_name text, customer_email text, service_name text, staff_name text, starts_at timestamp with time zone, site_name text)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if p_limit < 1 or p_limit > 100 then raise exception 'invalid_limit'; end if;

  -- A cancellation or reschedule supersedes work that has not been delivered.
  update hp_booking_reminders r set status='obsolete',claimed_until=null,claim_token=null,updated_at=now()
  from hp_appointments a
  where a.site_id=r.site_id and a.id=r.appointment_id
    and r.status in ('pending','failed','sending')
    and (a.status<>'confirmed' or a.revision<>r.appointment_revision or a.starts_at<=now());

  -- A worker may disappear after claiming. Return its lease to the finite retry queue.
  update hp_booking_reminders set status='failed',claimed_until=null,claim_token=null,
    next_attempt_at=now(),last_error='stale_claim',updated_at=now()
  where status='sending' and claimed_until<=now();

  -- Open-ended due ranges recover after a short cron outage. The 24h notice closes
  -- three hours before arrival so it never arrives beside the 2h notice.
  insert into hp_booking_reminders(site_id,appointment_id,appointment_revision,kind,next_attempt_at)
  select a.site_id,a.id,a.revision,'24h',a.starts_at-interval '24 hours'
  from hp_appointments a
  where a.status='confirmed' and a.starts_at>now()+interval '3 hours'
    and a.starts_at-interval '24 hours'<=now()
  -- RETURNS TABLE の appointment_id 等もPL/pgSQL変数として見えるため、
  -- 列名だけの conflict target は本番で ambiguous になる。競合対象を省略し、
  -- この表で定義済みの一意制約に任せる。
  on conflict do nothing;
  insert into hp_booking_reminders(site_id,appointment_id,appointment_revision,kind,next_attempt_at)
  select a.site_id,a.id,a.revision,'2h',a.starts_at-interval '2 hours'
  from hp_appointments a
  where a.status='confirmed' and a.starts_at>now()
    and a.starts_at-interval '2 hours'<=now()
  on conflict do nothing;

  return query
  with picked as (
    select r.id
    from hp_booking_reminders r
    join hp_appointments a on a.site_id=r.site_id and a.id=r.appointment_id
    where r.status in ('pending','failed') and r.attempts<5
      and r.next_attempt_at<=now() and a.status='confirmed'
      and a.revision=r.appointment_revision and a.starts_at>now()
    order by r.next_attempt_at,r.created_at
    for update of r skip locked
    limit p_limit
  ), claimed as (
    update hp_booking_reminders r set
      status='sending',attempts=r.attempts+1,claimed_until=now()+interval '10 minutes',
      claim_token=gen_random_uuid(),updated_at=now()
    from picked p where r.id=p.id
    returning r.*
  )
  select c.id,c.claim_token,c.kind,c.site_id,c.appointment_id,c.appointment_revision,
    a.name,a.email,a.service_name,a.staff_name,a.starts_at,s.name
  from claimed c
  join hp_appointments a on a.site_id=c.site_id and a.id=c.appointment_id
  join sites s on s.id=c.site_id;
end $$;


--
-- Name: hp_schedule_configure(uuid, text, jsonb, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_schedule_configure(p_site uuid, p_company text, p_config jsonb, p_version bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare v bigint; old_active boolean;
begin
 perform 1 from sites where id=p_site and company_public_id=p_company for update;
 if not found then raise exception 'not_found'; end if;
 select version into v from hp_booking_calendars where site_id=p_site;
 if coalesce(v,0)<>p_version then raise exception 'config_conflict'; end if;
 if coalesce(p_config->>'paymentMode','onsite') not in ('onsite','prepay') then raise exception 'invalid_payment_mode'; end if;
 if p_config->>'paymentMode'='prepay' and not exists(select 1 from hp_company_payment_accounts where company_public_id=(select s.company_public_id from sites s where s.id=p_site) and account_id is not null and charges_enabled and payouts_enabled) then raise exception 'payment_unavailable'; end if;
 -- The API validates the bounded config; legacy appointments must finish before switching engines.
 if (p_config->>'enabled')::boolean and to_regclass('public.hp_reservations') is not null then
  execute 'select exists(select 1 from public.hp_reservations where site_id=$1 and (status=''pending'' or (status=''confirmed'' and slot_datetime>now())))' into old_active using p_site;
  if old_active then raise exception 'legacy_active'; end if;
 end if;
 -- Never silently lose the assigned member/room or menu of a future appointment.
 if exists(select 1 from hp_appointments a where a.site_id=p_site and a.status in ('confirmed','pending_payment') and a.occupied_until>now() and (
   (a.staff_id<>'' and not exists(select 1 from jsonb_array_elements(p_config->'staff') x where x->>'id'=a.staff_id)) or
   not exists(select 1 from jsonb_array_elements(p_config->'services') x where x->>'id'=a.service_id) or
   (a.resource_id is not null and not exists(select 1 from jsonb_array_elements(p_config->'resources') x where x->>'id'=a.resource_id)))) then raise exception 'assigned_in_use'; end if;
 insert into hp_booking_calendars(site_id,config,version) values(p_site,p_config,1)
 on conflict(site_id) do update set config=excluded.config,version=hp_booking_calendars.version+1 returning version into v;
 return jsonb_build_object('version',v);
end $_$;


--
-- Name: hp_schedule_finish_notification(uuid, uuid, integer, uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_schedule_finish_notification(p_site uuid, p_appointment uuid, p_revision integer, p_claim_token uuid, p_success boolean, p_error text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare changed integer;
begin
 update hp_booking_events set notification_claim_token=null,notification_claimed_until=null,
   next_notification_at=case when p_success or notification_attempts>=5 then next_notification_at
     else now()+make_interval(mins=>least(60,5*power(2,greatest(notification_attempts-1,0))::integer)) end,
   notification_last_error=case when p_success then null else left(coalesce(p_error,'delivery_failed'),500) end
 where site_id=p_site and appointment_id=p_appointment and revision=p_revision
   and notification_claim_token=p_claim_token and (not p_success or notified=true);
 get diagnostics changed=row_count;return changed=1;
end $$;


--
-- Name: hp_schedule_finish_reminder(uuid, uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_schedule_finish_reminder(p_id uuid, p_claim_token uuid, p_success boolean, p_error text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare changed integer;
begin
  update hp_booking_reminders set
    status=case when p_success then 'sent' else 'failed' end,
    sent_at=case when p_success then now() else sent_at end,
    next_attempt_at=case when p_success or attempts>=5 then next_attempt_at
      else now()+make_interval(mins=>least(60,5*(2^greatest(attempts-1,0))::integer)) end,
    last_error=case when p_success then null else left(coalesce(p_error,'delivery_failed'),500) end,
    claimed_until=null,claim_token=null,updated_at=now()
  where id=p_id and status='sending' and claim_token=p_claim_token;
  get diagnostics changed=row_count;
  return changed=1;
end $$;


SET default_tablespace = '';


--
-- Name: hp_appointments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_appointments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    client_key uuid NOT NULL,
    request_hash text NOT NULL,
    token_hash text NOT NULL,
    service_id text NOT NULL,
    service_name text NOT NULL,
    staff_id text NOT NULL,
    staff_name text NOT NULL,
    resource_id text,
    resource_name text,
    starts_at timestamp with time zone NOT NULL,
    ends_at timestamp with time zone NOT NULL,
    occupied_until timestamp with time zone NOT NULL,
    price integer NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    phone text DEFAULT ''::text NOT NULL,
    status text DEFAULT 'confirmed'::text NOT NULL,
    revision integer DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    payment_status text DEFAULT 'onsite'::text NOT NULL,
    hold_until timestamp with time zone,
    via text DEFAULT 'web'::text NOT NULL,
    party integer,
    answers jsonb,
    CONSTRAINT hp_appointments_answers_check CHECK (((answers IS NULL) OR (jsonb_typeof(answers) = 'array'::text))),
    CONSTRAINT hp_appointments_check CHECK (((starts_at < ends_at) AND (ends_at <= occupied_until))),
    CONSTRAINT hp_appointments_check1 CHECK (((token_hash ~ '^[a-f0-9]{64}$'::text) AND (request_hash ~ '^[a-f0-9]{64}$'::text))),
    CONSTRAINT hp_appointments_party_check CHECK (((party >= 1) AND (party <= 200))),
    CONSTRAINT hp_appointments_payment_status_check CHECK ((payment_status = ANY (ARRAY['onsite'::text, 'pending'::text, 'paid'::text, 'refund_pending'::text, 'refunded'::text, 'review'::text]))),
    CONSTRAINT hp_appointments_price_check CHECK ((price >= 0)),
    CONSTRAINT hp_appointments_status_check CHECK ((status = ANY (ARRAY['confirmed'::text, 'canceled'::text, 'pending_payment'::text, 'expired'::text]))),
    CONSTRAINT hp_appointments_via_check CHECK ((via = ANY (ARRAY['web'::text, 'shop'::text, 'call'::text, 'chat'::text])))
);


--
-- Name: hp_schedule_hold(public.hp_appointments, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_schedule_hold(a public.hp_appointments, p_units jsonb) RETURNS void
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  insert into hp_booking_allocations (site_id, appointment_id, kind, unit_id, span)
  select a.site_id, a.id, 'staff', a.staff_id, tstzrange(a.starts_at, a.occupied_until, '[)') where a.staff_id <> ''
  union all
  select a.site_id, a.id, x->>'kind', x->>'id', tstzrange(a.starts_at, a.occupied_until, '[)') from jsonb_array_elements(p_units) x;
$$;


--
-- Name: hp_schedule_legacy_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_schedule_legacy_guard() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
 perform 1 from sites where id=new.site_id for update;
 if new.status<>'canceled' and (exists(select 1 from hp_booking_calendars where site_id=new.site_id and (config->>'enabled')::boolean) or exists(select 1 from hp_appointments where site_id=new.site_id and status='confirmed' and occupied_until>now())) then raise exception 'schedule_enabled'; end if;
 return new;
end $$;


--
-- Name: hp_schedule_slots(uuid, date, text, text, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_schedule_slots(p_site uuid, p_day date, p_service text, p_staff text DEFAULT NULL::text, p_ignore uuid DEFAULT NULL::uuid, p_party integer DEFAULT NULL::integer) RETURNS TABLE(starts_at timestamp with time zone, ends_at timestamp with time zone, occupied_until timestamp with time zone, staff_id text, staff_name text, resource_id text, resource_name text, units jsonb)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: hp_schedule_units(uuid, jsonb, jsonb, tstzrange, integer, uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_schedule_units(p_site uuid, p_config jsonb, p_service jsonb, p_span tstzrange, p_party integer, p_ignore uuid) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: hp_takes_bookings(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.hp_takes_bookings(p_site uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (select 1 from sites where id = p_site and (published or coalesce(settings_json->>'bookingOnly', '') = 'true'));
$$;


--
-- Name: increment_view_count(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.increment_view_count(site_slug text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_site_id uuid;
begin
  select id into v_site_id from public.sites where slug = site_slug and published = true;
  if v_site_id is null then return; end if;
  update public.sites set view_count = view_count + 1 where id = v_site_id;
  insert into public.daily_views (site_id, date, views)
  values (v_site_id, current_date, 1)
  on conflict (site_id, date) do update set views = public.daily_views.views + 1;
end;
$$;


--
-- Name: increment_view_count_by_domain(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.increment_view_count_by_domain(site_domain text) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_site_id uuid;
begin
  select id into v_site_id from public.sites where custom_domain = site_domain and published = true;
  if v_site_id is null then return; end if;
  update public.sites set view_count = view_count + 1 where id = v_site_id;
  insert into public.daily_views (site_id, date, views)
  values (v_site_id, current_date, 1)
  on conflict (site_id, date) do update set views = public.daily_views.views + 1;
end;
$$;


--
-- Name: laruhp_ab_increment(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_ab_increment(p_slug text, p_variant text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare current_count bigint;
begin
 if p_slug is null or length(p_slug)>160 or p_variant not in ('a','b') then return false; end if;
 select case when settings_json#>>array['abStats',p_variant] ~ '^[0-9]+$'
   then (settings_json#>>array['abStats',p_variant])::bigint else 0 end
 into current_count from public.sites where slug=p_slug and published for update;
 if not found then return false; end if;
 update public.sites set settings_json=coalesce(settings_json,'{}'::jsonb)||jsonb_build_object(
   'abStats',coalesce(settings_json->'abStats','{}'::jsonb)||jsonb_build_object(p_variant,current_count+1)
 ) where slug=p_slug and published;
 return found;
end $_$;


--
-- Name: laruhp_add_usage_budget(text, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_add_usage_budget(p_cid text, p_kind text, p_amount integer) RETURNS void
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_ai_claim_usage(text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_ai_claim_usage(p_scope text, p_limit integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare actor uuid:=auth.uid(); bucket timestamptz:=date_trunc('hour',now()); changed integer;
begin
  if actor is null then raise exception 'unauthorized'; end if;
  if p_scope !~ '^[a-z0-9_-]{1,40}$' or p_limit<1 or p_limit>100 then raise exception 'invalid_limit'; end if;
  insert into hp_ai_usage(user_id,scope,window_start,used)
  values(actor,p_scope,bucket,1)
  on conflict(user_id,scope,window_start) do update
    set used=hp_ai_usage.used+1,updated_at=now()
    where hp_ai_usage.used<p_limit;
  get diagnostics changed=row_count;
  delete from hp_ai_usage where window_start<now()-interval '7 days';
  return changed=1;
end $_$;


--
-- Name: laruhp_claim_usage_budget(text, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_claim_usage_budget(p_cid text, p_kind text, p_amount integer, p_budget integer) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_create_site(text, uuid, integer, text, text, text, jsonb, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_create_site(p_company text, p_user uuid, p_limit integer, p_name text, p_slug text, p_industry text, p_blocks jsonb, p_seo jsonb, p_settings jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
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


--
-- Name: laruhp_domain_apply_check(uuid, text, text, bigint, text, text, text, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_domain_apply_check(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint, p_status text, p_render_domain_id text, p_last_error text, p_make_primary boolean, p_redirects_to text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_row public.site_domains%rowtype;
  v_switched boolean := false;
  v_now timestamptz := now();
begin
  select * into v_row from public.site_domains
   where site_id = p_site_id and host = p_host
   for update;

  if not found
     or v_row.verification_token is distinct from p_fencing_token
     or v_row.operation_epoch is distinct from p_epoch then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;

  -- 解除が始まっている行に、古い検証結果を書き戻さない
  if v_row.status = 'release_pending' then
    return jsonb_build_object('ok', false, 'reason', 'releasing');
  end if;

  update public.site_domains set
    status = p_status,
    render_domain_id = coalesce(p_render_domain_id, render_domain_id),
    render_registered_at = case
      when p_render_domain_id is not null and render_registered_at is null then v_now
      else render_registered_at end,
    last_error = p_last_error,
    last_checked_at = v_now,
    -- 別名でなくなったら転送先も消す
    redirects_to = case when p_status = 'alias' then p_redirects_to else null end,
    ownership_verified_at = case
      when p_status in ('pending_dns','ssl_pending','connected') then coalesce(ownership_verified_at, v_now)
      else ownership_verified_at end,
    dns_verified_at = case
      when p_status in ('ssl_pending','connected') then coalesce(dns_verified_at, v_now)
      else dns_verified_at end,
    ssl_ready_at = case
      when p_status = 'connected' then coalesce(ssl_ready_at, v_now)
      else ssl_ready_at end,
    connected_at = case
      when p_status = 'connected' then coalesce(connected_at, v_now)
      else connected_at end
  where id = v_row.id;

  -- 主URLの自動採用は「いまも未設定」のときだけ。
  -- 検証を始めた時点で未設定でも、その間に利用者が明示的に選んでいれば
  -- そちらを尊重する（上書きしない）。
  if p_make_primary and p_status in ('connected', 'legacy') then
    update public.sites set custom_domain = p_host
     where id = p_site_id and custom_domain is null;
    v_switched := found;
  end if;

  return jsonb_build_object('ok', true, 'switched', v_switched);
end;
$$;


--
-- Name: laruhp_domain_begin_release(uuid, text, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_domain_begin_release(p_site_id uuid, p_host text, p_lease_seconds integer DEFAULT 120) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_row public.site_domains%rowtype;
begin
  select * into v_row from public.site_domains
   where site_id = p_site_id and host = p_host
   for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;

  -- すでに別の解除処理が動いている間は、新しい処理を始めない。
  -- 並行して外部へ出ていくと、遅れた側が新しい世代の登録を消しにいく。
  if v_row.status = 'release_pending'
     and v_row.release_lease_until is not null
     and v_row.release_lease_until > now() then
    return jsonb_build_object('ok', false, 'reason', 'in_progress',
                              'row', to_jsonb(v_row));
  end if;

  update public.sites set custom_domain = null
   where id = p_site_id and custom_domain = p_host;

  update public.site_domains set
    status = 'release_pending',
    operation_epoch = operation_epoch + 1,
    release_requested_at = coalesce(release_requested_at, now()),
    release_operation_id = gen_random_uuid(),
    release_lease_until = now() + make_interval(secs => p_lease_seconds),
    -- 解除前の行から判断して固定する。status はこの更新で release_pending に
    -- 変わるので、legacy だったことを後から判断できなくなるため。
    external_registration_owned = coalesce(
      external_registration_owned,
      v_row.render_domain_id is not null
        or v_row.render_register_started_at is not null
        or v_row.status = 'legacy'
    )
   where id = v_row.id
   returning * into v_row;

  return jsonb_build_object('ok', true, 'row', to_jsonb(v_row));
end;
$$;


--
-- Name: laruhp_domain_claim_release(uuid, text, bigint, uuid, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_domain_claim_release(p_site_id uuid, p_host text, p_epoch bigint, p_operation_id uuid, p_lease_seconds integer DEFAULT 120) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_row public.site_domains%rowtype;
begin
  select * into v_row from public.site_domains
   where site_id = p_site_id and host = p_host for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  if v_row.operation_epoch is distinct from p_epoch
     or v_row.release_operation_id is distinct from p_operation_id
     or v_row.status <> 'release_pending' then
    return jsonb_build_object('ok', false, 'reason', 'stale');
  end if;

  update public.site_domains
     set release_lease_until = now() + make_interval(secs => p_lease_seconds)
   where id = v_row.id;
  return jsonb_build_object('ok', true, 'render_domain_id', v_row.render_domain_id);
end;
$$;


--
-- Name: laruhp_domain_enqueue_orphan_registration(uuid, text, text, text, bigint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_domain_enqueue_orphan_registration(p_site_id uuid, p_host text, p_render_domain_id text, p_fencing_token text, p_epoch bigint, p_message text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_id uuid;
begin
  insert into public.domain_release_queue (
    site_id, host, render_domain_id, verification_token, operation_epoch,
    external_registration_owned, kind, last_error)
  values (p_site_id, p_host, p_render_domain_id, p_fencing_token, p_epoch, true,
          'orphan_registration', p_message)
  returning id into v_id;
  return jsonb_build_object('ok', true, 'id', v_id);
end;
$$;


--
-- Name: laruhp_domain_finish_release(uuid, text, text, bigint, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_domain_finish_release(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint, p_external_settled boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_row public.site_domains%rowtype;
begin
  select * into v_row from public.site_domains
   where site_id = p_site_id and host = p_host
   for update;
  if not found
     or v_row.verification_token is distinct from p_fencing_token
     or v_row.operation_epoch is distinct from p_epoch then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  if v_row.status <> 'release_pending' then
    return jsonb_build_object('ok', false, 'reason', 'not_releasing');
  end if;

  -- 外部の後始末が確認できていない行を消すときは、削除の記録を必ず残す。
  -- （フラグを立てないので BEFORE DELETE トリガがキューへ積む）
  if p_external_settled then
    perform set_config('laruhp.release_done', '1', true);
  end if;
  delete from public.site_domains where id = v_row.id;
  perform set_config('laruhp.release_done', '', true);

  -- キューの完了は、ここではしない。
  -- 以前は host 一致で一括 resolved にしていたため、
  -- 別処理が積んだ未回収の登録（orphan_registration など）まで
  -- 消えたことにしていた。完了は
  -- laruhp_domain_resolve_queue_entry で1件ずつ行う。

  return jsonb_build_object('ok', true, 'external_settled', p_external_settled);
end;
$$;


--
-- Name: laruhp_domain_mark_register_started(uuid, text, text, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_domain_mark_register_started(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_row public.site_domains%rowtype;
begin
  select * into v_row from public.site_domains
   where site_id = p_site_id and host = p_host for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  -- epoch は行を作り直すと 1 に戻りうるので、行の同一性（token）も見る
  if v_row.verification_token is distinct from p_fencing_token
     or v_row.operation_epoch is distinct from p_epoch then
    return jsonb_build_object('ok', false, 'reason', 'stale');
  end if;
  if v_row.status = 'release_pending' then
    return jsonb_build_object('ok', false, 'reason', 'releasing');
  end if;

  update public.site_domains
     set render_register_started_at = coalesce(render_register_started_at, now())
   where id = v_row.id;
  return jsonb_build_object('ok', true);
end;
$$;


--
-- Name: laruhp_domain_mark_release_failed(uuid, text, bigint, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_domain_mark_release_failed(p_site_id uuid, p_host text, p_epoch bigint, p_message text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_row public.site_domains%rowtype;
begin
  select * into v_row from public.site_domains
   where site_id = p_site_id and host = p_host
   for update;
  if not found or v_row.operation_epoch is distinct from p_epoch then
    return jsonb_build_object('ok', false, 'reason', 'stale');
  end if;
  if v_row.status <> 'release_pending' then
    return jsonb_build_object('ok', false, 'reason', 'not_releasing');
  end if;

  update public.site_domains
     set last_error = p_message, last_checked_at = now()
   where id = v_row.id;

  insert into public.domain_release_queue (site_id, host, render_domain_id, last_error, attempts)
  select v_row.site_id, v_row.host, v_row.render_domain_id, p_message, 1
   where not exists (
     select 1 from public.domain_release_queue q
      where q.host = p_host and q.resolved_at is null
   );

  return jsonb_build_object('ok', true);
end;
$$;


--
-- Name: laruhp_domain_pending_queue(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_domain_pending_queue(p_host text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v jsonb;
begin
  select coalesce(jsonb_agg(to_jsonb(q)), '[]'::jsonb) into v
    from public.domain_release_queue q
   where q.host = p_host and q.resolved_at is null;
  return jsonb_build_object('ok', true, 'entries', v);
end;
$$;


--
-- Name: laruhp_domain_pin_release_target(uuid, text, bigint, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_domain_pin_release_target(p_site_id uuid, p_host text, p_epoch bigint, p_operation_id uuid, p_render_domain_id text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_row public.site_domains%rowtype;
begin
  select * into v_row from public.site_domains
   where site_id = p_site_id and host = p_host for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  if v_row.operation_epoch is distinct from p_epoch
     or v_row.release_operation_id is distinct from p_operation_id
     or v_row.status <> 'release_pending' then
    return jsonb_build_object('ok', false, 'reason', 'stale');
  end if;

  update public.site_domains
     set render_domain_id = coalesce(render_domain_id, p_render_domain_id)
   where id = v_row.id
   returning * into v_row;

  return jsonb_build_object('ok', true, 'render_domain_id', v_row.render_domain_id);
end;
$$;


--
-- Name: laruhp_domain_resolve_queue_entry(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_domain_resolve_queue_entry(p_id uuid, p_note text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_n int;
begin
  update public.domain_release_queue
     set resolved_at = now(),
         last_error = coalesce(p_note, last_error),
         attempts = attempts + 1
   where id = p_id and resolved_at is null;
  get diagnostics v_n = row_count;
  return jsonb_build_object('ok', v_n > 0);
end;
$$;


--
-- Name: laruhp_domain_set_primary(uuid, text, text, bigint); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_domain_set_primary(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_row public.site_domains%rowtype;
begin
  select * into v_row from public.site_domains
   where site_id = p_site_id and host = p_host
   for update;

  if not found
     or v_row.verification_token is distinct from p_fencing_token
     or v_row.operation_epoch is distinct from p_epoch then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  -- alias（転送されるホスト）は主URLにできない。
  -- 主URLにすると、そのホスト自身へ転送し続ける輪ができる。
  if v_row.status not in ('connected', 'legacy') then
    return jsonb_build_object('ok', false, 'reason', 'not_connected');
  end if;

  update public.sites set custom_domain = p_host where id = p_site_id;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'gone');
  end if;
  return jsonb_build_object('ok', true);
end;
$$;


--
-- Name: profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.profiles (
    id uuid NOT NULL,
    business_name text,
    stripe_customer_id text,
    stripe_subscription_id text,
    subscription_status text DEFAULT 'inactive'::text NOT NULL,
    contract_starts_at timestamp with time zone,
    contract_ends_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    features jsonb DEFAULT '{"ai": true, "builder": true, "publish": true}'::jsonb NOT NULL,
    is_suspended boolean DEFAULT false NOT NULL,
    admin_notes text,
    digest_enabled boolean DEFAULT true NOT NULL,
    agency_brand_name text,
    agency_logo_url text,
    agency_accent text,
    agency_admin_domain text,
    gmb_place_id text,
    instagram_username text,
    instagram_access_token text,
    pending_larubot_public_id text,
    pending_laruseo_public_id text,
    plan text,
    brand_logo_url text,
    google_refresh_token text,
    retention_emails_sent jsonb,
    search_console_site_url text,
    email text,
    larubot_user_id bigint,
    larubot_company_public_id text,
    display_name text,
    last_login_at timestamp with time zone,
    referred_by uuid,
    acq_source text,
    acq_medium text,
    acq_campaign text,
    acq_landing text,
    signup_tracked_at timestamp with time zone,
    welcome_sent_at timestamp with time zone,
    CONSTRAINT profiles_subscription_status_check CHECK ((subscription_status = ANY (ARRAY['inactive'::text, 'trialing'::text, 'active'::text, 'past_due'::text, 'canceled'::text])))
);


--
-- Name: laruhp_ensure_profile(uuid, bigint, text, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_ensure_profile(p_id uuid, p_larubot_user_id bigint, p_email text, p_company_public_id text DEFAULT NULL::text, p_display_name text DEFAULT NULL::text) RETURNS public.profiles
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_guard_profile_billing(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_guard_profile_billing() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
declare request_role text;
begin
  request_role := coalesce(nullif(current_setting('request.jwt.claims',true),'')::jsonb->>'role','');
  if request_role in ('anon','authenticated') and (
    new.id is distinct from old.id
    or new.plan is distinct from old.plan
    or new.subscription_status is distinct from old.subscription_status
    or new.features is distinct from old.features
    or new.is_suspended is distinct from old.is_suspended
    or new.stripe_customer_id is distinct from old.stripe_customer_id
    or new.stripe_subscription_id is distinct from old.stripe_subscription_id
    or new.contract_starts_at is distinct from old.contract_starts_at
    or new.contract_ends_at is distinct from old.contract_ends_at
    or new.admin_notes is distinct from old.admin_notes
    or new.google_refresh_token is distinct from old.google_refresh_token
    or new.retention_emails_sent is distinct from old.retention_emails_sent
  ) then
    raise exception 'profile_billing_server_only';
  end if;
  return new;
end $$;


--
-- Name: laruhp_guard_profile_identity(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_guard_profile_identity() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_guard_site_publication(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_guard_site_publication() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_loyalty_add_stamp(uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_loyalty_add_stamp(p_card uuid, p_company text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_card public.loyalty_cards%rowtype;
begin
  select c.* into v_card
    from public.loyalty_cards c join public.sites s on s.id=c.site_id
    where c.id=p_card and s.company_public_id=p_company
    for update of c;
  if not found then raise exception 'card_not_found'; end if;
  if v_card.stamps < v_card.max_stamps then
    update public.loyalty_cards
      set stamps=stamps+1,
          last_stamped_at=now(),
          completed_at=case when stamps+1 >= max_stamps then coalesce(completed_at,now()) else null end
      where id=p_card
      returning * into v_card;
  end if;
  return jsonb_build_object(
    'ok',true,'stamps',v_card.stamps,'maxStamps',v_card.max_stamps,
    'completed',v_card.stamps >= v_card.max_stamps,
    'reward',case when v_card.stamps >= v_card.max_stamps then v_card.reward else null end
  );
end $$;


--
-- Name: laruhp_loyalty_configure(uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_loyalty_configure(p_site uuid, p_company text, p_config jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_site public.sites%rowtype;
begin
  if p_config is null or jsonb_typeof(p_config) <> 'object'
     or not (p_config ?& array['maxStamps','reward','cardName']) then
    raise exception 'invalid_config';
  end if;
  select * into v_site from public.sites where id=p_site and company_public_id=p_company for update;
  if not found then raise exception 'site_not_found'; end if;
  update public.sites
    set settings_json=jsonb_set(coalesce(settings_json,'{}'::jsonb),'{loyalty_config}',p_config,true)
    where id=p_site;
  return jsonb_build_object('ok',true,'siteId',p_site);
end $$;


--
-- Name: laruhp_newsletter_set_paused(uuid, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_newsletter_set_paused(p_site uuid, p_company text, p_paused boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_site public.sites%rowtype;
begin
  select * into v_site from public.sites where id=p_site and company_public_id=p_company for update;
  if not found then raise exception 'site_not_found'; end if;
  update public.sites set settings_json=jsonb_set(coalesce(settings_json,'{}'::jsonb),'{newsletter_paused}',to_jsonb(p_paused),true) where id=p_site;
  return jsonb_build_object('ok',true,'paused',p_paused);
end $$;


--
-- Name: laruhp_note_push_company(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_note_push_company(p_user uuid, p_token text, p_cid text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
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
end $_$;


--
-- Name: laruhp_order_status_guard(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_order_status_guard() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  if new.status = old.status then return new; end if;
  if (new.status in ('refund_pending','refunded','refund_review') or old.status in ('refund_pending','refund_review'))
     and coalesce(auth.role(), '') <> 'service_role' then
    raise exception 'refund_requires_service_role';
  end if;
  if not (
    (old.status in ('paid','review') and new.status in ('shipped','completed','refund_pending')) or
    (old.status = 'shipped' and new.status in ('completed','refund_pending')) or
    (old.status = 'completed' and new.status = 'refund_pending') or
    (old.status = 'refund_pending' and new.status in ('refunded','refund_review')) or
    (old.status = 'refund_review' and new.status in ('refund_pending','refunded'))
  ) then
    raise exception 'invalid_order_transition';
  end if;
  return new;
end;
$$;


--
-- Name: laruhp_public_claim_rate(text, text, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_public_claim_rate(p_key_hash text, p_scope text, p_limit integer, p_window_seconds integer) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare bucket timestamptz; claimed integer;
begin
  if p_key_hash is null or p_key_hash !~ '^[0-9a-f]{64}$'
     or p_scope is null or p_scope !~ '^[a-z0-9-]{1,40}$'
     or p_limit is null or p_limit<1 or p_limit>1000
     or p_window_seconds is null or p_window_seconds<60 or p_window_seconds>86400 then
    raise exception 'invalid_rate_limit';
  end if;
  bucket:=to_timestamp(floor(extract(epoch from now())/p_window_seconds)*p_window_seconds);
  insert into hp_public_rate_limits(key_hash,scope,window_start,used)
  values(p_key_hash,p_scope,bucket,1)
  on conflict(key_hash,scope,window_start) do update
    set used=hp_public_rate_limits.used+1,updated_at=now()
    where hp_public_rate_limits.used<p_limit
  returning used into claimed;
  delete from hp_public_rate_limits where window_start<now()-interval '2 days';
  return claimed is not null;
end $_$;


--
-- Name: laruhp_ref_click(text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_ref_click(p_code text, p_count boolean) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_ref_payouts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_ref_payouts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    cid text NOT NULL,
    name text NOT NULL,
    month date NOT NULL,
    amount integer NOT NULL,
    due_on date NOT NULL,
    state text DEFAULT 'due'::text NOT NULL,
    paid_on date,
    note text DEFAULT ''::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_ref_payouts_amount_check CHECK ((amount > 0)),
    CONSTRAINT laruhp_ref_payouts_check CHECK (((state = 'paid'::text) = (paid_on IS NOT NULL))),
    CONSTRAINT laruhp_ref_payouts_cid_check CHECK (((length(cid) >= 1) AND (length(cid) <= 200))),
    CONSTRAINT laruhp_ref_payouts_month_check CHECK ((EXTRACT(day FROM month) = (1)::numeric)),
    CONSTRAINT laruhp_ref_payouts_name_check CHECK (((length(name) >= 1) AND (length(name) <= 80))),
    CONSTRAINT laruhp_ref_payouts_note_check CHECK ((length(note) <= 1000)),
    CONSTRAINT laruhp_ref_payouts_state_check CHECK ((state = ANY (ARRAY['due'::text, 'paid'::text, 'held'::text])))
);


--
-- Name: laruhp_ref_close(date, integer, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_ref_close(p_month date, p_min integer, p_only text DEFAULT NULL::text) RETURNS SETOF public.laruhp_ref_payouts
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_ref_join(text, uuid, text, timestamp with time zone, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_ref_join(p_customer text, p_sub uuid, p_code text, p_clicked timestamp with time zone, p_days integer) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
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
end $_$;


--
-- Name: laruhp_ref_paid(text, text, text, text, integer, timestamp with time zone, integer, integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_ref_paid(p_customer text, p_source text, p_ref text, p_service text, p_paid integer, p_at timestamp with time zone, p_rate integer, p_months integer) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_ref_refund(text, text, text, integer, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_ref_refund(p_source text, p_of text, p_ref text, p_amount integer, p_at timestamp with time zone) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_ref_set_code(text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_ref_set_code(p_cid text, p_code text) RETURNS text
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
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
end $_$;


--
-- Name: laruhp_ref_summary(text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_ref_summary(p_cid text) RETURNS jsonb
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_security_event(text, text, timestamp with time zone, text, uuid, text, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_security_event(p_jti text, p_kind text, p_toe timestamp with time zone, p_cid text DEFAULT NULL::text, p_sub uuid DEFAULT NULL::uuid, p_perm text DEFAULT NULL::text, p_payload jsonb DEFAULT '{}'::jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_security_events_prune(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_security_events_prune() RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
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


--
-- Name: laruhp_sequence_claim(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_sequence_claim(p_limit integer DEFAULT 100) RETURNS TABLE(enrollment_id uuid, claim_token uuid, step_index integer, email text, contact_name text, site_name text, sequence_steps jsonb)
    LANGUAGE sql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  with candidates as (
    select e.id from public.hp_sequence_enrollments e join public.hp_sequences s on s.site_id=e.site_id and s.id=e.sequence_id
    where s.active and s.deleted_at is null and e.next_send_at<=now() and (e.state='queued' or (e.state='processing' and e.claimed_at<now()-interval '15 minutes'))
    order by e.next_send_at,e.id for update of e skip locked limit greatest(1,least(coalesce(p_limit,100),200))
  ), claimed as (
    update public.hp_sequence_enrollments e set state='processing',claim_token=gen_random_uuid(),claimed_at=now(),updated_at=now()
    from candidates c where e.id=c.id returning e.*
  )
  select c.id,c.claim_token,c.step_index,ct.email,ct.name,s.name,q.steps
  from claimed c join public.contacts ct on ct.id=c.contact_id and ct.site_id=c.site_id
  join public.hp_sequences q on q.site_id=c.site_id and q.id=c.sequence_id
  join public.sites s on s.id=c.site_id;
$$;


--
-- Name: laruhp_sequence_delete(uuid, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_sequence_delete(p_site uuid, p_company text, p_sequence text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.hp_sequences set active=false,deleted_at=now(),updated_at=now()
  where site_id=p_site and exists(select 1 from public.sites s where s.id=p_site and s.company_public_id=p_company) and id=p_sequence and deleted_at is null;
  if not found then return jsonb_build_object('ok',false,'reason','not_found'); end if;
  update public.hp_sequence_enrollments set state='cancelled',updated_at=now()
  where site_id=p_site and sequence_id=p_sequence and state='queued';
  return jsonb_build_object('ok',true);
end $$;


--
-- Name: laruhp_sequence_enroll(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_sequence_enroll(p_contact uuid, p_site uuid, p_trigger text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_sequence public.hp_sequences%rowtype; v_id uuid;
begin
  if p_trigger not in ('contact_form','booking','manual') then raise exception 'invalid_trigger'; end if;
  if not exists(select 1 from public.contacts where id=p_contact and site_id=p_site) then raise exception 'contact_not_found'; end if;
  select * into v_sequence from public.hp_sequences where site_id=p_site and trigger=p_trigger and active and deleted_at is null order by created_at,id limit 1;
  if not found then return jsonb_build_object('ok',true,'enrolled',false); end if;
  insert into public.hp_sequence_enrollments(sequence_id,contact_id,site_id,next_send_at)
  values(v_sequence.id,p_contact,p_site,now()) on conflict(site_id,sequence_id,contact_id) do nothing returning id into v_id;
  return jsonb_build_object('ok',true,'enrolled',v_id is not null,'enrollment_id',v_id,'sequence_id',v_sequence.id);
end $$;


--
-- Name: laruhp_sequence_enroll_specific(uuid, uuid, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_sequence_enroll_specific(p_contact uuid, p_site uuid, p_sequence text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_id uuid;
begin
  if not exists(select 1 from public.contacts where id=p_contact and site_id=p_site and nullif(email,'') is not null) then raise exception 'contact_not_found'; end if;
  if not exists(select 1 from public.hp_sequences where site_id=p_site and id=p_sequence and trigger='manual' and active and deleted_at is null) then raise exception 'sequence_not_found'; end if;
  insert into public.hp_sequence_enrollments(sequence_id,contact_id,site_id,next_send_at)
  values(p_sequence,p_contact,p_site,now()) on conflict(site_id,sequence_id,contact_id) do nothing returning id into v_id;
  return jsonb_build_object('ok',true,'enrolled',v_id is not null,'enrollment_id',v_id);
end $$;


--
-- Name: laruhp_sequence_finish(uuid, uuid, boolean, text, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_sequence_finish(p_enrollment uuid, p_claim uuid, p_success boolean, p_provider_id text DEFAULT NULL::text, p_error text DEFAULT NULL::text) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_row public.hp_sequence_enrollments%rowtype; v_steps jsonb; v_next integer; v_delay integer; v_attempt integer;
begin
  select e.* into v_row from public.hp_sequence_enrollments e where e.id=p_enrollment for update;
  if not found or v_row.state<>'processing' or v_row.claim_token is distinct from p_claim then return jsonb_build_object('ok',false,'reason','stale_claim'); end if;
  if p_success then
    if nullif(p_provider_id,'') is null then raise exception 'provider_id_required'; end if;
    insert into public.hp_sequence_deliveries(enrollment_id,step_index,provider_email_id) values(v_row.id,v_row.step_index,p_provider_id)
      on conflict(enrollment_id,step_index) do nothing;
    select steps into v_steps from public.hp_sequences where site_id=v_row.site_id and id=v_row.sequence_id and active and deleted_at is null;
    v_next:=v_row.step_index+1;
    if v_steps is null or v_next>=jsonb_array_length(v_steps) then
      update public.hp_sequence_enrollments set state='completed',claim_token=null,claimed_at=null,last_error=null,updated_at=now() where id=v_row.id;
    else
      v_delay:=greatest(0,least(8760,coalesce((v_steps->v_next->>'delay')::integer,0)));
      update public.hp_sequence_enrollments set state='queued',step_index=v_next,next_send_at=now()+make_interval(hours=>v_delay),attempt_count=0,claim_token=null,claimed_at=null,last_error=null,updated_at=now() where id=v_row.id;
    end if;
  else
    v_attempt:=v_row.attempt_count+1;
    update public.hp_sequence_enrollments set state=case when v_attempt>=5 then 'failed' else 'queued' end,
      attempt_count=v_attempt,next_send_at=now()+make_interval(mins=>(15*power(2,least(v_attempt-1,4)))::integer),
      claim_token=null,claimed_at=null,last_error=left(coalesce(p_error,'send_failed'),500),updated_at=now() where id=v_row.id;
  end if;
  return jsonb_build_object('ok',true,'state',(select state from public.hp_sequence_enrollments where id=v_row.id));
end $$;


--
-- Name: laruhp_sequence_set_active(uuid, text, text, boolean); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_sequence_set_active(p_site uuid, p_company text, p_sequence text, p_active boolean) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update public.hp_sequences set active=p_active,updated_at=now()
  where site_id=p_site and exists(select 1 from public.sites s where s.id=p_site and s.company_public_id=p_company) and id=p_sequence and deleted_at is null;
  if not found then return jsonb_build_object('ok',false,'reason','not_found'); end if;
  if not p_active then
    update public.hp_sequence_enrollments set state='cancelled',updated_at=now()
    where site_id=p_site and sequence_id=p_sequence and state='queued';
  end if;
  return jsonb_build_object('ok',true);
end $$;


--
-- Name: laruhp_shop_claim_notifications(integer); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_shop_claim_notifications(p_limit integer DEFAULT 20) RETURNS TABLE(order_id uuid, claim_token uuid)
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  update hp_orders set notification_claim_token=null,notification_claimed_until=null,
    next_notification_at=now(),notification_last_error='stale_claim'
  where notified_at is null and notification_claimed_until<=now();
  return query with due as (
    select o.id from hp_orders o where o.notified_at is null and o.notification_attempts<5
      and o.next_notification_at<=now() and o.created_at>now()-interval '23 hours'
      and o.notification_claim_token is null
    order by o.next_notification_at,o.created_at for update of o skip locked limit greatest(1,least(p_limit,100))
  ), claimed as (
    update hp_orders o set notification_attempts=o.notification_attempts+1,
      notification_claim_token=gen_random_uuid(),notification_claimed_until=now()+interval '10 minutes'
    from due where o.id=due.id returning o.id,o.notification_claim_token
  ) select c.id,c.notification_claim_token from claimed c;
end $$;


--
-- Name: laruhp_shop_commit_order(uuid, text, text, text, text, integer, jsonb, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_shop_commit_order(p_site_id uuid, p_stripe_session_id text, p_customer_name text, p_customer_email text, p_customer_phone text, p_amount integer, p_items jsonb, p_shipping jsonb, p_cart jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_site public.sites%rowtype;
  v_existing public.hp_orders%rowtype;
  v_order public.hp_orders%rowtype;
  v_settings jsonb;
  v_products jsonb;
  v_cart_item jsonb;
  v_product jsonb;
  v_variant jsonb;
  v_variants jsonb;
  v_product_pos integer;
  v_variant_pos integer;
  v_quantity integer;
  v_stock integer;
  v_inventory_ok boolean := true;
begin
  if p_stripe_session_id is null or length(p_stripe_session_id) < 3 or p_amount is null or p_amount < 0 then
    raise exception 'invalid_order';
  end if;
  if p_items is null or jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items) < 1 then
    raise exception 'invalid_items';
  end if;

  select * into v_site from public.sites where id = p_site_id for update;
  if not found then raise exception 'site_not_found'; end if;

  select * into v_existing from public.hp_orders where stripe_session_id = p_stripe_session_id;
  if found then
    return jsonb_build_object('created', false, 'id', v_existing.id, 'status', v_existing.status);
  end if;

  v_settings := coalesce(v_site.settings_json, '{}'::jsonb);
  v_products := coalesce(v_settings->'products', '[]'::jsonb);
  if p_cart is null or jsonb_typeof(p_cart) is distinct from 'array' or jsonb_array_length(p_cart) < 1
     or jsonb_array_length(p_cart) <> jsonb_array_length(p_items)
     or jsonb_typeof(v_products) is distinct from 'array' then
    v_inventory_ok := false;
  else
    for v_cart_item in select value from jsonb_array_elements(p_cart)
    loop
      begin
        v_quantity := (v_cart_item->>'q')::integer;
      exception when others then
        v_inventory_ok := false;
        exit;
      end;
      if v_quantity is null or v_quantity < 1 or v_quantity > 99 then v_inventory_ok := false; exit; end if;

      select value, ordinality::integer into v_product, v_product_pos
        from jsonb_array_elements(v_products) with ordinality
        where value->>'id' = v_cart_item->>'id' and value->>'active' = 'true'
        limit 1;
      if not found then v_inventory_ok := false; exit; end if;

      if coalesce(v_cart_item->>'v', '') <> '' then
        v_variants := coalesce(v_product->'variants', '[]'::jsonb);
        select value, ordinality::integer into v_variant, v_variant_pos
          from jsonb_array_elements(v_variants) with ordinality
          where value->>'id' = v_cart_item->>'v'
          limit 1;
        if not found then v_inventory_ok := false; exit; end if;
        if v_variant->'stock' is not null and v_variant->'stock' <> 'null'::jsonb then
          begin v_stock := (v_variant->>'stock')::integer;
          exception when others then v_inventory_ok := false; exit; end;
          if v_stock < v_quantity then v_inventory_ok := false; exit; end if;
          v_variants := jsonb_set(v_variants, array[(v_variant_pos - 1)::text, 'stock'], to_jsonb(v_stock - v_quantity), false);
          v_product := jsonb_set(v_product, '{variants}', v_variants, false);
          v_products := jsonb_set(v_products, array[(v_product_pos - 1)::text], v_product, false);
        end if;
      elsif v_product->'stock' is not null and v_product->'stock' <> 'null'::jsonb then
        begin v_stock := (v_product->>'stock')::integer;
        exception when others then v_inventory_ok := false; exit; end;
        if v_stock < v_quantity then v_inventory_ok := false; exit; end if;
        v_products := jsonb_set(v_products, array[(v_product_pos - 1)::text, 'stock'], to_jsonb(v_stock - v_quantity), false);
      end if;
    end loop;
  end if;

  if v_inventory_ok then
    update public.sites
      set settings_json = jsonb_set(v_settings, '{products}', v_products, true)
      where id = p_site_id;
  end if;

  insert into public.hp_orders (
    site_id, stripe_session_id, customer_name, customer_email, customer_phone,
    amount, items, shipping, status, note
  ) values (
    p_site_id, p_stripe_session_id, p_customer_name, p_customer_email, p_customer_phone,
    p_amount, p_items, p_shipping,
    case when v_inventory_ok then 'paid' else 'review' end,
    case when v_inventory_ok then null else '決済後の在庫確認が必要です' end
  ) returning * into v_order;

  return jsonb_build_object(
    'created', true,
    'id', v_order.id,
    'status', v_order.status,
    'inventoryUpdated', v_inventory_ok
  );
end;
$$;


--
-- Name: laruhp_shop_finish_notification(uuid, uuid, boolean, text); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_shop_finish_notification(p_order_id uuid, p_claim_token uuid, p_success boolean, p_error text DEFAULT NULL::text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare n integer;
begin
  update hp_orders set notification_claim_token=null,notification_claimed_until=null,
    next_notification_at=case when p_success or notification_attempts>=5 then next_notification_at
      else now()+make_interval(mins=>least(60,5*power(2,greatest(notification_attempts-1,0))::integer)) end,
    notification_last_error=case when p_success then null else left(coalesce(p_error,'delivery_failed'),500) end
  where id=p_order_id and notification_claim_token=p_claim_token and (not p_success or notified_at is not null);
  get diagnostics n=row_count; return n=1;
end $$;


--
-- Name: laruhp_shop_restock_order(uuid); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_shop_restock_order(p_order_id uuid) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_order public.hp_orders%rowtype;
  v_settings jsonb;
  v_products jsonb;
  v_cart_item jsonb;
  v_product jsonb;
  v_variant jsonb;
  v_variants jsonb;
  v_product_pos integer;
  v_variant_pos integer;
  v_quantity integer;
  v_stock integer;
  v_restored integer := 0;
begin
  -- 注文と、そのサイトを同時に押さえる。
  -- 押さえないと、同じ瞬間の購入と足し戻しがぶつかって片方が消える。
  select * into v_order from public.hp_orders where id = p_order_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'order_not_found');
  end if;

  -- 2回押しても2回戻さない。戻したことを注文に書いておき、あればそこで終わる。
  if coalesce(v_order.restocked, false) then
    return jsonb_build_object('ok', true, 'reason', 'already_restocked', 'restored', 0);
  end if;

  -- 返金・キャンセルが済んでいる注文だけ。まだ売れている注文の在庫は戻さない。
  if v_order.status not in ('refunded', 'canceled') then
    return jsonb_build_object('ok', false, 'reason', 'not_refunded', 'status', v_order.status);
  end if;

  select coalesce(settings_json, '{}'::jsonb) into v_settings
    from public.sites where id = v_order.site_id for update;
  if not found then
    return jsonb_build_object('ok', false, 'reason', 'site_not_found');
  end if;

  v_products := coalesce(v_settings->'products', '[]'::jsonb);

  -- cart が無い注文（この列を足す前のもの）は、戻す先が分からない。
  -- 黙って「戻した」にはせず、そう答える。
  if v_order.cart is null or jsonb_typeof(v_order.cart) is distinct from 'array' then
    return jsonb_build_object('ok', false, 'reason', 'cart_missing');
  end if;

  for v_cart_item in select value from jsonb_array_elements(v_order.cart) loop
    begin v_quantity := (v_cart_item->>'q')::integer;
    exception when others then continue; end;
    if v_quantity is null or v_quantity < 1 then continue; end if;

    select value, ordinality::integer into v_product, v_product_pos
      from jsonb_array_elements(v_products) with ordinality
      where value->>'id' = v_cart_item->>'id'
      limit 1;
    -- 商品がもう無ければ、戻す先が無い。飛ばす（注文の記録は残る）
    if not found then continue; end if;

    if coalesce(v_cart_item->>'v', '') <> '' then
      v_variants := coalesce(v_product->'variants', '[]'::jsonb);
      select value, ordinality::integer into v_variant, v_variant_pos
        from jsonb_array_elements(v_variants) with ordinality
        where value->>'id' = v_cart_item->>'v'
        limit 1;
      if not found then continue; end if;
      -- 在庫を管理していない（stock が null）商品は、そのままにする。
      -- ここで 0 から足すと「無制限」を「在庫◯個」に変えてしまう。
      if v_variant->'stock' is not null and v_variant->'stock' <> 'null'::jsonb then
        begin v_stock := (v_variant->>'stock')::integer;
        exception when others then continue; end;
        v_variants := jsonb_set(v_variants, array[(v_variant_pos - 1)::text, 'stock'], to_jsonb(v_stock + v_quantity), false);
        v_product := jsonb_set(v_product, '{variants}', v_variants, false);
        v_products := jsonb_set(v_products, array[(v_product_pos - 1)::text], v_product, false);
        v_restored := v_restored + v_quantity;
      end if;
    elsif v_product->'stock' is not null and v_product->'stock' <> 'null'::jsonb then
      begin v_stock := (v_product->>'stock')::integer;
      exception when others then continue; end;
      v_products := jsonb_set(v_products, array[(v_product_pos - 1)::text, 'stock'], to_jsonb(v_stock + v_quantity), false);
      v_restored := v_restored + v_quantity;
    end if;
  end loop;

  update public.sites
    set settings_json = jsonb_set(v_settings, '{products}', v_products, true)
    where id = v_order.site_id;

  update public.hp_orders set restocked = true where id = v_order.id;

  return jsonb_build_object('ok', true, 'restored', v_restored);
end;
$$;


--
-- Name: laruhp_token_allowed(uuid, text, timestamp with time zone); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_token_allowed(p_sub uuid, p_cid text, p_iat timestamp with time zone) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select p_sub is not null and p_iat is not null
     and not exists (select 1 from public.laruhp_deleted_users where sub = p_sub)
     and not exists (select 1 from public.laruhp_deleted_companies where p_cid is not null and cid = p_cid)
     and not exists (select 1 from public.laruhp_token_revocations r
                      where r.sub = p_sub and (r.cid = '' or r.cid = p_cid) and r.revoked_before >= p_iat)
$$;


--
-- Name: site_domains_enqueue_release(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.site_domains_enqueue_release() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  -- finish_release から消すときはフラグが立っているので積まない
  if coalesce(current_setting('laruhp.release_done', true), '') = '1' then
    return old;
  end if;
  -- 外部に何かを作った可能性がある行は、消える前に積む。
  -- render_register_started_at（登録を呼んだ記録）を見ていなかったため、
  -- 「登録は通ったがIDを保存する前にサイトごと削除された」行が
  -- 追跡できずに消えていた。
  if old.render_domain_id is not null
     or old.render_register_started_at is not null
     or coalesce(old.external_registration_owned, false)
     or old.status in ('connected', 'legacy', 'release_pending', 'ssl_pending') then
    insert into public.domain_release_queue (
      site_id, host, render_domain_id, verification_token, operation_epoch,
      release_operation_id, external_registration_owned, kind)
    values (
      old.site_id, old.host, old.render_domain_id, old.verification_token, old.operation_epoch,
      old.release_operation_id, old.external_registration_owned, 'release');
  end if;
  return old;
end;
$$;


--
-- Name: site_domains_touch_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.site_domains_touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;


--
-- Name: update_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin new.updated_at = now(); return new; end;
$$;


--
-- Name: account_deletions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.account_deletions (
    user_id uuid NOT NULL,
    state text NOT NULL,
    step text DEFAULT 'started'::text NOT NULL,
    removed_images integer DEFAULT 0 NOT NULL,
    last_error text,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    billing_ends_at timestamp with time zone,
    CONSTRAINT account_deletions_removed_images_check CHECK ((removed_images >= 0)),
    CONSTRAINT account_deletions_state_check CHECK ((state = ANY (ARRAY['deleting'::text, 'completed'::text]))),
    CONSTRAINT account_deletions_step_check CHECK ((step = ANY (ARRAY['started'::text, 'sites_removed'::text, 'images_removed'::text, 'user_deleted'::text, 'completed'::text])))
);


--
-- Name: ai_commands; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_commands (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    session_id text NOT NULL,
    message text NOT NULL,
    image_urls text[] DEFAULT '{}'::text[],
    status text DEFAULT 'pending'::text,
    output text DEFAULT ''::text,
    auto_approve boolean DEFAULT false,
    created_at timestamp with time zone DEFAULT now(),
    started_at timestamp with time zone,
    completed_at timestamp with time zone,
    error_message text,
    git_diff_stat text,
    git_diff text,
    parent_id uuid,
    context_output text,
    auto_retry boolean DEFAULT false,
    CONSTRAINT ai_commands_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'running'::text, 'done'::text, 'error'::text, 'cancelled'::text])))
);


--
-- Name: ai_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ai_sessions (
    id text NOT NULL,
    name text NOT NULL,
    cwd text NOT NULL,
    description text,
    color text DEFAULT 'sky'::text,
    created_at timestamp with time zone DEFAULT now(),
    system_context text,
    title text,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.contacts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    type text DEFAULT 'contact'::text NOT NULL,
    name text NOT NULL,
    email text NOT NULL,
    phone text,
    message text,
    extra_fields jsonb DEFAULT '{}'::jsonb NOT NULL,
    read boolean DEFAULT false NOT NULL,
    crm_status text DEFAULT 'new'::text NOT NULL,
    crm_tags text[] DEFAULT '{}'::text[] NOT NULL,
    crm_note text,
    crm_followup_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT contacts_crm_status_check CHECK ((crm_status = ANY (ARRAY['new'::text, 'in_progress'::text, 'done'::text, 'lost'::text]))),
    CONSTRAINT contacts_type_check CHECK ((type = ANY (ARRAY['contact'::text, 'booking'::text])))
);


--
-- Name: daily_views; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.daily_views (
    id bigint NOT NULL,
    site_id uuid NOT NULL,
    date date DEFAULT CURRENT_DATE NOT NULL,
    views bigint DEFAULT 0 NOT NULL
);


--
-- Name: daily_views_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.daily_views ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.daily_views_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: domain_release_queue; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.domain_release_queue (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid,
    host text NOT NULL,
    render_domain_id text,
    verification_token text,
    operation_epoch bigint,
    release_operation_id uuid,
    external_registration_owned boolean,
    kind text DEFAULT 'release'::text NOT NULL,
    requested_at timestamp with time zone DEFAULT now() NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    last_error text,
    resolved_at timestamp with time zone
);


--
-- Name: heatmap_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.heatmap_events (
    id bigint NOT NULL,
    site_id uuid NOT NULL,
    event_type text NOT NULL,
    x integer,
    y integer,
    scroll_depth integer,
    path text NOT NULL,
    viewport_w integer NOT NULL,
    viewport_h integer NOT NULL,
    session_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT heatmap_events_event_type_check CHECK ((event_type = ANY (ARRAY['click'::text, 'scroll'::text])))
);


--
-- Name: heatmap_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

ALTER TABLE public.heatmap_events ALTER COLUMN id ADD GENERATED ALWAYS AS IDENTITY (
    SEQUENCE NAME public.heatmap_events_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1
);


--
-- Name: hp_ai_usage; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_ai_usage (
    user_id uuid NOT NULL,
    scope text NOT NULL,
    window_start timestamp with time zone NOT NULL,
    used integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hp_ai_usage_used_check CHECK ((used >= 0))
);


--
-- Name: hp_app_push_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_app_push_tokens (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    token text NOT NULL,
    platform text NOT NULL,
    disabled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hp_app_push_tokens_platform_check CHECK ((platform = ANY (ARRAY['ios'::text, 'android'::text]))),
    CONSTRAINT hp_app_push_tokens_token_check CHECK (((length(token) >= 16) AND (length(token) <= 4096)))
);


--
-- Name: hp_booking_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_booking_allocations (
    site_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    kind text NOT NULL,
    unit_id text NOT NULL,
    span tstzrange NOT NULL,
    CONSTRAINT hp_booking_allocations_kind_check CHECK ((kind = ANY (ARRAY['staff'::text, 'resource'::text, 'seat'::text, 'shop'::text]))),
    CONSTRAINT hp_booking_allocations_span_check CHECK (((NOT isempty(span)) AND (NOT lower_inf(span)) AND (NOT upper_inf(span)) AND lower_inc(span) AND (NOT upper_inc(span))))
);


--
-- Name: hp_booking_calendars; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_booking_calendars (
    site_id uuid NOT NULL,
    config jsonb NOT NULL,
    version bigint DEFAULT 1 NOT NULL,
    CONSTRAINT hp_booking_calendars_version_check CHECK ((version > 0))
);


--
-- Name: hp_booking_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_booking_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    revision integer NOT NULL,
    action text NOT NULL,
    snapshot jsonb DEFAULT '{}'::jsonb NOT NULL,
    owner_notified boolean DEFAULT false NOT NULL,
    customer_notified boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    notified boolean DEFAULT false NOT NULL,
    notification_attempts integer DEFAULT 0 NOT NULL,
    next_notification_at timestamp with time zone DEFAULT now() NOT NULL,
    notification_claim_token uuid,
    notification_claimed_until timestamp with time zone,
    notification_last_error text,
    CONSTRAINT hp_booking_events_notification_attempts CHECK (((notification_attempts >= 0) AND (notification_attempts <= 5))),
    CONSTRAINT hp_booking_events_notification_lease CHECK (((notification_claim_token IS NULL) = (notification_claimed_until IS NULL)))
);


--
-- Name: hp_booking_payments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_booking_payments (
    appointment_id uuid NOT NULL,
    site_id uuid NOT NULL,
    account_id text NOT NULL,
    livemode boolean NOT NULL,
    session_id text,
    intent_id text,
    return_url text,
    attempted_at timestamp with time zone,
    refund_started_at timestamp with time zone,
    refund_id text,
    active boolean DEFAULT true NOT NULL,
    last_checked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: hp_booking_reminders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_booking_reminders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    appointment_id uuid NOT NULL,
    appointment_revision integer NOT NULL,
    kind text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    claimed_until timestamp with time zone,
    claim_token uuid,
    sent_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hp_booking_reminders_appointment_revision_check CHECK ((appointment_revision > 0)),
    CONSTRAINT hp_booking_reminders_attempts_check CHECK (((attempts >= 0) AND (attempts <= 5))),
    CONSTRAINT hp_booking_reminders_check CHECK (((status = 'sending'::text) = ((claimed_until IS NOT NULL) AND (claim_token IS NOT NULL)))),
    CONSTRAINT hp_booking_reminders_kind_check CHECK ((kind = ANY (ARRAY['24h'::text, '2h'::text]))),
    CONSTRAINT hp_booking_reminders_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text, 'obsolete'::text])))
);


--
-- Name: hp_company_payment_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_company_payment_accounts (
    company_public_id text NOT NULL,
    account_id text,
    livemode boolean,
    charges_enabled boolean DEFAULT false NOT NULL,
    payouts_enabled boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hp_company_payment_accounts_account_id_check CHECK (((account_id IS NULL) OR (account_id ~ '^acct_[A-Za-z0-9_]{1,120}$'::text))),
    CONSTRAINT hp_company_payment_accounts_company_public_id_check CHECK (((length(company_public_id) >= 1) AND (length(company_public_id) <= 200)))
);


--
-- Name: hp_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    email text NOT NULL,
    password_hash text NOT NULL,
    name text,
    plan text DEFAULT 'free'::text NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    stripe_customer_id text,
    stripe_subscription_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hp_members_plan_check CHECK ((plan = ANY (ARRAY['free'::text, 'paid'::text]))),
    CONSTRAINT hp_members_status_check CHECK ((status = ANY (ARRAY['active'::text, 'inactive'::text])))
);


--
-- Name: hp_orders; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_orders (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    stripe_session_id text,
    stripe_account_id text,
    stripe_payment_intent_id text,
    refund_id text,
    refund_started_at timestamp with time zone,
    customer_name text,
    customer_email text,
    customer_phone text,
    amount integer DEFAULT 0 NOT NULL,
    items jsonb DEFAULT '[]'::jsonb NOT NULL,
    shipping jsonb,
    status text DEFAULT 'paid'::text NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    notified_at timestamp with time zone,
    notification_attempts integer DEFAULT 0 NOT NULL,
    next_notification_at timestamp with time zone DEFAULT (now() + '00:02:00'::interval) NOT NULL,
    notification_claim_token uuid,
    notification_claimed_until timestamp with time zone,
    notification_last_error text,
    cart jsonb,
    restocked boolean DEFAULT false NOT NULL,
    CONSTRAINT hp_orders_notification_attempts CHECK (((notification_attempts >= 0) AND (notification_attempts <= 5))),
    CONSTRAINT hp_orders_notification_lease CHECK (((notification_claim_token IS NULL) = (notification_claimed_until IS NULL))),
    CONSTRAINT hp_orders_status_check CHECK ((status = ANY (ARRAY['paid'::text, 'review'::text, 'shipped'::text, 'completed'::text, 'canceled'::text, 'refund_pending'::text, 'refunded'::text, 'refund_review'::text])))
);


--
-- Name: hp_payment_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_payment_accounts (
    user_id uuid NOT NULL,
    account_id text,
    livemode boolean,
    charges_enabled boolean DEFAULT false NOT NULL,
    payouts_enabled boolean DEFAULT false NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: hp_public_rate_limits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_public_rate_limits (
    key_hash text NOT NULL,
    scope text NOT NULL,
    window_start timestamp with time zone NOT NULL,
    used integer DEFAULT 1 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hp_public_rate_limits_key_hash_check CHECK ((key_hash ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT hp_public_rate_limits_scope_check CHECK ((scope ~ '^[a-z0-9-]{1,40}$'::text)),
    CONSTRAINT hp_public_rate_limits_used_check CHECK (((used >= 1) AND (used <= 1000)))
);


--
-- Name: hp_push_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_push_subscriptions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid NOT NULL,
    endpoint text NOT NULL,
    subscription jsonb NOT NULL,
    disabled_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hp_push_subscriptions_endpoint_check CHECK (((length(endpoint) >= 12) AND (length(endpoint) <= 2048))),
    CONSTRAINT hp_push_subscriptions_subscription_check CHECK ((jsonb_typeof(subscription) = 'object'::text))
);


--
-- Name: hp_reservations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_reservations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    slot_id text NOT NULL,
    slot_datetime timestamp with time zone NOT NULL,
    service text,
    name text NOT NULL,
    email text NOT NULL,
    phone text,
    amount integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    stripe_session_id text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    reminded boolean DEFAULT false NOT NULL,
    reminder_status text DEFAULT 'pending'::text NOT NULL,
    reminder_attempts integer DEFAULT 0 NOT NULL,
    reminder_next_attempt_at timestamp with time zone DEFAULT now() NOT NULL,
    reminder_claimed_until timestamp with time zone,
    reminder_claim_token uuid,
    reminder_last_error text,
    CONSTRAINT hp_reservations_reminder_attempts_check CHECK (((reminder_attempts >= 0) AND (reminder_attempts <= 5))),
    CONSTRAINT hp_reservations_reminder_claim_check CHECK (((reminder_status = 'sending'::text) = ((reminder_claimed_until IS NOT NULL) AND (reminder_claim_token IS NOT NULL)))),
    CONSTRAINT hp_reservations_reminder_status_check CHECK ((reminder_status = ANY (ARRAY['pending'::text, 'sending'::text, 'sent'::text, 'failed'::text]))),
    CONSTRAINT hp_reservations_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'confirmed'::text, 'canceled'::text])))
);


--
-- Name: hp_scheduled_email_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_scheduled_email_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid NOT NULL,
    kind text NOT NULL,
    period_key text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    attempts integer DEFAULT 0 NOT NULL,
    claim_token uuid,
    claimed_until timestamp with time zone,
    provider_id text,
    last_error text,
    sent_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hp_scheduled_email_deliveries_attempts_check CHECK (((attempts >= 0) AND (attempts <= 5))),
    CONSTRAINT hp_scheduled_email_deliveries_check CHECK (((status = 'claimed'::text) = ((claim_token IS NOT NULL) AND (claimed_until IS NOT NULL)))),
    CONSTRAINT hp_scheduled_email_deliveries_check1 CHECK (((status = 'sent'::text) = (sent_at IS NOT NULL))),
    CONSTRAINT hp_scheduled_email_deliveries_kind_check CHECK ((kind = ANY (ARRAY['weekly_digest'::text, 'retention_day1'::text, 'retention_day7'::text, 'retention_day25'::text]))),
    CONSTRAINT hp_scheduled_email_deliveries_period_key_check CHECK (((char_length(period_key) >= 1) AND (char_length(period_key) <= 32))),
    CONSTRAINT hp_scheduled_email_deliveries_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'claimed'::text, 'sent'::text, 'failed'::text])))
);


--
-- Name: hp_sequence_deliveries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_sequence_deliveries (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    enrollment_id uuid NOT NULL,
    step_index integer NOT NULL,
    provider_email_id text NOT NULL,
    sent_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: hp_sequence_enrollments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_sequence_enrollments (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    sequence_id text NOT NULL,
    contact_id uuid NOT NULL,
    site_id uuid NOT NULL,
    step_index integer DEFAULT 0 NOT NULL,
    next_send_at timestamp with time zone DEFAULT now() NOT NULL,
    state text DEFAULT 'queued'::text NOT NULL,
    attempt_count integer DEFAULT 0 NOT NULL,
    claim_token uuid,
    claimed_at timestamp with time zone,
    last_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hp_sequence_enrollments_attempt_count_check CHECK ((attempt_count >= 0)),
    CONSTRAINT hp_sequence_enrollments_state_check CHECK ((state = ANY (ARRAY['queued'::text, 'processing'::text, 'completed'::text, 'cancelled'::text, 'failed'::text]))),
    CONSTRAINT hp_sequence_enrollments_step_index_check CHECK ((step_index >= 0))
);


--
-- Name: hp_sequences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.hp_sequences (
    id text NOT NULL,
    site_id uuid NOT NULL,
    user_id uuid,
    name text NOT NULL,
    trigger text NOT NULL,
    steps jsonb NOT NULL,
    active boolean DEFAULT false NOT NULL,
    deleted_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hp_sequences_name_check CHECK (((char_length(name) >= 1) AND (char_length(name) <= 100))),
    CONSTRAINT hp_sequences_steps_check CHECK (((jsonb_typeof(steps) = 'array'::text) AND ((jsonb_array_length(steps) >= 1) AND (jsonb_array_length(steps) <= 20)))),
    CONSTRAINT hp_sequences_trigger_check CHECK ((trigger = ANY (ARRAY['contact_form'::text, 'booking'::text, 'manual'::text])))
);


--
-- Name: larubot_conversations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.larubot_conversations (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    session_id text,
    messages jsonb NOT NULL,
    summary text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: laruhp_company_admin_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_company_admin_notes (
    cid text NOT NULL,
    notes text DEFAULT ''::text NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_company_admin_notes_cid_check CHECK (((length(cid) >= 1) AND (length(cid) <= 200))),
    CONSTRAINT laruhp_company_admin_notes_notes_check CHECK ((length(notes) <= 2000))
);


--
-- Name: laruhp_company_brand; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_company_brand (
    cid text NOT NULL,
    brand_name text,
    logo_url text,
    accent text,
    builder_logo_url text,
    admin_domain text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_company_brand_accent_check CHECK (((accent IS NULL) OR (accent ~ '^#[0-9a-f]{6}$'::text))),
    CONSTRAINT laruhp_company_brand_admin_domain_check CHECK (((admin_domain IS NULL) OR ((length(admin_domain) <= 253) AND (admin_domain ~ '^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)+$'::text)))),
    CONSTRAINT laruhp_company_brand_brand_name_check CHECK (((brand_name IS NULL) OR ((length(brand_name) >= 1) AND (length(brand_name) <= 80)))),
    CONSTRAINT laruhp_company_brand_builder_logo_url_check CHECK (((builder_logo_url IS NULL) OR ((length(builder_logo_url) <= 2048) AND (builder_logo_url ~ '^https://'::text)))),
    CONSTRAINT laruhp_company_brand_cid_check CHECK (((length(cid) >= 1) AND (length(cid) <= 200))),
    CONSTRAINT laruhp_company_brand_logo_url_check CHECK (((logo_url IS NULL) OR ((length(logo_url) <= 2048) AND (logo_url ~ '^https://'::text))))
);


--
-- Name: laruhp_company_plans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_company_plans (
    cid text NOT NULL,
    plan text,
    subscription_status text DEFAULT 'inactive'::text NOT NULL,
    features jsonb DEFAULT '{"ai": true, "builder": true, "publish": true}'::jsonb NOT NULL,
    is_suspended boolean DEFAULT false NOT NULL,
    stripe_customer_id text,
    stripe_subscription_id text,
    contract_starts_at timestamp with time zone,
    contract_ends_at timestamp with time zone,
    billing_sub uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    billing_source text DEFAULT 'stripe'::text NOT NULL,
    store_ref text,
    CONSTRAINT laruhp_company_plans_billing_source_check CHECK ((billing_source = ANY (ARRAY['stripe'::text, 'app_store'::text, 'google_play'::text, 'manual'::text]))),
    CONSTRAINT laruhp_company_plans_cid_check CHECK (((length(cid) >= 1) AND (length(cid) <= 200))),
    CONSTRAINT laruhp_company_plans_store_ref_check CHECK (((store_ref IS NULL) OR (store_ref ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT laruhp_company_plans_subscription_status_check CHECK ((subscription_status = ANY (ARRAY['inactive'::text, 'trialing'::text, 'active'::text, 'past_due'::text, 'canceled'::text])))
);


--
-- Name: laruhp_deleted_companies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_deleted_companies (
    cid text NOT NULL,
    deleted_at timestamp with time zone NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_deleted_companies_cid_check CHECK (((length(cid) >= 1) AND (length(cid) <= 200)))
);


--
-- Name: laruhp_deleted_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_deleted_users (
    sub uuid NOT NULL,
    deleted_at timestamp with time zone NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: laruhp_push_companies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_push_companies (
    token_id uuid NOT NULL,
    user_id uuid NOT NULL,
    cid text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_push_companies_cid_check CHECK ((cid ~ '^[A-Za-z0-9_:.-]{1,200}$'::text))
);


--
-- Name: laruhp_push_prefs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_push_prefs (
    user_id uuid NOT NULL,
    muted text[] DEFAULT '{}'::text[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_push_prefs_muted_check CHECK ((muted <@ ARRAY['reception'::text, 'booking'::text, 'needs_human'::text, 'form'::text, 'article_ready'::text, 'hp_contact'::text, 'hp_booking'::text, 'hp_order'::text]))
);


--
-- Name: laruhp_ref_clicks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_ref_clicks (
    cid text NOT NULL,
    day date NOT NULL,
    n integer DEFAULT 0 NOT NULL,
    CONSTRAINT laruhp_ref_clicks_n_check CHECK ((n >= 0))
);


--
-- Name: laruhp_ref_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_ref_codes (
    code text NOT NULL,
    cid text NOT NULL,
    current boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_ref_codes_code_check CHECK ((code ~ '^[a-z0-9][a-z0-9-]{2,29}$'::text))
);


--
-- Name: laruhp_ref_customers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_ref_customers (
    cid text NOT NULL,
    member_cid text NOT NULL,
    code text NOT NULL,
    clicked_at timestamp with time zone NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL,
    first_paid_at timestamp with time zone,
    void_note text,
    CONSTRAINT laruhp_ref_customers_check CHECK ((cid <> member_cid)),
    CONSTRAINT laruhp_ref_customers_cid_check CHECK ((cid ~ '^[A-Za-z0-9_:.-]{1,200}$'::text)),
    CONSTRAINT laruhp_ref_customers_code_check CHECK ((length(code) <= 30)),
    CONSTRAINT laruhp_ref_customers_void_note_check CHECK (((void_note IS NULL) OR ((length(void_note) >= 1) AND (length(void_note) <= 300))))
);


--
-- Name: laruhp_ref_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_ref_members (
    cid text NOT NULL,
    sub uuid,
    name text NOT NULL,
    email text NOT NULL,
    places text DEFAULT ''::text NOT NULL,
    terms text NOT NULL,
    agreed_at timestamp with time zone DEFAULT now() NOT NULL,
    state text DEFAULT 'active'::text NOT NULL,
    note text DEFAULT ''::text NOT NULL,
    bank_enc text,
    bank_hint text,
    checked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_ref_members_bank_enc_check CHECK (((bank_enc IS NULL) OR (length(bank_enc) <= 4000))),
    CONSTRAINT laruhp_ref_members_bank_hint_check CHECK (((bank_hint IS NULL) OR (length(bank_hint) <= 120))),
    CONSTRAINT laruhp_ref_members_cid_check CHECK ((cid ~ '^[A-Za-z0-9_:.-]{1,200}$'::text)),
    CONSTRAINT laruhp_ref_members_email_check CHECK (((length(email) >= 3) AND (length(email) <= 254))),
    CONSTRAINT laruhp_ref_members_name_check CHECK (((length(name) >= 1) AND (length(name) <= 80))),
    CONSTRAINT laruhp_ref_members_note_check CHECK ((length(note) <= 1000)),
    CONSTRAINT laruhp_ref_members_places_check CHECK ((length(places) <= 1000)),
    CONSTRAINT laruhp_ref_members_state_check CHECK ((state = ANY (ARRAY['active'::text, 'stopped'::text, 'left'::text]))),
    CONSTRAINT laruhp_ref_members_terms_check CHECK (((length(terms) >= 1) AND (length(terms) <= 40)))
);


--
-- Name: laruhp_ref_rewards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_ref_rewards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    member_cid text NOT NULL,
    customer_cid text NOT NULL,
    source text NOT NULL,
    source_ref text NOT NULL,
    service text NOT NULL,
    paid integer NOT NULL,
    reward integer NOT NULL,
    paid_at timestamp with time zone NOT NULL,
    month date NOT NULL,
    payout_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_ref_rewards_check CHECK ((((paid > 0) AND (reward >= 0)) OR ((paid < 0) AND (reward <= 0)))),
    CONSTRAINT laruhp_ref_rewards_customer_cid_check CHECK (((length(customer_cid) >= 1) AND (length(customer_cid) <= 200))),
    CONSTRAINT laruhp_ref_rewards_month_check CHECK ((EXTRACT(day FROM month) = (1)::numeric)),
    CONSTRAINT laruhp_ref_rewards_paid_check CHECK ((paid <> 0)),
    CONSTRAINT laruhp_ref_rewards_service_check CHECK ((service = ANY (ARRAY['hp'::text, 'bot'::text, 'call'::text, 'seo'::text]))),
    CONSTRAINT laruhp_ref_rewards_source_check CHECK ((source = ANY (ARRAY['stripe'::text, 'app_store'::text, 'google_play'::text, 'larubot'::text, 'manual'::text]))),
    CONSTRAINT laruhp_ref_rewards_source_ref_check CHECK (((length(source_ref) >= 1) AND (length(source_ref) <= 200)))
);


--
-- Name: laruhp_security_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_security_events (
    jti text NOT NULL,
    kind text NOT NULL,
    toe timestamp with time zone NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    received_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_security_events_jti_check CHECK (((length(jti) >= 1) AND (length(jti) <= 200))),
    CONSTRAINT laruhp_security_events_kind_check CHECK ((kind = ANY (ARRAY['company-deleted'::text, 'membership-changed'::text, 'user-deleted'::text, 'unknown'::text])))
);


--
-- Name: laruhp_site_tombstones; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_site_tombstones (
    site_id uuid NOT NULL,
    company_public_id text NOT NULL,
    slug text,
    custom_domain text,
    hosts text[] DEFAULT '{}'::text[] NOT NULL,
    ended_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: laruhp_store_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_store_accounts (
    token uuid DEFAULT gen_random_uuid() NOT NULL,
    cid text NOT NULL,
    sub uuid NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_store_accounts_cid_check CHECK (((length(cid) >= 1) AND (length(cid) <= 200)))
);


--
-- Name: laruhp_store_credits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_store_credits (
    store_ref text NOT NULL,
    store text NOT NULL,
    cid text NOT NULL,
    sub uuid,
    product text NOT NULL,
    quantity integer NOT NULL,
    state text NOT NULL,
    environment text NOT NULL,
    source_id text NOT NULL,
    event_at timestamp with time zone NOT NULL,
    sent_at timestamp with time zone,
    send_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_store_credits_cid_check CHECK (((length(cid) >= 1) AND (length(cid) <= 200))),
    CONSTRAINT laruhp_store_credits_environment_check CHECK ((environment = ANY (ARRAY['production'::text, 'sandbox'::text, 'xcode'::text]))),
    CONSTRAINT laruhp_store_credits_product_check CHECK (((length(product) >= 1) AND (length(product) <= 200))),
    CONSTRAINT laruhp_store_credits_quantity_check CHECK (((quantity >= 1) AND (quantity <= 10))),
    CONSTRAINT laruhp_store_credits_source_id_check CHECK (((length(source_id) >= 1) AND (length(source_id) <= 4096))),
    CONSTRAINT laruhp_store_credits_state_check CHECK ((state = ANY (ARRAY['purchased'::text, 'revoked'::text]))),
    CONSTRAINT laruhp_store_credits_store_check CHECK ((store = ANY (ARRAY['apple'::text, 'google'::text]))),
    CONSTRAINT laruhp_store_credits_store_ref_check CHECK ((store_ref ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: laruhp_store_subscriptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_store_subscriptions (
    store_ref text NOT NULL,
    store text NOT NULL,
    cid text NOT NULL,
    sub uuid,
    owner text NOT NULL,
    product text NOT NULL,
    store_product text NOT NULL,
    source_id text NOT NULL,
    state text NOT NULL,
    period_end timestamp with time zone,
    auto_renew boolean DEFAULT false NOT NULL,
    environment text NOT NULL,
    event_at timestamp with time zone NOT NULL,
    replaced_by text,
    sent_at timestamp with time zone,
    send_error text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_store_subscriptions_cid_check CHECK (((length(cid) >= 1) AND (length(cid) <= 200))),
    CONSTRAINT laruhp_store_subscriptions_environment_check CHECK ((environment = ANY (ARRAY['production'::text, 'sandbox'::text, 'xcode'::text]))),
    CONSTRAINT laruhp_store_subscriptions_owner_check CHECK ((owner = ANY (ARRAY['hp'::text, 'larubot'::text]))),
    CONSTRAINT laruhp_store_subscriptions_product_check CHECK (((length(product) >= 1) AND (length(product) <= 200))),
    CONSTRAINT laruhp_store_subscriptions_replaced_by_check CHECK (((replaced_by IS NULL) OR (replaced_by ~ '^[0-9a-f]{64}$'::text))),
    CONSTRAINT laruhp_store_subscriptions_source_id_check CHECK (((length(source_id) >= 1) AND (length(source_id) <= 4096))),
    CONSTRAINT laruhp_store_subscriptions_state_check CHECK ((state = ANY (ARRAY['trial'::text, 'active'::text, 'grace'::text, 'billing_retry'::text, 'expired'::text, 'revoked'::text, 'pending'::text]))),
    CONSTRAINT laruhp_store_subscriptions_store_check CHECK ((store = ANY (ARRAY['apple'::text, 'google'::text]))),
    CONSTRAINT laruhp_store_subscriptions_store_product_check CHECK (((length(store_product) >= 1) AND (length(store_product) <= 200))),
    CONSTRAINT laruhp_store_subscriptions_store_ref_check CHECK ((store_ref ~ '^[0-9a-f]{64}$'::text))
);


--
-- Name: laruhp_token_revocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_token_revocations (
    sub uuid NOT NULL,
    cid text DEFAULT ''::text NOT NULL,
    revoked_before timestamp with time zone NOT NULL,
    CONSTRAINT laruhp_token_revocations_cid_check CHECK ((length(cid) <= 200))
);


--
-- Name: laruhp_usage_budget; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_usage_budget (
    cid text NOT NULL,
    month date NOT NULL,
    kind text NOT NULL,
    used integer DEFAULT 0 NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT laruhp_usage_budget_cid_check CHECK (((length(cid) >= 1) AND (length(cid) <= 200))),
    CONSTRAINT laruhp_usage_budget_kind_check CHECK ((kind = ANY (ARRAY['ai'::text, 'upload'::text]))),
    CONSTRAINT laruhp_usage_budget_month_check CHECK ((EXTRACT(day FROM month) = (1)::numeric)),
    CONSTRAINT laruhp_usage_budget_used_check CHECK ((used >= 0))
);


--
-- Name: laruhp_web_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.laruhp_web_sessions (
    id text NOT NULL,
    sub uuid NOT NULL,
    cid text,
    refresh_enc text NOT NULL,
    access_enc text,
    access_exp timestamp with time zone,
    id_token_enc text,
    refreshing_until timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    refreshed_at timestamp with time zone DEFAULT now() NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    lock_cid text,
    CONSTRAINT laruhp_web_sessions_cid_check CHECK (((cid IS NULL) OR ((length(cid) >= 1) AND (length(cid) <= 200)))),
    CONSTRAINT laruhp_web_sessions_id_check CHECK ((id ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT laruhp_web_sessions_lock_cid_check CHECK (((lock_cid IS NULL) OR ((length(lock_cid) >= 1) AND (length(lock_cid) <= 200))))
);


--
-- Name: loyalty_cards; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.loyalty_cards (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    customer_name text NOT NULL,
    customer_phone text,
    stamps integer DEFAULT 0 NOT NULL,
    max_stamps integer DEFAULT 10 NOT NULL,
    reward text NOT NULL,
    card_name text DEFAULT 'スタンプカード'::text NOT NULL,
    public_token_hash text,
    last_stamped_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT loyalty_cards_stamp_range CHECK ((((max_stamps >= 1) AND (max_stamps <= 50)) AND ((stamps >= 0) AND (stamps <= max_stamps))))
);


--
-- Name: news_posts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.news_posts (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    user_id uuid,
    title text NOT NULL,
    content text,
    category text,
    image_url text,
    published boolean DEFAULT false NOT NULL,
    published_at timestamp with time zone DEFAULT now(),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    scheduled_at timestamp with time zone
);


--
-- Name: newsletter_campaigns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.newsletter_campaigns (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    user_id uuid,
    request_id uuid NOT NULL,
    variant text DEFAULT 'A'::text NOT NULL,
    subject text NOT NULL,
    sent_count integer DEFAULT 0 NOT NULL,
    failed_count integer DEFAULT 0 NOT NULL,
    open_count integer DEFAULT 0 NOT NULL,
    click_count integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT newsletter_campaigns_variant_check CHECK ((variant = ANY (ARRAY['A'::text, 'B'::text])))
);


--
-- Name: newsletter_email_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.newsletter_email_events (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    campaign_id uuid NOT NULL,
    resend_email_id text NOT NULL,
    recipient_email text NOT NULL,
    event_type text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: newsletter_subscribers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.newsletter_subscribers (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    email text NOT NULL,
    name text,
    subscribed_at timestamp with time zone DEFAULT now() NOT NULL,
    unsubscribed_at timestamp with time zone
);


--
-- Name: referrals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.referrals (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    referrer_id uuid NOT NULL,
    code text NOT NULL,
    uses integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: site_domains; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_domains (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    host text NOT NULL,
    status text DEFAULT 'pending_ownership'::text NOT NULL,
    verification_token text NOT NULL,
    ownership_verified_at timestamp with time zone,
    dns_verified_at timestamp with time zone,
    ssl_ready_at timestamp with time zone,
    connected_at timestamp with time zone,
    last_checked_at timestamp with time zone,
    last_error text,
    render_domain_id text,
    render_registered_at timestamp with time zone,
    render_register_started_at timestamp with time zone,
    release_requested_at timestamp with time zone,
    external_registration_owned boolean,
    release_operation_id uuid,
    release_lease_until timestamp with time zone,
    redirects_to text,
    operation_epoch bigint DEFAULT 1 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT site_domains_status_check CHECK ((status = ANY (ARRAY['pending_ownership'::text, 'pending_dns'::text, 'ssl_pending'::text, 'connected'::text, 'failed'::text, 'legacy'::text, 'release_pending'::text, 'alias'::text])))
);


--
-- Name: site_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    user_id uuid,
    invited_email text NOT NULL,
    role text DEFAULT 'conversation_viewer'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    invite_token text,
    invite_expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT site_members_role_check CHECK ((role = 'conversation_viewer'::text)),
    CONSTRAINT site_members_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'active'::text])))
);


--
-- Name: site_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.site_versions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    site_id uuid NOT NULL,
    label text,
    blocks_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    seo_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    settings_json jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: sites; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sites (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    user_id uuid,
    name text DEFAULT 'マイサイト'::text NOT NULL,
    slug text,
    industry text,
    blocks_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    seo_json jsonb DEFAULT '{"title": "", "ogTitle": "", "keywords": "", "description": "", "ogDescription": ""}'::jsonb NOT NULL,
    settings_json jsonb DEFAULT '{"style": "modern", "larubot": true, "laruseo": true, "colorScheme": "professional-blue"}'::jsonb NOT NULL,
    published boolean DEFAULT false NOT NULL,
    published_html text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    view_count bigint DEFAULT 0 NOT NULL,
    custom_domain text,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    lead_scores jsonb,
    company_public_id text NOT NULL,
    CONSTRAINT sites_company_public_id_check CHECK (((length(company_public_id) >= 1) AND (length(company_public_id) <= 200)))
);


--
-- Name: watcher_health; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.watcher_health (
    session_id text NOT NULL,
    git_branch text,
    uncommitted_count integer DEFAULT 0,
    last_commit_msg text,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: watcher_heartbeat; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.watcher_heartbeat (
    id text DEFAULT 'main'::text NOT NULL,
    last_seen timestamp with time zone DEFAULT now()
);


--
-- Name: account_deletions account_deletions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.account_deletions
    ADD CONSTRAINT account_deletions_pkey PRIMARY KEY (user_id);


--
-- Name: ai_commands ai_commands_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_commands
    ADD CONSTRAINT ai_commands_pkey PRIMARY KEY (id);


--
-- Name: ai_sessions ai_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_sessions
    ADD CONSTRAINT ai_sessions_pkey PRIMARY KEY (id);


--
-- Name: contacts contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contacts
    ADD CONSTRAINT contacts_pkey PRIMARY KEY (id);


--
-- Name: daily_views daily_views_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_views
    ADD CONSTRAINT daily_views_pkey PRIMARY KEY (id);


--
-- Name: daily_views daily_views_site_id_date_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_views
    ADD CONSTRAINT daily_views_site_id_date_key UNIQUE (site_id, date);


--
-- Name: domain_release_queue domain_release_queue_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.domain_release_queue
    ADD CONSTRAINT domain_release_queue_pkey PRIMARY KEY (id);


--
-- Name: heatmap_events heatmap_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.heatmap_events
    ADD CONSTRAINT heatmap_events_pkey PRIMARY KEY (id);


--
-- Name: hp_ai_usage hp_ai_usage_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_ai_usage
    ADD CONSTRAINT hp_ai_usage_pkey PRIMARY KEY (user_id, scope, window_start);


--
-- Name: hp_app_push_tokens hp_app_push_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_app_push_tokens
    ADD CONSTRAINT hp_app_push_tokens_pkey PRIMARY KEY (id);


--
-- Name: hp_app_push_tokens hp_app_push_tokens_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_app_push_tokens
    ADD CONSTRAINT hp_app_push_tokens_token_key UNIQUE (token);


--
-- Name: hp_appointments hp_appointments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_appointments
    ADD CONSTRAINT hp_appointments_pkey PRIMARY KEY (id);


--
-- Name: hp_appointments hp_appointments_site_id_client_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_appointments
    ADD CONSTRAINT hp_appointments_site_id_client_key_key UNIQUE (site_id, client_key);


--
-- Name: hp_appointments hp_appointments_site_id_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_appointments
    ADD CONSTRAINT hp_appointments_site_id_id_key UNIQUE (site_id, id);


--
-- Name: hp_booking_allocations hp_booking_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_allocations
    ADD CONSTRAINT hp_booking_allocations_pkey PRIMARY KEY (appointment_id, kind, unit_id);


--
-- Name: hp_booking_allocations hp_booking_allocations_site_id_kind_unit_id_span_excl; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_allocations
    ADD CONSTRAINT hp_booking_allocations_site_id_kind_unit_id_span_excl EXCLUDE USING gist (site_id WITH =, kind WITH =, unit_id WITH =, span WITH &&);


--
-- Name: hp_booking_calendars hp_booking_calendars_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_calendars
    ADD CONSTRAINT hp_booking_calendars_pkey PRIMARY KEY (site_id);


--
-- Name: hp_booking_events hp_booking_events_appointment_id_revision_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_events
    ADD CONSTRAINT hp_booking_events_appointment_id_revision_key UNIQUE (appointment_id, revision);


--
-- Name: hp_booking_events hp_booking_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_events
    ADD CONSTRAINT hp_booking_events_pkey PRIMARY KEY (id);


--
-- Name: hp_booking_payments hp_booking_payments_intent_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_payments
    ADD CONSTRAINT hp_booking_payments_intent_id_key UNIQUE (intent_id);


--
-- Name: hp_booking_payments hp_booking_payments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_payments
    ADD CONSTRAINT hp_booking_payments_pkey PRIMARY KEY (appointment_id);


--
-- Name: hp_booking_payments hp_booking_payments_session_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_payments
    ADD CONSTRAINT hp_booking_payments_session_id_key UNIQUE (session_id);


--
-- Name: hp_booking_reminders hp_booking_reminders_appointment_id_appointment_revision_ki_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_reminders
    ADD CONSTRAINT hp_booking_reminders_appointment_id_appointment_revision_ki_key UNIQUE (appointment_id, appointment_revision, kind);


--
-- Name: hp_booking_reminders hp_booking_reminders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_reminders
    ADD CONSTRAINT hp_booking_reminders_pkey PRIMARY KEY (id);


--
-- Name: hp_company_payment_accounts hp_company_payment_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_company_payment_accounts
    ADD CONSTRAINT hp_company_payment_accounts_pkey PRIMARY KEY (company_public_id);


--
-- Name: hp_members hp_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_members
    ADD CONSTRAINT hp_members_pkey PRIMARY KEY (id);


--
-- Name: hp_members hp_members_site_id_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_members
    ADD CONSTRAINT hp_members_site_id_email_key UNIQUE (site_id, email);


--
-- Name: hp_orders hp_orders_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_orders
    ADD CONSTRAINT hp_orders_pkey PRIMARY KEY (id);


--
-- Name: hp_orders hp_orders_stripe_session_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_orders
    ADD CONSTRAINT hp_orders_stripe_session_id_key UNIQUE (stripe_session_id);


--
-- Name: hp_payment_accounts hp_payment_accounts_account_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_payment_accounts
    ADD CONSTRAINT hp_payment_accounts_account_id_key UNIQUE (account_id);


--
-- Name: hp_payment_accounts hp_payment_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_payment_accounts
    ADD CONSTRAINT hp_payment_accounts_pkey PRIMARY KEY (user_id);


--
-- Name: hp_public_rate_limits hp_public_rate_limits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_public_rate_limits
    ADD CONSTRAINT hp_public_rate_limits_pkey PRIMARY KEY (key_hash, scope, window_start);


--
-- Name: hp_push_subscriptions hp_push_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_push_subscriptions
    ADD CONSTRAINT hp_push_subscriptions_pkey PRIMARY KEY (id);


--
-- Name: hp_push_subscriptions hp_push_subscriptions_user_id_endpoint_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_push_subscriptions
    ADD CONSTRAINT hp_push_subscriptions_user_id_endpoint_key UNIQUE (user_id, endpoint);


--
-- Name: hp_reservations hp_reservations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_reservations
    ADD CONSTRAINT hp_reservations_pkey PRIMARY KEY (id);


--
-- Name: hp_scheduled_email_deliveries hp_scheduled_email_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_scheduled_email_deliveries
    ADD CONSTRAINT hp_scheduled_email_deliveries_pkey PRIMARY KEY (id);


--
-- Name: hp_scheduled_email_deliveries hp_scheduled_email_deliveries_profile_id_kind_period_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_scheduled_email_deliveries
    ADD CONSTRAINT hp_scheduled_email_deliveries_profile_id_kind_period_key_key UNIQUE (profile_id, kind, period_key);


--
-- Name: hp_sequence_deliveries hp_sequence_deliveries_enrollment_id_step_index_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_sequence_deliveries
    ADD CONSTRAINT hp_sequence_deliveries_enrollment_id_step_index_key UNIQUE (enrollment_id, step_index);


--
-- Name: hp_sequence_deliveries hp_sequence_deliveries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_sequence_deliveries
    ADD CONSTRAINT hp_sequence_deliveries_pkey PRIMARY KEY (id);


--
-- Name: hp_sequence_enrollments hp_sequence_enrollments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_sequence_enrollments
    ADD CONSTRAINT hp_sequence_enrollments_pkey PRIMARY KEY (id);


--
-- Name: hp_sequence_enrollments hp_sequence_enrollments_site_id_sequence_id_contact_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_sequence_enrollments
    ADD CONSTRAINT hp_sequence_enrollments_site_id_sequence_id_contact_id_key UNIQUE (site_id, sequence_id, contact_id);


--
-- Name: hp_sequences hp_sequences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_sequences
    ADD CONSTRAINT hp_sequences_pkey PRIMARY KEY (site_id, id);


--
-- Name: larubot_conversations larubot_conversations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.larubot_conversations
    ADD CONSTRAINT larubot_conversations_pkey PRIMARY KEY (id);


--
-- Name: laruhp_company_admin_notes laruhp_company_admin_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_company_admin_notes
    ADD CONSTRAINT laruhp_company_admin_notes_pkey PRIMARY KEY (cid);


--
-- Name: laruhp_company_brand laruhp_company_brand_admin_domain_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_company_brand
    ADD CONSTRAINT laruhp_company_brand_admin_domain_key UNIQUE (admin_domain);


--
-- Name: laruhp_company_brand laruhp_company_brand_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_company_brand
    ADD CONSTRAINT laruhp_company_brand_pkey PRIMARY KEY (cid);


--
-- Name: laruhp_company_plans laruhp_company_plans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_company_plans
    ADD CONSTRAINT laruhp_company_plans_pkey PRIMARY KEY (cid);


--
-- Name: laruhp_company_plans laruhp_company_plans_stripe_customer_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_company_plans
    ADD CONSTRAINT laruhp_company_plans_stripe_customer_id_key UNIQUE (stripe_customer_id);


--
-- Name: laruhp_company_plans laruhp_company_plans_stripe_subscription_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_company_plans
    ADD CONSTRAINT laruhp_company_plans_stripe_subscription_id_key UNIQUE (stripe_subscription_id);


--
-- Name: laruhp_deleted_companies laruhp_deleted_companies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_deleted_companies
    ADD CONSTRAINT laruhp_deleted_companies_pkey PRIMARY KEY (cid);


--
-- Name: laruhp_deleted_users laruhp_deleted_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_deleted_users
    ADD CONSTRAINT laruhp_deleted_users_pkey PRIMARY KEY (sub);


--
-- Name: laruhp_push_companies laruhp_push_companies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_push_companies
    ADD CONSTRAINT laruhp_push_companies_pkey PRIMARY KEY (token_id, cid);


--
-- Name: laruhp_push_prefs laruhp_push_prefs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_push_prefs
    ADD CONSTRAINT laruhp_push_prefs_pkey PRIMARY KEY (user_id);


--
-- Name: laruhp_ref_clicks laruhp_ref_clicks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_clicks
    ADD CONSTRAINT laruhp_ref_clicks_pkey PRIMARY KEY (cid, day);


--
-- Name: laruhp_ref_codes laruhp_ref_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_codes
    ADD CONSTRAINT laruhp_ref_codes_pkey PRIMARY KEY (code);


--
-- Name: laruhp_ref_customers laruhp_ref_customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_customers
    ADD CONSTRAINT laruhp_ref_customers_pkey PRIMARY KEY (cid);


--
-- Name: laruhp_ref_members laruhp_ref_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_members
    ADD CONSTRAINT laruhp_ref_members_pkey PRIMARY KEY (cid);


--
-- Name: laruhp_ref_payouts laruhp_ref_payouts_cid_month_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_payouts
    ADD CONSTRAINT laruhp_ref_payouts_cid_month_key UNIQUE (cid, month);


--
-- Name: laruhp_ref_payouts laruhp_ref_payouts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_payouts
    ADD CONSTRAINT laruhp_ref_payouts_pkey PRIMARY KEY (id);


--
-- Name: laruhp_ref_rewards laruhp_ref_rewards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_rewards
    ADD CONSTRAINT laruhp_ref_rewards_pkey PRIMARY KEY (id);


--
-- Name: laruhp_ref_rewards laruhp_ref_rewards_source_source_ref_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_rewards
    ADD CONSTRAINT laruhp_ref_rewards_source_source_ref_key UNIQUE (source, source_ref);


--
-- Name: laruhp_security_events laruhp_security_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_security_events
    ADD CONSTRAINT laruhp_security_events_pkey PRIMARY KEY (jti);


--
-- Name: laruhp_site_tombstones laruhp_site_tombstones_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_site_tombstones
    ADD CONSTRAINT laruhp_site_tombstones_pkey PRIMARY KEY (site_id);


--
-- Name: laruhp_store_accounts laruhp_store_accounts_cid_sub_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_store_accounts
    ADD CONSTRAINT laruhp_store_accounts_cid_sub_key UNIQUE (cid, sub);


--
-- Name: laruhp_store_accounts laruhp_store_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_store_accounts
    ADD CONSTRAINT laruhp_store_accounts_pkey PRIMARY KEY (token);


--
-- Name: laruhp_store_credits laruhp_store_credits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_store_credits
    ADD CONSTRAINT laruhp_store_credits_pkey PRIMARY KEY (store_ref);


--
-- Name: laruhp_store_subscriptions laruhp_store_subscriptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_store_subscriptions
    ADD CONSTRAINT laruhp_store_subscriptions_pkey PRIMARY KEY (store_ref);


--
-- Name: laruhp_token_revocations laruhp_token_revocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_token_revocations
    ADD CONSTRAINT laruhp_token_revocations_pkey PRIMARY KEY (sub, cid);


--
-- Name: laruhp_usage_budget laruhp_usage_budget_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_usage_budget
    ADD CONSTRAINT laruhp_usage_budget_pkey PRIMARY KEY (cid, month, kind);


--
-- Name: laruhp_web_sessions laruhp_web_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_web_sessions
    ADD CONSTRAINT laruhp_web_sessions_pkey PRIMARY KEY (id);


--
-- Name: loyalty_cards loyalty_cards_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_cards
    ADD CONSTRAINT loyalty_cards_pkey PRIMARY KEY (id);


--
-- Name: news_posts news_posts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news_posts
    ADD CONSTRAINT news_posts_pkey PRIMARY KEY (id);


--
-- Name: newsletter_campaigns newsletter_campaigns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.newsletter_campaigns
    ADD CONSTRAINT newsletter_campaigns_pkey PRIMARY KEY (id);


--
-- Name: newsletter_campaigns newsletter_campaigns_site_id_request_id_variant_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.newsletter_campaigns
    ADD CONSTRAINT newsletter_campaigns_site_id_request_id_variant_key UNIQUE (site_id, request_id, variant);


--
-- Name: newsletter_email_events newsletter_email_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.newsletter_email_events
    ADD CONSTRAINT newsletter_email_events_pkey PRIMARY KEY (id);


--
-- Name: newsletter_subscribers newsletter_subscribers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.newsletter_subscribers
    ADD CONSTRAINT newsletter_subscribers_pkey PRIMARY KEY (id);


--
-- Name: newsletter_subscribers newsletter_subscribers_site_id_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.newsletter_subscribers
    ADD CONSTRAINT newsletter_subscribers_site_id_email_key UNIQUE (site_id, email);


--
-- Name: profiles profiles_larubot_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_larubot_user_id_key UNIQUE (larubot_user_id);


--
-- Name: profiles profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);


--
-- Name: profiles profiles_stripe_customer_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_stripe_customer_id_key UNIQUE (stripe_customer_id);


--
-- Name: profiles profiles_stripe_subscription_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_stripe_subscription_id_key UNIQUE (stripe_subscription_id);


--
-- Name: referrals referrals_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.referrals
    ADD CONSTRAINT referrals_code_key UNIQUE (code);


--
-- Name: referrals referrals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.referrals
    ADD CONSTRAINT referrals_pkey PRIMARY KEY (id);


--
-- Name: site_domains site_domains_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_domains
    ADD CONSTRAINT site_domains_pkey PRIMARY KEY (id);


--
-- Name: site_members site_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_members
    ADD CONSTRAINT site_members_pkey PRIMARY KEY (id);


--
-- Name: site_versions site_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_versions
    ADD CONSTRAINT site_versions_pkey PRIMARY KEY (id);


--
-- Name: sites sites_custom_domain_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_custom_domain_key UNIQUE (custom_domain);


--
-- Name: sites sites_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_pkey PRIMARY KEY (id);


--
-- Name: sites sites_slug_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_slug_key UNIQUE (slug);


--
-- Name: watcher_health watcher_health_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watcher_health
    ADD CONSTRAINT watcher_health_pkey PRIMARY KEY (session_id);


--
-- Name: watcher_heartbeat watcher_heartbeat_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watcher_heartbeat
    ADD CONSTRAINT watcher_heartbeat_pkey PRIMARY KEY (id);


--
-- Name: ai_commands_pending_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ai_commands_pending_idx ON public.ai_commands USING btree (created_at) WHERE (status = 'pending'::text);


--
-- Name: ai_commands_session_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ai_commands_session_idx ON public.ai_commands USING btree (session_id, created_at DESC);


--
-- Name: contacts_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contacts_created_at_idx ON public.contacts USING btree (created_at DESC);


--
-- Name: contacts_owner_work_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contacts_owner_work_idx ON public.contacts USING btree (site_id, crm_status, created_at DESC);


--
-- Name: contacts_site_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contacts_site_id_idx ON public.contacts USING btree (site_id);


--
-- Name: heatmap_events_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX heatmap_events_lookup ON public.heatmap_events USING btree (site_id, path, event_type, created_at DESC);


--
-- Name: hp_app_push_user_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_app_push_user_active ON public.hp_app_push_tokens USING btree (user_id) WHERE (disabled_at IS NULL);


--
-- Name: hp_appointments_agenda; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_appointments_agenda ON public.hp_appointments USING btree (site_id, starts_at);


--
-- Name: hp_booking_events_notification_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_booking_events_notification_due ON public.hp_booking_events USING btree (next_notification_at, created_at) WHERE (notified = false);


--
-- Name: hp_booking_payments_active_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_booking_payments_active_idx ON public.hp_booking_payments USING btree (last_checked_at NULLS FIRST) WHERE active;


--
-- Name: hp_booking_reminders_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_booking_reminders_due ON public.hp_booking_reminders USING btree (next_attempt_at, created_at) WHERE (status = ANY (ARRAY['pending'::text, 'failed'::text, 'sending'::text]));


--
-- Name: hp_company_payment_accounts_account; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_company_payment_accounts_account ON public.hp_company_payment_accounts USING btree (account_id);


--
-- Name: hp_members_site_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_members_site_idx ON public.hp_members USING btree (site_id, created_at DESC);


--
-- Name: hp_orders_notification_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_orders_notification_due ON public.hp_orders USING btree (next_notification_at, created_at) WHERE (notified_at IS NULL);


--
-- Name: hp_orders_site_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_orders_site_idx ON public.hp_orders USING btree (site_id, created_at DESC);


--
-- Name: hp_public_rate_limits_window_start_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_public_rate_limits_window_start_idx ON public.hp_public_rate_limits USING btree (window_start);


--
-- Name: hp_push_user_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_push_user_active ON public.hp_push_subscriptions USING btree (user_id) WHERE (disabled_at IS NULL);


--
-- Name: hp_reservations_reminder_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_reservations_reminder_due ON public.hp_reservations USING btree (reminder_next_attempt_at, slot_datetime) WHERE ((NOT reminded) AND (reminder_status = ANY (ARRAY['pending'::text, 'failed'::text, 'sending'::text])));


--
-- Name: hp_reservations_site_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_reservations_site_idx ON public.hp_reservations USING btree (site_id, slot_datetime);


--
-- Name: hp_reservations_slot_unique; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX hp_reservations_slot_unique ON public.hp_reservations USING btree (site_id, slot_id) WHERE (status <> 'canceled'::text);


--
-- Name: hp_scheduled_email_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_scheduled_email_due_idx ON public.hp_scheduled_email_deliveries USING btree (status, claimed_until, attempts) WHERE ((status <> 'sent'::text) AND (attempts < 5));


--
-- Name: hp_sequence_enrollments_due_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_sequence_enrollments_due_idx ON public.hp_sequence_enrollments USING btree (next_send_at, id) WHERE (state = ANY (ARRAY['queued'::text, 'processing'::text]));


--
-- Name: hp_sequences_site_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_sequences_site_created_idx ON public.hp_sequences USING btree (site_id, created_at);


--
-- Name: larubot_conversations_site_session_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX larubot_conversations_site_session_idx ON public.larubot_conversations USING btree (site_id, session_id);


--
-- Name: larubot_conversations_site_updated_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX larubot_conversations_site_updated_idx ON public.larubot_conversations USING btree (site_id, updated_at DESC);


--
-- Name: laruhp_push_companies_cid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_push_companies_cid ON public.laruhp_push_companies USING btree (cid);


--
-- Name: laruhp_push_companies_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_push_companies_user ON public.laruhp_push_companies USING btree (user_id, cid);


--
-- Name: laruhp_ref_codes_cid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_ref_codes_cid ON public.laruhp_ref_codes USING btree (cid);


--
-- Name: laruhp_ref_codes_current; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX laruhp_ref_codes_current ON public.laruhp_ref_codes USING btree (cid) WHERE current;


--
-- Name: laruhp_ref_customers_member; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_ref_customers_member ON public.laruhp_ref_customers USING btree (member_cid);


--
-- Name: laruhp_ref_members_sub; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_ref_members_sub ON public.laruhp_ref_members USING btree (sub);


--
-- Name: laruhp_ref_payouts_state; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_ref_payouts_state ON public.laruhp_ref_payouts USING btree (state, due_on);


--
-- Name: laruhp_ref_rewards_customer; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_ref_rewards_customer ON public.laruhp_ref_rewards USING btree (customer_cid);


--
-- Name: laruhp_ref_rewards_member; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_ref_rewards_member ON public.laruhp_ref_rewards USING btree (member_cid, month);


--
-- Name: laruhp_ref_rewards_waiting; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_ref_rewards_waiting ON public.laruhp_ref_rewards USING btree (member_cid) WHERE (payout_id IS NULL);


--
-- Name: laruhp_site_tombstones_domain_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_site_tombstones_domain_idx ON public.laruhp_site_tombstones USING btree (lower(custom_domain));


--
-- Name: laruhp_site_tombstones_slug_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_site_tombstones_slug_idx ON public.laruhp_site_tombstones USING btree (slug);


--
-- Name: laruhp_store_credits_cid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_store_credits_cid ON public.laruhp_store_credits USING btree (cid);


--
-- Name: laruhp_store_subscriptions_cid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_store_subscriptions_cid ON public.laruhp_store_subscriptions USING btree (cid);


--
-- Name: laruhp_store_subscriptions_live; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_store_subscriptions_live ON public.laruhp_store_subscriptions USING btree (state) WHERE (state = ANY (ARRAY['trial'::text, 'active'::text, 'grace'::text, 'billing_retry'::text, 'pending'::text]));


--
-- Name: laruhp_web_sessions_expires_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_web_sessions_expires_idx ON public.laruhp_web_sessions USING btree (expires_at);


--
-- Name: laruhp_web_sessions_sub_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX laruhp_web_sessions_sub_idx ON public.laruhp_web_sessions USING btree (sub);


--
-- Name: loyalty_cards_public_token_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX loyalty_cards_public_token_idx ON public.loyalty_cards USING btree (public_token_hash) WHERE (public_token_hash IS NOT NULL);


--
-- Name: loyalty_cards_site_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX loyalty_cards_site_created_idx ON public.loyalty_cards USING btree (site_id, created_at DESC);


--
-- Name: news_posts_scheduled_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX news_posts_scheduled_idx ON public.news_posts USING btree (scheduled_at) WHERE ((published = false) AND (scheduled_at IS NOT NULL));


--
-- Name: news_posts_site_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX news_posts_site_idx ON public.news_posts USING btree (site_id, published_at DESC);


--
-- Name: newsletter_campaigns_request_variant_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX newsletter_campaigns_request_variant_idx ON public.newsletter_campaigns USING btree (site_id, request_id, variant);


--
-- Name: newsletter_campaigns_site_created_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX newsletter_campaigns_site_created_idx ON public.newsletter_campaigns USING btree (site_id, created_at DESC);


--
-- Name: newsletter_events_campaign_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX newsletter_events_campaign_idx ON public.newsletter_email_events USING btree (campaign_id);


--
-- Name: newsletter_events_email_type_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX newsletter_events_email_type_idx ON public.newsletter_email_events USING btree (resend_email_id, event_type);


--
-- Name: profiles_agency_admin_domain_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX profiles_agency_admin_domain_uidx ON public.profiles USING btree (agency_admin_domain) WHERE (agency_admin_domain IS NOT NULL);


--
-- Name: profiles_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX profiles_email_idx ON public.profiles USING btree (lower(email));


--
-- Name: site_domains_host_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX site_domains_host_key ON public.site_domains USING btree (host);


--
-- Name: site_domains_site_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX site_domains_site_idx ON public.site_domains USING btree (site_id);


--
-- Name: site_members_invite_token_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX site_members_invite_token_uidx ON public.site_members USING btree (invite_token) WHERE (invite_token IS NOT NULL);


--
-- Name: site_members_site_email_uidx; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX site_members_site_email_uidx ON public.site_members USING btree (site_id, invited_email);


--
-- Name: site_members_user_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX site_members_user_idx ON public.site_members USING btree (user_id, site_id) WHERE (status = 'active'::text);


--
-- Name: site_versions_site_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX site_versions_site_id_idx ON public.site_versions USING btree (site_id, created_at DESC);


--
-- Name: sites_company_public_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sites_company_public_id_idx ON public.sites USING btree (company_public_id);


--
-- Name: sites_custom_domain_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sites_custom_domain_idx ON public.sites USING btree (custom_domain) WHERE (custom_domain IS NOT NULL);


--
-- Name: sites_published_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sites_published_idx ON public.sites USING btree (published) WHERE (published = true);


--
-- Name: sites_slug_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sites_slug_idx ON public.sites USING btree (slug) WHERE (slug IS NOT NULL);


--
-- Name: sites_user_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX sites_user_id_idx ON public.sites USING btree (user_id);


--
-- Name: sites guard_sites_custom_domain_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER guard_sites_custom_domain_trg BEFORE INSERT OR UPDATE ON public.sites FOR EACH ROW EXECUTE FUNCTION public.guard_sites_custom_domain();


--
-- Name: hp_reservations hp_legacy_protect_reminder_state_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER hp_legacy_protect_reminder_state_trg BEFORE UPDATE ON public.hp_reservations FOR EACH ROW EXECUTE FUNCTION public.hp_legacy_protect_reminder_state();


--
-- Name: hp_push_subscriptions hp_push_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER hp_push_updated_at BEFORE UPDATE ON public.hp_push_subscriptions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: hp_reservations hp_schedule_legacy_guard; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER hp_schedule_legacy_guard BEFORE INSERT OR UPDATE ON public.hp_reservations FOR EACH ROW EXECUTE FUNCTION public.hp_schedule_legacy_guard();


--
-- Name: laruhp_company_admin_notes laruhp_company_admin_notes_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_company_admin_notes_updated_at BEFORE UPDATE ON public.laruhp_company_admin_notes FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: laruhp_company_brand laruhp_company_brand_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_company_brand_updated_at BEFORE UPDATE ON public.laruhp_company_brand FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: laruhp_company_plans laruhp_company_plans_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_company_plans_updated_at BEFORE UPDATE ON public.laruhp_company_plans FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: profiles laruhp_guard_profile_billing_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_guard_profile_billing_trg BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.laruhp_guard_profile_billing();


--
-- Name: profiles laruhp_guard_profile_identity_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_guard_profile_identity_trg BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.laruhp_guard_profile_identity();


--
-- Name: sites laruhp_guard_site_publication_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_guard_site_publication_trg BEFORE UPDATE ON public.sites FOR EACH ROW EXECUTE FUNCTION public.laruhp_guard_site_publication();


--
-- Name: laruhp_push_companies laruhp_push_companies_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_push_companies_updated_at BEFORE UPDATE ON public.laruhp_push_companies FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: laruhp_push_prefs laruhp_push_prefs_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_push_prefs_updated_at BEFORE UPDATE ON public.laruhp_push_prefs FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: laruhp_ref_members laruhp_ref_members_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_ref_members_updated_at BEFORE UPDATE ON public.laruhp_ref_members FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: laruhp_ref_payouts laruhp_ref_payouts_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_ref_payouts_updated_at BEFORE UPDATE ON public.laruhp_ref_payouts FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: laruhp_store_credits laruhp_store_credits_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_store_credits_updated_at BEFORE UPDATE ON public.laruhp_store_credits FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: laruhp_store_subscriptions laruhp_store_subscriptions_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_store_subscriptions_updated_at BEFORE UPDATE ON public.laruhp_store_subscriptions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: hp_orders lhp_order_status_guard_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER lhp_order_status_guard_trg BEFORE UPDATE OF status ON public.hp_orders FOR EACH ROW EXECUTE FUNCTION public.laruhp_order_status_guard();


--
-- Name: profiles profiles_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: site_domains site_domains_enqueue_release_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER site_domains_enqueue_release_trg BEFORE DELETE ON public.site_domains FOR EACH ROW EXECUTE FUNCTION public.site_domains_enqueue_release();


--
-- Name: site_domains site_domains_touch; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER site_domains_touch BEFORE UPDATE ON public.site_domains FOR EACH ROW EXECUTE FUNCTION public.site_domains_touch_updated_at();


--
-- Name: sites sites_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sites_updated_at BEFORE UPDATE ON public.sites FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: ai_commands ai_commands_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_commands
    ADD CONSTRAINT ai_commands_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.ai_commands(id);


--
-- Name: ai_commands ai_commands_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ai_commands
    ADD CONSTRAINT ai_commands_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.ai_sessions(id) ON DELETE CASCADE;


--
-- Name: contacts contacts_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.contacts
    ADD CONSTRAINT contacts_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: daily_views daily_views_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_views
    ADD CONSTRAINT daily_views_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: heatmap_events heatmap_events_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.heatmap_events
    ADD CONSTRAINT heatmap_events_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: hp_ai_usage hp_ai_usage_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_ai_usage
    ADD CONSTRAINT hp_ai_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: hp_app_push_tokens hp_app_push_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_app_push_tokens
    ADD CONSTRAINT hp_app_push_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: hp_appointments hp_appointments_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_appointments
    ADD CONSTRAINT hp_appointments_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: hp_booking_allocations hp_booking_allocations_site_id_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_allocations
    ADD CONSTRAINT hp_booking_allocations_site_id_appointment_id_fkey FOREIGN KEY (site_id, appointment_id) REFERENCES public.hp_appointments(site_id, id) ON DELETE CASCADE;


--
-- Name: hp_booking_calendars hp_booking_calendars_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_calendars
    ADD CONSTRAINT hp_booking_calendars_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: hp_booking_events hp_booking_events_site_id_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_events
    ADD CONSTRAINT hp_booking_events_site_id_appointment_id_fkey FOREIGN KEY (site_id, appointment_id) REFERENCES public.hp_appointments(site_id, id) ON DELETE CASCADE;


--
-- Name: hp_booking_payments hp_booking_payments_site_id_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_payments
    ADD CONSTRAINT hp_booking_payments_site_id_appointment_id_fkey FOREIGN KEY (site_id, appointment_id) REFERENCES public.hp_appointments(site_id, id) ON DELETE CASCADE;


--
-- Name: hp_booking_reminders hp_booking_reminders_site_id_appointment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_booking_reminders
    ADD CONSTRAINT hp_booking_reminders_site_id_appointment_id_fkey FOREIGN KEY (site_id, appointment_id) REFERENCES public.hp_appointments(site_id, id) ON DELETE CASCADE;


--
-- Name: hp_members hp_members_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_members
    ADD CONSTRAINT hp_members_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: hp_orders hp_orders_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_orders
    ADD CONSTRAINT hp_orders_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: hp_payment_accounts hp_payment_accounts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_payment_accounts
    ADD CONSTRAINT hp_payment_accounts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: hp_push_subscriptions hp_push_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_push_subscriptions
    ADD CONSTRAINT hp_push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: hp_reservations hp_reservations_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_reservations
    ADD CONSTRAINT hp_reservations_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: hp_scheduled_email_deliveries hp_scheduled_email_deliveries_profile_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_scheduled_email_deliveries
    ADD CONSTRAINT hp_scheduled_email_deliveries_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: hp_sequence_deliveries hp_sequence_deliveries_enrollment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_sequence_deliveries
    ADD CONSTRAINT hp_sequence_deliveries_enrollment_id_fkey FOREIGN KEY (enrollment_id) REFERENCES public.hp_sequence_enrollments(id) ON DELETE CASCADE;


--
-- Name: hp_sequence_enrollments hp_sequence_enrollments_contact_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_sequence_enrollments
    ADD CONSTRAINT hp_sequence_enrollments_contact_id_fkey FOREIGN KEY (contact_id) REFERENCES public.contacts(id) ON DELETE CASCADE;


--
-- Name: hp_sequence_enrollments hp_sequence_enrollments_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_sequence_enrollments
    ADD CONSTRAINT hp_sequence_enrollments_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: hp_sequence_enrollments hp_sequence_enrollments_site_id_sequence_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_sequence_enrollments
    ADD CONSTRAINT hp_sequence_enrollments_site_id_sequence_id_fkey FOREIGN KEY (site_id, sequence_id) REFERENCES public.hp_sequences(site_id, id) ON DELETE CASCADE;


--
-- Name: hp_sequences hp_sequences_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_sequences
    ADD CONSTRAINT hp_sequences_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: hp_sequences hp_sequences_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_sequences
    ADD CONSTRAINT hp_sequences_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: larubot_conversations larubot_conversations_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.larubot_conversations
    ADD CONSTRAINT larubot_conversations_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: laruhp_company_plans laruhp_company_plans_billing_sub_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_company_plans
    ADD CONSTRAINT laruhp_company_plans_billing_sub_fkey FOREIGN KEY (billing_sub) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: laruhp_push_companies laruhp_push_companies_token_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_push_companies
    ADD CONSTRAINT laruhp_push_companies_token_id_fkey FOREIGN KEY (token_id) REFERENCES public.hp_app_push_tokens(id) ON DELETE CASCADE;


--
-- Name: laruhp_push_companies laruhp_push_companies_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_push_companies
    ADD CONSTRAINT laruhp_push_companies_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: laruhp_push_prefs laruhp_push_prefs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_push_prefs
    ADD CONSTRAINT laruhp_push_prefs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: laruhp_ref_clicks laruhp_ref_clicks_cid_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_clicks
    ADD CONSTRAINT laruhp_ref_clicks_cid_fkey FOREIGN KEY (cid) REFERENCES public.laruhp_ref_members(cid) ON DELETE CASCADE;


--
-- Name: laruhp_ref_codes laruhp_ref_codes_cid_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_codes
    ADD CONSTRAINT laruhp_ref_codes_cid_fkey FOREIGN KEY (cid) REFERENCES public.laruhp_ref_members(cid) ON DELETE CASCADE;


--
-- Name: laruhp_ref_customers laruhp_ref_customers_member_cid_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_customers
    ADD CONSTRAINT laruhp_ref_customers_member_cid_fkey FOREIGN KEY (member_cid) REFERENCES public.laruhp_ref_members(cid) ON DELETE CASCADE;


--
-- Name: laruhp_ref_members laruhp_ref_members_sub_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_members
    ADD CONSTRAINT laruhp_ref_members_sub_fkey FOREIGN KEY (sub) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: laruhp_ref_rewards laruhp_ref_rewards_member_cid_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_rewards
    ADD CONSTRAINT laruhp_ref_rewards_member_cid_fkey FOREIGN KEY (member_cid) REFERENCES public.laruhp_ref_members(cid) ON DELETE CASCADE;


--
-- Name: laruhp_ref_rewards laruhp_ref_rewards_payout_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_ref_rewards
    ADD CONSTRAINT laruhp_ref_rewards_payout_id_fkey FOREIGN KEY (payout_id) REFERENCES public.laruhp_ref_payouts(id) ON DELETE SET NULL;


--
-- Name: laruhp_store_accounts laruhp_store_accounts_sub_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_store_accounts
    ADD CONSTRAINT laruhp_store_accounts_sub_fkey FOREIGN KEY (sub) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: laruhp_store_credits laruhp_store_credits_sub_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_store_credits
    ADD CONSTRAINT laruhp_store_credits_sub_fkey FOREIGN KEY (sub) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: laruhp_store_subscriptions laruhp_store_subscriptions_sub_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_store_subscriptions
    ADD CONSTRAINT laruhp_store_subscriptions_sub_fkey FOREIGN KEY (sub) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: laruhp_web_sessions laruhp_web_sessions_sub_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.laruhp_web_sessions
    ADD CONSTRAINT laruhp_web_sessions_sub_fkey FOREIGN KEY (sub) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: loyalty_cards loyalty_cards_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.loyalty_cards
    ADD CONSTRAINT loyalty_cards_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: news_posts news_posts_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news_posts
    ADD CONSTRAINT news_posts_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: news_posts news_posts_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.news_posts
    ADD CONSTRAINT news_posts_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: newsletter_campaigns newsletter_campaigns_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.newsletter_campaigns
    ADD CONSTRAINT newsletter_campaigns_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: newsletter_campaigns newsletter_campaigns_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.newsletter_campaigns
    ADD CONSTRAINT newsletter_campaigns_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: newsletter_email_events newsletter_email_events_campaign_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.newsletter_email_events
    ADD CONSTRAINT newsletter_email_events_campaign_id_fkey FOREIGN KEY (campaign_id) REFERENCES public.newsletter_campaigns(id) ON DELETE CASCADE;


--
-- Name: newsletter_subscribers newsletter_subscribers_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.newsletter_subscribers
    ADD CONSTRAINT newsletter_subscribers_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_referred_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_referred_by_fkey FOREIGN KEY (referred_by) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: referrals referrals_referrer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.referrals
    ADD CONSTRAINT referrals_referrer_id_fkey FOREIGN KEY (referrer_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: site_domains site_domains_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_domains
    ADD CONSTRAINT site_domains_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: site_members site_members_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_members
    ADD CONSTRAINT site_members_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: site_members site_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_members
    ADD CONSTRAINT site_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE CASCADE;


--
-- Name: site_versions site_versions_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_versions
    ADD CONSTRAINT site_versions_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: sites sites_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.profiles(id) ON DELETE SET NULL;


--
-- Name: watcher_health watcher_health_session_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.watcher_health
    ADD CONSTRAINT watcher_health_session_id_fkey FOREIGN KEY (session_id) REFERENCES public.ai_sessions(id) ON DELETE CASCADE;


--
-- Name: hp_sequences Owners see own sequences; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Owners see own sequences" ON public.hp_sequences FOR SELECT TO authenticated USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: hp_members Owners view site members; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Owners view site members" ON public.hp_members FOR SELECT USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: contacts Users delete own contacts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users delete own contacts" ON public.contacts FOR DELETE TO authenticated USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) = 'admin'::text)));


--
-- Name: site_domains Users read own site_domains; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users read own site_domains" ON public.site_domains FOR SELECT USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: newsletter_campaigns Users see own campaigns; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own campaigns" ON public.newsletter_campaigns FOR SELECT TO authenticated USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: contacts Users see own contacts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own contacts" ON public.contacts FOR SELECT USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: daily_views Users see own daily_views; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own daily_views" ON public.daily_views FOR SELECT USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: newsletter_email_events Users see own email events; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own email events" ON public.newsletter_email_events FOR SELECT TO authenticated USING (((campaign_id IN ( SELECT newsletter_campaigns.id
   FROM public.newsletter_campaigns
  WHERE (newsletter_campaigns.site_id IN ( SELECT sites.id
           FROM public.sites
          WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: hp_orders Users see own orders; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own orders" ON public.hp_orders FOR SELECT USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: referrals Users see own referrals; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own referrals" ON public.referrals FOR SELECT USING ((referrer_id = auth.uid()));


--
-- Name: hp_reservations Users see own reservations; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own reservations" ON public.hp_reservations FOR SELECT USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: newsletter_subscribers Users see own subscribers; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own subscribers" ON public.newsletter_subscribers FOR SELECT USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: site_versions Users see own versions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own versions" ON public.site_versions FOR SELECT USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: contacts Users update own contacts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users update own contacts" ON public.contacts FOR UPDATE TO authenticated USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) = ANY (ARRAY['admin'::text, 'member'::text])))) WITH CHECK (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) = ANY (ARRAY['admin'::text, 'member'::text]))));


--
-- Name: hp_orders Users update own orders; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users update own orders" ON public.hp_orders FOR UPDATE USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) = ANY (ARRAY['admin'::text, 'member'::text])))) WITH CHECK (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) = ANY (ARRAY['admin'::text, 'member'::text]))));


--
-- Name: hp_reservations Users update own reservations; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users update own reservations" ON public.hp_reservations FOR UPDATE USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) = ANY (ARRAY['admin'::text, 'member'::text]))));


--
-- Name: newsletter_subscribers Users update own subscribers; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users update own subscribers" ON public.newsletter_subscribers FOR UPDATE TO authenticated USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) = ANY (ARRAY['admin'::text, 'member'::text])))) WITH CHECK (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) = ANY (ARRAY['admin'::text, 'member'::text]))));


--
-- Name: account_deletions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.account_deletions ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_commands; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_commands ENABLE ROW LEVEL SECURITY;

--
-- Name: ai_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.ai_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_appointments appointments_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY appointments_owner ON public.hp_appointments FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM public.sites s
  WHERE ((s.id = hp_appointments.site_id) AND (s.company_public_id = ( SELECT auth.cid() AS cid))))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: hp_booking_events booking_events_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY booking_events_owner ON public.hp_booking_events FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM public.sites s
  WHERE ((s.id = hp_booking_events.site_id) AND (s.company_public_id = ( SELECT auth.cid() AS cid))))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: daily_views; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.daily_views ENABLE ROW LEVEL SECURITY;

--
-- Name: domain_release_queue; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.domain_release_queue ENABLE ROW LEVEL SECURITY;

--
-- Name: heatmap_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.heatmap_events ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_ai_usage; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_ai_usage ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_app_push_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_app_push_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_appointments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_appointments ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_booking_allocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_booking_allocations ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_booking_calendars; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_booking_calendars ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_booking_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_booking_events ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_booking_payments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_booking_payments ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_booking_reminders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_booking_reminders ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_company_payment_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_company_payment_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_members ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_orders; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_orders ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_payment_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_payment_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_public_rate_limits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_public_rate_limits ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_push_subscriptions hp_push_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY hp_push_own ON public.hp_push_subscriptions USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: hp_push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_push_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_reservations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_reservations ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_scheduled_email_deliveries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_scheduled_email_deliveries ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_sequence_deliveries; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_sequence_deliveries ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_sequence_enrollments; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_sequence_enrollments ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_sequences; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_sequences ENABLE ROW LEVEL SECURITY;

--
-- Name: larubot_conversations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.larubot_conversations ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_company_admin_notes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_company_admin_notes ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_company_brand; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_company_brand ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_company_plans; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_company_plans ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_company_plans laruhp_company_plans_select_company; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY laruhp_company_plans_select_company ON public.laruhp_company_plans FOR SELECT USING (((cid = ( SELECT auth.cid() AS cid)) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: laruhp_deleted_companies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_deleted_companies ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_deleted_users; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_deleted_users ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_push_companies; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_push_companies ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_push_prefs; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_push_prefs ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_ref_clicks; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_ref_clicks ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_ref_codes; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_ref_codes ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_ref_customers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_ref_customers ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_ref_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_ref_members ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_ref_payouts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_ref_payouts ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_ref_rewards; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_ref_rewards ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_security_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_security_events ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_site_tombstones; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_site_tombstones ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_store_accounts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_store_accounts ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_store_credits; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_store_credits ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_store_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_store_subscriptions ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_token_revocations; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_token_revocations ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_usage_budget; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_usage_budget ENABLE ROW LEVEL SECURITY;

--
-- Name: laruhp_web_sessions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.laruhp_web_sessions ENABLE ROW LEVEL SECURITY;

--
-- Name: loyalty_cards; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.loyalty_cards ENABLE ROW LEVEL SECURITY;

--
-- Name: news_posts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.news_posts ENABLE ROW LEVEL SECURITY;

--
-- Name: news_posts news_posts_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY news_posts_select_own ON public.news_posts FOR SELECT USING (((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.company_public_id = ( SELECT auth.cid() AS cid)))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: news_posts news_posts_select_published; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY news_posts_select_published ON public.news_posts FOR SELECT USING ((published = true));


--
-- Name: newsletter_campaigns; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.newsletter_campaigns ENABLE ROW LEVEL SECURITY;

--
-- Name: newsletter_email_events; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.newsletter_email_events ENABLE ROW LEVEL SECURITY;

--
-- Name: newsletter_subscribers; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.newsletter_subscribers ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

--
-- Name: profiles profiles_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_select_own ON public.profiles FOR SELECT USING ((auth.uid() = id));


--
-- Name: profiles profiles_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE USING ((auth.uid() = id));


--
-- Name: referrals; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.referrals ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_booking_calendars schedule_owner; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY schedule_owner ON public.hp_booking_calendars FOR SELECT TO authenticated USING (((EXISTS ( SELECT 1
   FROM public.sites s
  WHERE ((s.id = hp_booking_calendars.site_id) AND (s.company_public_id = ( SELECT auth.cid() AS cid))))) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: site_domains; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.site_domains ENABLE ROW LEVEL SECURITY;

--
-- Name: site_members; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.site_members ENABLE ROW LEVEL SECURITY;

--
-- Name: site_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.site_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: sites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sites ENABLE ROW LEVEL SECURITY;

--
-- Name: sites sites_delete_company; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sites_delete_company ON public.sites FOR DELETE USING (((company_public_id = ( SELECT auth.cid() AS cid)) AND (( SELECT auth.perm() AS perm) = 'admin'::text)));


--
-- Name: sites sites_select_company; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sites_select_company ON public.sites FOR SELECT USING (((company_public_id = ( SELECT auth.cid() AS cid)) AND (( SELECT auth.perm() AS perm) IS NOT NULL)));


--
-- Name: sites sites_update_company; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sites_update_company ON public.sites FOR UPDATE USING (((company_public_id = ( SELECT auth.cid() AS cid)) AND (( SELECT auth.perm() AS perm) = ANY (ARRAY['admin'::text, 'member'::text])))) WITH CHECK (((company_public_id = ( SELECT auth.cid() AS cid)) AND (( SELECT auth.perm() AS perm) = ANY (ARRAY['admin'::text, 'member'::text]))));


--
-- Name: watcher_health; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.watcher_health ENABLE ROW LEVEL SECURITY;

--
-- Name: watcher_heartbeat; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.watcher_heartbeat ENABLE ROW LEVEL SECURITY;

--
-- Name: SCHEMA auth; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA auth TO anon;
GRANT USAGE ON SCHEMA auth TO authenticated;
GRANT USAGE ON SCHEMA auth TO service_role;


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


--
-- Name: FUNCTION cid(); Type: ACL; Schema: auth; Owner: -
--

REVOKE ALL ON FUNCTION auth.cid() FROM PUBLIC;
GRANT ALL ON FUNCTION auth.cid() TO anon;
GRANT ALL ON FUNCTION auth.cid() TO authenticated;
GRANT ALL ON FUNCTION auth.cid() TO service_role;


--
-- Name: FUNCTION jwt(); Type: ACL; Schema: auth; Owner: -
--

REVOKE ALL ON FUNCTION auth.jwt() FROM PUBLIC;
GRANT ALL ON FUNCTION auth.jwt() TO anon;
GRANT ALL ON FUNCTION auth.jwt() TO authenticated;
GRANT ALL ON FUNCTION auth.jwt() TO service_role;


--
-- Name: FUNCTION perm(); Type: ACL; Schema: auth; Owner: -
--

REVOKE ALL ON FUNCTION auth.perm() FROM PUBLIC;
GRANT ALL ON FUNCTION auth.perm() TO anon;
GRANT ALL ON FUNCTION auth.perm() TO authenticated;
GRANT ALL ON FUNCTION auth.perm() TO service_role;


--
-- Name: FUNCTION role(); Type: ACL; Schema: auth; Owner: -
--

REVOKE ALL ON FUNCTION auth.role() FROM PUBLIC;
GRANT ALL ON FUNCTION auth.role() TO anon;
GRANT ALL ON FUNCTION auth.role() TO authenticated;
GRANT ALL ON FUNCTION auth.role() TO service_role;


--
-- Name: FUNCTION uid(); Type: ACL; Schema: auth; Owner: -
--

REVOKE ALL ON FUNCTION auth.uid() FROM PUBLIC;
GRANT ALL ON FUNCTION auth.uid() TO anon;
GRANT ALL ON FUNCTION auth.uid() TO authenticated;
GRANT ALL ON FUNCTION auth.uid() TO service_role;


--
-- Name: FUNCTION claim_hp_app_push_token(p_user uuid, p_token text, p_platform text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.claim_hp_app_push_token(p_user uuid, p_token text, p_platform text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_hp_app_push_token(p_user uuid, p_token text, p_platform text) TO service_role;


--
-- Name: FUNCTION claim_hp_push_endpoint(p_user uuid, p_endpoint text, p_subscription jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.claim_hp_push_endpoint(p_user uuid, p_endpoint text, p_subscription jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.claim_hp_push_endpoint(p_user uuid, p_endpoint text, p_subscription jsonb) TO service_role;


--
-- Name: FUNCTION guard_sites_custom_domain(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.guard_sites_custom_domain() FROM PUBLIC;


--
-- Name: FUNCTION hp_claim_scheduled_email(p_profile_id uuid, p_kind text, p_period_key text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_claim_scheduled_email(p_profile_id uuid, p_kind text, p_period_key text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_claim_scheduled_email(p_profile_id uuid, p_kind text, p_period_key text) TO service_role;


--
-- Name: FUNCTION hp_finish_scheduled_email(p_delivery_id uuid, p_claim_token uuid, p_success boolean, p_provider_id text, p_error text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_finish_scheduled_email(p_delivery_id uuid, p_claim_token uuid, p_success boolean, p_provider_id text, p_error text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_finish_scheduled_email(p_delivery_id uuid, p_claim_token uuid, p_success boolean, p_provider_id text, p_error text) TO service_role;


--
-- Name: FUNCTION hp_legacy_claim_reminders(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_legacy_claim_reminders(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_legacy_claim_reminders(p_limit integer) TO service_role;


--
-- Name: FUNCTION hp_legacy_finish_reminder(p_id uuid, p_claim_token uuid, p_success boolean, p_error text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_legacy_finish_reminder(p_id uuid, p_claim_token uuid, p_success boolean, p_error text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_legacy_finish_reminder(p_id uuid, p_claim_token uuid, p_success boolean, p_error text) TO service_role;


--
-- Name: FUNCTION hp_legacy_protect_reminder_state(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_legacy_protect_reminder_state() FROM PUBLIC;


--
-- Name: FUNCTION hp_payment_attach(p_site uuid, p_id uuid, p_session text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_payment_attach(p_site uuid, p_id uuid, p_session text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_payment_attach(p_site uuid, p_id uuid, p_session text) TO service_role;


--
-- Name: FUNCTION hp_payment_prepare(p_site uuid, p_id uuid, p_token_hash text, p_return text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_payment_prepare(p_site uuid, p_id uuid, p_token_hash text, p_return text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_payment_prepare(p_site uuid, p_id uuid, p_token_hash text, p_return text) TO service_role;


--
-- Name: FUNCTION hp_payment_settle(p_site uuid, p_id uuid, p_state text, p_session text, p_intent text, p_amount integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_payment_settle(p_site uuid, p_id uuid, p_state text, p_session text, p_intent text, p_amount integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_payment_settle(p_site uuid, p_id uuid, p_state text, p_session text, p_intent text, p_amount integer) TO service_role;


--
-- Name: FUNCTION hp_schedule_book(p_site uuid, p_input jsonb, p_token_hash text, p_request_hash text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_schedule_book(p_site uuid, p_input jsonb, p_token_hash text, p_request_hash text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_schedule_book(p_site uuid, p_input jsonb, p_token_hash text, p_request_hash text) TO service_role;


--
-- Name: FUNCTION hp_schedule_change(p_site uuid, p_id uuid, p_token_hash text, p_company text, p_action text, p_start timestamp with time zone, p_staff text, p_revision integer, p_party integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_schedule_change(p_site uuid, p_id uuid, p_token_hash text, p_company text, p_action text, p_start timestamp with time zone, p_staff text, p_revision integer, p_party integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_schedule_change(p_site uuid, p_id uuid, p_token_hash text, p_company text, p_action text, p_start timestamp with time zone, p_staff text, p_revision integer, p_party integer) TO service_role;


--
-- Name: FUNCTION hp_schedule_claim_notifications(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_schedule_claim_notifications(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_schedule_claim_notifications(p_limit integer) TO service_role;


--
-- Name: FUNCTION hp_schedule_claim_reminders(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_schedule_claim_reminders(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_schedule_claim_reminders(p_limit integer) TO service_role;


--
-- Name: FUNCTION hp_schedule_configure(p_site uuid, p_company text, p_config jsonb, p_version bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_schedule_configure(p_site uuid, p_company text, p_config jsonb, p_version bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_schedule_configure(p_site uuid, p_company text, p_config jsonb, p_version bigint) TO service_role;


--
-- Name: FUNCTION hp_schedule_finish_notification(p_site uuid, p_appointment uuid, p_revision integer, p_claim_token uuid, p_success boolean, p_error text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_schedule_finish_notification(p_site uuid, p_appointment uuid, p_revision integer, p_claim_token uuid, p_success boolean, p_error text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_schedule_finish_notification(p_site uuid, p_appointment uuid, p_revision integer, p_claim_token uuid, p_success boolean, p_error text) TO service_role;


--
-- Name: FUNCTION hp_schedule_finish_reminder(p_id uuid, p_claim_token uuid, p_success boolean, p_error text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_schedule_finish_reminder(p_id uuid, p_claim_token uuid, p_success boolean, p_error text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_schedule_finish_reminder(p_id uuid, p_claim_token uuid, p_success boolean, p_error text) TO service_role;


--
-- Name: TABLE hp_appointments; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_appointments TO service_role;
GRANT SELECT ON TABLE public.hp_appointments TO authenticated;


--
-- Name: FUNCTION hp_schedule_hold(a public.hp_appointments, p_units jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_schedule_hold(a public.hp_appointments, p_units jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_schedule_hold(a public.hp_appointments, p_units jsonb) TO service_role;


--
-- Name: FUNCTION hp_schedule_legacy_guard(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_schedule_legacy_guard() FROM PUBLIC;


--
-- Name: FUNCTION hp_schedule_slots(p_site uuid, p_day date, p_service text, p_staff text, p_ignore uuid, p_party integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_schedule_slots(p_site uuid, p_day date, p_service text, p_staff text, p_ignore uuid, p_party integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_schedule_slots(p_site uuid, p_day date, p_service text, p_staff text, p_ignore uuid, p_party integer) TO service_role;


--
-- Name: FUNCTION hp_schedule_units(p_site uuid, p_config jsonb, p_service jsonb, p_span tstzrange, p_party integer, p_ignore uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_schedule_units(p_site uuid, p_config jsonb, p_service jsonb, p_span tstzrange, p_party integer, p_ignore uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_schedule_units(p_site uuid, p_config jsonb, p_service jsonb, p_span tstzrange, p_party integer, p_ignore uuid) TO service_role;


--
-- Name: FUNCTION hp_takes_bookings(p_site uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.hp_takes_bookings(p_site uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.hp_takes_bookings(p_site uuid) TO service_role;


--
-- Name: FUNCTION increment_view_count(site_slug text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.increment_view_count(site_slug text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.increment_view_count(site_slug text) TO service_role;


--
-- Name: FUNCTION increment_view_count_by_domain(site_domain text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.increment_view_count_by_domain(site_domain text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.increment_view_count_by_domain(site_domain text) TO service_role;


--
-- Name: FUNCTION laruhp_ab_increment(p_slug text, p_variant text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_ab_increment(p_slug text, p_variant text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_ab_increment(p_slug text, p_variant text) TO service_role;


--
-- Name: FUNCTION laruhp_add_usage_budget(p_cid text, p_kind text, p_amount integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_add_usage_budget(p_cid text, p_kind text, p_amount integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_add_usage_budget(p_cid text, p_kind text, p_amount integer) TO service_role;


--
-- Name: FUNCTION laruhp_ai_claim_usage(p_scope text, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_ai_claim_usage(p_scope text, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_ai_claim_usage(p_scope text, p_limit integer) TO service_role;
GRANT ALL ON FUNCTION public.laruhp_ai_claim_usage(p_scope text, p_limit integer) TO authenticated;


--
-- Name: FUNCTION laruhp_claim_usage_budget(p_cid text, p_kind text, p_amount integer, p_budget integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_claim_usage_budget(p_cid text, p_kind text, p_amount integer, p_budget integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_claim_usage_budget(p_cid text, p_kind text, p_amount integer, p_budget integer) TO service_role;


--
-- Name: FUNCTION laruhp_create_site(p_company text, p_user uuid, p_limit integer, p_name text, p_slug text, p_industry text, p_blocks jsonb, p_seo jsonb, p_settings jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_create_site(p_company text, p_user uuid, p_limit integer, p_name text, p_slug text, p_industry text, p_blocks jsonb, p_seo jsonb, p_settings jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_create_site(p_company text, p_user uuid, p_limit integer, p_name text, p_slug text, p_industry text, p_blocks jsonb, p_seo jsonb, p_settings jsonb) TO service_role;


--
-- Name: FUNCTION laruhp_domain_apply_check(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint, p_status text, p_render_domain_id text, p_last_error text, p_make_primary boolean, p_redirects_to text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_domain_apply_check(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint, p_status text, p_render_domain_id text, p_last_error text, p_make_primary boolean, p_redirects_to text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_domain_apply_check(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint, p_status text, p_render_domain_id text, p_last_error text, p_make_primary boolean, p_redirects_to text) TO service_role;


--
-- Name: FUNCTION laruhp_domain_begin_release(p_site_id uuid, p_host text, p_lease_seconds integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_domain_begin_release(p_site_id uuid, p_host text, p_lease_seconds integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_domain_begin_release(p_site_id uuid, p_host text, p_lease_seconds integer) TO service_role;


--
-- Name: FUNCTION laruhp_domain_claim_release(p_site_id uuid, p_host text, p_epoch bigint, p_operation_id uuid, p_lease_seconds integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_domain_claim_release(p_site_id uuid, p_host text, p_epoch bigint, p_operation_id uuid, p_lease_seconds integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_domain_claim_release(p_site_id uuid, p_host text, p_epoch bigint, p_operation_id uuid, p_lease_seconds integer) TO service_role;


--
-- Name: FUNCTION laruhp_domain_enqueue_orphan_registration(p_site_id uuid, p_host text, p_render_domain_id text, p_fencing_token text, p_epoch bigint, p_message text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_domain_enqueue_orphan_registration(p_site_id uuid, p_host text, p_render_domain_id text, p_fencing_token text, p_epoch bigint, p_message text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_domain_enqueue_orphan_registration(p_site_id uuid, p_host text, p_render_domain_id text, p_fencing_token text, p_epoch bigint, p_message text) TO service_role;


--
-- Name: FUNCTION laruhp_domain_finish_release(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint, p_external_settled boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_domain_finish_release(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint, p_external_settled boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_domain_finish_release(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint, p_external_settled boolean) TO service_role;


--
-- Name: FUNCTION laruhp_domain_mark_register_started(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_domain_mark_register_started(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_domain_mark_register_started(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint) TO service_role;


--
-- Name: FUNCTION laruhp_domain_mark_release_failed(p_site_id uuid, p_host text, p_epoch bigint, p_message text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_domain_mark_release_failed(p_site_id uuid, p_host text, p_epoch bigint, p_message text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_domain_mark_release_failed(p_site_id uuid, p_host text, p_epoch bigint, p_message text) TO service_role;


--
-- Name: FUNCTION laruhp_domain_pending_queue(p_host text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_domain_pending_queue(p_host text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_domain_pending_queue(p_host text) TO service_role;


--
-- Name: FUNCTION laruhp_domain_pin_release_target(p_site_id uuid, p_host text, p_epoch bigint, p_operation_id uuid, p_render_domain_id text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_domain_pin_release_target(p_site_id uuid, p_host text, p_epoch bigint, p_operation_id uuid, p_render_domain_id text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_domain_pin_release_target(p_site_id uuid, p_host text, p_epoch bigint, p_operation_id uuid, p_render_domain_id text) TO service_role;


--
-- Name: FUNCTION laruhp_domain_resolve_queue_entry(p_id uuid, p_note text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_domain_resolve_queue_entry(p_id uuid, p_note text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_domain_resolve_queue_entry(p_id uuid, p_note text) TO service_role;


--
-- Name: FUNCTION laruhp_domain_set_primary(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_domain_set_primary(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_domain_set_primary(p_site_id uuid, p_host text, p_fencing_token text, p_epoch bigint) TO service_role;


--
-- Name: TABLE profiles; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,UPDATE ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;


--
-- Name: FUNCTION laruhp_ensure_profile(p_id uuid, p_larubot_user_id bigint, p_email text, p_company_public_id text, p_display_name text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_ensure_profile(p_id uuid, p_larubot_user_id bigint, p_email text, p_company_public_id text, p_display_name text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_ensure_profile(p_id uuid, p_larubot_user_id bigint, p_email text, p_company_public_id text, p_display_name text) TO service_role;


--
-- Name: FUNCTION laruhp_guard_profile_billing(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_guard_profile_billing() FROM PUBLIC;


--
-- Name: FUNCTION laruhp_guard_profile_identity(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_guard_profile_identity() FROM PUBLIC;


--
-- Name: FUNCTION laruhp_guard_site_publication(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_guard_site_publication() FROM PUBLIC;


--
-- Name: FUNCTION laruhp_loyalty_add_stamp(p_card uuid, p_company text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_loyalty_add_stamp(p_card uuid, p_company text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_loyalty_add_stamp(p_card uuid, p_company text) TO service_role;


--
-- Name: FUNCTION laruhp_loyalty_configure(p_site uuid, p_company text, p_config jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_loyalty_configure(p_site uuid, p_company text, p_config jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_loyalty_configure(p_site uuid, p_company text, p_config jsonb) TO service_role;


--
-- Name: FUNCTION laruhp_newsletter_set_paused(p_site uuid, p_company text, p_paused boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_newsletter_set_paused(p_site uuid, p_company text, p_paused boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_newsletter_set_paused(p_site uuid, p_company text, p_paused boolean) TO service_role;


--
-- Name: FUNCTION laruhp_note_push_company(p_user uuid, p_token text, p_cid text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_note_push_company(p_user uuid, p_token text, p_cid text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_note_push_company(p_user uuid, p_token text, p_cid text) TO service_role;


--
-- Name: FUNCTION laruhp_order_status_guard(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_order_status_guard() FROM PUBLIC;


--
-- Name: FUNCTION laruhp_public_claim_rate(p_key_hash text, p_scope text, p_limit integer, p_window_seconds integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_public_claim_rate(p_key_hash text, p_scope text, p_limit integer, p_window_seconds integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_public_claim_rate(p_key_hash text, p_scope text, p_limit integer, p_window_seconds integer) TO service_role;


--
-- Name: FUNCTION laruhp_ref_click(p_code text, p_count boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_ref_click(p_code text, p_count boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_ref_click(p_code text, p_count boolean) TO service_role;


--
-- Name: TABLE laruhp_ref_payouts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_ref_payouts TO service_role;


--
-- Name: FUNCTION laruhp_ref_close(p_month date, p_min integer, p_only text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_ref_close(p_month date, p_min integer, p_only text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_ref_close(p_month date, p_min integer, p_only text) TO service_role;


--
-- Name: FUNCTION laruhp_ref_join(p_customer text, p_sub uuid, p_code text, p_clicked timestamp with time zone, p_days integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_ref_join(p_customer text, p_sub uuid, p_code text, p_clicked timestamp with time zone, p_days integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_ref_join(p_customer text, p_sub uuid, p_code text, p_clicked timestamp with time zone, p_days integer) TO service_role;


--
-- Name: FUNCTION laruhp_ref_paid(p_customer text, p_source text, p_ref text, p_service text, p_paid integer, p_at timestamp with time zone, p_rate integer, p_months integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_ref_paid(p_customer text, p_source text, p_ref text, p_service text, p_paid integer, p_at timestamp with time zone, p_rate integer, p_months integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_ref_paid(p_customer text, p_source text, p_ref text, p_service text, p_paid integer, p_at timestamp with time zone, p_rate integer, p_months integer) TO service_role;


--
-- Name: FUNCTION laruhp_ref_refund(p_source text, p_of text, p_ref text, p_amount integer, p_at timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_ref_refund(p_source text, p_of text, p_ref text, p_amount integer, p_at timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_ref_refund(p_source text, p_of text, p_ref text, p_amount integer, p_at timestamp with time zone) TO service_role;


--
-- Name: FUNCTION laruhp_ref_set_code(p_cid text, p_code text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_ref_set_code(p_cid text, p_code text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_ref_set_code(p_cid text, p_code text) TO service_role;


--
-- Name: FUNCTION laruhp_ref_summary(p_cid text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_ref_summary(p_cid text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_ref_summary(p_cid text) TO service_role;


--
-- Name: FUNCTION laruhp_security_event(p_jti text, p_kind text, p_toe timestamp with time zone, p_cid text, p_sub uuid, p_perm text, p_payload jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_security_event(p_jti text, p_kind text, p_toe timestamp with time zone, p_cid text, p_sub uuid, p_perm text, p_payload jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_security_event(p_jti text, p_kind text, p_toe timestamp with time zone, p_cid text, p_sub uuid, p_perm text, p_payload jsonb) TO service_role;


--
-- Name: FUNCTION laruhp_security_events_prune(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_security_events_prune() FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_security_events_prune() TO service_role;


--
-- Name: FUNCTION laruhp_sequence_claim(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_sequence_claim(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_sequence_claim(p_limit integer) TO service_role;


--
-- Name: FUNCTION laruhp_sequence_delete(p_site uuid, p_company text, p_sequence text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_sequence_delete(p_site uuid, p_company text, p_sequence text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_sequence_delete(p_site uuid, p_company text, p_sequence text) TO service_role;


--
-- Name: FUNCTION laruhp_sequence_enroll(p_contact uuid, p_site uuid, p_trigger text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_sequence_enroll(p_contact uuid, p_site uuid, p_trigger text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_sequence_enroll(p_contact uuid, p_site uuid, p_trigger text) TO service_role;


--
-- Name: FUNCTION laruhp_sequence_enroll_specific(p_contact uuid, p_site uuid, p_sequence text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_sequence_enroll_specific(p_contact uuid, p_site uuid, p_sequence text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_sequence_enroll_specific(p_contact uuid, p_site uuid, p_sequence text) TO service_role;


--
-- Name: FUNCTION laruhp_sequence_finish(p_enrollment uuid, p_claim uuid, p_success boolean, p_provider_id text, p_error text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_sequence_finish(p_enrollment uuid, p_claim uuid, p_success boolean, p_provider_id text, p_error text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_sequence_finish(p_enrollment uuid, p_claim uuid, p_success boolean, p_provider_id text, p_error text) TO service_role;


--
-- Name: FUNCTION laruhp_sequence_set_active(p_site uuid, p_company text, p_sequence text, p_active boolean); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_sequence_set_active(p_site uuid, p_company text, p_sequence text, p_active boolean) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_sequence_set_active(p_site uuid, p_company text, p_sequence text, p_active boolean) TO service_role;


--
-- Name: FUNCTION laruhp_shop_claim_notifications(p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_shop_claim_notifications(p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_shop_claim_notifications(p_limit integer) TO service_role;


--
-- Name: FUNCTION laruhp_shop_commit_order(p_site_id uuid, p_stripe_session_id text, p_customer_name text, p_customer_email text, p_customer_phone text, p_amount integer, p_items jsonb, p_shipping jsonb, p_cart jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_shop_commit_order(p_site_id uuid, p_stripe_session_id text, p_customer_name text, p_customer_email text, p_customer_phone text, p_amount integer, p_items jsonb, p_shipping jsonb, p_cart jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_shop_commit_order(p_site_id uuid, p_stripe_session_id text, p_customer_name text, p_customer_email text, p_customer_phone text, p_amount integer, p_items jsonb, p_shipping jsonb, p_cart jsonb) TO service_role;


--
-- Name: FUNCTION laruhp_shop_finish_notification(p_order_id uuid, p_claim_token uuid, p_success boolean, p_error text); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_shop_finish_notification(p_order_id uuid, p_claim_token uuid, p_success boolean, p_error text) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_shop_finish_notification(p_order_id uuid, p_claim_token uuid, p_success boolean, p_error text) TO service_role;


--
-- Name: FUNCTION laruhp_shop_restock_order(p_order_id uuid); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_shop_restock_order(p_order_id uuid) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_shop_restock_order(p_order_id uuid) TO service_role;


--
-- Name: FUNCTION laruhp_token_allowed(p_sub uuid, p_cid text, p_iat timestamp with time zone); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_token_allowed(p_sub uuid, p_cid text, p_iat timestamp with time zone) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_token_allowed(p_sub uuid, p_cid text, p_iat timestamp with time zone) TO service_role;


--
-- Name: FUNCTION site_domains_enqueue_release(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.site_domains_enqueue_release() FROM PUBLIC;


--
-- Name: FUNCTION site_domains_touch_updated_at(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.site_domains_touch_updated_at() FROM PUBLIC;


--
-- Name: FUNCTION update_updated_at(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.update_updated_at() FROM PUBLIC;


--
-- Name: TABLE account_deletions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.account_deletions TO service_role;


--
-- Name: TABLE ai_commands; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.ai_commands TO service_role;


--
-- Name: TABLE ai_sessions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.ai_sessions TO service_role;


--
-- Name: TABLE contacts; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.contacts TO anon;
GRANT SELECT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.contacts TO authenticated;
GRANT ALL ON TABLE public.contacts TO service_role;


--
-- Name: TABLE daily_views; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.daily_views TO anon;
GRANT ALL ON TABLE public.daily_views TO authenticated;
GRANT ALL ON TABLE public.daily_views TO service_role;


--
-- Name: TABLE domain_release_queue; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.domain_release_queue TO service_role;


--
-- Name: TABLE heatmap_events; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.heatmap_events TO service_role;


--
-- Name: TABLE hp_ai_usage; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_ai_usage TO service_role;


--
-- Name: TABLE hp_app_push_tokens; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_app_push_tokens TO service_role;


--
-- Name: TABLE hp_booking_allocations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_booking_allocations TO service_role;


--
-- Name: TABLE hp_booking_calendars; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_booking_calendars TO service_role;
GRANT SELECT ON TABLE public.hp_booking_calendars TO authenticated;


--
-- Name: TABLE hp_booking_events; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_booking_events TO service_role;
GRANT SELECT ON TABLE public.hp_booking_events TO authenticated;


--
-- Name: TABLE hp_booking_payments; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_booking_payments TO service_role;


--
-- Name: TABLE hp_booking_reminders; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_booking_reminders TO service_role;


--
-- Name: TABLE hp_company_payment_accounts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_company_payment_accounts TO service_role;


--
-- Name: TABLE hp_members; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_members TO service_role;
GRANT SELECT ON TABLE public.hp_members TO authenticated;


--
-- Name: TABLE hp_orders; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_orders TO service_role;
GRANT SELECT ON TABLE public.hp_orders TO authenticated;


--
-- Name: COLUMN hp_orders.status; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(status) ON TABLE public.hp_orders TO authenticated;


--
-- Name: COLUMN hp_orders.note; Type: ACL; Schema: public; Owner: -
--

GRANT UPDATE(note) ON TABLE public.hp_orders TO authenticated;


--
-- Name: TABLE hp_payment_accounts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_payment_accounts TO service_role;


--
-- Name: TABLE hp_public_rate_limits; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_public_rate_limits TO service_role;


--
-- Name: TABLE hp_push_subscriptions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_push_subscriptions TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.hp_push_subscriptions TO authenticated;


--
-- Name: TABLE hp_reservations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_reservations TO anon;
GRANT ALL ON TABLE public.hp_reservations TO authenticated;
GRANT ALL ON TABLE public.hp_reservations TO service_role;


--
-- Name: TABLE hp_scheduled_email_deliveries; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_scheduled_email_deliveries TO service_role;


--
-- Name: TABLE hp_sequence_deliveries; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_sequence_deliveries TO service_role;


--
-- Name: TABLE hp_sequence_enrollments; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_sequence_enrollments TO service_role;


--
-- Name: TABLE hp_sequences; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_sequences TO service_role;
GRANT SELECT ON TABLE public.hp_sequences TO authenticated;


--
-- Name: TABLE larubot_conversations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.larubot_conversations TO service_role;


--
-- Name: TABLE laruhp_company_admin_notes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_company_admin_notes TO service_role;


--
-- Name: TABLE laruhp_company_brand; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_company_brand TO service_role;


--
-- Name: TABLE laruhp_company_plans; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.laruhp_company_plans TO authenticated;
GRANT ALL ON TABLE public.laruhp_company_plans TO service_role;


--
-- Name: TABLE laruhp_deleted_companies; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_deleted_companies TO service_role;


--
-- Name: TABLE laruhp_deleted_users; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_deleted_users TO service_role;


--
-- Name: TABLE laruhp_push_companies; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_push_companies TO service_role;


--
-- Name: TABLE laruhp_push_prefs; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_push_prefs TO service_role;


--
-- Name: TABLE laruhp_ref_clicks; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_ref_clicks TO service_role;


--
-- Name: TABLE laruhp_ref_codes; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_ref_codes TO service_role;


--
-- Name: TABLE laruhp_ref_customers; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_ref_customers TO service_role;


--
-- Name: TABLE laruhp_ref_members; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_ref_members TO service_role;


--
-- Name: TABLE laruhp_ref_rewards; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_ref_rewards TO service_role;


--
-- Name: TABLE laruhp_security_events; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_security_events TO service_role;


--
-- Name: TABLE laruhp_site_tombstones; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_site_tombstones TO service_role;


--
-- Name: TABLE laruhp_store_accounts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_store_accounts TO service_role;


--
-- Name: TABLE laruhp_store_credits; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_store_credits TO service_role;


--
-- Name: TABLE laruhp_store_subscriptions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_store_subscriptions TO service_role;


--
-- Name: TABLE laruhp_token_revocations; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_token_revocations TO service_role;


--
-- Name: TABLE laruhp_usage_budget; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_usage_budget TO service_role;


--
-- Name: TABLE laruhp_web_sessions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.laruhp_web_sessions TO service_role;


--
-- Name: TABLE loyalty_cards; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.loyalty_cards TO service_role;


--
-- Name: TABLE news_posts; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.news_posts TO anon;
GRANT ALL ON TABLE public.news_posts TO authenticated;
GRANT ALL ON TABLE public.news_posts TO service_role;


--
-- Name: TABLE newsletter_campaigns; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.newsletter_campaigns TO service_role;
GRANT SELECT ON TABLE public.newsletter_campaigns TO authenticated;


--
-- Name: TABLE newsletter_email_events; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.newsletter_email_events TO service_role;
GRANT SELECT ON TABLE public.newsletter_email_events TO authenticated;


--
-- Name: TABLE newsletter_subscribers; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.newsletter_subscribers TO service_role;
GRANT SELECT,UPDATE ON TABLE public.newsletter_subscribers TO authenticated;


--
-- Name: TABLE referrals; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.referrals TO anon;
GRANT ALL ON TABLE public.referrals TO authenticated;
GRANT ALL ON TABLE public.referrals TO service_role;


--
-- Name: TABLE site_domains; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT ON TABLE public.site_domains TO anon;
GRANT SELECT ON TABLE public.site_domains TO authenticated;
GRANT ALL ON TABLE public.site_domains TO service_role;


--
-- Name: TABLE site_members; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.site_members TO service_role;


--
-- Name: TABLE site_versions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.site_versions TO anon;
GRANT ALL ON TABLE public.site_versions TO authenticated;
GRANT ALL ON TABLE public.site_versions TO service_role;


--
-- Name: TABLE sites; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,DELETE,TRIGGER,TRUNCATE,UPDATE ON TABLE public.sites TO authenticated;
GRANT ALL ON TABLE public.sites TO service_role;


--
-- Name: TABLE watcher_health; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.watcher_health TO service_role;


--
-- Name: TABLE watcher_heartbeat; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.watcher_heartbeat TO service_role;


--
-- PostgreSQL database dump complete
--

\unrestrict Golpzyf1gZApUejtFQYvvtTcqnuX3hdQBFnKjWjAZczkiUWSNnH3VvMb3XD0ovC

