import { htmlToText, parseSender, senderOk, type Mail, type MailHeader } from "@fairlead/core";
import { z } from "zod";
import { readSecret } from "./config.ts";

const scope = (name: string) => `https://www.googleapis.com/auth/${name}`;
/** Read, create drafts, and add to your own inbox. None of these can send an email. */
export const SCOPES = { read: scope("gmail.readonly"), draft: scope("gmail.drafts.create"), remind: scope("gmail.insert") } as const;
/** Any of these could send or delete, so a sign-in that includes one is refused. */
export const TOO_MUCH = ["https://mail.google.com/", ...["gmail.send", "gmail.send.self", "gmail.compose", "gmail.modify", "gmail.drafts", "gmail.messages", "gmail.messages.modify", "gmail.messages.delete"].map(scope)];
export const TOKEN_URL = "https://oauth2.googleapis.com/token";

export const credentials = z.object({ client_id: z.string().min(20), client_secret: z.string().min(10), refresh_token: z.string().min(20), scopes: z.array(z.string()) });
export type Credentials = z.infer<typeof credentials>;
/** Stored as one Keychain entry. Base64 keeps quotes out of the Keychain command. */
export const packCredentials = (c: Credentials) => Buffer.from(JSON.stringify(credentials.parse(c))).toString("base64");
export function readCredentials(): Credentials | null {
  const saved = readSecret("gmail");
  if (!saved) return null;
  const parsed = credentials.safeParse(JSON.parse(Buffer.from(saved, "base64").toString("utf8")));
  return parsed.success ? parsed.data : null;
}

export class GmailSignInError extends Error {
  constructor() {
    super("Gmail sign-in is no longer valid. Run on your Mac: npm run setup:gmail");
  }
}

export type NewMessage = { to: string; subject: string; body: string; answers?: { thread: string; message_id: string } };
export type Gmail = {
  can: { draft: boolean; remind: boolean };
  address: () => Promise<string>;
  /** Ids only, newest first. */
  search: (query: string, max: number) => Promise<string[]>;
  header: (id: string) => Promise<MailHeader & { message_id: string }>;
  read: (id: string) => Promise<Mail>;
  createDraft: (message: NewMessage) => Promise<void>;
  /** Puts an email from you to you in your own inbox. It is added there, not sent. */
  remind: (message: { subject: string; body: string }) => Promise<void>;
};

type Part = { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: { name: string; value: string }[] };
type Raw = { id: string; threadId: string; labelIds?: string[]; internalDate: string; snippet?: string; payload?: Part };

const decode = (data: string) => Buffer.from(data, "base64url").toString("utf8");
/** Prefers the plain version. Attachments are never opened. */
export function mailText(part: Part | undefined): string {
  const found = { plain: "", html: "" };
  const walk = (p: Part) => {
    if (p.body?.data && p.mimeType === "text/plain") found.plain += `${decode(p.body.data)}\n`;
    if (p.body?.data && p.mimeType === "text/html") found.html += `${decode(p.body.data)}\n`;
    p.parts?.forEach(walk);
  };
  if (part) walk(part);
  return (found.plain.trim() || htmlToText(found.html)).trim();
}

