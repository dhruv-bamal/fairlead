-- Fairlead core schema.
-- Access model: exactly one owner (the person) and one worker (their Mac).
-- Every other signed-in user, and every anonymous caller, sees nothing.

create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated, service_role;

create type public.app_role as enum ('owner', 'worker');
create type public.evidence_status as enum ('verified', 'estimated', 'unavailable');
create type public.vacancy_status as enum ('open', 'closed', 'unverified');
create type public.ppo_status as enum ('yes', 'no', 'unknown');
create type public.job_kind as enum ('discover', 'import', 'match', 'verify', 'dossier', 'strategy');
create type public.job_status as enum ('queued', 'running', 'succeeded', 'failed', 'cancelled');
create type public.application_stage as enum (
  'discovered', 'shortlisted', 'preparing', 'applied', 'outreach', 'follow_up',
  'response_received', 'assessment', 'technical_interview', 'hr_interview',
  'additional_rounds', 'negotiation', 'offer_received', 'offer_accepted',
  'offer_declined', 'rejected', 'withdrawn'
);

-- ---------------------------------------------------------------- principals
create table private.principals (
  user_id uuid primary key references auth.users (id) on delete cascade,
  role public.app_role not null unique
);

create function private.has_role(wanted public.app_role) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from private.principals p
    where p.user_id = (select auth.uid()) and p.role = wanted
  );
$$;
revoke all on function private.has_role(public.app_role) from public;
grant execute on function private.has_role(public.app_role) to authenticated;

-- Called once by the provisioning script with the service key.
create function public.provision_principal(p_user uuid, p_role public.app_role) returns void
language sql security definer set search_path = '' as $$
  insert into private.principals (user_id, role) values (p_user, p_role)
  on conflict (role) do update set user_id = excluded.user_id;
$$;
revoke all on function public.provision_principal(uuid, public.app_role) from public, anon, authenticated;
grant execute on function public.provision_principal(uuid, public.app_role) to service_role;

-- Lets the web app tell the owner apart from any other signed-in user.
create function public.current_app_role() returns public.app_role
language sql stable security definer set search_path = '' as $$
  select p.role from private.principals p where p.user_id = (select auth.uid());
$$;
revoke all on function public.current_app_role() from public, anon;
grant execute on function public.current_app_role() to authenticated;

-- ------------------------------------------------------------------- profile
create table public.profile (
  id boolean primary key default true check (id),
  data jsonb not null,
  version integer not null default 1,
  updated_at timestamptz not null default now()
);

create function private.bump_profile_version() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.data is distinct from old.data then
    new.version := old.version + 1;
    new.updated_at := now();
  else
    new.version := old.version;
  end if;
  return new;
end $$;
create trigger profile_version before update on public.profile
  for each row execute function private.bump_profile_version();

-- --------------------------------------------------------------- agent queue
create table public.agent_jobs (
  id uuid primary key,
  kind public.job_kind not null,
  status public.job_status not null default 'queued',
  -- The exact text that was signed. The worker trusts only this, never a column.
  payload text not null check (length(payload) < 20000),
  signature text not null check (length(signature) = 64),
  requested_at timestamptz not null default now(),
  claimed_at timestamptz,
  lease_expires_at timestamptz,
  finished_at timestamptz,
  error text,
  summary jsonb not null default '{}'
);
create index agent_jobs_recent on public.agent_jobs (requested_at desc);
create unique index agent_jobs_one_active_discover on public.agent_jobs (kind)
  where kind = 'discover' and status in ('queued', 'running');

