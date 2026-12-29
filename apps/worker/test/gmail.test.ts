import { describe, expect, it } from "vitest";
import { buildMessage, connectGmail, GmailSignInError, mailText, packCredentials, SCOPES, TOO_MUCH } from "../src/gmail.ts";

const creds = { client_id: "1234567890-abc.apps.googleusercontent.com", client_secret: "test-only-value", refresh_token: "test-only-refresh-value", scopes: Object.values(SCOPES) as string[] };
const b64 = (s: string) => Buffer.from(s).toString("base64url");
const parse = (raw: string) => { const [head, body] = Buffer.from(raw, "base64url").toString().split("\r\n\r\n"); return { head: head!.split("\r\n"), body: Buffer.from(body!, "base64").toString() }; };
type Call = { method: string; url: URL; body: Record<string, never> & { raw?: string; labelIds?: string[]; message?: { raw: string; threadId?: string } } };
const fake = (answer: (url: URL) => [number, unknown]) => {
  const calls: Call[] = [];
  const http = (async (input: string | URL, init: RequestInit = {}) => {
    const url = new URL(String(input));
    if (url.hostname === "oauth2.googleapis.com") return Response.json({ access_token: "a", expires_in: 3600 });
    calls.push({ method: init.method!, url, body: init.body ? JSON.parse(String(init.body)) : {} });
    const [status, body] = answer(url);
    return Response.json(body, { status });
  }) as typeof fetch;
  return { calls, http };
};

describe("writing an email", () => {
  it("cannot be tricked into an extra header", () => {
    const text = buildMessage({ from: "a@x.example", to: "b@x.example\r\nBcc: evil@x.example", subject: "Hi\nBcc: evil@x.example", body: "Bcc: fine here" });
    const head = text.split("\r\n\r\n")[0]!.split("\r\n");
    expect(head.filter((l) => /^bcc/i.test(l))).toEqual([]);
    expect(head).toContain("Subject: Hi Bcc: evil@x.example");
  });
  it("keeps Indian text and long bodies intact", () => {
    const body = `${"नमस्ते, thank you. ".repeat(40)}\nDone`;
    const { head, body: read } = parse(b64(buildMessage({ from: "a@x.example", to: "b@x.example", subject: "नमस्ते", body, answers: "<1@x.example>" })));
    expect(read).toBe(body.replace("\n", "\r\n"));
    expect(head).toContain(`Subject: =?UTF-8?B?${Buffer.from("नमस्ते").toString("base64")}?=`);
    expect(head).toEqual(expect.arrayContaining(["In-Reply-To: <1@x.example>", "References: <1@x.example>"]));
  });
});

it("reads the plain version of an email, and web formatting only without one", () => {
  const plain = { mimeType: "text/plain", body: { data: b64("Hello Asha") } }, html = { mimeType: "text/html", body: { data: b64("<style>x{}</style><p>Hello <b>there</b></p>") } };
  expect(mailText({ mimeType: "multipart/mixed", parts: [{ mimeType: "multipart/alternative", parts: [plain, html] }, { mimeType: "application/pdf", body: {} }] })).toBe("Hello Asha");
  expect(mailText(html)).toMatch(/^Hello\s+there$/);
  expect(mailText(undefined)).toBe("");
});

describe("what it asks Gmail to do", () => {
  it("creates a draft in the same conversation", async () => {
    const { calls, http } = fake(() => [200, { emailAddress: "asha@x.example" }]);
    await connectGmail(creds, http).createDraft({ to: "ravi@y.example", subject: "Re: Call", body: "Yes", answers: { thread: "18c1aaaa", message_id: "<m@y.example>" } });
    const draft = calls.at(-1)!;
    expect([draft.method, draft.url.pathname, draft.body.message!.threadId]).toEqual(["POST", "/gmail/v1/users/me/drafts", "18c1aaaa"]);
    expect(parse(draft.body.message!.raw).head).toContain("To: ravi@y.example");
  });
  it("adds a reminder only to its own inbox", async () => {
    const { calls, http } = fake(() => [200, { emailAddress: "asha@x.example" }]);
    await connectGmail(creds, http).remind({ subject: "Fairlead", body: "Apply" });
    const { url, body } = calls.at(-1)!;
    expect([url.pathname, body.labelIds]).toEqual(["/gmail/v1/users/me/messages/import", ["INBOX", "UNREAD"]]);
    expect(parse(body.raw!).head.slice(0, 2)).toEqual(["From: Fairlead <asha@x.example>", "To: asha@x.example"]);
  });
  it("has no permission and no code that sends", async () => {
    expect(Object.values(SCOPES).filter((s) => TOO_MUCH.includes(s))).toEqual([]);
    const { readFileSync } = await import("node:fs");
    expect(readFileSync(new URL("../src/gmail.ts", import.meta.url), "utf8")).not.toMatch(/(messages|drafts)\/send/);
  });
  it("does nothing it was not allowed to", async () => {
    const { calls, http } = fake(() => [200, {}]);
    const gmail = connectGmail({ ...creds, scopes: [SCOPES.read] }, http);
    await expect(gmail.remind({ subject: "x", body: "x" })).rejects.toThrow("not allowed");
    await expect(gmail.createDraft({ to: "a@b.example", subject: "x", body: "x" })).rejects.toThrow("not allowed");
    await expect(gmail.read("../../settings")).rejects.toThrow("not a Gmail id");
    expect(calls).toEqual([]);
  });
  it("reads every page of results, and stops at the limit", async () => {
    const { calls, http } = fake((u) => [200, { messages: [{ id: "a" }, { id: "b" }], nextPageToken: u.searchParams.get("pageToken") ? undefined : "2" }]);
    expect(await connectGmail(creds, http).search("after:1", 10)).toHaveLength(4);
    expect(calls).toHaveLength(2);
    expect(await connectGmail(creds, http).search("after:1", 2)).toHaveLength(2);
  });
  it("tries again when Gmail is busy, and says when the sign-in ended", async () => {
    let n = 0;
    expect(await connectGmail(creds, fake(() => (n++ ? [200, { emailAddress: "a@x.example" }] : [503, {}])).http).address()).toBe("a@x.example");
    const ended = (async () => Response.json({ error: "invalid_grant" }, { status: 400 })) as unknown as typeof fetch;
    await expect(connectGmail(creds, ended).address()).rejects.toThrow(GmailSignInError);
  });
  it("packs the sign-in without characters the Keychain command would misread", () => expect(packCredentials(creds)).toMatch(/^[A-Za-z0-9+/=]+$/));
});
