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

## Connect Gmail

Optional. Without it, everything else works and you record replies yourself. Use the Google account whose address is on your resume. In Google's Personal mode only the account that created the client can sign in to it, and the sign-in does not end after seven days.

1. Open [Personal mode](https://console.cloud.google.com/auth/overview/personal), choose **Create a new project** if asked, and set the application type to **Desktop app**. Accept the terms and choose **Continue**.
2. Keep the **OAuth client created** window open. Google shows the client secret only once.
3. In a new tab, [enable the Gmail API](https://console.cloud.google.com/apis/enableflow;apiid=gmail.googleapis.com) for that same project.
4. In the project folder, run the command below. Paste the client ID and secret, then sign in and tick every box.
   ```bash
   npm run setup:gmail
   ```

It asks for three permissions: read email (`gmail.readonly`), create drafts (`gmail.drafts.create`) and add a message to your own inbox (`gmail.insert`). None of them can send. The setup refuses to save a sign-in that can. If Google does not accept the drafts permission, add `-- --without-drafts` and copy messages by hand.

For a link to the app in the daily reminder, add `"siteUrl": "https://your-app.example"` to `~/Library/Application Support/Fairlead/config.json`.

## Backup and restore

Supabase's free plan keeps no backups. Once a week, and before any big change, run this in the project folder:

```bash
npm run backup
```

It asks for a passphrase and saves one encrypted file in `Fairlead Backups` in your home folder, with everything in the app and every uploaded file. Keep the passphrase in a password manager, because nobody can open the file without it. Copy the file to another disk or a cloud drive.

To see that a backup opens, without changing anything:

```bash
npm run restore -- "$HOME/Fairlead Backups/<file>.backup" --check
```

Leave out `--check` to put it back. That **replaces everything in the app**. If the app is not empty, the current data is saved to a second file first and you confirm by typing `replace`. A run that was waiting when the backup was made comes back as cancelled.

For a new Supabase project, do steps 1 to 5 above first, then restore. Your login, the worker's keys, the Claude sign-in and the Gmail sign-in are not in the backup. Setup creates them again.

## Everyday tasks

| Task | Command |
|---|---|
| Back up everything | `npm run backup` |
| Follow the worker's log | `tail -f ~/Library/Logs/Fairlead/worker.log` |
| Stop the worker | `launchctl bootout gui/$(id -u)/app.fairlead.worker` |
| Update the worker after pulling changes | `npm run setup:worker` |
| Replace the Claude token (it lasts a year) | `npm run setup:worker -- --new-token` |
| Disconnect Gmail and cancel its access at Google | `npm run setup:gmail -- --disconnect` |
| Sign in to Gmail again | `npm run setup:gmail` |
