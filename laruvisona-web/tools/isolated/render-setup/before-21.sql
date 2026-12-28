-- 90 の 21 の前の形（予約の人数・席の数が無い DB）に戻す。check.sh の 3-2（--migrate-only）で、当てる前の本番と同じ形にするため。2026-12-28
-- 中の関数は、21 を当てる前の DB から pg_get_functiondef で取り出したもの（手で直さない）
begin;
drop function if exists public.hp_schedule_slots(uuid, date, text, text, uuid, integer);
drop function if exists public.hp_schedule_change(uuid, uuid, text, text, text, timestamptz, text, integer, integer);
drop function if exists public.hp_schedule_hold(public.hp_appointments, jsonb);
drop function if exists public.hp_schedule_units(uuid, jsonb, jsonb, tstzrange, integer, uuid);
drop function if exists public.hp_takes_bookings(uuid);
alter table public.hp_appointments drop column if exists party, drop column if exists answers;
alter table public.hp_booking_allocations drop constraint hp_booking_allocations_pkey;
alter table public.hp_booking_allocations add constraint hp_booking_allocations_pkey primary key (appointment_id, kind);
alter table public.hp_booking_allocations drop constraint hp_booking_allocations_kind_check;
alter table public.hp_booking_allocations add constraint hp_booking_allocations_kind_check check (kind in ('staff', 'resource'));

