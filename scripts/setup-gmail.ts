// Connects Gmail to the worker on this Mac. The sign-in stays in this Mac's Keychain and is never uploaded.
import { execFile, spawnSync } from "node:child_process";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { connectGmail, packCredentials, readCredentials, SCOPES, TOKEN_URL, TOO_MUCH } from "../apps/worker/src/gmail.ts";
import { ask } from "./ask.ts";
import { saveSecret } from "./keychain.ts";

process.on("uncaughtException", (e) => { console.error(`\n${e.message}`); process.exit(1); });

if (process.argv.includes("--disconnect")) {
  const saved = readCredentials();
  if (!saved) { console.log("Gmail is not connected."); process.exit(0); }
  const res = await fetch("https://oauth2.googleapis.com/revoke", { method: "POST", body: new URLSearchParams({ token: saved.refresh_token }) });
  spawnSync("/usr/bin/security", ["delete-generic-password", "-s", "fairlead", "-a", "gmail"], { stdio: "ignore" });
  console.log(res.ok ? "Gmail is disconnected, and Google has cancelled the access." : "The sign-in was removed from this Mac, but Google did not confirm. Check https://myaccount.google.com/connections");
  process.exit(0);
}

let client = readCredentials();
if (!client || process.argv.includes("--new-client")) {
  console.log(`Follow "Connect Gmail" in docs/setup.md to create a Google client, then paste its two values here.\n`);
  const client_id = await ask("Client ID");
  if (!/^[\w-]+\.apps\.googleusercontent\.com$/.test(client_id)) throw new Error("That is not a client ID. It ends with .apps.googleusercontent.com");
  const client_secret = await ask("Client secret (nothing appears as you paste)", { hidden: true });
  if (!/^[\w-]{10,}$/.test(client_secret)) throw new Error("That is not a client secret. Copy it again.");
  client = { client_id, client_secret, refresh_token: "", scopes: [] };
}

const secret = () => randomBytes(32).toString("base64url");
const [state, verifier] = [secret(), secret()];
const server = createServer();
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
const redirect_uri = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
const link = (scopes: string[]) => `https://accounts.google.com/o/oauth2/v2/auth?${new URLSearchParams({
  client_id: client.client_id, redirect_uri, response_type: "code", scope: scopes.join(" "), state,
  code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256", access_type: "offline", prompt: "consent",
})}`;

// The draft-only permission is new. If Google does not offer it to this client, go on without it instead of asking for one that can send.
const refused = async (scopes: string[]) => /error/i.test((await fetch(link(scopes), { redirect: "manual" })).headers.get("location") ?? "");
let wanted: string[] = process.argv.includes("--without-drafts") ? [SCOPES.read, SCOPES.remind] : Object.values(SCOPES);
if (await refused(wanted)) {
  wanted = [SCOPES.read, SCOPES.remind];
  if (await refused(wanted)) throw new Error("Google refused this client. Check that the Gmail API is turned on and that the client type is Desktop app.");
  console.log("Google does not offer the draft-only permission to this client, so messages will open in Gmail for you to paste instead.");
}

const code = new Promise<string>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("No answer from Google after 10 minutes. Run this again.")), 600_000);
  server.on("request", (req, res) => {
    const url = new URL(req.url ?? "/", redirect_uri);
    const given = Buffer.from(url.searchParams.get("state") ?? "");
    if (url.pathname !== "/" || given.length !== state.length || !timingSafeEqual(given, Buffer.from(state))) return void res.writeHead(404).end();
    clearTimeout(timer);
    const value = url.searchParams.get("code");
    res.writeHead(200, { "content-type": "text/plain; charset=utf-8", "referrer-policy": "no-referrer" }).end(value ? "Google has answered. Go back to the terminal." : "Gmail was not connected. Go back to the terminal.");
    if (value) resolve(value);
    else reject(new Error("You did not allow access, so Gmail is not connected."));
  });
});
console.log("\nYour browser will open Google. Sign in with the address on your resume, and tick every box.");
console.log("Fairlead asks to read your email, create drafts and add its reminder to your inbox. It cannot send email.");
if (wanted.includes(SCOPES.draft)) console.log("If Google shows an error about a scope, press Control-C and run: npm run setup:gmail -- --without-drafts");
console.log("");
execFile("open", [link(wanted)]);
const answer = await code.finally(() => server.close());

const res = await fetch(TOKEN_URL, { method: "POST", body: new URLSearchParams({ client_id: client.client_id, client_secret: client.client_secret, code: answer, code_verifier: verifier, grant_type: "authorization_code", redirect_uri }) });
const token = (await res.json()) as { refresh_token?: string; scope?: string; error?: string; error_description?: string };
if (!res.ok || !token.refresh_token) throw new Error(`Google did not complete the sign-in: ${token.error_description ?? token.error ?? res.status}`);
const scopes = (token.scope ?? "").split(" ");
if (scopes.some((s) => TOO_MUCH.includes(s))) throw new Error("Google gave more access than Fairlead asked for, so nothing was saved. Create a new client only for Fairlead.");
if (!scopes.includes(SCOPES.read)) throw new Error("Reading email was not ticked, so nothing was saved. Run this again and tick every box.");
const saved = { client_id: client.client_id, client_secret: client.client_secret, refresh_token: token.refresh_token, scopes };
const address = await connectGmail(saved).address();
saveSecret("gmail", packCredentials(saved));
console.log(`Connected ${address}. The app shows it within a minute, while the worker is running.`);
if (!scopes.includes(SCOPES.draft)) console.log("Creating drafts is off.");
if (!scopes.includes(SCOPES.remind)) console.log("Daily reminders are off.");
process.exit(0);
