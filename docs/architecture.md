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
6. For every submission, code checks the vacancy, checks each quote against the page, removes duplicates and jobs that an email shows you applied to, and saves the job. Email text never goes to this run of Claude, because it can open web pages.
7. **Matching, Sonnet.** Claude reads the full posting and its age, and grades five criteria. Code computes the total and applies caps for closed or ineligible jobs.

Results are saved one by one, so hitting a usage limit midway keeps everything found so far.

## When the Mac sleeps

- Requests wait in the queue until the Mac is fully awake. A sleeping Mac wakes for a few seconds at a time, and the worker takes no work then.
- During a run the worker stops the Mac from sleeping by itself. Closing the lid still puts it to sleep.
- The 25-minute limit on a run counts only time the Mac was awake.
- A run belongs to the worker that took it. If that worker dies, the run is marked as failed about three minutes later, once a worker is running again. A run on a Mac that slept is kept.
- If the worker's sign-in runs out during sleep, it signs in again and repeats the call.

## A tailored resume, step by step

1. The worker reads the full posting again, records whether it is still open, and stops if it has closed.
2. **Tailoring, Sonnet.** Claude sees the profile without contact details and the posting as untrusted text. It returns ids, short rewrites and notes. It uses the posting's words where the profile supports them, starts lines with a strong verb, puts existing numbers first and leaves out the summary.
3. Code builds the resume from the profile, all in visible text, checks each rewrite against its own source line, and restores the original where a check fails.
4. The web app draws the PDF and Word files from the saved version when you download them. Nothing is stored twice.

## An application plan, step by step

1. You press **Prepare application**, which shortlists the job. The database refuses research for a job that is not shortlisted, and allows 12 plans a day.
2. The worker reads the full posting again and stops if it has closed.
3. **Company research, Sonnet with web access.** This run is told about the employer and the job, and nothing about you. Budget: 8 searches and 8 page reads. It is reused for 30 days.
4. Code opens each source itself. A fact is verified when its quote and figures are on that page. Opinions and warnings need their exact words; when code cannot find them, you get the link and not the claim. A person is kept only when a public page or search result names them with the company, and an address or profile link only when it was seen exactly.
5. **Plan and drafts, Sonnet without tools.** This run sees the posting, the research and your profile without name or contact details.
6. Code dates the steps, adds the greeting and signature, and compares each sentence with your profile and the research. Drafts with unsupported lines get one rewrite. Anything left is marked, and you must confirm it before you can approve.
7. You approve a draft, send it from your own account and mark it as sent. That dates the follow-up and moves an applied job along the board.

## An email sync, step by step

