const SECRET = /(eyJ[\w-]+\.[\w-]+\.[\w-]+|sk-ant-[\w-]+|sb_(secret|publishable)_[\w-]+|[\w.+-]+@[\w-]+\.[\w.]+)/g;

export const redact = (s: string) => s.replace(SECRET, "[redacted]");

export function log(level: "info" | "warn" | "error", event: string, data: Record<string, unknown> = {}) {
  const line = redact(JSON.stringify({ at: new Date().toISOString(), level, event, ...data }));
  (level === "error" ? process.stderr : process.stdout).write(line + "\n");
}

export const errorText = (e: unknown) => redact(e instanceof Error ? e.message : typeof e === "object" ? JSON.stringify(e) : String(e));
