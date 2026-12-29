import type { Job, Round } from "./data";

const TZ = "Asia/Kolkata";
export const today = (at = new Date()) => at.toLocaleDateString("en-CA", { timeZone: TZ });
export const dayLabel = (iso: string) =>
  new Date(iso.length === 10 ? `${iso}T00:00:00+05:30` : iso).toLocaleDateString("en-IN", { timeZone: TZ, day: "numeric", month: "short" });
export const timeLabel = (iso: string) => new Date(iso).toLocaleTimeString("en-IN", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
export const stamp = (iso: string) => new Date(iso).toLocaleString("en-IN", { timeZone: TZ, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });

export function pay(job: Pick<Job, "comp_min" | "comp_max" | "comp_currency" | "comp_period">): string | null {
  const { comp_min: lo, comp_max: hi, comp_currency: cur, comp_period: per } = job;
  const values = [lo, hi].filter((n): n is number => n != null);
  if (!values.length) return null;
  const range = [...new Set(values)];
  if (cur === "INR" && per === "year") return `₹${range.map((n) => +(n / 100_000).toFixed(1)).join("–")} LPA`;
  if (cur === "INR") return `₹${range.map((n) => (n >= 1000 ? `${+(n / 1000).toFixed(1)}k` : n)).join("–")}${per === "month" ? "/mo" : ""}`;
  return `${cur ?? ""} ${range.map((n) => n.toLocaleString("en-US")).join("–")}${per ? `/${per === "month" ? "mo" : "yr"}` : ""}`.trim();
}

/** Monthly rupees, so internships and yearly salaries can be filtered together. */
export function monthlyInr(job: Pick<Job, "comp_min" | "comp_max" | "comp_currency" | "comp_period">): number | null {
  const top = job.comp_max ?? job.comp_min;
  if (top == null || job.comp_currency !== "INR") return null;
  return job.comp_period === "year" ? top / 12 : top;
}

/** "15:30:00" as 3:30 pm. */
export const clockLabel = (time: string) => { const [h, m] = time.split(":").map(Number) as [number, number]; return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "am" : "pm"}`; };
export const weekdayLabel = (day: string) => new Date(`${day}T00:00:00+05:30`).toLocaleDateString("en-IN", { timeZone: TZ, weekday: "short", day: "numeric", month: "short" });
/** The day and time of an interview, or the last moment for a test. */
export const whenLabel = (r: Pick<Round, "kind" | "on_date" | "at_time">) =>
  r.on_date ? `${r.kind === "assessment" ? "Finish by " : ""}${weekdayLabel(r.on_date)}${r.at_time ? `, ${clockLabel(r.at_time)}` : ""}` : "No date yet";
/** What each kind of work on the Mac is called. */
export const JOB_NAMES: Record<string, string> = { discover: "Search", import: "Pasted job", match: "Scoring", verify: "Vacancy check", resume: "Resume", dossier: "Company research", strategy: "Application plan", prepare: "Interview preparation", mail: "Email sync", reply: "Reply draft", gmail_draft: "Copy to Gmail", daily: "Daily check" };

const WORDS: Record<string, string> = {
  internship: "Internship", full_time: "Full-time", contract: "Contract", onsite: "On-site", hybrid: "Hybrid", remote: "Remote",
  direct_application: "Apply directly", referral: "Ask for a referral", recruiter_outreach: "Message the recruiter",
  hiring_manager_outreach: "Message the hiring manager", founder_outreach: "Message the founder",
  long_shot: "Long shot", reasonable: "Reasonable", strong: "Strong", yes: "Yes", no: "No", likely: "Likely", unclear: "Unclear",
};
export const word = (w: string) => WORDS[w] ?? w;
