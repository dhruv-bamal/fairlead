# 2. Claude Agent SDK with a personal subscription token

**Decision.** Run Claude through the Agent SDK, signed in with `claude setup-token`, and pin its version.

**Why.** Anthropic's help center (checked 2026-12-25) says Agent SDK and `claude -p` usage still draws from subscription limits, so there is no extra cost. The SDK also lets the save tool and the guard run inside the worker process, where a web page cannot influence them.

**Risks.** Anthropic paused, not cancelled, a plan to bill this usage separately. The documentation also says a future `-p` default will ignore subscription tokens. Pinning the version avoids a surprise change. Each person must use their own login; this app must never offer Claude sign-in to others.
