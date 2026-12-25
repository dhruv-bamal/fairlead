# Security

## Who can do what

| Caller | Can |
|---|---|
| Anonymous or any other signed-in user | Nothing. Every table returns no rows |
| Owner | Read everything, move and annotate applications, edit the profile, queue signed requests |
| Worker | Read what it needs; write only through functions that require a running job |
| Service key | Used once, during setup. It is not stored by the app or the worker |

These rules are enforced in the database and covered by `tests/db/access.test.ts`.

## Threats considered

| Threat | Defence |
|---|---|
| A job posting contains instructions for Claude | Claude has no shell, files or other tools. A guard in the worker process checks every call. Untrusted text sits in randomly tagged blocks |
| A page tries to extract personal data | The run with web access never receives your name, contacts, links or school. The run that sees your profile has no tools. Queries and URLs are also scanned for private values |
| A page points at a local or cloud-internal address | Only public HTTPS addresses. DNS answers and every redirect are checked at connection time |
| Someone writes to the queue | Requests need the owner's session and a valid HMAC signature, and expire after 24 hours |
| Claude invents pay, dates or an opening | Quotes and vacancies are checked by code; anything unconfirmed is labelled |
| An API key on the Mac gets billed | Claude runs with a replaced environment that contains only the subscription token |
| Claude overstates your experience on a resume | Rewrites are checked by code against the profile line they came from; failures return to your own words |
| An uploaded resume leaks or carries a script | Private storage that only the owner can read, PDF and Word only, 5 MB limit, first bytes checked, always sent as a download |
| Script injection or framing | Per-request nonce policy, HTTPS-only links enforced in the database, no framing |
| Formula injection in CSV exports | Cells starting with formula characters are disarmed |

## Known gaps

- Resume checks compare words, not meaning. Read each rewrite before you send it.
- The data export lists uploaded resumes but does not contain the files.
- The session cookie is readable by scripts, because live updates connect from the browser. The script policy is the mitigation.
- Claude's own page reader fetches pages itself; the guard checks the address first but cannot see redirects it follows.
- There is no second sign-in factor yet.

Report a problem through GitHub's private vulnerability reporting.
