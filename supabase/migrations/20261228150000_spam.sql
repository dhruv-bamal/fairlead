-- Fake invitations wait in their own list. They never change a job, make an interview or appear in a reminder.
alter table public.emails drop constraint emails_status_check;
alter table public.emails add constraint emails_status_check check (status in ('review', 'done', 'dismissed', 'ignored', 'spam'));
-- What looked wrong. Null means this email was saved before the check existed, so the next sync looks at it again.
alter table public.emails add column spam_signs jsonb check (jsonb_typeof(spam_signs) = 'array');
-- Your own answer about this sender. It always wins.
alter table public.emails add column owner_says text check (owner_says in ('spam', 'not_spam'));

create or replace function public.mail_context(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_kind(p_job, 'mail', 'daily');
  return jsonb_build_object(
    'synced_to', (select synced_to from public.mail_state),
    'known', (select coalesce(jsonb_agg(gmail_id), '[]') from public.emails where received_at > now() - interval '45 days'),
    -- Who wrote, and what an earlier confirmation said, so a new email can be compared with them.
    'earlier', (select coalesce(jsonb_agg(jsonb_build_object('from', from_email, 'subject', subject, 'says', owner_says,
        'confirms', case when kind = 'confirmation' and status <> 'spam' then jsonb_build_object('from_name', from_name, 'quote', quote, 'summary', summary) end)), '[]')
      from (select * from public.emails where status <> 'ignored' order by received_at desc limit 500) x),
    'recheck', (select coalesce(jsonb_agg(gmail_id), '[]') from (select gmail_id from public.emails where status = 'review' and spam_signs is null order by received_at limit 40) x),
    'jobs', (select coalesce(jsonb_agg(jsonb_build_object('id', a.id, 'title', o.title, 'company', c.name, 'website', c.website, 'stage', a.stage,
        'people', (select coalesce(jsonb_agg(lower(k.email)), '[]') from public.contacts k where k.company_id = c.id and k.email is not null and k.archived_at is null),
        'wrote_to', (select coalesce(jsonb_agg(lower(k.email)), '[]') from public.outreach x join public.contacts k on k.id = x.contact_id where x.application_id = a.id and x.status in ('sent', 'no_reply') and k.email is not null))), '[]')
      from public.applications a join public.opportunities o on o.id = a.opportunity_id join public.companies c on c.id = o.company_id),
    'approved', (select coalesce(jsonb_agg(jsonb_build_object('id', x.id, 'to', k.email, 'subject', x.subject, 'since', x.approved_at)), '[]')
      from public.outreach x join public.contacts k on k.id = x.contact_id where x.status = 'approved' and x.channel = 'email' and k.email is not null and x.subject <> ''));
end $$;

create or replace function public.record_email(p_job uuid, p jsonb) returns text
language plpgsql security definer set search_path = '' as $$
declare e public.emails; a public.applications; v_to public.application_stage := (p ->> 'proposed_stage')::public.application_stage;
begin
  perform private.assert_kind(p_job, 'mail', 'daily');
  insert into public.emails (gmail_id, thread_id, received_at, kind, from_name, from_email, subject, summary, quote, application_id, proposed_stage, event_on, event_words, event_time, reasons, spam_signs, status)
  values (p ->> 'gmail_id', p ->> 'thread_id', (p ->> 'received_at')::timestamptz, p ->> 'kind', left(coalesce(p ->> 'from_name', ''), 200), left(coalesce(p ->> 'from_email', ''), 320),
    left(coalesce(p ->> 'subject', ''), 300), left(coalesce(p ->> 'summary', ''), 400), left(p ->> 'quote', 300), (p ->> 'application_id')::uuid, v_to,
    (p ->> 'event_on')::date, left(p ->> 'event_words', 200), (p ->> 'event_time')::time, coalesce(p -> 'reasons', '[]'), coalesce(p -> 'spam_signs', '[]'),
    case when p ->> 'kind' = 'other' then 'ignored' when (p ->> 'spam')::boolean then 'spam' else 'review' end)
  on conflict (gmail_id) do nothing returning * into e;
  if e.id is null then return 'known'; end if;
  if e.status <> 'review' or not coalesce((p ->> 'clear')::boolean, false) then return e.status; end if;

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

-- For emails that were waiting before the check existed. It can only move one aside, never decide it.
create function public.record_spam_check(p_job uuid, p_gmail_id text, p_signs jsonb, p_spam boolean) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_kind(p_job, 'mail', 'daily');
  update public.emails set spam_signs = p_signs, status = case when p_spam then 'spam' else 'review' end,
    reasons = (select coalesce(jsonb_agg(distinct r), '[]') from jsonb_array_elements(reasons || p_signs) r)
    where gmail_id = p_gmail_id and status = 'review' and spam_signs is null;
  return found and p_spam;
end $$;
revoke all on function public.record_spam_check(uuid, text, jsonb, boolean) from public, anon;
grant execute on function public.record_spam_check(uuid, text, jsonb, boolean) to authenticated;

-- Your answer covers every copy of the same email.
create function public.mark_spam(p_email uuid, p_spam boolean) returns integer
language plpgsql security definer set search_path = '' as $$
declare e public.emails; v_count integer;
begin
  if not private.has_role('owner') then raise exception 'forbidden' using errcode = '42501'; end if;
  select * into e from public.emails where id = p_email and status = case when p_spam then 'review' else 'spam' end;
  if e.id is null then raise exception 'unknown_email' using errcode = 'P0001'; end if;
  update public.emails set status = case when p_spam then 'spam' else 'review' end, owner_says = case when p_spam then 'spam' else 'not_spam' end, spam_signs = coalesce(spam_signs, '[]')
    where status = e.status and from_email = e.from_email and subject = e.subject;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function public.mark_spam(uuid, boolean) from public, anon;
grant execute on function public.mark_spam(uuid, boolean) to authenticated;
