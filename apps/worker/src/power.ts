import { execFile, spawn } from "node:child_process";
import { promisify } from "node:util";

/** A sleeping Mac wakes for a few seconds at a time to check mail and the like, with the screen system off. */
export const fullyAwake = (state: string) => !state.includes("Capabilities are:") || /Capabilities are:.*\bGraphics\b/.test(state);

/** Whether the Mac is really in use. When it cannot tell, it says yes, so work is never held back for good. */
export const isAwake = () => promisify(execFile)("/usr/bin/pmset", ["-g", "systemstate"], { timeout: 5_000 }).then((r) => fullyAwake(r.stdout), () => true);

/** Stops the Mac from sleeping by itself until the returned function is called. Closing the lid still puts it to sleep. */
export function keepAwake(): () => void {
  if (process.platform !== "darwin") return () => {};
  // -w ends it with the worker too, so a crash cannot keep the Mac awake.
  const child = spawn("/usr/bin/caffeinate", ["-i", "-w", String(process.pid)], { stdio: "ignore" });
  child.on("error", () => {});
  return () => void child.kill();
}

/** A time limit that counts only time the Mac was awake. An ordinary timer also counts the hours it slept. */
export function awakeTimeout(ms: number, reason: Error, tick = 5_000): { signal: AbortSignal; clear: () => void } {
  const limit = new AbortController();
  let used = 0;
  let last = Date.now();
  const timer = setInterval(() => {
    const now = Date.now();
    used += Math.min(Math.max(now - last, 0), tick * 2);
    last = now;
    if (used >= ms) { clearInterval(timer); limit.abort(reason); }
  }, tick);
  return { signal: limit.signal, clear: () => clearInterval(timer) };
}
