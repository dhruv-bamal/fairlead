# 1. The Mac pulls work; nothing connects to it

**Decision.** The Mac worker polls a queue in Supabase over an outbound connection.

**Why.** The Claude desktop app has no documented way to be triggered from a website, and its sign-in cannot be used by other programs. Tunnels to a local server would work but expose the Mac to the internet. A queue needs no open port and keeps requests while the Mac sleeps.

**Cost.** A search can start up to eight seconds late, and research stops while the Mac is off. Claude's cloud scheduled tasks can be started over HTTP and would remove that limit, but they are a research preview and would need database credentials in the cloud.
