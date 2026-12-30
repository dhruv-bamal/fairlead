-- A sign of life keeps only the job that worker is doing. Before, a restarted worker also kept the job its dead predecessor left behind.
-- The job is named even when its lease ran out, because a Mac that slept is still doing it.
drop function public.worker_heartbeat(text, boolean, text, jsonb);
create function public.worker_heartbeat(p_version text, p_ready boolean, p_detail text, p_quota jsonb, p_job uuid default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not private.has_role('worker') then raise exception 'forbidden' using errcode = '42501'; end if;
  insert into public.worker_status as w (id, last_seen_at, version, claude_ready, detail, quota)
  values (true, now(), left(p_version, 40), p_ready, left(p_detail, 300), p_quota)
  on conflict (id) do update set last_seen_at = now(), version = excluded.version,
    claude_ready = excluded.claude_ready, detail = excluded.detail, quota = coalesce(excluded.quota, w.quota);
  update public.agent_jobs set lease_expires_at = now() + interval '3 minutes' where id = p_job and status = 'running';
end $$;
revoke all on function public.worker_heartbeat(text, boolean, text, jsonb, uuid) from public, anon;
grant execute on function public.worker_heartbeat(text, boolean, text, jsonb, uuid) to authenticated;
