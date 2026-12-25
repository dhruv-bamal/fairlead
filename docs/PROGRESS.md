# Progress

Updated 2026-12-25. Start here when resuming work.

## Done
Core rules, database and access rules, Mac worker, search, matching, paste a job, vacancy re-check, sign-in, Today, Jobs, Board, Profile, Settings, CSV and JSON export, tests, CI, docs.

## Next, in order
1. Owner runs `npm run setup:accounts` and `npm run setup:worker`. Then run one real search and record its quota cost here.
2. Resumes: versions, tailored copies from the profile only, PDF and DOCX.
3. Application strategy, company dossier for shortlisted jobs, outreach drafts and tracking.
4. Gmail: read-only sync, review queue, drafts, reminders to self. Daily check that also keeps Supabase active.
5. Interviews, assessments and documents.
6. Analytics.
7. Encrypted backup and restore.

## Not verified yet
- A real Claude run through the worker. Tests use a stand-in for the model.
- Signing in on the hosted site, and the launchd service.

## Hosted setup, 2026-12-25
- Supabase project in Mumbai with both migrations applied and public sign-up closed (a real attempt was refused).
- Vercel production deployment from the command line, functions in Mumbai. GitHub pushes do not deploy yet.
- Checked from outside: every page leads to sign-in, tables and functions refuse strangers, no secret appears in browser files.

## Open decisions
- License for the public repository. Until one is added, all rights are reserved.
