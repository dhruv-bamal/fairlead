-- Gmail. The Mac reads the mailbox. Only a short record of job-related emails is saved here, never the full text.
-- No Google password or token is ever stored in this database.

create table public.mail_state (
  id boolean primary key default true check (id),
  connected boolean not null default false,
  address text check (length(address) <= 200),
  can_draft boolean not null default false,
  can_remind boolean not null default false,
  -- Emails up to this moment have been read.
  synced_to timestamptz,
  last_sync_at timestamptz,
  error text check (length(error) <= 300),
  daily_check boolean not null default true,
  reminders boolean not null default true,
  last_reminder_at timestamptz
);
insert into public.mail_state default values;

create table public.emails (
  id uuid primary key default gen_random_uuid(),
  gmail_id text not null unique check (gmail_id ~ '^[0-9a-f]{8,32}$'),
  thread_id text check (thread_id ~ '^[0-9a-f]{8,32}$'),
  received_at timestamptz not null,
  -- Emails that turned out not to be about a job keep only their id, so they are not read twice.
  kind text not null check (kind in ('confirmation', 'reply', 'rejection', 'interview', 'assessment', 'offer', 'other')),
  from_name text not null default '' check (length(from_name) <= 200),
  from_email text not null default '' check (length(from_email) <= 320),
  subject text not null default '' check (length(subject) <= 300),
  summary text not null default '' check (length(summary) <= 400),
  quote text check (length(quote) <= 300),
  application_id uuid references public.applications (id) on delete restrict,
  proposed_stage public.application_stage,
  event_on date,
  event_words text check (length(event_words) <= 200),
  -- Why this needs your eyes. Empty when it was clear.
  reasons jsonb not null default '[]' check (jsonb_typeof(reasons) = 'array'),
  status text not null check (status in ('review', 'done', 'dismissed', 'ignored')),
  decided_by text check (decided_by in ('worker', 'owner')),
  from_stage public.application_stage,
  to_stage public.application_stage,
  task_id uuid references public.application_tasks (id),
  created_at timestamptz not null default now(),
  check (status <> 'ignored' or (subject = '' and summary = '' and from_email = '' and from_name = ''))
);
create index emails_open on public.emails (status, received_at desc);
create index emails_app on public.emails (application_id);

alter table public.application_events drop constraint application_events_kind_check;
alter table public.application_events add constraint application_events_kind_check
  check (kind in ('created', 'stage', 'note', 'next_action', 'resume', 'outreach', 'task', 'email'));
alter table public.application_tasks drop constraint application_tasks_kind_check;
alter table public.application_tasks add constraint application_tasks_kind_check
  check (kind in ('check', 'prepare', 'resume', 'apply', 'message', 'interview', 'assessment', 'other'));
alter table public.outreach drop constraint outreach_purpose_check;
alter table public.outreach add constraint outreach_purpose_check
  check (purpose in ('cold_email', 'linkedin_note', 'linkedin_message', 'referral_request', 'follow_up', 'reply'));
alter table public.outreach add column email_id uuid references public.emails (id),
  add column gmail_draft_at timestamptz,
  add constraint outreach_reply_check check ((purpose = 'reply') = (email_id is not null));

-- A copy in Gmail is out of date as soon as the message changes or goes back to draft.
-- Anything still in [brackets] is a blank to fill in, however long it is.
create function private.forget_gmail_draft() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.email_id is distinct from old.email_id then raise exception 'fixed_field' using errcode = 'P0001'; end if;
  if new.status = 'draft' then new.gmail_draft_at := null; end if;
  if new.status = 'approved' and old.status = 'draft' and new.subject || E'\n' || new.body ~ '\[[^]\n]{1,200}\]' then raise exception 'blank_left' using errcode = 'P0001'; end if;
  return new;
end $$;
-- Runs after outreach_guard, which decides whether the message is a draft again.
create trigger outreach_guard_gmail before update on public.outreach for each row execute function private.forget_gmail_draft();

-- Answering an email is not a new outreach attempt, so it does not move the job on the board.
create or replace function private.follow_outreach() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text := (select c.name from public.contacts c where c.id = new.contact_id);
  today date := (now() at time zone 'Asia/Kolkata')::date;
  what text := case new.purpose when 'follow_up' then 'Follow-up' when 'reply' then 'Reply' else 'Message' end || coalesce(' to ' || who, '');
