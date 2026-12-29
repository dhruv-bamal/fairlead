// Reads, locks, opens and puts back a copy of everything. The two commands around it only talk to you.
import { createCipheriv, createDecipheriv, randomBytes, scryptSync } from "node:crypto";
import { isDeepStrictEqual, promisify } from "node:util";
import { gunzip, gzip } from "node:zlib";
import type { SupabaseClient } from "@supabase/supabase-js";

type Row = Record<string, unknown>;
export type Tables = Record<string, Row[]>;
export type Backup = { app: "fairlead"; format: 1; made_at: string; tables: Tables; files: { bucket: Bucket; path: string; type: string; data: string }[] };
const BUCKETS = ["resumes", "documents"] as const;
type Bucket = (typeof BUCKETS)[number];

// File: name and version, salt, nonce, then the locked data and its seal. A changed byte anywhere makes it unreadable.
const HEAD = Buffer.from("FAIRLEAD-BACKUP-1\n");
const [SALT, NONCE, SEAL] = [16, 12, 16];
/** Slow on purpose, about half a second and 128 MB for each guess at the passphrase. */
const key = (passphrase: string, salt: Buffer) => scryptSync(passphrase.normalize("NFKC"), salt, 32, { N: 2 ** 17, r: 8, p: 1, maxmem: 256 * 2 ** 20 });

export async function lock(backup: Backup, passphrase: string): Promise<Buffer> {
  const [salt, nonce] = [randomBytes(SALT), randomBytes(NONCE)];
  const head = Buffer.concat([HEAD, salt, nonce]);
  const cipher = createCipheriv("aes-256-gcm", key(passphrase, salt), nonce).setAAD(head);
  const body = cipher.update(await promisify(gzip)(JSON.stringify(backup)));
  return Buffer.concat([head, body, cipher.final(), cipher.getAuthTag()]);
}

export async function unlock(file: Buffer, passphrase: string): Promise<Backup> {
  const start = HEAD.length + SALT + NONCE;
  if (!file.subarray(0, HEAD.length).equals(HEAD) || file.length <= start + SEAL) throw new Error("That is not a Fairlead backup.");
  const head = file.subarray(0, start);
  const decipher = createDecipheriv("aes-256-gcm", key(passphrase, head.subarray(HEAD.length, HEAD.length + SALT)), head.subarray(HEAD.length + SALT), { authTagLength: SEAL }).setAAD(head).setAuthTag(file.subarray(-SEAL));
  let plain: Buffer;
  try {
    plain = Buffer.concat([decipher.update(file.subarray(start, -SEAL)), decipher.final()]);
  } catch {
    throw new Error("Wrong passphrase, or the file is damaged.");
  }
  return JSON.parse((await promisify(gunzip)(plain)).toString("utf8")) as Backup;
}

const stop = (what: string, error: { message: string } | null) => {
  if (error?.message.includes("run_active")) throw new Error("Your Mac is working on something. Wait until it finishes, or stop it in the app, then try again.");
  if (error?.message.includes("backup_is_newer")) throw new Error("This backup was made by a newer version of Fairlead. Update the database first: npx supabase db push");
  if (error) throw new Error(`${what}: ${error.message}`);
};
const readTables = async (db: SupabaseClient): Promise<Tables> => {
  const { data, error } = await db.rpc("backup_data");
  stop("The data could not be read", error);
  return data as Tables;
};
const named = (tables: Tables) => BUCKETS.flatMap((bucket) => tables[bucket]!.flatMap((r) => (typeof r.file_path === "string" ? [{ bucket, path: r.file_path }] : [])));

export async function collect(db: SupabaseClient): Promise<Backup> {
  const tables = await readTables(db);
  const files: Backup["files"] = [];
  for (const { bucket, path } of named(tables)) {
    const { data, error } = await db.storage.from(bucket).download(path);
    stop(`A file in ${bucket} could not be read, so no backup was made`, error);
    files.push({ bucket, path, type: data!.type, data: Buffer.from(await data!.arrayBuffer()).toString("base64") });
  }
  return { app: "fairlead", format: 1, made_at: new Date().toISOString(), tables, files };
}

/** Replaces everything in the app, then reads it all again to prove it matches. */
export async function putBack(db: SupabaseClient, backup: Backup): Promise<void> {
  const before = named(await readTables(db));
  // Files go first. If one fails, the data in the app is still untouched.
  for (const f of backup.files) {
    const { error } = await db.storage.from(f.bucket).upload(f.path, Buffer.from(f.data, "base64"), { contentType: f.type, upsert: true });
    stop("A file could not be saved, so your data was not changed", error);
  }
  const { error } = await db.rpc("restore_data", { p_tables: backup.tables });
  stop("The restore was refused and your data was not changed", error);

  const now = await collect(db);
  const wrong = Object.keys(backup.tables).filter((t) => !same(t, backup.tables[t]!, now.tables[t] ?? []));
  const byPath = (b: Backup) => b.files.map((f) => `${f.bucket}/${f.path} ${f.data}`).sort();
  if (!isDeepStrictEqual(byPath(backup), byPath(now))) wrong.push("files");
  if (wrong.length) throw new Error(`The restore finished, but these do not match the backup: ${wrong.join(", ")}`);
  // Only now, when everything is back, are files that no longer belong to anything removed.
  const kept = new Set(backup.files.map((f) => `${f.bucket}/${f.path}`));
  for (const bucket of BUCKETS) {
    const extra = before.filter((f) => f.bucket === bucket && !kept.has(`${bucket}/${f.path}`)).map((f) => f.path);
    if (extra.length) stop("Everything was restored, but an old file could not be removed", (await db.storage.from(bucket).remove(extra)).error);
  }
}

/** Compares what the backup holds. A newer database may have more columns, and waiting requests are cancelled on purpose. */
function same(table: string, want: Row[], have: Row[]): boolean {
  if (table === "mail_state") return true;
  const id = (r: Row) => JSON.stringify(r.id ?? [r.ats, r.slug, r.opportunity_id, r.url]);
  const found = new Map(have.map((r) => [id(r), r]));
  return want.length === have.length && want.every((w) => {
    const h = found.get(id(w));
    if (!h) return false;
    const waiting = table === "agent_jobs" && ["queued", "running"].includes(String(w.status));
    return Object.keys(w).every((k) => (waiting && ["status", "finished_at", "error"].includes(k)) || isDeepStrictEqual(w[k], h[k]));
  });
}

const COUNTED = { opportunities: "jobs", companies: "companies", resumes: "resumes", interviews: "interviews and tests", outreach: "messages", emails: "emails", documents: "documents" } as const;
export const describe = (b: Pick<Backup, "tables" | "files">) => `${Object.entries(COUNTED).map(([t, name]) => `${name} ${b.tables[t]!.length}`).join(", ")}, files ${b.files.length}, profile ${b.tables.profile!.length ? "yes" : "no"}`;
export const isEmpty = (t: Tables) => ["profile", ...Object.keys(COUNTED)].every((name) => !t[name]!.length);
