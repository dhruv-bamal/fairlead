import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import { lock, unlock, type Backup } from "./backup-file.ts";

/** Writes a new file, never over an old one, and opens it again before calling it saved. */
export async function save(backup: Backup, passphrase: string, name = "fairlead"): Promise<string> {
  const dir = join(homedir(), "Fairlead Backups");
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const file = join(dir, `${name}-${new Date().toLocaleString("sv-SE").replace(" ", "-").replaceAll(":", "")}.backup`);
  writeFileSync(file, await lock(backup, passphrase), { mode: 0o600, flag: "wx" });
  if (!isDeepStrictEqual(await unlock(readFileSync(file), passphrase), JSON.parse(JSON.stringify(backup)))) throw new Error(`The backup could not be read back. Do not rely on ${file}`);
  return file;
}