1. You press **Sync emails**, or the daily check does it. The worker lists emails since the last sync, 30 days the first time. When more than about 1,500 are new, it looks at the oldest first and says how many wait for the next sync.
2. Code reads only the sender, subject and preview, and picks those tied to a saved job, a hiring service or hiring words. Up to 40 are opened per sync; the rest wait for the next one.
3. **Sorting, Haiku without tools.** Claude names the kind, the job, the deciding sentence and any date. It sees up to 3,000 characters of each email, with the logins and codes it recognises removed. [Security](security.md#known-gaps) lists what it can miss.
4. Code decides what may happen. A confirmation, rejection, assessment or expected reply updates the job by itself only if the sentence is really in the email, the wording fits the kind, Gmail confirmed the sender, the address is known and exactly one job matches. The database allows only those four kinds, and only forward moves.
5. Everything else goes to the review queue with the reason. You choose the job and stage, or dismiss it. For an application you made elsewhere, you can add the job from the email. Code suggests the company and role, and you check them. Pasting the posting later completes that same job.
6. An approved message found in your Sent folder, with the same address and subject, is marked as sent.
7. **Reply drafts, Sonnet without tools,** follow the same path as outreach: checked, approved by you, then copied to Gmail as a draft if you ask.

The database never receives the full text of an email. For emails that were not about a job it keeps only the id and the time, so they are not read twice.

## Telling a fake invitation from a real one

Invitations, tests, offers and replies are checked in `packages/core/src/spam.ts`. Claude may point at a doubt, but only with words that are in the email, and its word alone is never enough.

- One sign is enough when the email asks you to pay.
- Otherwise it takes two: it speaks for a company from another address, it came three or more times, it asks you to call or message a number, Gmail could not confirm the sender, or Claude doubts it.
- None of these count when a hiring service or job site sent it, when it comes from the address of a saved company or person, or when that company confirmed an application of yours earlier.
- An email that looks fake goes to its own list. It changes no job, makes no round and is left out of reminders. Your own answer covers every copy and later emails from that sender.

## How analytics counts

`packages/core/src/analytics.ts` works everything out from `application_events` each time the page opens. Nothing is stored, so nothing can drift.

- A job that was moved back on the board counts as corrected. A rejection keeps what was reached before it.
- An answer counts from the day the email arrived.
- Rates use applications that are at least 14 days old. A percentage needs 10 of them and shows its 95% Wilson interval. One group is called better only when the intervals do not overlap.
- The suggestions are fixed rules with their numbers in the text. No AI writes them.

## An interview or test, step by step

1. A round is created when you confirm an invitation in the review queue, or when you add one yourself. A clear email about a test adds its own round. A later email about the same round updates it. Adding a round moves the job forwards on the board, never back.
2. You press **Prepare me**. The round can be prepared after the posting has closed, and for a job without a saved posting. It counts towards the 12 plans a day.
3. **Interview research, Sonnet with web access.** This run is told the company, the role and the kind of round. It is not told about you, the round's name or your notes. Budget: 6 searches and 6 page reads. Company research runs beside it when none from the last 30 days exists.
4. Code keeps a report only when its words are on a page that also names the company, or in the search tool's summary for a link that names the company. Sites such as Glassdoor are never opened, so their reports come only from that summary. They are shown without a quote and marked as not read on the page.
5. **Practice material, Sonnet without tools.** This run sees the posting, the research, your profile without name or contact details, your notes on the round, and how earlier rounds went.
6. Code removes lines that credit you with work, tools or numbers your profile does not show, keeps only real project names, and dates each step before the round.
7. Reports and practice are stored in separate fields and shown in separate sections, so a suggested question never looks like one the company is known to ask.
8. Afterwards you record the result, what they asked and what was hard. The next preparation reads this. Patterns appear after three finished rounds, because fewer would be guesses.

## The daily check

From 8 in the morning in India the worker asks for one check a day. It syncs email, re-checks up to 25 jobs you plan to apply to, and adds one reminder to your inbox if something is due. It uses Claude only to sort new job emails, and never starts a search. The reminder is added to the mailbox directly, so nothing is sent.

## Data rules

- `resumes` rows never change. An edit or a new tailoring run adds the next version, so the copy you applied with stays available.

- `opportunities` is what an employer published. `applications` is what you did about it. Each opportunity has exactly one application.
- `application_events` is append-only. No role has permission to change or delete a row.
- `outreach` moves from draft to approved to sent to replied, and a database trigger keeps that order. Changing an approved message makes it a draft again; a sent one cannot change.
- `interviews` holds each round with its India date and time, result and your notes. `preparations` rows never change; preparing again adds one.
- `documents` are files you keep with an application. Deleting one removes the file for good. The history keeps its name.
- `matches` belongs to a profile version, so the app can tell when a score is out of date.
- A field is **verified** only when code found its quote on the page or the employer's hiring system reported it. Otherwise it is **inferred** or **not stated**.

## Limits

- Research, email and the daily check need the Mac awake. A waiting request expires after 24 hours.
- LinkedIn, Wellfound, Glassdoor, Indeed and Naukri pages are never opened automatically. Public search results are used, and you can paste a posting yourself.
- Pages that need JavaScript may be reported as unverified.
- Small companies often have no published interview reports. Preparation then rests on the posting and your profile, and says so.
- An invitation that gives a time in another time zone is saved without a time, so you set it.
- Company research sees public pages only, so the recruiter or hiring manager is often not found.
- Supabase Free pauses a project after a week without activity and has no automatic backups. Run `npm run backup` yourself; see [setup](setup.md#backup-and-restore).
