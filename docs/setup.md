# Setup

You need a Supabase account, a Vercel account and a Claude Pro (or higher) subscription. Everything used here is on a free plan.

1. **Supabase.** Create a project in the Mumbai region. The free plan allows two active projects.
2. **Database.** `npx supabase login`, `npx supabase link`, then `npx supabase db push` and `npx supabase config push`. The last one turns off public sign-up.
3. **Accounts.** Run `npm run setup:accounts` and choose your email and password. It creates your login and the worker's, and stores worker secrets in the Keychain. It reads the project's secret key through your Supabase sign-in, uses it once and does not save it.
4. **Vercel.** Create a project with root directory `apps/web` and function region Mumbai (`bom1`), close to the database, and set the three variables in `apps/web/.env.example`. Copy the signing key with:
   ```bash
   security find-generic-password -s fairlead -a signing-key -w | pbcopy
   ```
5. **Mac worker.** Run `npm run setup:worker`. It signs Claude in and installs a background service that starts at login.

## Everyday tasks

| Task | Command |
|---|---|
| Follow the worker's log | `tail -f ~/Library/Logs/Fairlead/worker.log` |
| Stop the worker | `launchctl bootout gui/$(id -u)/app.fairlead.worker` |
| Update the worker after pulling changes | `npm run setup:worker` |
| Replace the Claude token (it lasts a year) | `npm run setup:worker -- --new-token` |
