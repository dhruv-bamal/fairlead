-- Company research, application plans, people to contact, and messages.
-- Nothing here can send anything. A message is sent by you, and you record that it was.

create table public.contacts (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies (id) on delete restrict,
  name text not null check (length(trim(name)) between 2 and 120),
  name_key text generated always as (lower(trim(name))) stored,
  title text not null default '' check (length(title) <= 160),
  kind text not null check (kind in ('founder', 'hiring_manager', 'recruiter', 'employee')),
  profile_url text check (profile_url ~ '^https://' and length(profile_url) <= 1000),
  email text check (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' and length(email) <= 200),
  source_url text check (source_url ~ '^https://' and length(source_url) <= 1000),
  -- verified: on a page the worker opened. estimated: only in search results. Empty: added by you.
  status text check (status in ('verified', 'estimated')),
  author text not null default 'owner' check (author in ('claude', 'owner')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (company_id, name_key)
);

-- Once you correct a person's details, new research no longer overwrites them.
create function private.own_contact() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (select private.has_role('owner')) and (new.title, new.kind) is distinct from (old.title, old.kind)
    or (select private.has_role('owner')) and (new.profile_url is distinct from old.profile_url or new.email is distinct from old.email) then
    new.author := 'owner';
  end if;
  return new;
end $$;
create trigger contacts_own before update on public.contacts for each row execute function private.own_contact();

create table public.strategies (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete restrict,
  detail jsonb not null check (jsonb_typeof(detail) = 'object' and length(detail::text) < 20000),
  profile_version integer not null,
  job_id uuid unique references public.agent_jobs (id) on delete set null,
  created_at timestamptz not null default now()
);
create index strategies_latest on public.strategies (application_id, created_at desc);

create table public.application_tasks (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete restrict,
  text text not null check (length(trim(text)) between 1 and 300),
  kind text not null default 'other' check (kind in ('check', 'prepare', 'resume', 'apply', 'message', 'other')),
  due_on date,
  done_at timestamptz,
  dismissed_at timestamptz,
  author text not null default 'owner' check (author in ('claude', 'owner')),
  -- clock_timestamp, so rows saved together keep their order.
  created_at timestamptz not null default clock_timestamp()
);
create index application_tasks_open on public.application_tasks (due_on) where done_at is null and dismissed_at is null;
create index application_tasks_app on public.application_tasks (application_id);

create table public.outreach (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete restrict,
  contact_id uuid references public.contacts (id),
  -- A follow-up points at the message it follows.
  parent_id uuid references public.outreach (id),
  channel text not null check (channel in ('email', 'linkedin', 'other')),
  purpose text not null check (purpose in ('cold_email', 'linkedin_note', 'linkedin_message', 'referral_request', 'follow_up')),
  subject text not null default '' check (length(subject) <= 200),
  body text not null check (length(trim(body)) between 1 and 5000),
  -- Lines a program could not back up: [{ line, reason }]
  flags jsonb not null default '[]' check (jsonb_typeof(flags) = 'array'),
  status text not null default 'draft' check (status in ('draft', 'approved', 'sent', 'replied', 'no_reply', 'dismissed')),
  wait_days integer check (wait_days between 1 and 60),
  due_on date,
  approved_at timestamptz,
  sent_at timestamptz,
  replied_at timestamptz,
  edited boolean not null default false,
  author text not null default 'owner' check (author in ('claude', 'owner')),
  -- clock_timestamp, so rows saved together keep their order.
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default now(),
  check ((purpose = 'follow_up') = (parent_id is not null))
);
create index outreach_app on public.outreach (application_id);
create index outreach_status on public.outreach (status, due_on);

alter table public.application_events drop constraint application_events_kind_check;
alter table public.application_events add constraint application_events_kind_check
  check (kind in ('created', 'stage', 'note', 'next_action', 'resume', 'outreach', 'task'));

-- The order draft, approved, sent, replied is kept here, so no screen or script can skip your approval.
create function private.guard_outreach() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.application_id <> old.application_id or new.parent_id is distinct from old.parent_id or new.author <> old.author then
    raise exception 'fixed_field' using errcode = 'P0001';
  end if;
  if (new.subject, new.body, new.channel) is distinct from (old.subject, old.body, old.channel) or new.contact_id is distinct from old.contact_id then
    if old.status not in ('draft', 'approved') then raise exception 'already_sent' using errcode = 'P0001'; end if;
    -- Changed words need a new approval.
    new.status := 'draft';
    new.edited := true;
    new.flags := coalesce((select jsonb_agg(f) from jsonb_array_elements(old.flags) f
      where strpos(new.subject || E'\n' || new.body, f ->> 'line') > 0), '[]');
  elsif new.status <> old.status then
    if not (case new.status
      when 'draft' then old.status in ('approved', 'dismissed')
      when 'approved' then old.status in ('draft', 'sent')
      when 'sent' then old.status in ('approved', 'replied', 'no_reply')
      when 'replied' then old.status in ('sent', 'no_reply')
      when 'no_reply' then old.status = 'sent'
      when 'dismissed' then old.status in ('draft', 'approved')
      else false end) then
      raise exception 'wrong_order' using errcode = 'P0001';
    end if;
    if new.status = 'approved' and new.body ~* '\[[a-z][a-z ]{0,40}\]' then raise exception 'blank_left' using errcode = 'P0001'; end if;
    if new.status = 'sent' and new.parent_id is not null
      and not exists (select 1 from public.outreach q where q.id = new.parent_id and q.status in ('sent', 'no_reply')) then
      raise exception 'first_message_not_sent' using errcode = 'P0001';
    end if;
  end if;
  if new.status = 'draft' then new.approved_at := null;
  elsif new.status = 'approved' and old.status = 'draft' then new.approved_at := now(); end if;
  if new.status in ('draft', 'approved') then new.sent_at := null; new.replied_at := null;
  elsif new.status = 'sent' and old.status = 'approved' then new.sent_at := now(); end if;
  new.replied_at := case when new.status = 'replied' then coalesce(old.replied_at, now()) end;
  return new;
end $$;
create trigger outreach_guard before update on public.outreach for each row execute function private.guard_outreach();

create function private.follow_outreach() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text := (select c.name from public.contacts c where c.id = new.contact_id);
  today date := (now() at time zone 'Asia/Kolkata')::date;
  what text := case when new.purpose = 'follow_up' then 'Follow-up' else 'Message' end || coalesce(' to ' || who, '');
begin
  if new.status = old.status then return new; end if;
  insert into public.application_events (application_id, kind, detail, actor)
  select new.application_id, 'outreach', case
      when new.status = 'sent' and old.status = 'approved' then what || ' sent'
      when new.status = 'approved' and old.status = 'sent' then what || ' marked as not sent'
      when new.status = 'approved' then what || ' approved'
      when new.status = 'replied' then 'Reply received' || coalesce(' from ' || who, '')
      when new.status = 'no_reply' then 'No reply' || coalesce(' from ' || who, '') end,
    case when private.has_role('owner') then 'owner' else 'system' end
  where new.status in ('approved', 'replied', 'no_reply') or (new.status = 'sent' and old.status = 'approved');

  if new.status = 'sent' and old.status = 'approved' then
    update public.outreach set due_on = today + coalesce(wait_days, 5) where parent_id = new.id and status in ('draft', 'approved');
    update public.applications set stage = case when new.purpose = 'follow_up' then 'follow_up'::public.application_stage else 'outreach' end
      where id = new.application_id and (stage = 'applied' or (new.purpose = 'follow_up' and stage = 'outreach'));
  elsif new.status = 'approved' and old.status = 'sent' then
    update public.outreach set due_on = null where parent_id = new.id and status in ('draft', 'approved');
  elsif new.status = 'replied' then
    update public.outreach set status = 'dismissed' where parent_id = new.id and status in ('draft', 'approved');
    update public.applications set stage = 'response_received'
      where id = new.application_id and stage in ('discovered', 'shortlisted', 'preparing', 'applied', 'outreach', 'follow_up');
  end if;
  return new;
end $$;
create trigger outreach_follow after update on public.outreach for each row execute function private.follow_outreach();

create function private.log_task() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.application_events (application_id, kind, detail, actor)
  values (new.application_id, 'task', case when new.done_at is null then 'Reopened: ' else 'Done: ' end || new.text, case when private.has_role('owner') then 'owner' else 'system' end);
  return new;
end $$;
create trigger application_tasks_log after update on public.application_tasks
  for each row when ((new.done_at is null) <> (old.done_at is null)) execute function private.log_task();

-- ------------------------------------------------------------------- access
do $$
declare t text;
begin
  foreach t in array array['contacts', 'strategies', 'application_tasks', 'outreach'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy owner_read on public.%I for select to authenticated using ((select private.has_role(''owner'')))', t);
  end loop;
  foreach t in array array['contacts', 'application_tasks', 'outreach'] loop
    execute format('create policy owner_insert on public.%I for insert to authenticated with check ((select private.has_role(''owner'')) and author = ''owner'')', t);
    execute format('create policy owner_update on public.%I for update to authenticated using ((select private.has_role(''owner''))) with check ((select private.has_role(''owner'')))', t);
  end loop;
end $$;
grant insert (company_id, name, title, kind, profile_url, email), update (title, kind, profile_url, email, archived_at) on public.contacts to authenticated;
grant insert (application_id, text, due_on), update (text, due_on, done_at, dismissed_at) on public.application_tasks to authenticated;
grant insert (application_id, contact_id, parent_id, channel, purpose, subject, body, wait_days),
  update (contact_id, channel, subject, body, status, due_on) on public.outreach to authenticated;

-- ---------------------------------------------------------------- the worker
create function private.assert_plan_job(p_job uuid, p_opportunity uuid) returns public.applications
language plpgsql stable security definer set search_path = '' as $$
declare j public.agent_jobs; a public.applications;
begin
  j := private.assert_worker_job(p_job);
  if j.kind not in ('dossier', 'strategy') then raise exception 'wrong_job_kind' using errcode = 'P0001'; end if;
  select * into a from public.applications where opportunity_id = p_opportunity;
  if a.id is null then raise exception 'unknown_job' using errcode = 'P0001'; end if;
  -- Detailed research is only for jobs you chose.
  if a.stage = 'discovered' then raise exception 'not_shortlisted' using errcode = 'P0001'; end if;
  return a;
end $$;

-- The people known at this company. The worker cannot read messages, tasks or notes.
create function public.plan_contacts(p_job uuid, p_opportunity uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_plan_job(p_job, p_opportunity);
  return coalesce((select jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name, 'title', c.title, 'kind', c.kind,
      'has_email', c.email is not null, 'has_profile', c.profile_url is not null) order by c.created_at)
    from public.contacts c join public.opportunities o on o.company_id = c.company_id
    where o.id = p_opportunity and c.archived_at is null), '[]');
end $$;

create function public.record_dossier(p_job uuid, p_opportunity uuid, p_dossier jsonb, p_people jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare v_company uuid;
begin
  perform private.assert_plan_job(p_job, p_opportunity);
  if jsonb_typeof(p_dossier) <> 'object' or length(p_dossier::text) > 40000 or jsonb_array_length(p_people) > 10 then
    raise exception 'too_large' using errcode = 'P0001';
  end if;
  update public.companies c set dossier = p_dossier, dossier_at = now()
    from public.opportunities o where o.id = p_opportunity and c.id = o.company_id returning c.id into v_company;
  insert into public.contacts as k (company_id, name, title, kind, profile_url, email, source_url, status, author)
  select v_company, left(p ->> 'name', 120), left(coalesce(p ->> 'title', ''), 160), p ->> 'kind', p ->> 'profile_url', p ->> 'email', p ->> 'source_url', p ->> 'status', 'claude'
  from jsonb_array_elements(p_people) p
  on conflict (company_id, name_key) do update set title = excluded.title, kind = excluded.kind, status = excluded.status, source_url = excluded.source_url,
    profile_url = coalesce(excluded.profile_url, k.profile_url), email = coalesce(excluded.email, k.email)
  where k.author = 'claude';
end $$;

create function public.record_strategy(p_job uuid, p_opportunity uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.applications; v_id uuid; v_message uuid; m jsonb;
begin
  a := private.assert_plan_job(p_job, p_opportunity);
  if jsonb_array_length(p -> 'messages') > 6 or jsonb_array_length(p -> 'tasks') > 10 then raise exception 'too_large' using errcode = 'P0001'; end if;
  insert into public.strategies (application_id, detail, profile_version, job_id)
    values (a.id, p -> 'detail', (p ->> 'profile_version')::integer, p_job) returning id into v_id;
  -- A new plan replaces what you have not touched. Finished steps, edited drafts and sent messages stay.
  update public.application_tasks set dismissed_at = now() where application_id = a.id and author = 'claude' and done_at is null and dismissed_at is null;
  update public.outreach o set status = 'dismissed' where o.application_id = a.id and o.author = 'claude' and o.status = 'draft' and not o.edited
    and (o.parent_id is null or exists (select 1 from public.outreach q where q.id = o.parent_id and q.author = 'claude' and q.status in ('draft', 'dismissed') and not q.edited));
  insert into public.application_tasks (application_id, text, kind, due_on, author)
    select a.id, left(t ->> 'text', 300), t ->> 'kind', (t ->> 'due_on')::date, 'claude' from jsonb_array_elements(p -> 'tasks') t;
  for m in select * from jsonb_array_elements(p -> 'messages') loop
    insert into public.outreach (application_id, contact_id, channel, purpose, subject, body, flags, author)
    values (a.id, (select c.id from public.contacts c join public.opportunities o on o.company_id = c.company_id where o.id = p_opportunity and c.id = (m ->> 'contact_id')::uuid),
      m ->> 'channel', m ->> 'purpose', left(m ->> 'subject', 200), m ->> 'body', coalesce(m -> 'flags', '[]'), 'claude') returning id into v_message;
    if jsonb_typeof(m -> 'follow_up') = 'object' then
      insert into public.outreach (application_id, contact_id, parent_id, channel, purpose, subject, body, flags, wait_days, author)
      select o.application_id, o.contact_id, o.id, o.channel, 'follow_up', left(m #>> '{follow_up,subject}', 200), m #>> '{follow_up,body}',
        coalesce(m #> '{follow_up,flags}', '[]'), (m #>> '{follow_up,wait_days}')::integer, 'claude' from public.outreach o where o.id = v_message;
    end if;
  end loop;
  return v_id;
end $$;
revoke all on function public.plan_contacts(uuid, uuid), public.record_dossier(uuid, uuid, jsonb, jsonb), public.record_strategy(uuid, uuid, jsonb) from public, anon;
grant execute on function public.plan_contacts(uuid, uuid), public.record_dossier(uuid, uuid, jsonb, jsonb), public.record_strategy(uuid, uuid, jsonb) to authenticated;

-- Each plan uses web research, so a day has a limit.
create or replace function private.limit_discovery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_today integer;
begin
  if new.kind not in ('discover', 'dossier', 'strategy') then return new; end if;
  select count(*) into v_today from public.agent_jobs j
    where j.status <> 'cancelled' and (j.kind = new.kind or (new.kind <> 'discover' and j.kind in ('dossier', 'strategy')))
      and (j.requested_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date;
  if new.kind = 'discover' and v_today >= 3 then
    raise exception 'daily_search_limit' using errcode = 'P0001', hint = 'Three searches already ran today.';
  elsif new.kind <> 'discover' and v_today >= 12 then
    raise exception 'daily_plan_limit' using errcode = 'P0001', hint = 'Twelve plans already ran today.';
  end if;
  return new;
end $$;

alter publication supabase_realtime add table public.contacts, public.strategies, public.application_tasks, public.outreach;
