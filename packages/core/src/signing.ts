import { createHmac, randomUUID, timingSafeEqual } from "node:crypto";
import { jobRequest, type JobRequest } from "./domain.ts";

const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const mac = (payload: string, key: string) => createHmac("sha256", key).update(payload).digest("hex");

function requireKey(key: string) {
  if (key.length < 32) throw new Error("The worker signing key must be at least 32 characters.");
}

export function signJob(request: JobRequest, key: string, now = Date.now()) {
  requireKey(key);
  const id = randomUUID();
  const payload = JSON.stringify({ id, iat: now, ...jobRequest.parse(request) });
  return { id, kind: request.kind, payload, signature: mac(payload, key) };
}

/** Rejects anything the web app did not sign, including edited, replayed-as-new and stale requests. */
export function verifyJob(row: { id: string; kind: string; payload: string; signature: string }, key: string, now = Date.now()): JobRequest {
  requireKey(key);
  const expected = Buffer.from(mac(row.payload, key));
  const given = Buffer.from(row.signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) throw new Error("Request signature is not valid.");
  const body = JSON.parse(row.payload) as { id?: unknown; iat?: unknown };
  if (body.id !== row.id) throw new Error("Request was copied from another job.");
  if (typeof body.iat !== "number" || now - body.iat > MAX_AGE_MS || body.iat - now > 5 * 60 * 1000) throw new Error("Request is too old.");
  const request = jobRequest.parse(body);
  if (request.kind !== row.kind) throw new Error("Request kind does not match.");
  return request;
}
