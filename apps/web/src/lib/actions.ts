"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { jobRequest, profileSchema, resumeContent, resumeFromProfile, ROLE_FAMILIES, STAGE_IDS, type JobRequest, type RoleFamily } from "@fairlead/core";
import { signJob } from "@fairlead/core/signing";
import { z } from "zod";
import { requireOwner, serverDb } from "./auth";

export type Result = { ok: true; id?: string } | { ok: false; message: string };
const fail = (message: string): Result => ({ ok: false, message });

export async function signIn(_: string | null, form: FormData): Promise<string | null> {
  const input = z.object({ email: z.email(), password: z.string().min(1).max(200) }).safeParse(Object.fromEntries(form));
  const wrong = "That email and password do not match.";
  if (!input.success) return wrong;
  const db = await serverDb();
  const { error } = await db.auth.signInWithPassword(input.data);
  if (error) return error.status === 429 ? "Too many attempts. Wait a few minutes, then try again." : error.status && error.status >= 500 ? "Sign-in is not responding. Try again in a minute." : wrong;
  const { data: role } = await db.rpc("current_app_role");
  if (role !== "owner") {
    await db.auth.signOut();
    return wrong;
  }
  redirect("/");
}

export async function signOut() {
  await (await serverDb()).auth.signOut();
  redirect("/login");
}

/** The only way to give the Mac work: typed, validated and signed. */
export async function requestJob(request: JobRequest): Promise<Result> {
  const db = await requireOwner();
  const parsed = jobRequest.safeParse(request);
  if (!parsed.success) return fail(parsed.error.issues[0]?.message ?? "That request is not valid.");
  const key = process.env.WORKER_SIGNING_KEY;
  if (!key) return fail("WORKER_SIGNING_KEY is not set on the server.");
  const job = signJob(parsed.data, key);
  const { error } = await db.from("agent_jobs").insert(job);
  if (error?.code === "23505") return fail("A search is already running.");
  if (error?.message.includes("daily_search_limit")) return fail("Three searches already ran today. The limit protects your Claude usage.");
  if (error) return fail("The request could not be saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true, id: job.id };
}

export async function cancelJob(id: string): Promise<Result> {
  const db = await requireOwner();
  const { error } = await db.rpc("cancel_job", { p_job: z.uuid().parse(id) });
  revalidatePath("/", "layout");
  return error ? fail("The run could not be stopped.") : { ok: true };
}

const patch = z
  .object({
    stage: z.enum(STAGE_IDS),
    board_rank: z.number(),
    notes: z.string().max(20000),
    next_action: z.string().trim().max(300).nullable(),
    next_action_due: z.iso.date().nullable(),
    resume_id: z.uuid().nullable(),
  })
  .partial();

export async function updateApplication(id: string, change: z.input<typeof patch>): Promise<Result> {
  const db = await requireOwner();
  const parsed = patch.safeParse(change);
  if (!parsed.success) return fail("That change is not valid.");
  const { data, error } = await db.from("applications").update(parsed.data).eq("id", z.uuid().parse(id)).select("id");
  if (error || !data?.length) return fail("The change was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function getHistory(applicationId: string) {
  const db = await requireOwner();
  const { data } = await db.from("application_events").select("id, kind, from_stage, to_stage, detail, actor, created_at").eq("application_id", z.uuid().parse(applicationId)).order("id", { ascending: false }).limit(100);
  return data ?? [];
}

export async function saveProfile(input: unknown): Promise<Result> {
  const db = await requireOwner();
  const parsed = profileSchema.safeParse(input);
  if (!parsed.success) {
    const issue = parsed.error.issues[0]!;
    return fail(`${issue.path.join(" › ")}: ${issue.message}`);
  }
  const { error } = await db.from("profile").upsert({ id: true, data: parsed.data });
  if (error) return fail("Your profile was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Copies the whole profile into a new resume version. Works while the Mac is off. */
export async function createProfileResume(): Promise<Result> {
  const db = await requireOwner();
  const { data } = await db.from("profile").select("data, version").maybeSingle();
  if (!data) return fail("Add your profile first.");
  const { data: row, error } = await db.from("resumes")
    .insert({ kind: "profile", title: "Full profile", content: resumeFromProfile(profileSchema.parse(data.data)), profile_version: data.version, author: "profile" }).select("id").single();
  if (error) return fail("The resume was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true, id: row.id };
}

/** Saves your edits as the next version. The version you started from stays as it was. */
export async function saveResumeEdit(parentId: string, input: unknown): Promise<Result> {
  const db = await requireOwner();
  const parsed = resumeContent.safeParse(input);
  if (!parsed.success) return fail(`${parsed.error.issues[0]!.path.join(" › ")}: ${parsed.error.issues[0]!.message}`);
  const { data: parent } = await db.from("resumes").select("kind, title, role_family, opportunity_id, profile_version, detail, content").eq("id", z.uuid().parse(parentId)).maybeSingle();
  if (!parent?.content) return fail("That resume cannot be edited here.");
  const { data: row, error } = await db.from("resumes").insert({ ...parent, parent_id: parentId, content: parsed.data, author: "owner" }).select("id").single();
  if (error) return fail("Your changes were not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true, id: row.id };
}

export async function archiveResume(id: string, archived: boolean): Promise<Result> {
  const db = await requireOwner();
  const { error } = await db.from("resumes").update({ archived_at: archived ? new Date().toISOString() : null }).eq("id", z.uuid().parse(id));
  if (error) return fail("The change was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

const upload = z.object({
  path: z.string().regex(/^[0-9a-f-]{36}\.(pdf|docx)$/),
  fileName: z.string().trim().min(1).max(200),
  title: z.string().trim().min(1, "Give it a name.").max(200),
  role_family: z.enum(Object.keys(ROLE_FAMILIES) as [RoleFamily, ...RoleFamily[]]).nullable(),
});
/** Records a file the browser has just stored. The file's first bytes must match its type, or it is removed. */
export async function registerUpload(input: z.input<typeof upload>): Promise<Result> {
  const db = await requireOwner();
  const parsed = upload.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]!.message);
  const { path, fileName, title, role_family } = parsed.data;
  const store = db.storage.from("resumes");
  const { data: file } = await store.download(path);
  const start = file ? Buffer.from(await file.slice(0, 5).arrayBuffer()).toString("latin1") : "";
  if (!(path.endsWith(".pdf") ? start === "%PDF-" : start.startsWith("PK\u0003\u0004"))) {
    await store.remove([path]);
    return fail("That file is not a readable PDF or Word document.");
  }
  const { data: row, error } = await db.from("resumes").insert({ kind: "upload", title, role_family, file_path: path, file_name: fileName, author: "owner" }).select("id").single();
  if (error) {
    await store.remove([path]);
    return fail("The file was not saved. Try again.");
  }
  revalidatePath("/", "layout");
  return { ok: true, id: row.id };
}
