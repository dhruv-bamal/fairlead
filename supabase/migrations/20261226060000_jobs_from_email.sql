-- Jobs you applied to elsewhere can be added from their email. Such a job has no link until you paste its posting.
alter table public.opportunities alter column apply_url drop not null;
alter table public.opportunities alter column canonical_url drop not null;
alter table public.opportunities add constraint opportunities_link check (source_kind = 'email' or (apply_url is not null and canonical_url is not null));
alter table public.emails add column added_job boolean not null default false;

create or replace function private.apply_email(p_email public.emails, p_application uuid, p_stage public.application_stage, p_by text) returns void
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
  -- You applied on the day the confirmation arrived, not on the day it was recorded here.
  if p_stage is not null then
    update public.applications set stage = p_stage, applied_at = case when p_stage = 'applied' and p_email.kind = 'confirmation' then coalesce(applied_at, p_email.received_at) else applied_at end
      where id = a.id and stage <> p_stage;
  end if;
  if p_email.event_on is not null and p_email.kind in ('interview', 'assessment') then
    insert into public.application_tasks (application_id, text, kind, due_on, author)
      values (a.id, left(case p_email.kind when 'interview' then 'Interview' else 'Assessment' end || coalesce(' (the email says “' || p_email.event_words || '”)', ''), 300), p_email.kind, p_email.event_on, 'claude')
      returning id into v_task;
  end if;
  update public.emails set status = 'done', decided_by = p_by, application_id = a.id, task_id = v_task,
    from_stage = case when p.stage <> a.stage then a.stage end, to_stage = case when p.stage <> a.stage then p.stage end
    from public.applications p where p.id = a.id and emails.id = p_email.id;
end $$;

