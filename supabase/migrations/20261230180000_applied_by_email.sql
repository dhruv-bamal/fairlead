-- A search leaves out jobs that an email shows you applied to, also while that email waits for your review.
create function public.applied_by_email(p_job uuid) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
begin
  perform private.assert_kind(p_job, 'discover');
  return (select coalesce(jsonb_agg(jsonb_build_object('subject', e.subject, 'from_name', e.from_name, 'quote', e.quote, 'summary', e.summary, 'on', e.received_at,
      -- A job added from this email that still has no posting. The search fills it in.
      'fill', case when e.status = 'done' and o.apply_url is null then o.id end) order by e.received_at desc), '[]')
    from (select * from public.emails where kind in ('confirmation', 'rejection') and status in ('review', 'done', 'dismissed')
      and received_at > now() - interval '180 days' order by received_at desc limit 500) e
    left join public.applications a on a.id = e.application_id left join public.opportunities o on o.id = a.opportunity_id);
end $$;
revoke all on function public.applied_by_email(uuid) from public, anon;
grant execute on function public.applied_by_email(uuid) to authenticated;
