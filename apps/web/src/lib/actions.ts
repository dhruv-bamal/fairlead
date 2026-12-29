"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { companyKey, CONTACT_KINDS, dedupeKey, DOCUMENT_KINDS, jobRequest, looksLike, profileSchema, PURPOSES, resumeContent, resumeFromProfile, ROLE_FAMILIES, roleFamily, ROUND_KINDS, STAGE_IDS, type ContactKind, type DocumentKind, type DocumentType, type JobRequest, type RoleFamily, type RoundKind, type Stage } from "@fairlead/core";
import { signJob } from "@fairlead/core/signing";
import { z } from "zod";
import { requireOwner, serverDb } from "./auth";
import { loadPlan, type JobPlan } from "./data";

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
  if (error?.code === "23505") return fail(request.kind === "mail" ? "Your email is already being read." : "A search is already running.");
  if (error?.message.includes("daily_search_limit")) return fail("Three searches already ran today. The limit protects your Claude usage.");
  if (error?.message.includes("daily_plan_limit")) return fail("Twelve plans already ran today. The limit protects your Claude usage.");
  if (error?.message.includes("daily_mail_limit")) return fail("Thirty of these already ran today. The limit protects your Claude usage.");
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

/** Research and plans are only for jobs you chose, so asking for one shortlists the job. */
export async function preparePlan(applicationId: string, opportunityId: string, kind: "strategy" | "dossier"): Promise<Result> {
  const db = await requireOwner();
  const { error } = await db.from("applications").update({ stage: "shortlisted" }).eq("id", z.uuid().parse(applicationId)).eq("stage", "discovered");
  if (error) return fail("The job could not be shortlisted. Try again.");
  return requestJob({ kind, params: { opportunity_id: opportunityId } });
}