create function private.limit_discovery() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.kind = 'discover' and (
    select count(*) from public.agent_jobs j
    where j.kind = 'discover' and j.status <> 'cancelled'
      and (j.requested_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date
  ) >= 3 then
    raise exception 'daily_search_limit' using errcode = 'P0001',
      hint = 'Three searches already ran today.';
  end if;
  return new;
end $$;
create trigger agent_jobs_limit before insert on public.agent_jobs
  for each row execute function private.limit_discovery();

create table public.agent_events (
  id bigint generated always as identity primary key,
  job_id uuid not null references public.agent_jobs (id) on delete cascade,
  kind text not null check (kind in
    ('stage', 'search', 'fetch', 'board', 'found', 'duplicate', 'rejected', 'verify', 'match', 'quota', 'error')),
  message text not null check (length(message) <= 500),
  url text check (url is null or url ~ '^https://'),
  created_at timestamptz not null default now()
);
create index agent_events_job on public.agent_events (job_id, id);

create table public.worker_status (
  id boolean primary key default true check (id),
  last_seen_at timestamptz not null default now(),
  version text not null default 'unknown',
  claude_ready boolean not null default false,
  detail text,
  quota jsonb
);

-- ------------------------------------------------------------- opportunities
create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  name_key text not null unique,
  website text check (website is null or website ~ '^https?://'),
  basics jsonb not null default '{}',
  dossier jsonb,
  dossier_at timestamptz,
  created_at timestamptz not null default now()
);

create table public.company_boards (
  ats text not null check (ats in ('greenhouse', 'lever', 'ashby')),
  slug text not null check (slug ~ '^[A-Za-z0-9._-]{1,80}$'),
  active boolean not null default true,
  last_checked_at timestamptz,
  last_error text,
  added_by text not null default 'seed',
  primary key (ats, slug)
);

create table public.opportunities (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id),
  job_id uuid references public.agent_jobs (id) on delete set null,
  title text not null,
  role_family text not null check (role_family in ('applied_ai', 'ai_engineer', 'forward_deployed', 'backend', 'other')),
  description text,
  location text,
  work_mode text not null default 'unknown' check (work_mode in ('onsite', 'hybrid', 'remote', 'unknown')),
  employment_type text not null default 'unknown' check (employment_type in ('internship', 'full_time', 'contract', 'unknown')),
  comp_min numeric,
  comp_max numeric,
  comp_currency text,
  comp_period text check (comp_period in ('month', 'year')),
  posted_on date,
  deadline_on date,
  experience_min_years numeric,
  experience_text text,
  eligibility text,
  skills text[] not null default '{}',
  ppo public.ppo_status not null default 'unknown',
  apply_url text not null check (apply_url ~ '^https://'),
  canonical_url text not null unique,
  external_id text unique,
  dedupe_key text not null,
  -- field name -> { status, quote, source_url }
  evidence jsonb not null default '{}',
  vacancy public.vacancy_status not null default 'unverified',
  verified_at timestamptz,
  verification_note text,
  source_kind text not null default 'web',
  discovered_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now()
);
create index opportunities_latest on public.opportunities (discovered_at desc);
create index opportunities_dedupe on public.opportunities (dedupe_key);
create index opportunities_company on public.opportunities (company_id);

create table public.opportunity_sources (
  opportunity_id uuid not null references public.opportunities (id) on delete cascade,
  url text not null check (url ~ '^https://'),
  kind text not null,
  seen_at timestamptz not null default now(),
  primary key (opportunity_id, url)
);

create table public.matches (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null references public.opportunities (id) on delete cascade,
  profile_version integer not null,
  score integer not null check (score between 0 and 100),
  breakdown jsonb not null,
  detail jsonb not null,
  model text not null,
  created_at timestamptz not null default now(),
  unique (opportunity_id, profile_version)
);

-- -------------------------------------------------------------- applications
create table public.applications (
  id uuid primary key default gen_random_uuid(),
  opportunity_id uuid not null unique references public.opportunities (id) on delete restrict,
  stage public.application_stage not null default 'discovered',
  board_rank double precision not null default extract(epoch from now()),
  notes text not null default '',
  next_action text,
  next_action_due date,
  applied_at timestamptz,
  updated_at timestamptz not null default now()
);
create index applications_board on public.applications (stage, board_rank desc);