const oneLine = (s: string) => s.replace(/[\r\n\0]+/g, " ").trim();
const encodeWord = (s: string) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=`);
/** Line breaks are removed from every header, so text can never add one. */
export function buildMessage(h: { from: string; to: string; subject: string; body: string; answers?: string; date?: Date }): string {
  const lines = [
    `From: ${oneLine(h.from)}`, `To: ${oneLine(h.to)}`, `Subject: ${encodeWord(oneLine(h.subject))}`, `Date: ${(h.date ?? new Date()).toUTCString().replace("GMT", "+0000")}`,
    ...(h.answers ? [`In-Reply-To: ${oneLine(h.answers)}`, `References: ${oneLine(h.answers)}`] : []),
    "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: base64",
  ];
  return `${lines.join("\r\n")}\r\n\r\n${Buffer.from(h.body.replace(/\r?\n/g, "\r\n")).toString("base64").replace(/.{76}/g, "$&\r\n")}\r\n`;
}

export function connectGmail(c: Credentials, http: typeof fetch = fetch): Gmail {
  let token: { value: string; until: number } | null = null;
  let me: string | null = null;
  const access = async () => {
    if (token && token.until > Date.now()) return token.value;
    const res = await http(TOKEN_URL, { method: "POST", signal: AbortSignal.timeout(20_000), body: new URLSearchParams({ client_id: c.client_id, client_secret: c.client_secret, refresh_token: c.refresh_token, grant_type: "refresh_token" }) });
    const body = (await res.json().catch(() => ({}))) as { access_token?: string; expires_in?: number; error?: string };
    if (body.error === "invalid_grant" || body.error === "invalid_client" || body.error === "unauthorized_client") throw new GmailSignInError();
    if (!res.ok || !body.access_token) throw new Error(`Google sign-in did not respond as expected (${res.status}).`);
    token = { value: body.access_token, until: Date.now() + (body.expires_in ?? 3600) * 1000 - 60_000 };
    return token.value;
  };
  const api = async <T>(path: string, query: Record<string, string | string[]> = {}, body?: unknown): Promise<T> => {
    const url = new URL(`https://gmail.googleapis.com/gmail/v1/users/me/${path}`);
    for (const [k, v] of Object.entries(query)) for (const one of [v].flat()) url.searchParams.append(k, one);
    for (let attempt = 0; ; attempt++) {
      const res = await http(url, { method: body ? "POST" : "GET", signal: AbortSignal.timeout(20_000), headers: { authorization: `Bearer ${await access()}`, ...(body !== undefined && { "content-type": "application/json" }) }, ...(body !== undefined && { body: JSON.stringify(body) }) });
      if (res.ok) return (await res.json()) as T;
      if ((res.status === 429 || res.status >= 500) && attempt < 3) { await new Promise((r) => setTimeout(r, 500 * 2 ** attempt)); continue; }
      if (res.status === 401) throw new GmailSignInError();
      const reason = ((await res.json().catch(() => ({}))) as { error?: { message?: string } }).error?.message ?? "";
      throw new Error(`Gmail answered ${res.status}. ${reason}`.trim().slice(0, 300));
    }
  };
  const header = (raw: Raw) => {
    const all = raw.payload?.headers ?? [];
    const get = (name: string) => all.find((h) => h.name.toLowerCase() === name)?.value;
    const sender = parseSender(get("from") ?? "");
    return { id: raw.id, thread: raw.threadId, ...sender, subject: get("subject") ?? "", snippet: raw.snippet ?? "", received_at: new Date(Number(raw.internalDate)).toISOString(), sender_ok: senderOk(get("authentication-results"), sender.from_email), bulk: (raw.labelIds ?? []).some((l) => l === "CATEGORY_PROMOTIONS" || l === "CATEGORY_SOCIAL"), message_id: get("message-id") ?? "" };
  };
  const id = (value: string) => { if (!/^[0-9a-f]{8,32}$/.test(value)) throw new Error("That is not a Gmail id."); return value; };
  const address = async () => (me ??= (await api<{ emailAddress: string }>("profile")).emailAddress);
  const can = { draft: c.scopes.includes(SCOPES.draft), remind: c.scopes.includes(SCOPES.remind) };

  return {
    can, address,
    async search(query, max) {
      const ids: string[] = [];
      let page = "";
      do {
        const r = await api<{ messages?: { id: string }[]; nextPageToken?: string }>("messages", { q: query, maxResults: String(Math.min(500, max - ids.length)), ...(page && { pageToken: page }) });
        ids.push(...(r.messages ?? []).map((m) => m.id));
        page = r.nextPageToken ?? "";
      } while (page && ids.length < max);
      return ids;
    },
    header: async (message) => header(await api<Raw>(`messages/${id(message)}`, { format: "metadata", metadataHeaders: ["From", "Subject", "Message-ID", "Authentication-Results"] })),
    async read(message) {
      const raw = await api<Raw>(`messages/${id(message)}`, { format: "full" });
      const { message_id: _m, ...h } = header(raw);
      return { ...h, text: mailText(raw.payload) };
    },
    async createDraft(m) {
      if (!can.draft) throw new Error("Creating drafts was not allowed when Gmail was connected.");
      const raw = Buffer.from(buildMessage({ from: await address(), to: m.to, subject: m.subject, body: m.body, answers: m.answers?.message_id })).toString("base64url");
      await api("drafts", {}, { message: { raw, ...(m.answers && { threadId: id(m.answers.thread) }) } });
    },
    async remind(m) {
      if (!can.remind) throw new Error("Reminders were not allowed when Gmail was connected.");
      const own = await address();
      await api("messages/import", { neverMarkSpam: "true", internalDateSource: "receivedTime" }, { raw: Buffer.from(buildMessage({ from: `Fairlead <${own}>`, to: own, subject: m.subject, body: m.body })).toString("base64url"), labelIds: ["INBOX", "UNREAD"] });
    },
  };
}