-- Saves the job and records the email on it, in one step.
create function public.add_email_job(p_email uuid, p jsonb, p_stage public.application_stage) returns uuid
language plpgsql security definer set search_path = '' as $$
declare e public.emails; v_application uuid; v_company uuid; v_id uuid;
begin
  if not private.has_role('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  if length(trim(coalesce(p ->> 'company', ''))) not between 2 and 120 or length(trim(coalesce(p ->> 'title', ''))) not between 2 and 200
    or coalesce(p ->> 'company_key', '') = '' or coalesce(p ->> 'dedupe_key', '') !~ '^[^|]+\|[^|]+\|$' then raise exception 'invalid_job' using errcode = 'P0001'; end if;
  perform pg_advisory_xact_lock(hashtext('record_opportunity'));
  select * into e from public.emails where id = p_email and status in ('review', 'dismissed') for update;
  if e.id is null then raise exception 'wrong_order' using errcode = 'P0001'; end if;

  -- The same company and role may already be saved, for example from an earlier email.
  select a.id into v_application from public.opportunities o join public.applications a on a.opportunity_id = o.id
    where starts_with(o.dedupe_key, p ->> 'dedupe_key') order by o.discovered_at desc limit 1;
  if v_application is null then
    insert into public.companies as c (name, name_key) values (trim(p ->> 'company'), p ->> 'company_key')
      on conflict (name_key) do update set name = c.name returning id into v_company;
    insert into public.opportunities (company_id, title, role_family, dedupe_key, source_kind, verification_note)
      values (v_company, trim(p ->> 'title'), p ->> 'role_family', p ->> 'dedupe_key', 'email', 'Added from an email') returning id into v_id;
    insert into public.applications (opportunity_id) values (v_id) returning id into v_application;
  end if;
  perform private.apply_email(e, v_application, p_stage, 'owner');
  update public.emails set added_job = v_id is not null where id = e.id;
  return v_application;
end $$;
revoke all on function public.add_email_job(uuid, jsonb, public.application_stage) from public, anon;
grant execute on function public.add_email_job(uuid, jsonb, public.application_stage) to authenticated;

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
    update public.application_tasks set dismissed_at = now() where id = e.task_id and done_at is null;
    update public.emails set status = 'review', decided_by = null, from_stage = null, to_stage = null, task_id = null, added_job = false,
      application_id = case when v_job is null then application_id end where id = e.id;
    if v_job is not null then
      -- Anything that still points at the job, such as a message, keeps it.
      begin
        delete from public.application_events where application_id = e.application_id;
        delete from public.application_tasks where id = e.task_id;
        delete from public.applications where id = e.application_id;
        delete from public.opportunities where id = v_job;
        delete from public.companies c where c.id = v_company and not exists (select 1 from public.opportunities o where o.company_id = c.id) and not exists (select 1 from public.contacts k where k.company_id = c.id);
      exception when foreign_key_violation then
        update public.emails set application_id = e.application_id where id = e.id;
      end;
    end if;
  else
    raise exception 'wrong_order' using errcode = 'P0001';
  end if;
end $$;

create or replace function public.record_opportunity(p_job uuid, p jsonb) returns jsonb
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
  where o.apply_url is not null and (o.canonical_url = p ->> 'canonical_url'
     or o.external_id = p ->> 'external_id'
     or (o.dedupe_key = p ->> 'dedupe_key' and (o.external_id is null or p ->> 'external_id' is null)))
  limit 1;

  if v_id is not null then
    update public.opportunities set last_seen_at = now() where id = v_id;
    insert into public.opportunity_sources (opportunity_id, url, kind)
      values (v_id, p ->> 'source_url', p ->> 'source_kind') on conflict do nothing;
    return jsonb_build_object('id', v_id, 'outcome', 'duplicate');
  end if;

  -- A job added from an email gets its details here, so it is not saved twice. You choose it, or company and title match.
  update public.opportunities o set
    job_id = p_job, title = p ->> 'title', role_family = p ->> 'role_family', description = p ->> 'description', location = p ->> 'location',
    work_mode = p ->> 'work_mode', employment_type = p ->> 'employment_type', comp_min = (p ->> 'comp_min')::numeric, comp_max = (p ->> 'comp_max')::numeric,
    comp_currency = p ->> 'comp_currency', comp_period = p ->> 'comp_period', posted_on = (p ->> 'posted_on')::date, deadline_on = (p ->> 'deadline_on')::date,
    experience_min_years = (p ->> 'experience_min_years')::numeric, experience_text = p ->> 'experience_text', eligibility = p ->> 'eligibility',
    skills = coalesce(array(select jsonb_array_elements_text(p -> 'skills')), '{}'), ppo = (p ->> 'ppo')::public.ppo_status,
    apply_url = p ->> 'apply_url', canonical_url = p ->> 'canonical_url', external_id = p ->> 'external_id', dedupe_key = p ->> 'dedupe_key',
    evidence = coalesce(p -> 'evidence', '{}'), vacancy = (p ->> 'vacancy')::public.vacancy_status,
    verified_at = case when p ->> 'vacancy' <> 'unverified' then now() end, verification_note = p ->> 'verification_note', last_seen_at = now()
  where o.id = (select x.id from public.opportunities x where x.apply_url is null
      and case when p ->> 'fill' is not null then x.id = (p ->> 'fill')::uuid else starts_with(p ->> 'dedupe_key', x.dedupe_key) end order by x.discovered_at desc limit 1)
  returning o.id into v_id;
  if v_id is not null then
    update public.companies c set website = coalesce(c.website, p ->> 'company_website'), basics = coalesce(p -> 'company_basics', '{}') || c.basics
      from public.opportunities o where o.id = v_id and c.id = o.company_id;
    insert into public.opportunity_sources (opportunity_id, url, kind) values (v_id, p ->> 'source_url', p ->> 'source_kind') on conflict do nothing;
    return jsonb_build_object('id', v_id, 'outcome', case j.kind::text when 'import' then 'new' else 'duplicate' end);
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