begin
  if new.status = old.status then return new; end if;
  insert into public.application_events (application_id, kind, detail, actor)
  select new.application_id, 'outreach', case
      when new.status = 'sent' and old.status = 'approved' then what || ' sent'
      when new.status = 'approved' and old.status = 'sent' then what || ' marked as not sent'
      when new.status = 'approved' then what || ' approved'
      when new.status = 'replied' then 'Reply received' || coalesce(' from ' || who, '')
      when new.status = 'no_reply' then 'No reply' || coalesce(' from ' || who, '') end,
    case when private.has_role('owner') then 'owner' when private.has_role('worker') then 'worker' else 'system' end
  where new.status in ('approved', 'replied', 'no_reply') or (new.status = 'sent' and old.status = 'approved');

  if new.status = 'sent' and old.status = 'approved' then
    update public.outreach set due_on = today + coalesce(wait_days, 5) where parent_id = new.id and status in ('draft', 'approved');
    update public.applications set stage = case when new.purpose = 'follow_up' then 'follow_up'::public.application_stage else 'outreach' end
      where id = new.application_id and new.purpose <> 'reply' and (stage = 'applied' or (new.purpose = 'follow_up' and stage = 'outreach'));
  elsif new.status = 'approved' and old.status = 'sent' then
    update public.outreach set due_on = null where parent_id = new.id and status in ('draft', 'approved');
  elsif new.status = 'replied' then
    update public.outreach set status = 'dismissed' where parent_id = new.id and status in ('draft', 'approved');
    update public.applications set stage = 'response_received'
      where id = new.application_id and stage in ('discovered', 'shortlisted', 'preparing', 'applied', 'outreach', 'follow_up');
  end if;
  return new;
end $$;

-- --------------------------------------------------------------- what an email may change
-- Used for clear emails (by the worker) and for the ones you confirm.
create function private.apply_email(p_email public.emails, p_application uuid, p_stage public.application_stage, p_by text) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.applications; v_task uuid; v_label text := case p_email.kind
  when 'confirmation' then 'Application confirmed' when 'rejection' then 'Rejection' when 'interview' then 'Interview invitation'
  when 'assessment' then 'Assessment invitation' when 'offer' then 'Offer' else 'Reply' end;
begin
  select * into a from public.applications where id = p_application for update;
  if a.id is null then raise exception 'unknown_job' using errcode = 'P0001'; end if;
  insert into public.application_events (application_id, kind, detail, actor)
    values (a.id, 'email', left(v_label || ' from ' || coalesce(nullif(p_email.from_name, ''), p_email.from_email) || ': ' || p_email.summary, 600), p_by);
  if p_email.kind in ('reply', 'interview', 'assessment', 'offer') then
    update public.outreach o set status = 'replied' from public.contacts c
      where o.application_id = a.id and o.status in ('sent', 'no_reply') and c.id = o.contact_id and lower(c.email) = lower(p_email.from_email) and p_email.from_email <> '';
  end if;
  if p_stage is not null then update public.applications set stage = p_stage where id = a.id and stage <> p_stage; end if;
  if p_email.event_on is not null and p_email.kind in ('interview', 'assessment') then
    insert into public.application_tasks (application_id, text, kind, due_on, author)
      values (a.id, left(case p_email.kind when 'interview' then 'Interview' else 'Assessment' end || coalesce(' (the email says “' || p_email.event_words || '”)', ''), 300), p_email.kind, p_email.event_on, 'claude')
      returning id into v_task;
  end if;
  update public.emails set status = 'done', decided_by = p_by, application_id = a.id, task_id = v_task,
    from_stage = case when p.stage <> a.stage then a.stage end, to_stage = case when p.stage <> a.stage then p.stage end
    from public.applications p where p.id = a.id and emails.id = p_email.id;
end $$;