-- Append-only: no role is ever granted update or delete here.
create table public.application_events (
  id bigint generated always as identity primary key,
  application_id uuid not null references public.applications (id) on delete restrict,
  kind text not null check (kind in ('created', 'stage', 'note', 'next_action')),
  from_stage public.application_stage,
  to_stage public.application_stage,
  detail text check (length(detail) <= 4000),
  actor text not null default 'system',
  created_at timestamptz not null default now()
);
create index application_events_app on public.application_events (application_id, id desc);

create function private.log_application_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text := case when private.has_role('worker') then 'worker' when private.has_role('owner') then 'owner' else 'system' end;
begin
  if tg_op = 'INSERT' then
    insert into public.application_events (application_id, kind, to_stage, actor)
    values (new.id, 'created', new.stage, who);
    return new;
  end if;
  if new.stage is distinct from old.stage then
    insert into public.application_events (application_id, kind, from_stage, to_stage, actor)
    values (new.id, 'stage', old.stage, new.stage, who);
  end if;
  if new.next_action is distinct from old.next_action or new.next_action_due is distinct from old.next_action_due then
    insert into public.application_events (application_id, kind, detail, actor)
    values (new.id, 'next_action', concat_ws(' · due ', new.next_action, new.next_action_due::text), who);
  end if;
  return new;
end $$;

create function private.touch_application() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.stage = 'applied' and new.applied_at is null then new.applied_at := now(); end if;
  return new;
end $$;
create trigger applications_touch before update on public.applications
  for each row execute function private.touch_application();
create trigger applications_log after insert or update on public.applications
  for each row execute function private.log_application_change();

-- -------------------------------------------------------- worker entry points
-- The worker has no table writes. These functions are its whole write surface.

create function private.assert_worker_job(p_job uuid) returns public.agent_jobs
language plpgsql stable security definer set search_path = '' as $$
declare j public.agent_jobs;
begin
  if not private.has_role('worker') then
    raise exception 'forbidden' using errcode = '42501';
  end if;
  select * into j from public.agent_jobs where id = p_job and status = 'running';
  if not found then
    raise exception 'job_not_running' using errcode = 'P0001';
  end if;
  return j;
end $$;

