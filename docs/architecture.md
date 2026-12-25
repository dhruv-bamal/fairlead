# Architecture

| Part | Choice | Why |
|---|---|---|
| Web app | Next.js on Vercel Hobby | Server actions keep the signing key off the browser; free for personal use |
| Database, sign-in, live updates | Supabase Free | One service covers all of it, and access rules live next to the data |
| Research engine | Claude Agent SDK on the Mac | The supported way to run Claude Code from a program with a personal subscription |
| Shared rules | `packages/core` | The web app and worker validate with the same schemas |

## A search, step by step

1. The web app validates and signs a typed request, then stores it. There is no field for a free-text prompt.
2. The worker claims it and verifies the signature. Only one search can be active, and at most three run in a day.
3. **Boards, no Claude usage.** The worker reads public Greenhouse, Lever and Ashby boards, keeps India or global-remote roles that fit, and drops anything asking for more than two years.
4. **Extraction, Haiku.** Claude picks suitable postings from that list and submits them one at a time.
5. **Web research, Sonnet.** If the target is not reached, Claude searches the web within fixed budgets: 14 searches and 24 page reads.
6. For every submission, code checks the vacancy, checks each quote against the page, removes duplicates and saves the job.
7. **Matching, Sonnet.** Claude grades five criteria. Code computes the total and applies caps for closed or ineligible jobs.

Results are saved one by one, so hitting a usage limit midway keeps everything found so far.

## A tailored resume, step by step

1. The worker reads the full posting again, records whether it is still open, and stops if it has closed.
2. **Tailoring, Sonnet.** Claude sees the profile without contact details and the posting as untrusted text. It returns ids, short rewrites and notes.
3. Code builds the resume from the profile, checks each rewrite against its own source line, and restores the original where a check fails.
4. The web app draws the PDF and Word files from the saved version when you download them. Nothing is stored twice.

## Data rules

- `resumes` rows never change. An edit or a new tailoring run adds the next version, so the copy you applied with stays available.

- `opportunities` is what an employer published. `applications` is what you did about it. Each opportunity has exactly one application.
- `application_events` is append-only. No role has permission to change or delete a row.
- `matches` belongs to a profile version, so the app can tell when a score is out of date.
- A field is **verified** only when code found its quote on the page or the employer's hiring system reported it. Otherwise it is **inferred** or **not stated**.

## Limits

- Research needs the Mac awake. A waiting request expires after 24 hours.
- LinkedIn, Wellfound, Glassdoor, Indeed and Naukri pages are never opened automatically. Public search results are used, and you can paste a posting yourself.
- Pages that need JavaScript may be reported as unverified.
- Supabase Free pauses a project after a week without activity and has no automatic backups.