create function public.decide_email(p_email uuid, p_action text, p_application uuid, p_stage public.application_stage) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.emails;
begin
  if not private.has_role('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into e from public.emails where id = p_email and status <> 'ignored' for update;
  if e.id is null then raise exception 'unknown_email' using errcode = 'P0001'; end if;
  if p_action = 'confirm' and e.status in ('review', 'dismissed') then
    perform private.apply_email(e, p_application, p_stage, 'owner');
  elsif p_action = 'dismiss' and e.status = 'review' then
    update public.emails set status = 'dismissed', decided_by = 'owner' where id = e.id;
  elsif p_action = 'undo' and e.status in ('done', 'dismissed') then
    -- Goes back only when nothing has moved the job since.
    update public.applications set stage = e.from_stage where id = e.application_id and e.from_stage is not null and stage = e.to_stage;
    update public.application_tasks set dismissed_at = now() where id = e.task_id and done_at is null;
    update public.emails set status = 'review', decided_by = null, from_stage = null, to_stage = null, task_id = null where id = e.id;
  else
    raise exception 'wrong_order' using errcode = 'P0001';
  end if;
end $$;

-- ------------------------------------------------------------------------- the worker
create function private.assert_kind(p_job uuid, variadic p_kinds text[]) returns void
language plpgsql stable security definer set search_path = '' as $$
declare j public.agent_jobs;
begin
  j := private.assert_worker_job(p_job);
  if j.kind::text <> all (p_kinds) then raise exception 'wrong_job_kind' using errcode = 'P0001'; end if;
end $$;

create function public.report_mail(p_connected boolean, p_address text, p_can_draft boolean, p_can_remind boolean, p_error text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('worker') then raise exception 'forbidden' using errcode = '42501'; end if;
  -- Another mailbox starts from the beginning.
  update public.mail_state set synced_to = case when lower(address) = lower(p_address) then synced_to end where p_address is not null;
  update public.mail_state set connected = p_connected, address = coalesce(left(p_address, 200), address), can_draft = p_connected and p_can_draft,
    can_remind = p_connected and p_can_remind, error = left(p_error, 300) where id;
end $$;

-- What the worker needs to sort emails: jobs by company, addresses of people you know, and ids already read.
create function public.mail_context(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_kind(p_job, 'mail', 'daily');
  return jsonb_build_object(
    'synced_to', (select synced_to from public.mail_state),
    'known', (select coalesce(jsonb_agg(gmail_id), '[]') from public.emails where received_at > now() - interval '45 days'),
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', o.title, 'company', c.name, 'website', c.website, 'stage', a.stage,
        'people', (select coalesce(jsonb_agg(lower(k.email)), '[]') from public.contacts k where k.company_id = c.id and k.email is not null and k.archived_at is null),
        'wrote_to', (select coalesce(jsonb_agg(lower(k.email)), '[]') from public.outreach x join public.contacts k on k.id = x.contact_id where x.application_id = a.id and x.status in ('sent', 'no_reply') and k.email is not null))), '[]')
      from public.applications a join public.opportunities o on o.id = a.opportunity_id join public.companies c on c.id = o.company_id),
    'approved', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'to', k.email, 'subject', x.subject, 'since', x.approved_at)), '[]')
      from public.outreach x join public.contacts k on k.id = x.contact_id where x.status = 'approved' and x.channel = 'email' and k.email is not null and x.subject <> ''));
end $$;

