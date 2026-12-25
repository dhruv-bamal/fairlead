# 4. The app never sends a message

**Decision.** Claude drafts, code checks, the owner approves and sends from their own account. The app offers a copy button, a link to the person's public profile and a link that opens the draft in the owner's mail program. A database trigger keeps the order draft, approved, sent, replied.

**Why.** Cold messages go out under the owner's name, so a wrong claim costs more than the minute it takes to send one by hand. LinkedIn's terms rule out automated messages. A permission that does not exist cannot leak or be misused.

**Cost.** Tracking depends on the owner marking messages as sent and answered. Reading Gmail finds many of these on its own, and did not change this rule: see decision 5.
