-- A re-check may also find a pre-placement offer that was missed the first time.
drop function public.record_verification(uuid, uuid, public.vacancy_status, text);

create function public.record_verification(p_job uuid, p_opportunity uuid, p_vacancy public.vacancy_status, p_note text, p_ppo_quote text default null)
returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform private.assert_worker_job(p_job);
  update public.opportunities set vacancy = p_vacancy, verification_note = left(p_note, 300),
    verified_at = case when p_vacancy = 'unverified' then verified_at else now() end
  where id = p_opportunity;
  if p_ppo_quote is not null then
    update public.opportunities set ppo = 'yes',
      evidence = evidence || jsonb_build_object('ppo', jsonb_build_object('status', 'verified', 'quote', left(p_ppo_quote, 300), 'source_url', apply_url))
    where id = p_opportunity and ppo = 'unknown';
  end if;
end $$;

revoke all on function public.record_verification(uuid, uuid, public.vacancy_status, text, text) from public, anon;
grant execute on function public.record_verification(uuid, uuid, public.vacancy_status, text, text) to authenticated;
