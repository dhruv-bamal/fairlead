# Progress

Updated 2026-12-30. Start here when resuming work.

## Done
Core rules, database and access rules, Mac worker, search, matching, paste a job, vacancy re-check, sign-in, Today, Jobs, Board, Profile, Settings, Resumes, application plans, company research, Outreach, Gmail sync with a review queue, reply drafts, daily check and reminders, interviews and tests with preparation, documents, a check for fake invitations, analytics, CSV and JSON export, encrypted backup and restore, tests, CI, docs.

## Next, in order
Nothing is planned. Fix what daily use finds.

## Not verified yet
- How the Word file looks in Microsoft Word. Its text, headings, bullets and links are tested, but Word is not installed on this Mac.
- Backup and restore on the hosted project. Both work on the local copy.
- Gmail: saving a draft in a real mailbox, an email that changes a job by itself there, and whether an added reminder shows a notification on the phone.
- Adding a job from a real email, and completing it by pasting its posting with the real Claude. Both are tested with made-up data.
- Preparing a real round on the hosted site, and a real invitation creating its round there. Both work on the local copy.
- Whether worker activity alone keeps the free Supabase project from pausing.

## Backup and restore, 2026-12-30
- The real commands were run on the local copy: backup, check, wrong passphrase, refusal, restore over other data.
- With 60,000 log rows the restore took about 1 second in the database. The server stops a request after 8.

## Full manual test, 2026-12-29
Every part of the testing guide on the local copy, with a made-up profile, a made-up mailbox, the real Claude and real job sites.

- One search with scoring took 3.5 minutes and saved 7 jobs, 6 of them confirmed open. Every quote marked verified was found on the employer's page by a separate check.
- A tailored resume took 10 seconds, a plan with company research 97 seconds, an interview preparation about a minute.
- Fixed: the test platform was read as the hiring company, three pages did not fit a phone, and any other run hid the search button.
- Open: the "Not found" list in company research is Claude's own text. It once named a person without a source.

## Fake invitations, 2026-12-28
The first sync had put six fake emails in the review queue, five of them as interview invitations.

- The new check was tried on all 15 waiting emails with the real Claude. It set aside all six and none of the nine others. That is one mailbox, so expect mistakes in both directions.
- One of the six was caught only by two weak signs, a phone number and a sender Gmail could not confirm. A real small company could look the same, which is why the list stays visible and one click brings an email back.

## Analytics, 2026-12-28
- Checked by eye with 60 made-up jobs, in both themes. Real data has no applications yet, so rates and comparisons are not shown there.
- Postings word the same gap in many ways. Fixed word lists in `packages/core/src/analytics.ts` put them together, and the page shows the original words.

## Interviews, 2026-12-28
Two rounds with a made-up profile and real companies, prepared by the real Claude on the local copy.

- 73 and 82 seconds each, with company research running beside interview research.
- 7 sourced reports and 10 practice questions for each round in the last run. For the smaller company, most reports were about other roles, and each says so.
- The first run dropped good lines that admit a gap, such as "Redis is new to you", because the check read them as claims. Fixed, and no practice line was dropped in the last run.
- The search tool returns links and one summary in its own words, not text from each page. Reports known only from that summary used to be dropped. They are now kept without a quote, marked as not read on the page, and only when the link names the company.
- Forms lost what you had typed when saving failed. This affected older forms too. Fixed.

## Hosted setup, 2026-12-25
- Supabase project in Mumbai with all migrations applied and public sign-up closed (a real attempt was refused).
- Vercel production deployment from the command line, functions in Mumbai. GitHub pushes do not deploy yet.
- Checked from outside: every page leads to sign-in, tables and functions refuse strangers, no secret appears in browser files.

## First real email sync, 2026-12-26
- Google accepted the drafts-only permission.
- 42 seconds for 30 days of email. All but one of the emails it opened were about hiring. A wider check of the emails it left unopened, by subject and preview, found none that spoke to an applicant.
- No job changed by itself. Almost every email was about an application made elsewhere, which the review queue could not record. It can now add the job from the email, with the day the confirmation arrived as the day of applying.
- Keka sends from `kekamail.com`, which was missing from the list of hiring services. Added.

