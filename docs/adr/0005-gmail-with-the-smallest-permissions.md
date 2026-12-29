# 5. Gmail with the smallest permissions

**Decision.** The Mac worker talks to Gmail directly with three permissions: read, create drafts, and add a message to the owner's own mailbox. The sign-in stays in the Keychain. Setup refuses a sign-in that could send, change or delete email. Google's Personal mode is used, so only the owner's account can ever authorize the client.

**Why.** Reading is enough to follow applications. The usual drafts permission (`gmail.compose`) can also send, which would break decision 4. Google's list of permissions now has one that only creates drafts, and adding a message to the mailbox puts a reminder in the inbox without sending anything. Keeping the sign-in off the server means a breach of the web app or database does not reach the mailbox.

**Cost.** Email is read only while the Mac is awake. Google accepted the drafts-only permission on 2026-12-26. If it ever stops, messages have to be copied by hand. Read access still covers the whole mailbox, because Google has no narrower choice, so the limit on what is opened is in our code.
