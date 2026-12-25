-- Resumes: your uploads, copies made from the profile, and versions tailored to a role or job.
-- A saved version never changes. An edit is a new version, so you can always see what you sent.
alter type public.job_kind add value if not exists 'resume';

create type public.resume_kind as enum ('profile', 'role', 'job', 'upload');

create table public.resumes (
  id uuid primary key default gen_random_uuid(),
  kind public.resume_kind not null,
  -- Versions are numbered within a series: one job, one role, the profile, or one upload title.
  series text not null,
  version integer not null,
  title text not null check (length(title) between 1 and 200),
  role_family text check (role_family in ('applied_ai', 'ai_engineer', 'forward_deployed', 'backend', 'other')),
  opportunity_id uuid references public.opportunities (id) on delete restrict,
  parent_id uuid references public.resumes (id),
  content jsonb,
  detail jsonb not null default '{}',
  file_path text unique,
  file_name text check (length(file_name) <= 200),
  profile_version integer,
  author text not null check (author in ('claude', 'owner', 'profile')),
  job_id uuid references public.agent_jobs (id) on delete set null,
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  unique (series, version),
  check ((kind = 'upload') = (file_path is not null)),
  check ((kind = 'upload') = (content is null)),
  check ((kind = 'job') = (opportunity_id is not null)),
  check (kind <> 'role' or role_family is not null),
  check (content is null or (jsonb_typeof(content) = 'object' and length(content::text) < 60000))
);
create index resumes_latest on public.resumes (created_at desc);
create index resumes_opportunity on public.resumes (opportunity_id);

create function private.number_resume() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.series := case new.kind
    when 'job' then 'job:' || new.opportunity_id
    when 'role' then 'role:' || new.role_family
    when 'upload' then 'upload:' || lower(trim(new.title))
    else 'profile' end;
  perform pg_advisory_xact_lock(hashtext('resume:' || new.series));
  select coalesce(max(r.version), 0) + 1 into new.version from public.resumes r where r.series = new.series;
  return new;
end $$;
create trigger resumes_number before insert on public.resumes for each row execute function private.number_resume();

alter table public.resumes enable row level security;
alter table public.resumes force row level security;
revoke all on public.resumes from anon, authenticated;
grant select on public.resumes to authenticated;
grant insert (kind, title, role_family, opportunity_id, parent_id, content, detail, file_path, file_name, profile_version, author) on public.resumes to authenticated;
grant update (archived_at) on public.resumes to authenticated;
grant all on public.resumes to service_role;
create policy owner_read on public.resumes for select to authenticated using ((select private.has_role('owner')));
create policy owner_insert on public.resumes for insert to authenticated with check ((select private.has_role('owner')) and author <> 'claude');
create policy owner_archive on public.resumes for update to authenticated
  using ((select private.has_role('owner'))) with check ((select private.has_role('owner')));

-- The worker's only way to save a resume. It cannot read any.
create function public.record_resume(p_job uuid, p jsonb) returns uuid
language plpgsql security definer set search_path = '' as $$
declare j public.agent_jobs; v_id uuid;
begin
  j := private.assert_worker_job(p_job);
  if j.kind::text <> 'resume' then raise exception 'wrong_job_kind' using errcode = 'P0001'; end if;
  if exists (select 1 from public.resumes r where r.job_id = p_job) then raise exception 'already_saved' using errcode = 'P0001'; end if;
  insert into public.resumes (kind, series, version, title, role_family, opportunity_id, content, detail, profile_version, author, job_id)
  values ((p ->> 'kind')::public.resume_kind, '', 0, left(p ->> 'title', 200), p ->> 'role_family', (p ->> 'opportunity_id')::uuid,
    p -> 'content', coalesce(p -> 'detail', '{}'), (p ->> 'profile_version')::integer, 'claude', p_job)
  returning id into v_id;
  return v_id;
end $$;
revoke all on function public.record_resume(uuid, jsonb) from public, anon;
grant execute on function public.record_resume(uuid, jsonb) to authenticated;

-- Which version went with which application, kept in the history.
alter table public.applications add column resume_id uuid references public.resumes (id);
grant update (resume_id) on public.applications to authenticated;
alter table public.application_events drop constraint application_events_kind_check;
alter table public.application_events add constraint application_events_kind_check check (kind in ('created', 'stage', 'note', 'next_action', 'resume'));
create function private.log_resume_choice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.application_events (application_id, kind, detail, actor)
  values (new.id, 'resume', coalesce((select r.title || ', version ' || r.version from public.resumes r where r.id = new.resume_id), ''),
    case when private.has_role('owner') then 'owner' else 'system' end);
  return new;
end $$;
create trigger applications_log_resume after update on public.applications
  for each row when (new.resume_id is distinct from old.resume_id) execute function private.log_resume_choice();

alter publication supabase_realtime add table public.resumes;

-- Private storage for uploaded files.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('resumes', 'resumes', false, 5242880, array['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
create policy resumes_owner_read on storage.objects for select to authenticated using (bucket_id = 'resumes' and (select private.has_role('owner')));
create policy resumes_owner_add on storage.objects for insert to authenticated with check (bucket_id = 'resumes' and (select private.has_role('owner')));
create policy resumes_owner_remove on storage.objects for delete to authenticated using (bucket_id = 'resumes' and (select private.has_role('owner')));
