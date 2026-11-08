-- 隔離環境の public スキーマ（2026-11-08 に手元の隔離 DB から pg_dump --schema-only で書き出し）。
-- 本番の全テーブルではない。アプリ試作の流れ（ログイン・サイト・受付・通知・写真・公開）に要る最小の部分。
-- 本番のスキーマの正本は Supabase 側。ここは検証用の写し（test_faults＝失敗の注入は除き、tests/http/isolated/faults.sql に分けた）。
--
-- PostgreSQL database dump
--

-- \restrict 7ilxI52lA57lzuDCul6bhfNKXOeraRpzdeIJ4RqKkeZxBpsOZWhbfZuN1bdz4ra

-- Dumped from database version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)
-- Dumped by pg_dump version 16.15 (Ubuntu 16.15-0ubuntu0.24.04.1)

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
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

CREATE SCHEMA IF NOT EXISTS public;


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
-- Name: handle_new_user(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  insert into public.profiles (id)
  values (new.id)
  on conflict do nothing;
  return new;
end;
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
-- Name: laruhp_create_site(uuid, integer, text, text, text, jsonb, jsonb, jsonb); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.laruhp_create_site(p_user uuid, p_limit integer, p_name text, p_slug text, p_industry text, p_blocks jsonb, p_seo jsonb, p_settings jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  existing_count integer;
  created public.sites;
begin
  if p_user is null or p_limit is null or p_limit<1 or p_limit>999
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

  perform pg_advisory_xact_lock(hashtextextended(p_user::text, 0));
  select count(*) into existing_count from public.sites where user_id=p_user;
  if existing_count>=p_limit then
    return jsonb_build_object('ok',false,'reason','site_limit','count',existing_count,'limit',p_limit);
  end if;

  insert into public.sites(user_id,name,slug,industry,blocks_json,seo_json,settings_json)
  values(p_user,p_name,p_slug,p_industry,p_blocks,p_seo,p_settings)
  returning * into created;
  return jsonb_build_object('ok',true,'site',to_jsonb(created));
end $_$;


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
-- Name: update_updated_at(); Type: FUNCTION; Schema: public; Owner: -
--

CREATE FUNCTION public.update_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin new.updated_at = now(); return new; end;
$$;


SET default_tablespace = '';

SET default_table_access_method = heap;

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
    gmb_place_id text,
    instagram_username text,
    instagram_access_token text,
    agency_brand_name text,
    agency_logo_url text,
    agency_accent text,
    plan text,
    brand_logo_url text,
    agency_admin_domain text,
    digest_enabled boolean,
    google_refresh_token text,
    pending_larubot_public_id text,
    pending_laruseo_public_id text,
    retention_emails_sent jsonb,
    search_console_site_url text,
    CONSTRAINT profiles_subscription_status_check CHECK ((subscription_status = ANY (ARRAY['inactive'::text, 'trialing'::text, 'active'::text, 'past_due'::text, 'canceled'::text])))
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
    user_id uuid NOT NULL,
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
    lead_scores jsonb,
    data jsonb DEFAULT '{}'::jsonb NOT NULL
);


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
-- Name: contacts_created_at_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contacts_created_at_idx ON public.contacts USING btree (created_at DESC);


--
-- Name: contacts_site_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX contacts_site_id_idx ON public.contacts USING btree (site_id);


--
-- Name: hp_app_push_user_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_app_push_user_active ON public.hp_app_push_tokens USING btree (user_id) WHERE (disabled_at IS NULL);


--
-- Name: hp_push_user_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX hp_push_user_active ON public.hp_push_subscriptions USING btree (user_id) WHERE (disabled_at IS NULL);


--
-- Name: site_versions_site_id_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX site_versions_site_id_idx ON public.site_versions USING btree (site_id, created_at DESC);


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
-- Name: hp_push_subscriptions hp_push_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER hp_push_updated_at BEFORE UPDATE ON public.hp_push_subscriptions FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: profiles laruhp_guard_profile_billing_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_guard_profile_billing_trg BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.laruhp_guard_profile_billing();


--
-- Name: sites laruhp_guard_site_publication_trg; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER laruhp_guard_site_publication_trg BEFORE UPDATE ON public.sites FOR EACH ROW EXECUTE FUNCTION public.laruhp_guard_site_publication();


--
-- Name: profiles profiles_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER profiles_updated_at BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


--
-- Name: sites sites_updated_at; Type: TRIGGER; Schema: public; Owner: -
--

CREATE TRIGGER sites_updated_at BEFORE UPDATE ON public.sites FOR EACH ROW EXECUTE FUNCTION public.update_updated_at();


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
-- Name: hp_ai_usage hp_ai_usage_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_ai_usage
    ADD CONSTRAINT hp_ai_usage_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: hp_app_push_tokens hp_app_push_tokens_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_app_push_tokens
    ADD CONSTRAINT hp_app_push_tokens_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: hp_push_subscriptions hp_push_subscriptions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.hp_push_subscriptions
    ADD CONSTRAINT hp_push_subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: newsletter_subscribers newsletter_subscribers_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.newsletter_subscribers
    ADD CONSTRAINT newsletter_subscribers_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: profiles profiles_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: referrals referrals_referrer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.referrals
    ADD CONSTRAINT referrals_referrer_id_fkey FOREIGN KEY (referrer_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: site_versions site_versions_site_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.site_versions
    ADD CONSTRAINT site_versions_site_id_fkey FOREIGN KEY (site_id) REFERENCES public.sites(id) ON DELETE CASCADE;


--
-- Name: sites sites_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sites
    ADD CONSTRAINT sites_user_id_fkey FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE;


--
-- Name: contacts Users delete own contacts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users delete own contacts" ON public.contacts FOR DELETE TO authenticated USING ((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.user_id = auth.uid()))));


--
-- Name: contacts Users see own contacts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own contacts" ON public.contacts FOR SELECT USING ((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.user_id = auth.uid()))));


--
-- Name: daily_views Users see own daily_views; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own daily_views" ON public.daily_views FOR SELECT USING ((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.user_id = auth.uid()))));


--
-- Name: referrals Users see own referrals; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own referrals" ON public.referrals FOR SELECT USING ((referrer_id = auth.uid()));


--
-- Name: newsletter_subscribers Users see own subscribers; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own subscribers" ON public.newsletter_subscribers FOR SELECT USING ((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.user_id = auth.uid()))));


--
-- Name: site_versions Users see own versions; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users see own versions" ON public.site_versions FOR SELECT USING ((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.user_id = auth.uid()))));


--
-- Name: contacts Users update own contacts; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY "Users update own contacts" ON public.contacts FOR UPDATE TO authenticated USING ((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.user_id = auth.uid())))) WITH CHECK ((site_id IN ( SELECT sites.id
   FROM public.sites
  WHERE (sites.user_id = auth.uid()))));