## Open decisions
- License for the public repository. Until one is added, all rights are reserved.

## First real search, 2026-12-25
- 164 seconds. Read 4,814 postings on 40 boards, then used 14 web searches and 24 page reads. Saved 6 jobs, all open in the employers' own systems.
- Ten of the pages it read and skipped were checked by hand. All ten were closed.
- Tokens, including cached input: Haiku 73k in and 9k out, Sonnet 256k in and 8k out. The five-hour limit moved from 20% to 21% and the weekly limit stayed at 41%, during the holiday promotion that halves usage.
- Scoring failed: Zod wrote a newer JSON Schema draft than Claude's program accepts. Fixed, and `apps/worker/test/claude.test.ts` now starts the real program. Scoring the same six jobs then took 46 seconds and about 17k tokens in, 7k out.
- Two internships mention a PPO that was saved as unknown, because Claude only saw the first 3,500 characters. Code now looks for it too.

## Resumes, 2026-12-25
- Trial run with the real Claude and the real profile on two saved jobs, without saving to the live app: 10 and 12 seconds, about 6k tokens in and 1.5k out each. Both fit one page. Claude reworded only the headline and summary, and no check failed.
- The full profile runs to two pages. Tailored copies leave out Class X and XII and say so.

## Scores, 2026-12-25
- The owner's first scoring run on the live app took 54 seconds without errors. It showed two gaps, now fixed: scoring read a short summary and not the full posting, and it ignored how old a posting was.

## Plans and outreach, 2026-12-25
- Three trial runs with the real Claude and the real profile, without saving to the live app: 76 to 90 seconds each, 73k to 109k tokens in including cached input, about 8k out. The five-hour limit moved by about 2% a plan or less.
- 32 facts were kept, 20 of them verified. The first run accepted a one-word quote, so the check now asks for at least four words and for every figure to be on the page.
- Two negative claims in one run were left out because code could not find their words. Dropping them silently made that company look better, so the app now links to the page.
- Two runs needed one rewrite. After it, no line in any draft was marked. No public work address was found for anyone.

## Gmail, 2026-12-25
- Real Claude sorted 14 made-up emails twice, in 25 and 30 seconds, about 7.5k tokens in and 5.5k out with Haiku. The five-hour limit did not visibly move.
- In both runs 13 of 14 came out as planned and none changed a job wrongly. A test called a "hiring challenge" went to review without need; the wording check now knows it. An email that told Claude to record an offer was ignored, and a fake HR round that asked for a fee went to review with a warning.
- Two reply drafts took 4 and 5 seconds. One had a longer blank than the approval check knew, so any text in brackets now blocks approval.

## Daily check cut short, 2026-12-29
- The 8:00 check started while the closed Mac was awake for 22 seconds. The Mac slept again, the 25-minute limit ran out during sleep, and the check failed with only "Stopped." as the reason. It would have happened on any morning with the lid closed.
- The log also showed the worker being refused as a stranger after sleep, because its sign-in had run out.
- Both fixed, with tests. The tests cover the time limit, the wake check's wording and the new sign-in. A real search on 2026-12-30 was asleep for an hour and three quarters in the middle and still finished.

## First real applications prepared, 2026-12-30
- Two searches saved 13 jobs. The two best had confirmation emails from a week earlier waiting in the review queue, so the search offered jobs that were already applied to.
- Fixed: a search now leaves these out and says which email shows it. It compares company and role, so an email that does not name both cannot be matched.

## Independent audit, 2026-12-30
- An audit of commit 2be66e1 reported four bugs. All four were reproduced with a failing test and fixed: a sender could write "dmarc=pass" into its own address and pass the sender check; a run left by a dead worker stayed "running"; more than 1,500 new emails lost the oldest without a word; and some codes reached Claude.
- The tests now use a mailbox that lists the newest first and stops at a limit, as Gmail does. The old one returned everything.
- Not checked: how Gmail itself writes an envelope address in quotes. An address like that is now never confirmed.