create function public.worker_heartbeat(p_version text, p_ready boolean, p_detail text, p_quota jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('worker') then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.worker_status as w (id, last_seen_at, version, claude_ready, detail, quota)
  values (true, now(), left(p_version, 40), p_ready, left(p_detail, 300), p_quota)
  on conflict (id) do update set last_seen_at = now(), version = excluded.version,
    claude_ready = excluded.claude_ready, detail = excluded.detail, quota = coalesce(excluded.quota, w.quota);
  update public.agent_jobs set lease_expires_at = now() + interval '3 minutes' where status = 'running' and lease_expires_at > now();
end $$;

create function public.claim_job() returns setof public.agent_jobs
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('worker') then raise exception 'forbidden' using errcode = '42501'; end if;
  -- A lost lease fails instead of retrying, so a crash can never burn quota in a loop.
  update public.agent_jobs set status = 'failed', finished_at = now(), error = 'The Mac worker stopped before finishing.'
    where status = 'running' and lease_expires_at < now();
  update public.agent_jobs set status = 'cancelled', finished_at = now(), error = 'Expired: the Mac was offline for 24 hours.'
    where status = 'queued' and requested_at < now() - interval '24 hours';
  return query
    update public.agent_jobs set status = 'running', claimed_at = now(), lease_expires_at = now() + interval '3 minutes'
    where id = (
      select id from public.agent_jobs where status = 'queued'
      order by requested_at limit 1 for update skip locked
    ) returning *;
end $$;

create function public.finish_job(p_job uuid, p_ok boolean, p_error text, p_summary jsonb) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_worker_job(p_job);
  update public.agent_jobs set status = case when p_ok then 'succeeded'::public.job_status else 'failed' end,
    finished_at = now(), error = left(p_error, 1000), summary = coalesce(p_summary, '{}')
  where id = p_job;
end $$;

create function public.log_agent_event(p_job uuid, p_kind text, p_message text, p_url text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_worker_job(p_job);
  insert into public.agent_events (job_id, kind, message, url)
  values (p_job, p_kind, left(p_message, 500), case when p_url ~ '^https://' then left(p_url, 2000) end);
end $$;

create function public.record_opportunity(p_job uuid, p jsonb) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  j public.agent_jobs;
  v_company uuid;
  v_id uuid;
begin
  j := private.assert_worker_job(p_job);
  if j.kind not in ('discover', 'import') then raise exception 'wrong_job_kind' using errcode = 'P0001'; end if;
  if (select count(*) from public.opportunities o where o.job_id = p_job) >= 25 then
    raise exception 'job_opportunity_limit' using errcode = 'P0001';
  end if;
  perform pg_advisory_xact_lock(hashtext('record_opportunity'));

  select o.id into v_id from public.opportunities o
  where o.canonical_url = p ->> 'canonical_url'
     or o.external_id = p ->> 'external_id'
     or (o.dedupe_key = p ->> 'dedupe_key' and (o.external_id is null or p ->> 'external_id' is null))
  limit 1;

  if v_id is not null then
    update public.opportunities set last_seen_at = now() where id = v_id;
    insert into public.opportunity_sources (opportunity_id, url, kind)
      values (v_id, p ->> 'source_url', p ->> 'source_kind') on conflict do nothing;
    return jsonb_build_object('id', v_id, 'outcome', 'duplicate');
  end if;

  insert into public.companies as c (name, name_key, website, basics)
    values (p ->> 'company', p ->> 'company_key', p ->> 'company_website', coalesce(p -> 'company_basics', '{}'))
    on conflict (name_key) do update set website = coalesce(c.website, excluded.website), basics = excluded.basics || c.basics
    returning id into v_company;

  insert into public.opportunities (
    company_id, job_id, title, role_family, description, location, work_mode, employment_type,
    comp_min, comp_max, comp_currency, comp_period, posted_on, deadline_on, experience_min_years,
    experience_text, eligibility, skills, ppo, apply_url, canonical_url, external_id, dedupe_key,
    evidence, vacancy, verified_at, verification_note, source_kind
  ) values (
    v_company, p_job, p ->> 'title', p ->> 'role_family', p ->> 'description', p ->> 'location',
    p ->> 'work_mode', p ->> 'employment_type', (p ->> 'comp_min')::numeric, (p ->> 'comp_max')::numeric,
    p ->> 'comp_currency', p ->> 'comp_period', (p ->> 'posted_on')::date, (p ->> 'deadline_on')::date,
    (p ->> 'experience_min_years')::numeric, p ->> 'experience_text', p ->> 'eligibility',
    coalesce(array(select jsonb_array_elements_text(p -> 'skills')), '{}'), (p ->> 'ppo')::public.ppo_status,
    p ->> 'apply_url', p ->> 'canonical_url', p ->> 'external_id', p ->> 'dedupe_key',
    coalesce(p -> 'evidence', '{}'), (p ->> 'vacancy')::public.vacancy_status,
    case when p ->> 'vacancy' <> 'unverified' then now() end, p ->> 'verification_note', p ->> 'source_kind'
  ) returning id into v_id;

  insert into public.opportunity_sources (opportunity_id, url, kind) values (v_id, p ->> 'source_url', p ->> 'source_kind');
  insert into public.applications (opportunity_id) values (v_id);
  return jsonb_build_object('id', v_id, 'outcome', 'new');
end $$;

create function public.record_match(p_job uuid, p_opportunity uuid, p_profile_version integer, p_score integer,
  p_breakdown jsonb, p_detail jsonb, p_model text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_worker_job(p_job);
  insert into public.matches (opportunity_id, profile_version, score, breakdown, detail, model)
  values (p_opportunity, p_profile_version, p_score, p_breakdown, p_detail, p_model)
  on conflict (opportunity_id, profile_version) do update set score = excluded.score,
    breakdown = excluded.breakdown, detail = excluded.detail, model = excluded.model, created_at = now();
end $$;

create function public.record_verification(p_job uuid, p_opportunity uuid, p_vacancy public.vacancy_status, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_worker_job(p_job);
  update public.opportunities set vacancy = p_vacancy, verification_note = left(p_note, 300),
    verified_at = case when p_vacancy = 'unverified' then verified_at else now() end
  where id = p_opportunity;
end $$;

create function public.record_board(p_ats text, p_slug text, p_error text, p_added_by text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('worker') then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.company_boards (ats, slug, last_checked_at, last_error, added_by)
  values (p_ats, p_slug, now(), left(p_error, 200), left(p_added_by, 20))
  on conflict (ats, slug) do update set last_checked_at = now(), last_error = excluded.last_error;
end $$;

-- --------------------------------------------------------------- owner action
create function public.cancel_job(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  update public.agent_jobs set status = 'cancelled', finished_at = now(), error = 'Cancelled by you.'
  where id = p_job and status in ('queued', 'running');
end $$;

-- ------------------------------------------------------------- row security
do $$
declare t text;
begin
  foreach t in array array['profile', 'agent_jobs', 'agent_events', 'worker_status', 'companies',
    'company_boards', 'opportunities', 'opportunity_sources', 'matches', 'applications', 'application_events'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy owner_read on public.%I for select to authenticated using ((select private.has_role(''owner'')))', t);
  end loop;
  -- What the worker needs to read to do its job, and nothing else.
  foreach t in array array['profile', 'agent_jobs', 'companies', 'company_boards', 'opportunities', 'matches'] loop
    execute format('create policy worker_read on public.%I for select to authenticated using ((select private.has_role(''worker'')))', t);
  end loop;
end $$;

grant insert, update on public.profile to authenticated;
create policy owner_insert on public.profile for insert to authenticated with check ((select private.has_role('owner')));
create policy owner_update on public.profile for update to authenticated
  using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));

grant insert (id, kind, payload, signature) on public.agent_jobs to authenticated;
create policy owner_insert on public.agent_jobs for insert to authenticated with check ((select private.has_role('owner')));

grant update (stage, board_rank, notes, next_action, next_action_due) on public.applications to authenticated;
create policy owner_update on public.applications for update to authenticated
  using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));

grant insert (application_id, kind, detail, actor) on public.application_events to authenticated;
create policy owner_note on public.application_events for insert to authenticated
  with check ((select private.has_role('owner')) and kind = 'note' and actor = 'owner');

grant insert, update on public.company_boards to authenticated;
create policy owner_insert on public.company_boards for insert to authenticated with check ((select private.has_role('owner')));
create policy owner_update on public.company_boards for update to authenticated
  using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));

grant all on all tables in schema public to service_role;
grant all on private.principals to service_role;

-- Function access: signed-in users only; each function checks the role itself.
revoke all on function
  public.worker_heartbeat(text, boolean, text, jsonb), public.claim_job(), public.finish_job(uuid, boolean, text, jsonb),
  public.log_agent_event(uuid, text, text, text), public.record_opportunity(uuid, jsonb),
  public.record_match(uuid, uuid, integer, integer, jsonb, jsonb, text),
  public.record_verification(uuid, uuid, public.vacancy_status, text),
  public.record_board(text, text, text, text), public.cancel_job(uuid)
from public, anon;
grant execute on function
  public.worker_heartbeat(text, boolean, text, jsonb), public.claim_job(), public.finish_job(uuid, boolean, text, jsonb),
  public.log_agent_event(uuid, text, text, text), public.record_opportunity(uuid, jsonb),
  public.record_match(uuid, uuid, integer, integer, jsonb, jsonb, text),
  public.record_verification(uuid, uuid, public.vacancy_status, text),
  public.record_board(text, text, text, text), public.cancel_job(uuid)
to authenticated;

-- ------------------------------------------------------------------ realtime
alter publication supabase_realtime add table
  public.agent_events, public.agent_jobs, public.opportunities, public.matches, public.applications, public.worker_status;
