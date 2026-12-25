-- New kinds of work. Kept apart, because Postgres cannot use a new enum value in the transaction that adds it.
alter type public.job_kind add value if not exists 'mail';
alter type public.job_kind add value if not exists 'reply';
alter type public.job_kind add value if not exists 'gmail_draft';
alter type public.job_kind add value if not exists 'daily';