create function public.record_email(p_job uuid, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare e public.emails; a public.applications; v_to public.application_stage := (p ->> 'proposed_stage')::public.application_stage;
begin
  perform private.assert_kind(p_job, 'mail', 'daily');
  insert into public.emails (gmail_id, thread_id, received_at, kind, from_name, from_email, subject, summary, quote, application_id, proposed_stage, event_on, event_words, reasons, status)
  values (p ->> 'gmail_id', p ->> 'thread_id', (p ->> 'received_at')::timestamptz, p ->> 'kind', left(coalesce(p ->> 'from_name', ''), 200), left(coalesce(p ->> 'from_email', ''), 320),
    left(coalesce(p ->> 'subject', ''), 300), left(coalesce(p ->> 'summary', ''), 400), left(p ->> 'quote', 300), (p ->> 'application_id')::uuid, v_to,
    (p ->> 'event_on')::date, left(p ->> 'event_words', 200), coalesce(p -> 'reasons', '[]'), case when p ->> 'kind' = 'other' then 'ignored' else 'review' end)
  on conflict (gmail_id) do nothing returning * into e;
  if e.id is null then return 'known'; end if;
  if e.status = 'ignored' or not coalesce((p ->> 'clear')::boolean, false) then return e.status; end if;

  -- Even a clear email may only make these moves on its own. Interviews and offers always wait for you.
  select * into a from public.applications where id = e.application_id;
  if a.id is null or e.kind not in ('confirmation', 'rejection', 'assessment', 'reply') then return 'review'; end if;
  perform private.apply_email(e, a.id, case
    when e.kind = 'confirmation' and a.stage in ('discovered', 'shortlisted', 'preparing') then 'applied'::public.application_stage
    when e.kind = 'rejection' and a.stage not in ('offer_accepted', 'offer_declined', 'withdrawn', 'offer_received', 'negotiation') then 'rejected'
    when e.kind = 'assessment' and a.stage in ('discovered', 'shortlisted', 'preparing', 'applied', 'outreach', 'follow_up', 'response_received') then 'assessment'
    when e.kind = 'reply' and a.stage in ('discovered', 'shortlisted', 'preparing', 'applied', 'outreach', 'follow_up') then 'response_received' end, 'worker');
  return 'done';
end $$;

-- An approved message that was found in your Sent folder.
create function public.record_sent(p_job uuid, p_message uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_kind(p_job, 'mail', 'daily');
  update public.outreach set status = 'sent' where id = p_message and status = 'approved';
end $$;

create function public.finish_sync(p_job uuid, p_synced_to timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_kind(p_job, 'mail', 'daily');
  update public.mail_state set synced_to = greatest(synced_to, least(p_synced_to, now())), last_sync_at = now(), error = null where id;
end $$;

create function public.reply_context(p_job uuid, p_email uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  perform private.assert_kind(p_job, 'reply');
  select jsonb_build_object('gmail_id', e.gmail_id, 'from_name', e.from_name, 'from_email', e.from_email, 'subject', e.subject, 'kind', e.kind, 'title', o.title, 'opportunity_id', o.id, 'stage', a.stage)
    into r from public.emails e join public.applications a on a.id = e.application_id join public.opportunities o on o.id = a.opportunity_id where e.id = p_email and e.status = 'done';
  if r is null then raise exception 'unknown_email' using errcode = 'P0001'; end if;
  return r;
end $$;

create function public.record_reply(p_job uuid, p_email uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e public.emails; v_contact uuid; v_id uuid; v_company uuid;
begin
  perform private.assert_kind(p_job, 'reply');
  select * into e from public.emails where id = p_email and status = 'done' and application_id is not null;
  if e.id is null then raise exception 'unknown_email' using errcode = 'P0001'; end if;
  select o.company_id into v_company from public.applications a join public.opportunities o on o.id = a.opportunity_id where a.id = e.application_id;
  select id into v_contact from public.contacts where company_id = v_company and lower(email) = lower(e.from_email) limit 1;
  if v_contact is null then
    insert into public.contacts as k (company_id, name, title, kind, email, author)
      values (v_company, case when length(trim(e.from_name)) >= 2 then left(e.from_name, 120) else e.from_email end, '', 'recruiter', lower(e.from_email), 'claude')
      on conflict (company_id, name_key) do update set email = coalesce(k.email, excluded.email) returning id into v_contact;
  end if;
  update public.outreach set status = 'dismissed' where email_id = e.id and author = 'claude' and status = 'draft' and not edited;
  insert into public.outreach (application_id, contact_id, email_id, channel, purpose, subject, body, flags, author)
    values (e.application_id, v_contact, e.id, 'email', 'reply', left(p ->> 'subject', 200), p ->> 'body', coalesce(p -> 'flags', '[]'), 'claude') returning id into v_id;
  return v_id;
end $$;

-- Only an approved message leaves this database for Gmail, and only as a draft.
create function public.approved_message(p_job uuid, p_message uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  perform private.assert_kind(p_job, 'gmail_draft');
  select jsonb_build_object('to', c.email, 'subject', x.subject, 'body', x.body, 'answers', e.gmail_id) into r
    from public.outreach x join public.contacts c on c.id = x.contact_id left join public.emails e on e.id = x.email_id
    where x.id = p_message and x.status = 'approved' and x.channel = 'email' and c.email is not null;
  if r is null then raise exception 'not_approved' using errcode = 'P0001'; end if;
  return r;
end $$;
create function public.record_gmail_draft(p_job uuid, p_message uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_kind(p_job, 'gmail_draft');
  update public.outreach set gmail_draft_at = now() where id = p_message and status = 'approved';
end $$;

-- The Mac starts one check a day by itself. The request is signed like every other.
create function public.queue_daily(p_id uuid, p_payload text, p_signature text) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('worker') then raise exception 'forbidden' using errcode = '42501'; end if;
  perform pg_advisory_xact_lock(hashtext('queue_daily'));
  if not (select daily_check from public.mail_state) or exists (select 1 from public.agent_jobs where kind = 'daily'
    and (requested_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date) then return false; end if;
  insert into public.agent_jobs (id, kind, payload, signature) values (p_id, 'daily', p_payload, p_signature);
  return true;
end $$;

-- Jobs to re-check, and what is due. The reminder email is built from this.
create function public.daily_items(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare today date := (now() at time zone 'Asia/Kolkata')::date;
begin
  perform private.assert_kind(p_job, 'daily');
  return (with live as (
    select a.id, a.stage, a.next_action, a.next_action_due, o.id as opportunity, o.title, c.name as company, o.deadline_on, o.vacancy, o.verified_at
    from public.applications a join public.opportunities o on o.id = a.opportunity_id join public.companies c on c.id = o.company_id
    where a.stage not in ('rejected', 'withdrawn', 'offer_accepted', 'offer_declined'))
  select jsonb_build_object(
    'reminders', (select reminders from public.mail_state),
    'recheck', (select coalesce(jsonb_agg(opportunity), '[]') from (select opportunity from live where stage in ('shortlisted', 'preparing') and vacancy <> 'closed'
      and (verified_at is null or verified_at < now() - interval '12 hours') order by verified_at nulls first limit 25) r),
    'closed', (select coalesce(jsonb_agg(jsonb_build_object('title', title, 'company', company)), '[]') from live
      where stage in ('shortlisted', 'preparing') and vacancy = 'closed' and verified_at > now() - interval '24 hours'),
    'deadlines', (select coalesce(jsonb_agg(jsonb_build_object('title', title, 'company', company, 'on', deadline_on) order by deadline_on), '[]') from live
      where stage in ('discovered', 'shortlisted', 'preparing') and vacancy <> 'closed' and deadline_on between today and today + 3),
    'steps', (select coalesce(jsonb_agg(s order by s ->> 'on'), '[]') from (
      select jsonb_build_object('text', t.text, 'kind', t.kind, 'title', l.title, 'company', l.company, 'on', t.due_on) s from public.application_tasks t join live l on l.id = t.application_id
        where t.done_at is null and t.dismissed_at is null and t.due_on <= today + case when t.kind in ('interview', 'assessment') then 2 else 0 end
      union all select jsonb_build_object('text', next_action, 'kind', 'other', 'title', title, 'company', company, 'on', next_action_due) from live
        where next_action is not null and next_action_due <= today) x),
    'follow_ups', (select coalesce(jsonb_agg(jsonb_build_object('to', c.name, 'title', l.title, 'company', l.company, 'on', x.due_on) order by x.due_on), '[]')
      from public.outreach x join live l on l.id = x.application_id left join public.contacts c on c.id = x.contact_id where x.status in ('draft', 'approved') and x.parent_id is not null and x.due_on <= today),
    'ready', (select count(*) from public.outreach x join live l on l.id = x.application_id where x.status = 'approved' and x.parent_id is null),
    'review', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'from', coalesce(nullif(from_name, ''), from_email), 'subject', subject) order by received_at desc), '[]')
      from public.emails where status = 'review')));
end $$;
create function public.record_reminder(p_job uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_kind(p_job, 'daily');
  update public.mail_state set last_reminder_at = now() where id;
end $$;

create or replace function private.limit_discovery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_today integer;
begin
  if new.kind not in ('discover', 'dossier', 'strategy', 'mail', 'reply', 'gmail_draft') then return new; end if;
  select count(*) into v_today from public.agent_jobs j
    where j.status <> 'cancelled' and (j.kind = new.kind or (new.kind in ('dossier', 'strategy') and j.kind in ('dossier', 'strategy')))
      and (j.requested_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date;
  if new.kind = 'discover' and v_today >= 3 then
    raise exception 'daily_search_limit' using errcode = 'P0001', hint = 'Three searches already ran today.';
  elsif new.kind in ('dossier', 'strategy') and v_today >= 12 then
    raise exception 'daily_plan_limit' using errcode = 'P0001', hint = 'Twelve plans already ran today.';
  elsif new.kind in ('mail', 'reply', 'gmail_draft') and v_today >= 30 then
    raise exception 'daily_mail_limit' using errcode = 'P0001', hint = 'Thirty of these already ran today.';
  end if;
  return new;
end $$;
create unique index agent_jobs_one_active_mail on public.agent_jobs (kind) where kind = 'mail' and status in ('queued', 'running');

-- ------------------------------------------------------------------------------ access
do $$
declare t text;
begin
  foreach t in array array['mail_state', 'emails'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy owner_read on public.%I for select to authenticated using ((select private.has_role(''owner'')))', t);
  end loop;
end $$;
grant update (daily_check, reminders) on public.mail_state to authenticated;
create policy owner_update on public.mail_state for update to authenticated using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));

do $$
declare f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname in
    ('decide_email', 'report_mail', 'mail_context', 'record_email', 'record_sent', 'finish_sync', 'reply_context', 'record_reply', 'approved_message', 'record_gmail_draft', 'queue_daily', 'daily_items', 'record_reminder') loop
    execute format('revoke all on function %s from public, anon', f);
    execute format('grant execute on function %s to authenticated', f);
  end loop;
end $$;

alter publication supabase_realtime add table public.mail_state, public.emails;
