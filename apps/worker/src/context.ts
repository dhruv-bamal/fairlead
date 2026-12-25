import type { GetJson } from "@fairlead/core";
import type { RunClaude, Usage } from "./claude.ts";
import type { Db } from "./db.ts";

export type EventKind = "stage" | "search" | "fetch" | "board" | "found" | "duplicate" | "rejected" | "verify" | "match" | "quota" | "error";

/** Everything a job needs, passed in so tests can replace the network and Claude. */
export type JobContext = {
  jobId: string;
  db: Db;
  runClaude: RunClaude;
  getJson: GetJson;
  getPageText: (url: string) => Promise<{ status: number; text: string; links?: string[] }>;
  emit: (kind: EventKind, message: string, url?: string) => void;
  onQuota: (info: unknown) => void;
  signal: AbortSignal;
  usage: Usage[];
};