const MESSAGE_ERRORS: Record<string, string> = {
  blank_left: "Fill in the part in [brackets] first.",
  wrong_order: "Approve the message before you mark it as sent.",
  already_sent: "A sent message cannot be changed.",
  first_message_not_sent: "Send the first message before its follow-up.",
};
const messageChange = z.object({
  subject: z.string().trim().max(200), body: z.string().trim().min(1, "The message is empty.").max(5000), contact_id: z.uuid().nullable(),
  status: z.enum(["draft", "approved", "sent", "replied", "no_reply", "dismissed"]), due_on: z.iso.date().nullable(),
}).partial();
/** Records what you decided or did. Nothing is ever sent from here. */
export async function updateMessage(id: string, change: z.input<typeof messageChange>): Promise<Result> {
  const db = await requireOwner();
  const parsed = messageChange.safeParse(change);
  if (!parsed.success) return fail(parsed.error.issues[0]!.message);
  const { data, error } = await db.from("outreach").update(parsed.data).eq("id", z.uuid().parse(id)).select("id");
  if (error || !data?.length) return fail(MESSAGE_ERRORS[error?.message ?? ""] ?? "The change was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

const newMessage = z.object({ application_id: z.uuid(), contact_id: z.uuid().nullable(), purpose: z.enum(["cold_email", "linkedin_note", "linkedin_message", "referral_request"]), subject: z.string().trim().max(200), body: z.string().trim().min(1, "Write the message first.").max(5000) });
export async function addMessage(input: z.input<typeof newMessage>): Promise<Result> {
  const db = await requireOwner();
  const parsed = newMessage.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]!.message);
  const { error } = await db.from("outreach").insert({ ...parsed.data, channel: PURPOSES[parsed.data.purpose].channel });
  if (error) return fail("The message was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

const blank = (v: unknown) => (typeof v === "string" && !v.trim() ? null : v);
const contact = z.object({
  company_id: z.uuid(), name: z.string().trim().min(2, "Give the person's name.").max(120), title: z.string().trim().max(160), kind: z.enum(Object.keys(CONTACT_KINDS) as [ContactKind, ...ContactKind[]]),
  profile_url: z.preprocess(blank, z.url({ protocol: /^https$/, error: "The profile link must start with https://" }).max(1000).nullable()),
  email: z.preprocess(blank, z.email("That email address is not valid.").max(200).nullable()),
});
export async function addContact(input: z.input<typeof contact>): Promise<Result> {
  const db = await requireOwner();
  const parsed = contact.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]!.message);
  const { error } = await db.from("contacts").insert(parsed.data);
  if (error) return fail(error.code === "23505" ? "That person is already saved for this company." : "The person was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}
export async function removeContact(id: string): Promise<Result> {
  const db = await requireOwner();
  const { error } = await db.from("contacts").update({ archived_at: new Date().toISOString() }).eq("id", z.uuid().parse(id));
  if (error) return fail("The change was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function addTask(applicationId: string, text: string, due: string | null): Promise<Result> {
  const db = await requireOwner();
  const parsed = z.object({ text: z.string().trim().min(1, "Write the step first.").max(300), due_on: z.iso.date().nullable() }).safeParse({ text, due_on: due });
  if (!parsed.success) return fail(parsed.error.issues[0]!.message);
  const { error } = await db.from("application_tasks").insert({ ...parsed.data, application_id: z.uuid().parse(applicationId) });
  if (error) return fail("The step was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}
export async function updateTask(id: string, change: "done" | "reopen" | "dismiss"): Promise<Result> {
  const db = await requireOwner();
  const now = new Date().toISOString();
  const { error } = await db.from("application_tasks").update(change === "dismiss" ? { dismissed_at: now } : { done_at: change === "done" ? now : null }).eq("id", z.uuid().parse(id));
  if (error) return fail("The change was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

const roundDetails = z.object({
  kind: z.enum(Object.keys(ROUND_KINDS) as [RoundKind, ...RoundKind[]]), name: z.string().trim().max(120), on_date: z.preprocess(blank, z.iso.date("That date is not valid.").nullable()),
  at_time: z.preprocess(blank, z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:\d\d)?$/, "That time is not valid.").nullable()), place: z.string().trim().max(500), notes: z.string().trim().max(5000),
}).refine((r) => !r.at_time || r.on_date, "Choose the date as well.");
/** Adds a round, or changes one. The database moves the job forward and writes the history. */
export async function saveRound(target: { application: string } | { round: string }, input: z.input<typeof roundDetails>): Promise<Result> {
  const db = await requireOwner();
  const parsed = roundDetails.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]!.message);
  const { data, error } = await ("round" in target
    ? db.from("interviews").update(parsed.data).eq("id", z.uuid().parse(target.round)).select("id")
    : db.from("interviews").insert({ ...parsed.data, application_id: z.uuid().parse(target.application) }).select("id"));
  if (error || !data?.length) return fail("The round was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true, id: data[0]!.id };
}
const outcome = z.object({
  result: z.enum(["waiting", "passed", "not_passed"]), rating: z.number().int().min(1).max(5).nullable(),
  asked: z.string().trim().max(5000), went_well: z.string().trim().max(5000), to_improve: z.string().trim().max(5000),
  weak_topics: z.array(z.string().trim().min(1).max(48, "Keep each topic short.")).max(12, "Twelve topics are enough."),
});
export async function finishRound(id: string, input: z.input<typeof outcome>): Promise<Result> {
  const db = await requireOwner();
  const parsed = outcome.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]!.message);
  const { data, error } = await db.from("interviews").update({ ...parsed.data, status: "done" }).eq("id", z.uuid().parse(id)).select("id");
  if (error || !data?.length) return fail("Your notes were not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}
/** Cancels a round, or plans it again. What you wrote about it stays. */
export async function setRoundStatus(id: string, status: "cancelled" | "planned"): Promise<Result> {
  const db = await requireOwner();
  const { data, error } = await db.from("interviews").update({ status: z.enum(["cancelled", "planned"]).parse(status) }).eq("id", z.uuid().parse(id)).select("id");
  if (error || !data?.length) return fail("The change was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

const savedFile = z.object({
  application_id: z.uuid(), kind: z.enum(Object.keys(DOCUMENT_KINDS) as [DocumentKind, ...DocumentKind[]]), title: z.string().trim().min(1, "Give it a name.").max(200),
  file_path: z.string().regex(/^[0-9a-f-]{36}\.(pdf|docx|png|jpg|txt)$/), file_name: z.string().trim().min(1).max(200),
});
/** Records a file the browser has just stored. Its first bytes must match its type, or it is removed. */
export async function registerDocument(input: z.input<typeof savedFile>): Promise<Result> {
  const db = await requireOwner();
  const parsed = savedFile.safeParse(input);
  if (!parsed.success) return fail(parsed.error.issues[0]!.message);
  const { file_path } = parsed.data;
  const store = db.storage.from("documents");
  const { data: file } = await store.download(file_path);
  const drop = async (message: string) => { await store.remove([file_path]); return fail(message); };
  if (!file || !file.size || !looksLike(file_path.split(".")[1] as DocumentType, new Uint8Array(await file.slice(0, 4096).arrayBuffer()))) return drop("That file does not match its type.");
  const { error } = await db.from("documents").insert({ ...parsed.data, bytes: file.size });
  if (error) return drop("The file was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}
/** Removes the file for good, then its entry. The history keeps the name. */
export async function deleteDocument(id: string): Promise<Result> {
  const db = await requireOwner();
  const { data: doc } = await db.from("documents").select("file_path").eq("id", z.uuid().parse(id)).maybeSingle();
  if (!doc) return fail("That document is already gone.");
  const { error: kept } = await db.storage.from("documents").remove([doc.file_path]);
  const { error } = kept ? { error: kept } : await db.from("documents").delete().eq("id", id);
  if (error) return fail("The document was not deleted. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

/** What you decided about an email. The database applies it to the job in one step. */
export async function decideEmail(id: string, action: "confirm" | "dismiss" | "undo", application: string | null, stage: Stage | null): Promise<Result> {
  const db = await requireOwner();
  const parsed = z.object({ p_email: z.uuid(), p_action: z.enum(["confirm", "dismiss", "undo"]), p_application: z.uuid().nullable(), p_stage: z.enum(STAGE_IDS).nullable() })
    .safeParse({ p_email: id, p_action: action, p_application: application, p_stage: stage });
  if (!parsed.success) return fail("That change is not valid.");
  if (action === "confirm" && !application) return fail("Choose the job first.");
  const { error } = await db.rpc("decide_email", parsed.data);
  if (error) return fail(error.message === "wrong_order" ? "This email was already handled. Reload the page." : "The change was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Your own answer about an email and every copy of it. Later emails from the same sender follow it. */
export async function markSpam(id: string, spam: boolean): Promise<Result> {
  const db = await requireOwner();
  const parsed = z.object({ p_email: z.uuid(), p_spam: z.boolean() }).safeParse({ p_email: id, p_spam: spam });
  if (!parsed.success) return fail("That change is not valid.");
  const { error } = await db.rpc("mark_spam", parsed.data);
  if (error) return fail(error.message === "unknown_email" ? "This email was already handled. Reload the page." : "The change was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

const emailJob = z.object({ company: z.string().trim().min(2, "Enter the company.").max(120), title: z.string().trim().min(2, "Enter the role.").max(200) });
/** For an application you made somewhere else. Saves the job and records the email on it. */
export async function addEmailJob(id: string, job: z.input<typeof emailJob>, stage: Stage | null): Promise<Result> {
  const db = await requireOwner();
  const parsed = emailJob.safeParse(job);
  if (!parsed.success) return fail(parsed.error.issues[0]!.message);
  const { company, title } = parsed.data;
  const { error } = await db.rpc("add_email_job", {
    p_email: z.uuid().parse(id), p_stage: z.enum(STAGE_IDS).nullable().parse(stage),
    p: { company, title, company_key: companyKey(company), dedupe_key: dedupeKey(company, title, null), role_family: roleFamily(title) ?? "other" },
  });
  if (error) return fail(error.message === "wrong_order" ? "This email was already handled. Reload the page." : error.message === "invalid_job" ? "Enter the company and the role in English letters." : "The job was not added. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

export async function updateMailSettings(change: { daily_check?: boolean; reminders?: boolean }): Promise<Result> {
  const db = await requireOwner();
  const parsed = z.strictObject({ daily_check: z.boolean(), reminders: z.boolean() }).partial().safeParse(change);
  if (!parsed.success) return fail("That change is not valid.");
  const { error } = await db.from("mail_state").update(parsed.data).eq("id", true);
  if (error) return fail("The change was not saved. Try again.");
  revalidatePath("/", "layout");
  return { ok: true };
}

/** Everything the job panel shows about applying. Loaded when the panel opens. */
export async function getPlan(opportunityId: string, applicationId: string): Promise<JobPlan> {
  return loadPlan(z.uuid().parse(opportunityId), z.uuid().parse(applicationId));
}
