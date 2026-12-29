// Puts an encrypted backup back into the app. With --check it only opens the file and changes nothing.
import { readFileSync } from "node:fs";
import { createClient } from "@supabase/supabase-js";
import { ask } from "./ask.ts";
import { collect, describe, isEmpty, putBack, unlock } from "./backup-file.ts";
import { findProject } from "./project.ts";
import { save } from "./save-backup.ts";

process.on("uncaughtException", (e) => { console.error(`\n${e.message}`); process.exit(1); });
const [path] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
if (!path) throw new Error('Name the file: npm run restore -- "$HOME/Fairlead Backups/<file>.backup"');
const file = readFileSync(path);
const passphrase = await ask("Passphrase (hidden)", { hidden: true });
const backup = await unlock(file, passphrase);
console.log(`\nMade ${new Date(backup.made_at).toLocaleString("en-IN")}: ${describe(backup)}.`);
if (process.argv.includes("--check")) { console.log("The file is complete and the passphrase is right. Nothing was changed."); process.exit(0); }

const { supabaseUrl, secretKey } = findProject();
const db = createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } });
const current = await collect(db);
console.log(`\nIn the app now: ${describe(current)}.\nProject: ${supabaseUrl}`);
if (!isEmpty(current.tables)) {
  console.log("Restoring replaces all of it. What is there now is saved first, with the same passphrase.");
  if ((await ask('Type "replace" to go on')) !== "replace") throw new Error("Stopped. Nothing was changed.");
  console.log(`Saved the current data: ${await save(current, passphrase, "before-restore")}`);
}
await putBack(db, backup);
console.log("\nRestored, and every row and file was compared with the backup. Reload the app.");
process.exit(0);
