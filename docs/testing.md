# Testing Fairlead by hand

A walk through the whole app, in the order you would really use it. Allow about 90 minutes, much of it waiting for your Mac. You can stop after any part and go on later.

**Before you start**

- Keep the Mac on and awake. Claude runs there, not on the website.
- Nothing here applies to a job or messages anyone. The only email Fairlead can add is a reminder from you to you.
- Daily limits protect your Claude usage: 3 searches, 12 plans, research runs and interview preparations together, and 30 email jobs.
- For each problem, note the part and step number, what you saw, and the time. The time finds the right lines in the worker's log.

## 1. Sign-in

1. Open the site in a private window and go to `/jobs`. **Expect:** the sign-in page, and no data.
2. Enter a wrong password. **Expect:** "That email and password do not match."
3. Sign in properly in your normal window. **Expect:** Today opens with "Your Mac is ready" and a green dot. If it says your Mac is offline, wait two minutes and reload.

## 2. Profile

Everything Claude writes about you comes from here, so errors here spread everywhere.

1. Open **Profile** and read every line. **Expect:** nothing you could not defend in an interview.
2. Change one small thing, choose **Save profile**, and reload. **Expect:** the change is still there.

## 3. Search

1. On **Today**, choose **Search jobs**. **Expect:** real steps appear one by one, such as "Searching: …" and "Reading …". It takes about 3 to 5 minutes.
2. Reload the page while it runs. **Expect:** the steps so far are still there.
3. When it ends, open **Jobs**. **Expect:** up to 10 jobs, each with a score. Fewer is normal, because jobs that cannot be confirmed are left out.
4. Open three jobs and choose **Open application** in each. **Expect:** the employer's own page, for the same role, still open.
5. In the same three, read **The job**. **Expect:** each fact marked verified has a quote, and that quote is on the employer's page. Missing pay says so and is not guessed.
6. Read **Match**. **Expect:** the reasons are true of you. Note any score you strongly disagree with.
7. Choose **Check if open** in one job. **Expect:** a new check time within a minute.

## 4. Paste a job

1. Copy a posting from LinkedIn or Wellfound. On **Today**, choose **Paste a job**, add the link and the text. **Expect:** the job appears in **Jobs** with the details from your text.
2. Paste the same one again. **Expect:** no second copy.

## 5. Find and move jobs

1. In **Jobs**, try the views, two filters together, and the search box. **Expect:** the list matches, and **Clear** brings everything back.
2. In **Board**, drag a card to **Shortlisted** and reload. **Expect:** it stays there.
3. Open that job and scroll to **Sources and history**. **Expect:** the move is listed with its time.
4. Under **Next action**, write something with yesterday's date and save. **Expect:** Today shows it as overdue.

## 6. Resumes

1. Open a job you like and choose **Tailor for this job**. **Expect:** a resume in under a minute.
2. Open it and compare it with your profile. **Expect:** no skill, number or project that is not in your profile. "Returned to your own words" lists suggestions that said too much and were not used.
3. Download **PDF** and **Word** and open both. **Expect:** the same content, with a clean layout.
4. Choose **Edit**, change a line and save. **Expect:** version 2, with version 1 unchanged under older versions.
5. In **Resumes**, choose **Upload** and add your current CV. Then rename any image to end in `.pdf` and upload that. **Expect:** the CV is saved and the fake is refused.

## 7. Application plan and messages

1. In a job, choose **Shortlist and prepare**. **Expect:** in about 2 minutes, a plan, a checklist, message drafts and company research.
2. Open three source links under **Company research**. **Expect:** each page supports its claim. Reviews are marked as opinions.
3. Read a draft under **Messages**. **Expect:** lines that could not be checked are listed, and **Approve** stays off until you confirm them or fill the blanks.
4. Approve one. For an email to a person with an address, choose **Save to Gmail drafts**. **Expect:** it is in your Gmail drafts, unsent.
5. Choose **I sent it**. **Expect:** the follow-up gets a date. Then choose **I did not send it** to take that back.

## 8. Inbox

1. Open **Inbox** and choose **Sync emails**. **Expect:** in about a minute, job emails from the last 30 days.
2. Check **Likely spam** first. **Expect:** each one lists its reasons. Read them all, because a real invitation here is the most costly mistake this app can make.
3. Check **Needs your review** for a fake. **Expect:** none. If you find one, choose **Spam** and note it.
4. Choose **Not spam** on one email, then **Spam** again. **Expect:** it moves to your review list and back.
5. On an "application received" email, check the company and role and choose **Add job**. **Expect:** the job is in **Jobs** as Applied, with the right date.
6. Find it under **Recorded** and choose **Undo**. **Expect:** the job is gone and the email is back in review. Add it again.
7. Choose **Sync emails** again. **Expect:** no duplicates.

## 9. Interviews and documents

1. In **Interviews**, choose **Add a round** and add a technical interview for tomorrow. **Expect:** it is in the calendar, under Upcoming and on Today.
2. Open it and choose **Prepare me**. **Expect:** in about 90 seconds, practice questions based on your projects. "Published by others" is separate, with sources, and may be empty.
3. Fill in how it went, add one hard topic, and choose **Save and mark as done**. **Expect:** it moves to Finished.
4. In the job, under **Documents**, add a PDF, download it, then delete it. **Expect:** it asks before deleting, and the file is gone after a reload.

## 10. Analytics

1. Open **Analytics** and count the jobs in **Applied** or later on your board. **Expect:** the same number, except for jobs you moved back.
2. **Expect:** no percentages yet. They need 10 applications that are at least 14 days old.
3. Read the skills list. **Expect:** real gaps. If you have one of these skills, your profile is missing it.

## 11. Settings, export and an offline Mac

1. In **Settings**, download both files under **Export**. **Expect:** the CSV opens as a table. Delete both afterwards, because they hold personal data.
2. Stop the worker, wait three minutes and reload **Today**. **Expect:** "Your Mac is offline".
   ```bash
   launchctl bootout gui/$(id -u)/app.fairlead.worker
   ```
3. In a job, choose **Check if open**. **Expect:** it waits and does not fail.
4. Start the worker again. **Expect:** the waiting check finishes within a minute.
   ```bash
   launchctl bootstrap gui/$(id -u) ~/Library/LaunchAgents/app.fairlead.worker.plist
   ```
5. The next morning after 8, look at **Settings** under **Recent runs**. **Expect:** one Daily check, and one reminder in your Gmail if something is due.

## 12. Backup and restore

Do this while the app holds only test data.

1. In the project folder, run `npm run backup` and choose a passphrase. **Expect:** the file's name, and the same number of jobs, resumes and emails as in the app.
2. Run the check below with a wrong passphrase, then the right one. **Expect:** it is refused, then opens and says nothing was changed.
   ```bash
   npm run restore -- "$HOME/Fairlead Backups/<file>.backup" --check
   ```
3. In the app, move one job to another stage. Run the same command without `--check` and type `replace`. **Expect:** the job is back in its old stage, and an uploaded resume still downloads.

## When something goes wrong

Read the last lines of the worker's log. It holds job kinds, times and errors, not your data.

```bash
tail -n 40 ~/Library/Logs/Fairlead/worker.log
```

There is no way in the app to delete one job. Move test jobs to **Withdrawn**, or clear the data before real use, so they do not distort Analytics. A backup made while the app was empty does that too.