--
-- Name: contacts; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.contacts ENABLE ROW LEVEL SECURITY;

--
-- Name: daily_views; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.daily_views ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_ai_usage; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_ai_usage ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_app_push_tokens; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_app_push_tokens ENABLE ROW LEVEL SECURITY;

--
-- Name: hp_push_subscriptions hp_push_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY hp_push_own ON public.hp_push_subscriptions USING ((user_id = auth.uid())) WITH CHECK ((user_id = auth.uid()));


--
-- Name: hp_push_subscriptions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.hp_push_subscriptions ENABLE ROW LEVEL SECURITY;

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
-- Name: site_versions; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.site_versions ENABLE ROW LEVEL SECURITY;

--
-- Name: sites; Type: ROW SECURITY; Schema: public; Owner: -
--

ALTER TABLE public.sites ENABLE ROW LEVEL SECURITY;

--
-- Name: sites sites_delete_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sites_delete_own ON public.sites FOR DELETE USING ((auth.uid() = user_id));


--
-- Name: sites sites_insert_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sites_insert_own ON public.sites FOR INSERT WITH CHECK ((auth.uid() = user_id));


--
-- Name: sites sites_select_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sites_select_own ON public.sites FOR SELECT USING ((auth.uid() = user_id));


--
-- Name: sites sites_update_own; Type: POLICY; Schema: public; Owner: -
--

CREATE POLICY sites_update_own ON public.sites FOR UPDATE USING ((auth.uid() = user_id));


--
-- Name: SCHEMA public; Type: ACL; Schema: -; Owner: -
--

