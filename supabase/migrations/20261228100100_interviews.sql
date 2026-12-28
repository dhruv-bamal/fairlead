-- Interview and assessment rounds, preparation for them, and files kept with an application.
create function private.round_name(p_kind text, p_name text) returns text language sql immutable set search_path = '' as $$
  select coalesce(nullif(trim(p_name), ''), case p_kind when 'assessment' then 'Assessment' when 'technical' then 'Technical interview' when 'behavioral' then 'Behavioral interview' when 'hr' then 'HR interview' else 'Interview' end) $$;

create table public.interviews (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete restrict,
  kind text not null check (kind in ('assessment', 'technical', 'behavioral', 'hr', 'other')),
  name text not null default '' check (length(name) <= 120),
  -- India time. For an assessment, the last moment to finish it.
  on_date date,
  at_time time,
  place text not null default '' check (length(place) <= 500),
  notes text not null default '' check (length(notes) <= 5000),
  status text not null default 'planned' check (status in ('planned', 'done', 'cancelled')),
  result text check (result in ('waiting', 'passed', 'not_passed')),
  rating integer check (rating between 1 and 5),
  went_well text not null default '' check (length(went_well) <= 5000),
  to_improve text not null default '' check (length(to_improve) <= 5000),
  asked text not null default '' check (length(asked) <= 5000),
  weak_topics text[] not null default '{}' check (cardinality(weak_topics) <= 12 and length(array_to_string(weak_topics, ',')) <= 600),
  email_id uuid references public.emails (id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (at_time is null or on_date is not null),
  check ((status = 'done') = (result is not null))
);
create index interviews_app on public.interviews (application_id);
create index interviews_when on public.interviews (on_date) where status = 'planned';

create table public.preparations (
  id uuid primary key default gen_random_uuid(),
  interview_id uuid not null references public.interviews (id) on delete restrict,
  detail jsonb not null check (jsonb_typeof(detail) = 'object' and length(detail::text) < 60000),
  profile_version integer not null,
  job_id uuid unique references public.agent_jobs (id) on delete set null,
  created_at timestamptz not null default now()
);
create index preparations_latest on public.preparations (interview_id, created_at desc);
alter table public.application_tasks add column interview_id uuid references public.interviews (id);

-- Deleting a document removes the file for good. The history keeps only its name.
create table public.documents (
  id uuid primary key default gen_random_uuid(),
  application_id uuid not null references public.applications (id) on delete restrict,
  kind text not null check (kind in ('offer', 'assignment', 'posting', 'certificate', 'other')),
  title text not null check (length(trim(title)) between 1 and 200),
  file_path text not null unique check (file_path ~ '^[0-9a-f-]{36}\.(pdf|docx|png|jpg|txt)$'),
  file_name text not null check (length(file_name) between 1 and 200),
  bytes integer not null check (bytes between 1 and 10485760),
  created_at timestamptz not null default now()
);
create index documents_app on public.documents (application_id);

-- Rounds made from an email. Steps are no longer used for this.
alter table public.emails add column event_time time;
alter table public.emails add column interview_id uuid references public.interviews (id);
alter table public.emails drop column task_id;

alter table public.application_events drop constraint application_events_kind_check;
alter table public.application_events add constraint application_events_kind_check
  check (kind in ('created', 'stage', 'note', 'next_action', 'resume', 'outreach', 'task', 'email', 'interview', 'document'));

create function private.guard_interview() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.application_id <> old.application_id or new.email_id is distinct from old.email_id then raise exception 'fixed_field' using errcode = 'P0001'; end if;
  new.updated_at := now();
  if new.status <> 'done' then new.result := null; end if;
  return new;
end $$;
create trigger interviews_guard before update on public.interviews for each row execute function private.guard_interview();

create function private.follow_interview() returns trigger
language plpgsql security definer set search_path = '' as $$
declare who text := case when private.has_role('worker') then 'worker' when private.has_role('owner') then 'owner' else 'system' end;
  what text := private.round_name(new.kind, new.name);
  at_words text := coalesce(to_char(new.on_date, 'FMDD Mon') || coalesce(', ' || to_char(new.at_time, 'FMHH12:MI am'), ''), 'no date yet');
  v_line text; v_to public.application_stage;
begin
  if tg_op = 'INSERT' then
    v_line := what || ' added, ' || at_words;
    -- An email moves the job by its own rules. A round you add yourself moves it forwards only.
    if new.email_id is null then
      v_to := case new.kind when 'assessment' then 'assessment' when 'technical' then 'technical_interview' when 'other' then 'additional_rounds' else 'hr_interview' end::public.application_stage;
      update public.applications set stage = v_to where id = new.application_id and stage < v_to;
    end if;
  elsif new.status <> old.status or new.result is distinct from old.result then
    v_line := what || case new.status when 'cancelled' then ' cancelled' when 'planned' then ' planned again' else case new.result when 'passed' then ': passed' when 'not_passed' then ': not passed' else ' done, waiting for the result' end end;
    if new.status <> 'planned' then
      update public.application_tasks set dismissed_at = now() where interview_id = new.id and author = 'claude' and done_at is null and dismissed_at is null;
    end if;
  elsif (new.on_date, new.at_time) is distinct from (old.on_date, old.at_time) then
    v_line := what || ' moved to ' || at_words;
  end if;
  if v_line is not null then insert into public.application_events (application_id, kind, detail, actor) values (new.application_id, 'interview', left(v_line, 600), who); end if;
  return new;
end $$;
create trigger interviews_follow after insert or update on public.interviews for each row execute function private.follow_interview();

create function private.log_document() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.application_events (application_id, kind, detail, actor)
  values (coalesce(new.application_id, old.application_id), 'document', case tg_op when 'INSERT' then 'Document added: ' else 'Document deleted: ' end || coalesce(new.title, old.title), case when private.has_role('owner') then 'owner' else 'system' end);
  return null;
end $$;
create trigger documents_log after insert or delete on public.documents for each row execute function private.log_document();

-- --------------------------------------------------------------------- email
create or replace function private.apply_email(p_email public.emails, p_application uuid, p_stage public.application_stage, p_by text) returns void
language plpgsql security definer set search_path = '' as $$
declare a public.applications; v_round uuid; v_kind text; v_label text := case p_email.kind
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
  -- You applied on the day the confirmation arrived, not on the day it was recorded here.
  if p_stage is not null then
    update public.applications set stage = p_stage, applied_at = case when p_stage = 'applied' and p_email.kind = 'confirmation' then coalesce(applied_at, p_email.received_at) else applied_at end
      where id = a.id and stage <> p_stage;
  end if;
  if p_email.kind in ('interview', 'assessment') then
    v_kind := case when p_email.kind = 'assessment' then 'assessment' else case coalesce(p_stage, p_email.proposed_stage) when 'hr_interview' then 'hr' when 'additional_rounds' then 'other' else 'technical' end end;
    -- A reminder or a new time for a round without a date joins that round.
    select i.id into v_round from public.interviews i where i.application_id = a.id and i.status = 'planned' and (i.kind = 'assessment') = (v_kind = 'assessment')
      and (i.on_date is null or p_email.event_on is null or i.on_date = p_email.event_on) order by i.on_date nulls last, i.created_at limit 1;
    if v_round is null then
      insert into public.interviews (application_id, kind, on_date, at_time, email_id)
        values (a.id, v_kind, p_email.event_on, case when p_email.event_on is not null then p_email.event_time end, p_email.id) returning id into v_round;
    elsif p_email.event_on is not null then
      update public.interviews set on_date = p_email.event_on, at_time = coalesce(at_time, p_email.event_time) where id = v_round and (on_date is null or (at_time is null and p_email.event_time is not null));
    end if;
  end if;
  update public.emails set status = 'done', decided_by = p_by, application_id = a.id, interview_id = v_round,
    from_stage = case when p.stage <> a.stage then a.stage end, to_stage = case when p.stage <> a.stage then p.stage end
    from public.applications p where p.id = a.id and emails.id = p_email.id;
end $$;

create or replace function public.decide_email(p_email uuid, p_action text, p_application uuid, p_stage public.application_stage) returns void
language plpgsql security definer set search_path = '' as $$
declare e public.emails; v_job uuid; v_company uuid;
begin
  if not private.has_role('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into e from public.emails where id = p_email and status <> 'ignored' for update;
  if e.id is null then raise exception 'unknown_email' using errcode = 'P0001'; end if;
  if p_action = 'confirm' and e.status in ('review', 'dismissed') then
    perform private.apply_email(e, p_application, p_stage, 'owner');
  elsif p_action = 'dismiss' and e.status = 'review' then
    update public.emails set status = 'dismissed', decided_by = 'owner' where id = e.id;
  elsif p_action = 'undo' and e.status in ('done', 'dismissed') then
    -- A job added from this email is taken out again, unless something else has happened to it since.
    if e.added_job then
      select o.id, o.company_id into v_job, v_company from public.applications a join public.opportunities o on o.id = a.opportunity_id
        where a.id = e.application_id and o.apply_url is null and a.notes = '' and a.resume_id is null
          and not exists (select 1 from public.application_events v where v.application_id = a.id and v.created_at <> a.updated_at);
    end if;
    -- Goes back only when nothing has moved the job since.
    update public.applications set applied_at = case when e.to_stage = 'applied' and e.from_stage in ('discovered', 'shortlisted', 'preparing') then null else applied_at end, stage = e.from_stage where id = e.application_id and e.from_stage is not null and stage = e.to_stage;
    update public.emails set status = 'review', decided_by = null, from_stage = null, to_stage = null, interview_id = null, added_job = false,
      application_id = case when v_job is null then application_id end where id = e.id;
    -- A round made from this email goes too, or is cancelled when you already worked on it. It stays when another email is about it.
    delete from public.interviews i where i.email_id = e.id and i.status = 'planned' and i.updated_at = i.created_at and not exists (select 1 from public.emails x where x.interview_id = i.id)
      and not exists (select 1 from public.preparations p where p.interview_id = i.id) and not exists (select 1 from public.application_tasks t where t.interview_id = i.id);
    update public.interviews i set status = 'cancelled' where i.email_id = e.id and i.status = 'planned' and not exists (select 1 from public.emails x where x.interview_id = i.id);
    if v_job is not null then
      -- Anything that still points at the job, such as a message, keeps it.
      begin
        delete from public.application_events where application_id = e.application_id;
        delete from public.applications where id = e.application_id;
        delete from public.opportunities where id = v_job;
        delete from public.companies c where c.id = v_company and not exists (select 1 from public.opportunities o where o.company_id = c.id) and not exists (select 1 from public.contacts k where k.company_id = c.id);
      exception when foreign_key_violation or restrict_violation then
        update public.emails set application_id = e.application_id where id = e.id;
      end;
    end if;
  else
    raise exception 'wrong_order' using errcode = 'P0001';
  end if;
end $$;

create or replace function public.record_email(p_job uuid, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare e public.emails; a public.applications; v_to public.application_stage := (p ->> 'proposed_stage')::public.application_stage;
begin
  perform private.assert_kind(p_job, 'mail', 'daily');
  insert into public.emails (gmail_id, thread_id, received_at, kind, from_name, from_email, subject, summary, quote, application_id, proposed_stage, event_on, event_words, event_time, reasons, status)
  values (p ->> 'gmail_id', p ->> 'thread_id', (p ->> 'received_at')::timestamptz, p ->> 'kind', left(coalesce(p ->> 'from_name', ''), 200), left(coalesce(p ->> 'from_email', ''), 320),
    left(coalesce(p ->> 'subject', ''), 300), left(coalesce(p ->> 'summary', ''), 400), left(p ->> 'quote', 300), (p ->> 'application_id')::uuid, v_to,
    (p ->> 'event_on')::date, left(p ->> 'event_words', 200), (p ->> 'event_time')::time, coalesce(p -> 'reasons', '[]'), case when p ->> 'kind' = 'other' then 'ignored' else 'review' end)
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

create or replace function public.daily_items(p_job uuid) returns jsonb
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
        where t.done_at is null and t.dismissed_at is null and t.due_on <= today
      union all select jsonb_build_object('text', case when i.on_date < today then 'Write down how it went: ' || lower(private.round_name(i.kind, i.name)) else private.round_name(i.kind, i.name) || coalesce(' at ' || to_char(i.at_time, 'FMHH12:MI am'), '') end,
          'kind', case when i.on_date < today then 'other' when i.kind = 'assessment' then 'assessment' else 'interview' end, 'title', l.title, 'company', l.company, 'on', i.on_date)
        from public.interviews i join live l on l.id = i.application_id where i.status = 'planned' and i.on_date <= today + 2
      union all select jsonb_build_object('text', next_action, 'kind', 'other', 'title', title, 'company', company, 'on', next_action_due) from live
        where next_action is not null and next_action_due <= today) x),
    'follow_ups', (select coalesce(jsonb_agg(jsonb_build_object('to', c.name, 'title', l.title, 'company', l.company, 'on', x.due_on) order by x.due_on), '[]')
      from public.outreach x join live l on l.id = x.application_id left join public.contacts c on c.id = x.contact_id where x.status in ('draft', 'approved') and x.parent_id is not null and x.due_on <= today),
    'ready', (select count(*) from public.outreach x join live l on l.id = x.application_id where x.status = 'approved' and x.parent_id is null),
    'review', (select coalesce(jsonb_agg(jsonb_build_object('kind', kind, 'from', coalesce(nullif(from_name, ''), from_email), 'subject', subject) order by received_at desc), '[]')
      from public.emails where status = 'review')));
