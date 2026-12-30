# Security

## Who can do what

| Caller | Can |
|---|---|
| Anonymous or any other signed-in user | Nothing. Every table returns no rows |
| Owner | Read everything, move and annotate applications, edit the profile, approve and track messages, decide what an email changes, add rounds and documents, queue signed requests |
| Worker | Read what it needs; write only through functions that require a running job. It cannot read your messages, tasks, contacts, emails, interviews or documents tables |
| Service key | Used on your Mac during setup, backup and restore. It is read through your Supabase sign-in each time and never stored |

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
| A message goes out without your approval | The app has no way to send one. The database refuses to mark a message as sent before you approve it |
| Claude invents a person, address or accusation | Code keeps a person, link or address only if it saw them on a public page or in a search result. Unconfirmed warnings become a link to read, not a claim |
| The Gmail sign-in leaks | It is kept in the Mac's Keychain, never in the database, on Vercel or in a log. It can read mail, but not send, change or delete it |
| Private email reaches Claude or the database | Code picks emails by sender, subject and preview. Emails that look like a code, password or bank message by subject or preview are left out. In the others, code removes the logins and codes it recognises. Claude sees the chosen ones without tools or web access. The database keeps a one-line summary and one sentence, never the full text |
| A fake email changes an application | An automatic change needs Gmail's own sender check, read without the parts a sender can write, a known address, one matching job, wording that code recognises and a forward move. Interviews and offers always wait for you. Every change can be undone |
| An uploaded resume leaks or carries a script | Private storage that only the owner can read, PDF and Word only, 5 MB limit, first bytes checked, always sent as a download |
| Claude passes off its own questions as real ones | Interview reports need a public source. A quote is shown only when its exact words were seen there; the rest are marked as not read on the page. Everything Claude writes itself is stored and labelled as practice |
| A fake invitation asks for money or details | A check sets it aside, names the signs and never turns it into an interview. It can miss some, so nothing in the app ever pays, replies or shares details by itself |
| Your interview notes reach the web | Notes, round names and results go only to the run without web access |
| A saved document leaks or carries a script | Private storage that only the owner can read, five file types, 10 MB limit, first bytes checked, always sent as a download |
| A backup file is stolen | It is locked with AES-256-GCM. The key comes from your passphrase through scrypt, so each guess costs about 128 MB of memory. A weak passphrase is still a weak lock |
| A restore goes wrong halfway | The data is replaced in one database transaction. What was there is saved first, and every row and file is compared afterwards |
| Script injection or framing | Per-request nonce policy, HTTPS-only links enforced in the database, no framing |
| Formula injection in CSV exports | Cells starting with formula characters are disarmed |

## Known gaps

- Codes and passwords in an email are found by the words around them, so some can still reach Claude: a code without such a word ("Enter 483920 to continue", "Your code is 483920"), a password of plain letters without a colon ("the password is hunter"), the later words of a password with spaces, a code in another language, and a sign-in link.
- Resume and message checks compare words, not meaning. Read each one before you send it.
- The app stores names, public profile links and public work addresses of people at companies. It stores no phone numbers. Remove a person from the job panel or the Outreach page to hide them.
- Emails that do not look job-related to the code are never shown to you in Fairlead. Check your inbox too.
- Anything that runs under your macOS login could ask the Keychain for the Gmail sign-in. Disconnect Gmail if the Mac is lost.
- The data export lists uploaded resumes and documents but does not contain the files. The encrypted backup does.
- The exported CSV and JSON files are not encrypted. Delete them after use.
- A lost backup passphrase cannot be recovered.
- The first bytes of a document are checked, but it is not scanned for viruses. Open files from strangers with care.
- The session cookie is readable by scripts, because live updates connect from the browser. The script policy is the mitigation.
- Claude's own page reader fetches pages itself; the guard checks the address first but cannot see redirects it follows.
- There is no second sign-in factor yet.

Report a problem through GitHub's private vulnerability reporting.
