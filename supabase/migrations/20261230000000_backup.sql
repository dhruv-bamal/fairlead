-- Backup and restore. Both run only with the service key, which the scripts read through your own Supabase sign-in.

-- Parents first, so every link has something to point at. Interviews and emails point at each other; see below.
create function private.backup_tables() returns text[] language sql immutable set search_path = '' as $$
  select array['profile', 'company_boards', 'companies', 'agent_jobs', 'agent_events', 'opportunities', 'opportunity_sources', 'matches', 'resumes', 'applications', 'application_events',
    'contacts', 'strategies', 'interviews', 'emails', 'preparations', 'documents', 'application_tasks', 'outreach', 'mail_state'];
$$;

-- One statement reads every table, so all of them show the same moment.
create function public.backup_data() returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare v_sql text; v_data jsonb;
begin
  select 'select jsonb_build_object(' || string_agg(format('%L, (select coalesce(jsonb_agg(r order by r::text), ''[]'') from (select to_jsonb(x) as r from public.%I x) s)', t, t), ', ') || ')'
    into v_sql from unnest(private.backup_tables()) t;
  execute v_sql into v_data;
  return v_data;
end $$;

-- Replaces everything, or changes nothing if any row does not fit.
create function public.restore_data(p_tables jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare t text; v_rows jsonb; v_columns text; v_unknown text; v_mail jsonb := p_tables -> 'mail_state' -> 0;
begin
  -- Waits for a run that is being claimed, and stops a new one from starting until this is done.
  lock table public.agent_jobs in access exclusive mode;
  if exists (select 1 from public.agent_jobs where status = 'running') then raise exception 'run_active' using errcode = 'P0001'; end if;
  if jsonb_typeof(p_tables) is distinct from 'object' or v_mail is null then raise exception 'not_a_backup' using errcode = 'P0001'; end if;
  select string_agg(k, ', ') into v_unknown from jsonb_object_keys(p_tables) k where k <> all (private.backup_tables());
  if v_unknown is not null then raise exception 'backup_is_newer: %', v_unknown using errcode = 'P0001'; end if;

  execute (select 'truncate ' || string_agg(format('public.%I', x), ', ') from unnest(private.backup_tables()) x where x <> 'mail_state');
  foreach t in array private.backup_tables() loop
    v_rows := coalesce(p_tables -> t, '[]');
    continue when t = 'mail_state' or jsonb_array_length(v_rows) = 0;
    select string_agg(k, ', ') into v_unknown from jsonb_object_keys(v_rows -> 0) k
      where not exists (select 1 from information_schema.columns c where c.table_schema = 'public' and c.table_name = t and c.column_name = k);
    if v_unknown is not null then raise exception 'backup_is_newer: %.%', t, v_unknown using errcode = 'P0001'; end if;
    -- A column added after the backup was made is left out here, so it gets its default.
    select string_agg(quote_ident(c.column_name), ', ' order by c.ordinal_position) into v_columns from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = t and c.is_generated = 'NEVER' and v_rows -> 0 ? c.column_name;
    -- The triggers write history and move jobs. The backup already holds what they did.
    execute format('alter table public.%I disable trigger user', t);
    if t = 'interviews' then select jsonb_agg(r || '{"email_id": null}') into v_rows from jsonb_array_elements(v_rows) r; end if;
    execute format('insert into public.%1$I (%2$s) overriding system value select %2$s from jsonb_populate_recordset(null::public.%1$I, $1)', t, v_columns) using v_rows;
    if t = 'emails' then
      update public.interviews i set email_id = b.email_id from jsonb_populate_recordset(null::public.interviews, p_tables -> 'interviews') b where b.id = i.id and b.email_id is not null;
    end if;
    -- An old request must not start by itself.
    if t = 'agent_jobs' then
      update public.agent_jobs set status = 'cancelled', finished_at = now(), error = 'Cancelled when the backup was restored.' where status in ('queued', 'running');
    end if;
  end loop;
  -- Switched on again only now, because interviews are written twice.
  foreach t in array private.backup_tables() loop execute format('alter table public.%I enable trigger user', t); end loop;

  perform setval(pg_get_serial_sequence('public.agent_events', 'id'), coalesce((select max(id) from public.agent_events), 0) + 1, false);
  perform setval(pg_get_serial_sequence('public.application_events', 'id'), coalesce((select max(id) from public.application_events), 0) + 1, false);
  -- Whether Gmail is connected is a fact about this Mac, not about the backup.
  update public.mail_state set synced_to = (v_mail ->> 'synced_to')::timestamptz, last_sync_at = (v_mail ->> 'last_sync_at')::timestamptz, last_reminder_at = (v_mail ->> 'last_reminder_at')::timestamptz,
    daily_check = coalesce((v_mail ->> 'daily_check')::boolean, true), reminders = coalesce((v_mail ->> 'reminders')::boolean, true) where id;
end $$;

revoke all on function private.backup_tables(), public.backup_data(), public.restore_data(jsonb) from public, anon, authenticated;
grant execute on function public.backup_data(), public.restore_data(jsonb) to service_role;
