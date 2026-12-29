// Saves an encrypted copy of everything in the app to this Mac.
import { createClient } from "@supabase/supabase-js";
import { ask } from "./ask.ts";
import { collect, describe } from "./backup-file.ts";
import { findProject } from "./project.ts";
import { save } from "./save-backup.ts";

process.on("uncaughtException", (e) => { console.error(`\n${e.message}`); process.exit(1); });
const { supabaseUrl, secretKey } = findProject();
console.log("Choose a passphrase of four or more random words, and keep it in your password manager.\nWithout it nobody can open the backup, including you.\n");
const passphrase = await ask("Passphrase, at least 16 characters (hidden)", { hidden: true });
if (passphrase.length < 16) throw new Error("Use at least 16 characters. Nothing was saved.");
if ((await ask("Type it again (hidden)", { hidden: true })) !== passphrase) throw new Error("The two do not match. Nothing was saved.");

const backup = await collect(createClient(supabaseUrl, secretKey, { auth: { persistSession: false, autoRefreshToken: false } }));
const file = await save(backup, passphrase);
console.log(`\nSaved and opened again to check: ${file}\n${describe(backup)}.\n\nCopy it to another disk or a cloud drive too. A backup on this Mac alone is lost with the Mac.`);
process.exit(0);