GRANT USAGE ON SCHEMA public TO anon;
GRANT USAGE ON SCHEMA public TO authenticated;
GRANT USAGE ON SCHEMA public TO service_role;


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
-- Name: FUNCTION handle_new_user(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.handle_new_user() TO anon;
GRANT ALL ON FUNCTION public.handle_new_user() TO authenticated;
GRANT ALL ON FUNCTION public.handle_new_user() TO service_role;


--
-- Name: FUNCTION increment_view_count(site_slug text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.increment_view_count(site_slug text) TO anon;
GRANT ALL ON FUNCTION public.increment_view_count(site_slug text) TO authenticated;
GRANT ALL ON FUNCTION public.increment_view_count(site_slug text) TO service_role;


--
-- Name: FUNCTION increment_view_count_by_domain(site_domain text); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.increment_view_count_by_domain(site_domain text) TO anon;
GRANT ALL ON FUNCTION public.increment_view_count_by_domain(site_domain text) TO authenticated;
GRANT ALL ON FUNCTION public.increment_view_count_by_domain(site_domain text) TO service_role;


--
-- Name: FUNCTION laruhp_ai_claim_usage(p_scope text, p_limit integer); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_ai_claim_usage(p_scope text, p_limit integer) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_ai_claim_usage(p_scope text, p_limit integer) TO authenticated;
GRANT ALL ON FUNCTION public.laruhp_ai_claim_usage(p_scope text, p_limit integer) TO service_role;


--
-- Name: FUNCTION laruhp_create_site(p_user uuid, p_limit integer, p_name text, p_slug text, p_industry text, p_blocks jsonb, p_seo jsonb, p_settings jsonb); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_create_site(p_user uuid, p_limit integer, p_name text, p_slug text, p_industry text, p_blocks jsonb, p_seo jsonb, p_settings jsonb) FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_create_site(p_user uuid, p_limit integer, p_name text, p_slug text, p_industry text, p_blocks jsonb, p_seo jsonb, p_settings jsonb) TO service_role;


--
-- Name: FUNCTION laruhp_guard_profile_billing(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_guard_profile_billing() FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_guard_profile_billing() TO service_role;


--
-- Name: FUNCTION laruhp_guard_site_publication(); Type: ACL; Schema: public; Owner: -
--

REVOKE ALL ON FUNCTION public.laruhp_guard_site_publication() FROM PUBLIC;
GRANT ALL ON FUNCTION public.laruhp_guard_site_publication() TO service_role;


--
-- Name: FUNCTION update_updated_at(); Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON FUNCTION public.update_updated_at() TO anon;
GRANT ALL ON FUNCTION public.update_updated_at() TO authenticated;
GRANT ALL ON FUNCTION public.update_updated_at() TO service_role;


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
-- Name: SEQUENCE daily_views_id_seq; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON SEQUENCE public.daily_views_id_seq TO anon;
GRANT ALL ON SEQUENCE public.daily_views_id_seq TO authenticated;
GRANT ALL ON SEQUENCE public.daily_views_id_seq TO service_role;


--
-- Name: TABLE hp_ai_usage; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_ai_usage TO service_role;


--
-- Name: TABLE hp_app_push_tokens; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_app_push_tokens TO service_role;


--
-- Name: TABLE hp_push_subscriptions; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.hp_push_subscriptions TO service_role;
GRANT SELECT,INSERT,DELETE,UPDATE ON TABLE public.hp_push_subscriptions TO authenticated;


--
-- Name: TABLE newsletter_subscribers; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.newsletter_subscribers TO anon;
GRANT ALL ON TABLE public.newsletter_subscribers TO authenticated;
GRANT ALL ON TABLE public.newsletter_subscribers TO service_role;


--
-- Name: TABLE profiles; Type: ACL; Schema: public; Owner: -
--

GRANT SELECT,REFERENCES,TRIGGER,TRUNCATE,UPDATE ON TABLE public.profiles TO authenticated;
GRANT ALL ON TABLE public.profiles TO service_role;


--
-- Name: TABLE referrals; Type: ACL; Schema: public; Owner: -
--

GRANT ALL ON TABLE public.referrals TO anon;
GRANT ALL ON TABLE public.referrals TO authenticated;
GRANT ALL ON TABLE public.referrals TO service_role;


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
-- Name: DEFAULT PRIVILEGES FOR SEQUENCES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON SEQUENCES TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR FUNCTIONS; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON FUNCTIONS TO service_role;


--
-- Name: DEFAULT PRIVILEGES FOR TABLES; Type: DEFAULT ACL; Schema: public; Owner: -
--

ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO anon;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO authenticated;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public GRANT ALL ON TABLES TO service_role;


--
-- PostgreSQL database dump complete
--

-- \unrestrict 7ilxI52lA57lzuDCul6bhfNKXOeraRpzdeIJ4RqKkeZxBpsOZWhbfZuN1bdz4ra

