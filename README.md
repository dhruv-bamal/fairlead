# Fairlead

A private command center for one person's job search. You press **Search jobs** in the web app, Claude Code does the research on your own Mac, and verified, scored openings appear on your dashboard while it works.

A fairlead is the ring on a ship that keeps a line running true. This one does the same for job leads.

![Today page with a live search](docs/images/today.png)

*Screenshots use made-up people and companies.*

## What works today

| Area | State |
|---|---|
| Sign-in for a single owner, with database-level access rules | Working, tested |
| Job search: 40 public company boards, then web research by Claude | Working. First real search saved 6 open jobs |
| Vacancy and quote checks done by code, not by the model | Working, tested |
| Duplicate detection across searches | Working, tested |
| Match score with reasons, computed from five graded criteria | Working, tested. Real Claude scored the first 6 jobs in a trial run |
| Live progress, job list with filters, detail panel, 17-stage Kanban board, history | Working, tested in a browser |
| Daily plan, goals and streak; CSV and JSON export | Working, tested |
| Resumes: versions, uploads, copies tailored from your profile, PDF and Word downloads | Working, tested. Real Claude tailored two in a trial run |
| Application plans: company research with sources, the best way in, a dated checklist | Working, tested. Real Claude planned three saved jobs in trial runs |
| Outreach: people from public pages, message drafts checked against your profile, approval, follow-up dates, replies | Working, tested. Fairlead never sends a message |
| Gmail: sync, review queue, reply drafts, reminders, a daily check | Working, tested. The first sync of a real mailbox worked; drafts and reminders have only run on a made-up one. It has no permission to send |
| Interviews and tests: rounds from email or added by you, calendar, preparation with sourced reports kept apart from practice questions, notes on how each went | Working, tested with made-up data. Real Claude prepared two rounds in a trial run |
| Documents kept with each application | Working, tested |
| Analytics: totals, funnel, weekly trend, roles, what you did differently, skill gaps, rejections. Percentages need 10 cases and show their range | Working, tested with made-up history |
| Encrypted backup and restore, including uploaded files | Working, tested on a local database |

![Application plan for a made-up job](docs/images/plan.png)

## How it works

```
Browser ── signed request ──▶ Supabase (queue, data, live updates) ◀── outbound only ── Mac worker ──▶ Claude Code
```

The Mac opens no port. The worker asks the queue for work, checks the request's signature, runs Claude with a small fixed set of tools, checks what comes back, and saves it through narrow database functions. When the Mac is off, everything except research still works.

Read more: [architecture](docs/architecture.md) · [security](docs/security.md) · [setup](docs/setup.md) · [testing by hand](docs/testing.md) · [decisions](docs/adr)

## Develop

Needs Node 22 or newer and Docker.

```bash
npm install
npx supabase start -x studio,imgproxy,edge-runtime,logflare,vector,supavisor,postgres-meta,mailpit
npm run demo         # made-up data in the local database
npm run dev
npm run test:unit && npm run test:db
npm run build && npm run test:e2e
```

Built by Dhruv Bamal with Claude Code. Requirements, review and product decisions are mine; much of the code was written by the AI under that direction.