CREATE OR REPLACE FUNCTION public.hp_schedule_slots(p_site uuid, p_day date, p_service text, p_staff text DEFAULT NULL::text, p_ignore uuid DEFAULT NULL::uuid)
 RETURNS TABLE(starts_at timestamp with time zone, ends_at timestamp with time zone, occupied_until timestamp with time zone, staff_id text, staff_name text, resource_id text, resource_name text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare c jsonb; svc jsonb; person jsonb; room jsonb; w jsonb; sw jsonb; n integer; dow integer;
 t timestamptz; finish timestamptz; occupied timestamptz; room_id text; room_name text; room_ok boolean;
begin
 select config into c from hp_booking_calendars where site_id=p_site;
 if c is null or not (c->>'enabled')::boolean or not exists(select 1 from sites where id=p_site and published) then return; end if;
 if p_day<(now() at time zone 'Asia/Tokyo')::date or p_day>(now() at time zone 'Asia/Tokyo')::date+(c->>'advanceDays')::integer or (c->'daysOff') ? p_day::text then return; end if;
 select value into svc from jsonb_array_elements(c->'services') where value->>'id'=p_service;
 if svc is null then return; end if;
 dow:=extract(dow from p_day)::integer;
 for w in select value from jsonb_array_elements(c->'weekly'->dow) loop
  for n in select generate_series((w->>'start')::integer,(w->>'end')::integer-(svc->>'duration')::integer-(svc->>'buffer')::integer,(c->>'step')::integer) loop
   t:=(p_day::timestamp+make_interval(mins=>n)) at time zone 'Asia/Tokyo';
   finish:=t+make_interval(mins=>(svc->>'duration')::integer); occupied:=finish+make_interval(mins=>(svc->>'buffer')::integer);
   if t<now()+make_interval(mins=>(c->>'leadMinutes')::integer) then continue; end if;
   for person in select value from jsonb_array_elements(c->'staff') where (svc->'staffIds') ? (value->>'id') and (p_staff is null or value->>'id'=p_staff) loop
    if (person->'daysOff') ? p_day::text then continue; end if;
    if not exists(select 1 from jsonb_array_elements(person->'weekly'->dow) x where (x->>'start')::integer<=n and (x->>'end')::integer>=n+(svc->>'duration')::integer+(svc->>'buffer')::integer) then continue; end if;
    if exists(select 1 from hp_booking_allocations a where a.site_id=p_site and a.kind='staff' and a.unit_id=person->>'id' and (p_ignore is null or a.appointment_id<>p_ignore) and a.span && tstzrange(t,occupied,'[)')) then continue; end if;
    room_id:=null; room_name:=null; room_ok:=jsonb_array_length(svc->'resourceIds')=0;
    for room in select value from jsonb_array_elements(c->'resources') where (svc->'resourceIds') ? (value->>'id') loop
     if not exists(select 1 from hp_booking_allocations a where a.site_id=p_site and a.kind='resource' and a.unit_id=room->>'id' and (p_ignore is null or a.appointment_id<>p_ignore) and a.span && tstzrange(t,occupied,'[)')) then
      room_id:=room->>'id'; room_name:=room->>'name'; room_ok:=true; exit;
     end if;
    end loop;
    if room_ok then
     starts_at:=t; ends_at:=finish; occupied_until:=occupied; staff_id:=person->>'id'; staff_name:=person->>'name'; resource_id:=room_id; resource_name:=room_name; return next; exit; -- One valid allocation per start is sufficient; reserve recalculates under lock.
    end if;
   end loop;
  end loop;
 end loop;
end $function$

;
CREATE OR REPLACE FUNCTION public.hp_schedule_book(p_site uuid, p_input jsonb, p_token_hash text, p_request_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a hp_appointments; slot record; svc jsonb; c jsonb; t timestamptz; prepaid boolean; merchant hp_payment_accounts;
begin
 perform 1 from sites where id=p_site and published for update;
 if not found then raise exception 'not_found'; end if;
 select * into a from hp_appointments where site_id=p_site and client_key=(p_input->>'clientKey')::uuid;
 if found then
  if a.token_hash is distinct from p_token_hash or a.request_hash is distinct from p_request_hash then raise exception 'request_conflict'; end if;
  return (to_jsonb(a)-'token_hash'-'request_hash'-'client_key')||jsonb_build_object('replayed',true);
 end if;
 if not exists(select 1 from hp_booking_calendars where site_id=p_site and version=(p_input->>'configVersion')::bigint) then raise exception 'quote_changed'; end if;
 t:=(p_input->>'startsAt')::timestamptz;
 select * into slot from hp_schedule_slots(p_site,(t at time zone 'Asia/Tokyo')::date,p_input->>'serviceId',nullif(p_input->>'staffId','')) s where s.starts_at=t limit 1;
 if not found then raise exception 'slot_taken'; end if;
 select config into c from hp_booking_calendars where site_id=p_site;
 select value into svc from jsonb_array_elements(c->'services') where value->>'id'=p_input->>'serviceId';
 prepaid:=c->>'paymentMode'='prepay' and (svc->>'price')::integer>0;
 if prepaid then
  select null::uuid,c.account_id,c.livemode,c.charges_enabled,c.payouts_enabled,c.updated_at into merchant from hp_company_payment_accounts c join sites s on s.company_public_id=c.company_public_id where s.id=p_site;
  if merchant.account_id is null or not merchant.charges_enabled or not merchant.payouts_enabled then raise exception 'payment_unavailable'; end if;
  if (svc->>'price')::integer<50 then raise exception 'payment_amount_invalid'; end if;
 end if;
 insert into hp_appointments(site_id,client_key,request_hash,token_hash,service_id,service_name,staff_id,staff_name,resource_id,resource_name,starts_at,ends_at,occupied_until,price,name,email,phone)
 values(p_site,(p_input->>'clientKey')::uuid,p_request_hash,p_token_hash,svc->>'id',svc->>'name',slot.staff_id,slot.staff_name,slot.resource_id,slot.resource_name,slot.starts_at,slot.ends_at,slot.occupied_until,(svc->>'price')::integer,p_input->>'name',p_input->>'email',coalesce(p_input->>'phone','')) returning * into a;
 if prepaid then
  update hp_appointments set status='pending_payment',payment_status='pending',hold_until=now()+interval '60 minutes' where id=a.id returning * into a;
  insert into hp_booking_payments(appointment_id,site_id,account_id,livemode) values(a.id,p_site,merchant.account_id,merchant.livemode);
 end if;
 insert into hp_booking_allocations values(p_site,a.id,'staff',a.staff_id,tstzrange(a.starts_at,a.occupied_until,'[)'));
 if a.resource_id is not null then insert into hp_booking_allocations values(p_site,a.id,'resource',a.resource_id,tstzrange(a.starts_at,a.occupied_until,'[)')); end if;
 if not coalesce(prepaid,false) then
 insert into hp_booking_events(site_id,appointment_id,revision,action,snapshot) values(p_site,a.id,a.revision,'created',to_jsonb(a)-'token_hash'-'request_hash'-'client_key');
 end if;
 return (to_jsonb(a)-'token_hash'-'request_hash'-'client_key')||jsonb_build_object('replayed',false);
end $function$

;
CREATE OR REPLACE FUNCTION public.hp_schedule_change(p_site uuid, p_id uuid, p_token_hash text, p_company text, p_action text, p_start timestamp with time zone, p_staff text, p_revision integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare a hp_appointments; slot record; c jsonb;
begin
 perform 1 from sites where id=p_site for update;
 select * into a from hp_appointments where site_id=p_site and id=p_id for update;
 if not found or not (coalesce(a.token_hash=p_token_hash,false) or exists(select 1 from sites where id=p_site and company_public_id=p_company)) then raise exception 'not_found'; end if;
 if p_action='lookup' then return to_jsonb(a)-'token_hash'-'request_hash'-'client_key'; end if;
 if p_action not in ('cancel','reschedule') then raise exception 'invalid_action'; end if;
 if a.revision<>p_revision then raise exception 'booking_conflict'; end if;
 if a.status in ('canceled','expired') then raise exception 'already_canceled'; end if;
 if a.status='pending_payment' then raise exception 'payment_pending'; end if;
 if a.payment_status in ('refund_pending','review') then raise exception 'refund_in_progress'; end if;
 select config into c from hp_booking_calendars where site_id=p_site;
 if not exists(select 1 from sites where id=p_site and company_public_id=p_company) and a.starts_at<=now()+make_interval(hours=>coalesce((c->>'cancelHours')::integer,24)) then raise exception 'change_closed'; end if;
 if p_action='reschedule' then
  select * into slot from hp_schedule_slots(p_site,(p_start at time zone 'Asia/Tokyo')::date,a.service_id,nullif(p_staff,''),a.id) s where s.starts_at=p_start limit 1;
  if not found then raise exception 'slot_taken'; end if;
 end if;
 if p_action='cancel' then
  if a.payment_status='paid' then
   -- Keep the scarce units blocked until Stripe proves the full refund. A failed refund must not create an overbooking.
   update hp_appointments set payment_status='refund_pending',revision=revision+1,updated_at=now() where id=a.id returning * into a;
   update hp_booking_payments set active=true,last_checked_at=null where appointment_id=a.id;
  else
   delete from hp_booking_allocations where appointment_id=a.id;
   update hp_appointments set status='canceled',revision=revision+1,updated_at=now() where id=a.id returning * into a;
  end if;
 else
  -- The delete + replacement is one transaction: failure restores the previous allocations.
  delete from hp_booking_allocations where appointment_id=a.id;
  update hp_appointments set staff_id=slot.staff_id,staff_name=slot.staff_name,resource_id=slot.resource_id,resource_name=slot.resource_name,starts_at=slot.starts_at,ends_at=slot.ends_at,occupied_until=slot.occupied_until,revision=revision+1,updated_at=now() where id=a.id returning * into a;
  insert into hp_booking_allocations values(p_site,a.id,'staff',a.staff_id,tstzrange(a.starts_at,a.occupied_until,'[)'));
  if a.resource_id is not null then insert into hp_booking_allocations values(p_site,a.id,'resource',a.resource_id,tstzrange(a.starts_at,a.occupied_until,'[)')); end if;
 end if;
 if a.payment_status<>'refund_pending' then
  insert into hp_booking_events(site_id,appointment_id,revision,action,snapshot) values(p_site,a.id,a.revision,p_action,to_jsonb(a)-'token_hash'-'request_hash'-'client_key');
 end if;
 return to_jsonb(a)-'token_hash'-'request_hash'-'client_key';
end $function$

;
CREATE OR REPLACE FUNCTION public.hp_schedule_configure(p_site uuid, p_company text, p_config jsonb, p_version bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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
   not exists(select 1 from jsonb_array_elements(p_config->'staff') x where x->>'id'=a.staff_id) or
   not exists(select 1 from jsonb_array_elements(p_config->'services') x where x->>'id'=a.service_id) or
   (a.resource_id is not null and not exists(select 1 from jsonb_array_elements(p_config->'resources') x where x->>'id'=a.resource_id)))) then raise exception 'assigned_in_use'; end if;
 insert into hp_booking_calendars(site_id,config,version) values(p_site,p_config,1)
 on conflict(site_id) do update set config=excluded.config,version=hp_booking_calendars.version+1 returning version into v;
 return jsonb_build_object('version',v);
end $function$

;

do $$
declare f text;
begin
  foreach f in array array['hp_schedule_slots(uuid, date, text, text, uuid)', 'hp_schedule_book(uuid, jsonb, text, text)', 'hp_schedule_change(uuid, uuid, text, text, text, timestamptz, text, integer)', 'hp_schedule_configure(uuid, text, jsonb, bigint)'] loop
    execute format('revoke all on function public.%s from public, anon, authenticated', f);
    execute format('grant execute on function public.%s to service_role', f);
    execute format('alter function public.%s owner to service_role', f);
  end loop;
end $$;
commit;