end $$;

-- A new application plan leaves interview preparation alone.
create or replace function public.record_strategy(p_job uuid, p_opportunity uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare a public.applications; v_id uuid; v_message uuid; m jsonb;
begin
  a := private.assert_plan_job(p_job, p_opportunity);
  if jsonb_array_length(p -> 'messages') > 6 or jsonb_array_length(p -> 'tasks') > 10 then raise exception 'too_large' using errcode = 'P0001'; end if;
  insert into public.strategies (application_id, detail, profile_version, job_id)
    values (a.id, p -> 'detail', (p ->> 'profile_version')::integer, p_job) returning id into v_id;
  -- A new plan replaces what you have not touched. Finished steps, edited drafts and sent messages stay.
  update public.application_tasks set dismissed_at = now() where application_id = a.id and author = 'claude' and interview_id is null and done_at is null and dismissed_at is null;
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

create or replace function private.assert_plan_job(p_job uuid, p_opportunity uuid) returns public.applications
language plpgsql stable security definer set search_path = '' as $$
declare j public.agent_jobs; a public.applications;
begin
  j := private.assert_worker_job(p_job);
  if j.kind not in ('dossier', 'strategy', 'prepare') then raise exception 'wrong_job_kind' using errcode = 'P0001'; end if;
  select * into a from public.applications where opportunity_id = p_opportunity;
  if a.id is null then raise exception 'unknown_job' using errcode = 'P0001'; end if;
  -- Detailed research is only for jobs you chose.
  if a.stage = 'discovered' and not exists (select 1 from public.interviews i where i.application_id = a.id) then raise exception 'not_shortlisted' using errcode = 'P0001'; end if;
  return a;
end $$;

create or replace function private.limit_discovery() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_today integer;
begin
  if new.kind not in ('discover', 'dossier', 'strategy', 'prepare', 'mail', 'reply', 'gmail_draft') then return new; end if;
  select count(*) into v_today from public.agent_jobs j
    where j.status <> 'cancelled' and (j.kind = new.kind or (new.kind in ('dossier', 'strategy', 'prepare') and j.kind in ('dossier', 'strategy', 'prepare')))
      and (j.requested_at at time zone 'Asia/Kolkata')::date = (now() at time zone 'Asia/Kolkata')::date;
  if new.kind = 'discover' and v_today >= 3 then
    raise exception 'daily_search_limit' using errcode = 'P0001', hint = 'Three searches already ran today.';
  elsif new.kind in ('dossier', 'strategy', 'prepare') and v_today >= 12 then
    raise exception 'daily_plan_limit' using errcode = 'P0001', hint = 'Twelve plans already ran today.';
  elsif new.kind in ('mail', 'reply', 'gmail_draft') and v_today >= 30 then
    raise exception 'daily_mail_limit' using errcode = 'P0001', hint = 'Thirty of these already ran today.';
  end if;
  return new;
end $$;

-- ---------------------------------------------------------------- the worker
-- The round, how earlier rounds went, and nothing else you wrote about the job.
create function public.prepare_context(p_job uuid, p_interview uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare r jsonb;
begin
  perform private.assert_kind(p_job, 'prepare');
  select jsonb_build_object('opportunity_id', a.opportunity_id, 'kind', i.kind, 'name', i.name, 'on_date', i.on_date, 'at_time', i.at_time, 'notes', i.notes,
    'earlier', (select coalesce(jsonb_agg(jsonb_build_object('kind', e.kind, 'name', e.name, 'result', e.result, 'asked', left(e.asked, 1500), 'to_improve', left(e.to_improve, 1000)) order by e.on_date), '[]')
      from public.interviews e where e.application_id = i.application_id and e.status = 'done'),
    'weak_topics', (select coalesce(jsonb_agg(t order by n desc, t), '[]') from (select lower(trim(w)) t, count(*) n from public.interviews e, unnest(e.weak_topics) w where e.status = 'done' group by 1 order by 2 desc, 1 limit 12) x))
    into r from public.interviews i join public.applications a on a.id = i.application_id where i.id = p_interview and i.status = 'planned';
  if r is null then raise exception 'not_planned' using errcode = 'P0001'; end if;
  return r;
end $$;

create function public.record_preparation(p_job uuid, p_interview uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare i public.interviews; v_id uuid;
begin
  perform private.assert_kind(p_job, 'prepare');
  select * into i from public.interviews where id = p_interview and status = 'planned';
  if i.id is null then raise exception 'not_planned' using errcode = 'P0001'; end if;
  if jsonb_array_length(p -> 'tasks') > 10 then raise exception 'too_large' using errcode = 'P0001'; end if;
  insert into public.preparations (interview_id, detail, profile_version, job_id) values (i.id, p -> 'detail', (p ->> 'profile_version')::integer, p_job) returning id into v_id;
  -- New preparation replaces the steps you have not finished. Your own steps stay.
  update public.application_tasks set dismissed_at = now() where interview_id = i.id and author = 'claude' and done_at is null and dismissed_at is null;
  insert into public.application_tasks (application_id, interview_id, text, kind, due_on, author)
    select i.application_id, i.id, left(t ->> 'text', 300), 'prepare', (t ->> 'due_on')::date, 'claude' from jsonb_array_elements(p -> 'tasks') t;
  return v_id;
end $$;
revoke all on function public.prepare_context(uuid, uuid), public.record_preparation(uuid, uuid, jsonb) from public, anon;
grant execute on function public.prepare_context(uuid, uuid), public.record_preparation(uuid, uuid, jsonb) to authenticated;

-- -------------------------------------------------------------------- access
do $$
declare t text;
begin
  foreach t in array array['interviews', 'preparations', 'documents'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('alter table public.%I force row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('create policy owner_read on public.%I for select to authenticated using ((select private.has_role(''owner'')))', t);
  end loop;
  foreach t in array array['interviews', 'documents'] loop
    execute format('create policy owner_insert on public.%I for insert to authenticated with check ((select private.has_role(''owner'')))', t);
  end loop;
end $$;
grant insert (application_id, kind, name, on_date, at_time, place, notes),
  update (kind, name, on_date, at_time, place, notes, status, result, rating, went_well, to_improve, asked, weak_topics) on public.interviews to authenticated;
create policy owner_update on public.interviews for update to authenticated using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));
grant insert (application_id, kind, title, file_path, file_name, bytes), delete on public.documents to authenticated;
create policy owner_delete on public.documents for delete to authenticated using ((select private.has_role('owner')));
grant insert (interview_id) on public.application_tasks to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('documents', 'documents', false, 10485760, array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'image/png', 'image/jpeg', 'text/plain'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create policy documents_owner_read on storage.objects for select to authenticated using (bucket_id = 'documents' and (select private.has_role('owner')));
create policy documents_owner_add on storage.objects for insert to authenticated with check (bucket_id = 'documents' and (select private.has_role('owner')));
create policy documents_owner_remove on storage.objects for delete to authenticated using (bucket_id = 'documents' and (select private.has_role('owner')));

alter publication supabase_realtime add table public.interviews, public.preparations, public.documents;
