# Progress

Updated 2026-12-25. Start here when resuming work.

## Done
Core rules, database and access rules, Mac worker, search, matching, paste a job, vacancy re-check, sign-in, Today, Jobs, Board, Profile, Settings, Resumes, CSV and JSON export, tests, CI, docs.

## Next, in order
1. Owner presses Score on the six jobs from the first search, then review the scores.
2. Application strategy, company dossier for shortlisted jobs, outreach drafts and tracking.
3. Gmail: read-only sync, review queue, drafts, reminders to self. Daily check that also keeps Supabase active.
4. Interviews, assessments and documents.
5. Analytics.
6. Encrypted backup and restore, including uploaded resume files.

## Not verified yet
- How the Word file looks in Microsoft Word. Its text, headings, bullets and links are tested, but Word is not installed on this Mac.
- A full search including scoring in one run. Each half has worked with the real Claude, but not yet together.
- Whether worker activity alone keeps the free Supabase project from pausing.

## Hosted setup, 2026-12-25
- Supabase project in Mumbai with both migrations applied and public sign-up closed (a real attempt was refused).
- Vercel production deployment from the command line, functions in Mumbai. GitHub pushes do not deploy yet.
- Checked from outside: every page leads to sign-in, tables and functions refuse strangers, no secret appears in browser files.

## Open decisions
- License for the public repository. Until one is added, all rights are reserved.

## First real search, 2026-12-25
- 164 seconds. Read 4,814 postings on 40 boards, then used 14 web searches and 24 page reads. Saved 6 jobs, all open in the employers' own systems.
- Ten of the pages it read and skipped were checked by hand. All ten were closed.
- Tokens, including cached input: Haiku 73k in and 9k out, Sonnet 256k in and 8k out. The five-hour limit moved from 20% to 21% and the weekly limit stayed at 41%, during the holiday promotion that halves usage.
- Scoring failed: Zod wrote a newer JSON Schema draft than Claude's program accepts. Fixed, and `apps/worker/test/claude.test.ts` now starts the real program. Scoring the same six jobs then took 46 seconds and about 17k tokens in, 7k out.
- Both Enterpret internships mention a PPO that was saved as unknown, because Claude only saw the first 3,500 characters. Code now looks for it too.

## Resumes, 2026-12-25
- Trial run with the real Claude and the real profile on two saved jobs, without saving to the live app: 10 and 12 seconds, about 6k tokens in and 1.5k out each. Both fit one page. Claude reworded only the headline and summary, and no check failed.
- The full profile runs to two pages. Tailored copies leave out Class X and XII and say so.
