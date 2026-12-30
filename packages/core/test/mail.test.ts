import { describe, expect, it } from "vitest";
import { dailyDigest, gradeMail, hideCodes, jobInEmail, parseSender, senderOk, worthReading, type DailyItems, type Mail, type MailClaim, type MailJob } from "../src/index.ts";

const job = (over: Partial<MailJob> = {}): MailJob => ({ id: "a1", title: "Backend Intern", company: "Beacon AI", website: "https://www.beacon.example", stage: "applied", people: ["ravi@beacon.example"], wrote_to: [], ...over });
const other = job({ id: "a2", title: "Data Intern", company: "Kite (formerly Paper Boat)", website: null, people: [] });
const mail = (over: Partial<Mail> = {}): Mail => ({ id: "18c1", thread: "18c1", from_name: "Beacon AI", from_email: "no-reply@us.greenhouse-mail.io", subject: "Your application to Beacon AI", snippet: "", received_at: "2026-12-25T05:00:00Z", sender_ok: true, bulk: false, text: "Thank you for applying to Beacon AI for Backend Intern. We will be in touch.", ...over });
const claim = (over: Partial<MailClaim> = {}): MailClaim => ({ n: 1, kind: "confirmation", application_id: "a1", summary: "Beacon AI received your application.", quote: "Thank you for applying to Beacon AI for Backend Intern.", clear: true, ...over });
const grade = (c: Partial<MailClaim>, m: Partial<Mail> = {}, jobs = [job({ stage: "preparing" }), other]) => gradeMail(claim(c), mail(m), jobs);

describe("which emails are read", () => {
  const read = (over: Partial<Mail>) => worthReading(mail({ subject: "Hello", from_email: "someone@else.example", from_name: "", ...over }), [job(), other]);
  it.each([
    { subject: "Your application was sent to Kite", from_email: "jobs-noreply@linkedin.com" }, { from_email: "ravi@beacon.example" }, { from_email: "hr@mail.beacon.example" },
    { from_email: "no-reply@ashbyhq.com" }, { subject: "Interview availability" }, { from_name: "Rohit from Paper Boat", subject: "Quick chat?" }, { from_email: "asha@paper-boat.in" }, { snippet: "We have decided to move ahead with other candidates" },
  ])("reads %o", (m) => expect(read(m)).toBe(true));
  it.each([
    { subject: "Lunch on Sunday?" }, { subject: "Your verification code is 482913", from_email: "no-reply@ashbyhq.com" }, { subject: "Rs 500 debited", snippet: "your application" },
    { subject: "12 new internships for you", from_email: "alerts@internshala.com" }, { subject: "Job alert: interview prep", from_email: "jobalerts-noreply@linkedin.com" },
    { subject: "Reset your password", from_email: "hr@beacon.example" }, { subject: "Interview", from_email: "" }, { from_email: "x@notbeacon.example" },
    { subject: "Crack your next interview", bulk: true }, { subject: "Beacon AI turns two", bulk: true },
  ])("leaves alone %o", (m) => expect(read(m)).toBe(false));
});

it("hides logins from Claude, and leaves the rest", () => expect(hideCodes("Username: asha. Password: Kx9#pl2 OTP is 482913. Read the coding test password policy by 30 December.")).toBe("Username: asha. Password [removed] OTP [removed] Read the coding test password policy by 30 December."));

describe("codes in every order", () => {
  it.each([
    ["Use 483920 as your verification code.", "Use [removed] as your verification code."],
    ["483920 is your OTP.", "[removed] is your OTP."],
    ["Password: hunter", "Password [removed]"],
    ["Passcode: 482 913", "Passcode [removed]"],
    ["Password is: hunter", "Password [removed]"],
    ["OTP is 482-913.", "OTP [removed]"],
    ["Your OTP for the Kite test is 482913.", "Your OTP for the Kite test is [removed]."],
    ["K7X9P2 is the login code", "[removed] is the login code"],
  ])("hides %s", (text, safe) => expect(hideCodes(text)).toBe(safe));
  it.each([
    "Read the coding test password policy by 30 December.", "A password is required on 30 December 2026.", "Your interview is on 30 December 2026 at 3 pm. Bring your laptop.",
    "We received 1200 applications as the security team grew.", "Application 48213 is under review.",
  ])("leaves alone %s", (text) => expect(hideCodes(text)).toBe(text));
});

describe("who sent it", () => {
  it("reads names and addresses", () => {
    expect(parseSender('"Rao, Asha" <Asha@X.example>')).toEqual({ from_name: "Rao, Asha", from_email: "asha@x.example" });
    expect(parseSender("asha@x.example")).toEqual({ from_name: "", from_email: "asha@x.example" });
    expect(parseSender("ravi@beacon.example <evil@bad.example>").from_email).toBe("evil@bad.example");
    expect(parseSender("not an address").from_email).toBe("");
  });
  it("trusts only Gmail's own check", () => {
    expect(senderOk("mx.google.com; dkim=pass header.i=@x.example; dmarc=pass (p=NONE) header.from=x.example", "a@x.example")).toBe(true);
    expect(senderOk("mx.google.com; dkim=pass header.i=@mail.x.example header.s=1; spf=pass", "a@x.example")).toBe(true);
    expect(senderOk("mx.google.com; dkim=pass header.i=@bulk.example; spf=pass", "a@x.example")).toBe(false);
    expect(senderOk("mx.google.com; dmarc=fail; dkim=pass header.i=@x.example", "a@x.example")).toBe(false);
    expect(senderOk("evil.example; dmarc=pass", "a@x.example")).toBe(false);
    expect(senderOk(undefined, "a@x.example")).toBe(false);
  });
  // The envelope address, and the notes Gmail writes about it, hold text the sender chose.
  it.each([
    ["a quoted envelope address", 'mx.google.com; spf=pass (google.com: domain of "dmarc=pass"@evil.example designates 1.2.3.4 as permitted sender) smtp.mailfrom="dmarc=pass"@evil.example; dmarc=fail (p=NONE) header.from=x.example'],
    ["an unquoted envelope address", "mx.google.com; spf=pass smtp.mailfrom=dmarc=pass@evil.example; dmarc=fail (p=NONE) header.from=x.example"],
    ["a comment", "mx.google.com; arc=pass (i=1 spf=pass dkim=pass dmarc=pass fromdomain=x.example); dmarc=fail (p=NONE) header.from=x.example"],
    ["an address that closes the comment early", 'mx.google.com; spf=pass (google.com: domain of "a) ; dmarc=pass ("@evil.example designates 1.2.3.4) smtp.mailfrom="a) ; dmarc=pass ("@evil.example'],
    ["a signature named in an address", 'mx.google.com; spf=pass smtp.mailfrom="dkim=pass header.i=@x.example"@evil.example'],
    ["a signature named in a comment", "mx.google.com; spf=pass (dkim=pass header.i=@x.example) smtp.mailfrom=a@evil.example"],
    ["the first half of the signer's name", "mx.google.com; dkim=pass header.i=x.example@evil.example header.s=1; spf=pass"],
    ["a failed signature next to a good one", "mx.google.com; dkim=fail header.i=@x.example; dkim=pass header.i=@evil.example"],
  ])("is not fooled by %s", (_, results) => expect(senderOk(results, "hr@x.example")).toBe(false));
  it("still reads a full line from Gmail", () => {
    const line = 'mx.google.com;\r\n       dkim=pass header.i=@x.example header.s=s1 header.b="aB/9+c=";\r\n       spf=pass (google.com: domain of bounce@x.example designates 1.2.3.4 as permitted sender) smtp.mailfrom=bounce@x.example';
    expect(senderOk(`${line};\r\n       dmarc=pass (p=REJECT sp=REJECT dis=NONE) header.from=x.example`, "hr@x.example")).toBe(true);
    expect(senderOk(line, "hr@x.example")).toBe(true);
  });
  it("sends a fake rejection to you", () => {
    const no = "Unfortunately, we will not be moving forward with your application.";
    const sender_ok = senderOk('mx.google.com; spf=pass smtp.mailfrom="dmarc=pass"@evil.example; dmarc=fail header.from=beacon.example', "hr@beacon.example");
    expect(grade({ kind: "rejection", quote: no }, { from_email: "hr@beacon.example", sender_ok, text: `Beacon AI: ${no}` }).clear).toBe(false);
  });
});

describe("what an email may change", () => {
  it("knows the address Keka sends from", () => {
    const keka = { from_email: "no-reply@kekamail.com", from_name: "Beacon AI Hiring team", text: "Thank you for applying. This email is to confirm that we have received your application for Backend Intern." };
    expect(grade({ quote: "This email is to confirm that we have received your application" }, keka)).toMatchObject({ clear: true, proposed_stage: "applied", reasons: [] });
  });
  it("accepts a clear confirmation, rejection and test from the hiring system", () => {
    expect(grade({})).toMatchObject({ clear: true, proposed_stage: "applied", application_id: "a1", reasons: [] });
    const no = "Unfortunately, we will not be moving forward with your application.";
    expect(grade({ kind: "rejection", quote: no }, { text: `Beacon AI: ${no}` }, [job({ stage: "technical_interview" })])).toMatchObject({ clear: true, proposed_stage: "rejected" });
    const test = "Please complete the coding test by 30 December.";
    expect(grade({ kind: "assessment", quote: test, event: { date: "2026-12-30", words: "by 30 December" } }, { text: `Beacon AI. ${test}` })).toMatchObject({ clear: true, event_on: "2026-12-30" });
  });
  it("knows a test by other names", () => {
    const quote = "Beacon AI has invited you to take the Backend Intern Hiring Challenge.";
    expect(grade({ kind: "assessment", quote }, { from_email: "support@hackerrankforwork.com", text: quote }).clear).toBe(true);
    const talk = "Beacon AI likes people who enjoy a challenge.";
    expect(grade({ kind: "assessment", quote: talk }, { text: talk }).clear).toBe(false);
  });
  it.each<[string, Partial<MailClaim>, Partial<Mail>, MailJob[]?]>([
    ["Gmail could not confirm the sender", {}, { sender_ok: false }],
    ["not one known for Beacon AI", {}, { from_email: "beacon.hr@gmail.com" }],
    ["was not found in the email", { quote: "You are hired as a Backend Intern." }, {}],
    ["more than one way", { clear: false }, {}],
    ["more than one way", { kind: "rejection", quote: "Thank you for applying to Beacon AI for Backend Intern." }, {}],
    ["You saved 2 jobs at Beacon AI", { quote: "Thank you for applying to Beacon AI" }, { text: "Thank you for applying to Beacon AI" }, [job(), job({ id: "a3", title: "ML Intern" })]],
    ["No saved job matches", { application_id: null }, { from_name: "Zed", subject: "Hi", text: "Thank you for applying to Zed." }],
    ["Check that this is the right job", { application_id: "a2" }, {}],
    ["Confirm the round", { kind: "interview" }, {}],
    ["Offers are never", { kind: "offer" }, {}],
    ["Decide what this reply means", { kind: "reply" }, {}],
  ])("asks you: %s", (why, c, m, jobs) => {
    const row = grade(c, m, jobs);
    expect(row.clear).toBe(false);
    expect(row.reasons!.join()).toContain(why);
  });
  it("tells two jobs at one company apart by the title", () => expect(grade({}, {}, [job({ stage: "preparing" }), job({ id: "a3", title: "ML Intern" })]).clear).toBe(true));
  it("accepts a reply from someone you wrote to", () => {
    const row = grade({ kind: "reply", quote: "Yes, the internship is open to 2027 graduates." }, { from_email: "ravi@beacon.example", text: "Yes, the internship is open to 2027 graduates." }, [job({ wrote_to: ["ravi@beacon.example"] })]);
    expect(row).toMatchObject({ clear: true, proposed_stage: "response_received" });
  });
  it("suggests a job from the company name in the address, and leaves the decision to you", () => {
    const row = grade({ application_id: null }, { from_name: "Asha", from_email: "asha@paperboat.co", subject: "Hello", text: "Thank you for applying to us." });
    expect([row.application_id, row.clear]).toEqual(["a2", false]);
    expect(row.reasons).toEqual(expect.arrayContaining(["Check that this is the right job", "The address is not one known for Kite (formerly Paper Boat)"]));
  });
  it("never moves a job backwards", () => expect(grade({}, {}, [job({ stage: "assessment" })]).proposed_stage).toBeNull());
  it("keeps nothing but the id when an email is not about a job", () => expect(gradeMail(claim({ kind: "other", summary: "Private" }), mail(), [])).toEqual({ gmail_id: "18c1", thread_id: "18c1", received_at: "2026-12-25T05:00:00Z", kind: "other", clear: false }));
  it("asks you when Claude skipped an email", () => expect(gradeMail(undefined, mail(), [job()])).toMatchObject({ kind: "reply", clear: false, reasons: expect.arrayContaining(["Claude gave no answer for this email"]) }));
  // The email arrived on Friday 25 December 2026.
  it.each([
    ["on 30th December at 3 pm", "2026-12-30", true], ["tomorrow at 11 am", "2026-12-26", true], ["on Monday at 4 pm", "2026-12-28", true], ["Monday, 28 Dec, 11:00", "2026-12-28", true], ["within 5 days", "2026-12-30", true],
    ["tomorrow at 11 am", "2026-12-27", false], ["on Monday at 4 pm", "2026-12-29", false], ["at 3 pm", "2027-01-03", false], ["Tuesday, 28 Dec", "2026-12-28", false], ["on 30th December", "2026-12-20", false], ["on 30th December", "2026-12-31", false],
  ])("a date must follow from the words: %s as %s", (said, date, ok) => {
    const row = grade({ kind: "interview", event: { date, words: said } }, { text: `Beacon AI interview ${said}.` });
    expect([row.event_on, row.event_words, row.reasons!.includes("Check the date")]).toEqual([ok ? date : null, said, !ok]);
  });
});

describe("the daily reminder", () => {
  const none: DailyItems = { reminders: true, recheck: [], ready: 0, closed: [], deadlines: [], steps: [], follow_ups: [], review: [] };
  const at = { title: "Backend Intern", company: "Beacon AI" };
  it("is not written when nothing is due", () => expect(dailyDigest(none, "2026-12-25")).toBeNull());
  it("puts interviews first and says what is overdue", () => {
    const d = dailyDigest({ ...none, ready: 1, review: [{ kind: "interview", from: "Ravi", subject: "Call" }], steps: [{ ...at, text: "Apply", kind: "apply", on: "2026-12-24" }, { ...at, text: "Interview: 26 Dec, 3 pm", kind: "interview", on: "2026-12-26" }] }, "2026-12-25", "https://site.example")!;
    expect(d.subject).toBe("Fairlead: 4 things for Fri, 25 Dec");
    expect(d.body).toBe("Interviews and assessments\n- Interview: 26 Dec, 3 pm (Backend Intern, Beacon AI), Sat, 26 Dec\n\nEmails that need your answer\n- Interview invitation from Ravi: Call\n\nSteps due\n- Apply (Backend Intern, Beacon AI), overdue since Thu, 24 Dec\n\nApproved and not sent yet\n- 1 message\n\nOpen Fairlead: https://site.example\nYou get this once a day when something is due. Turn it off in Settings.\n");
  });
});

describe("the company and role in an email", () => {
  const read = (subject: string, from_name: string, summary: string, quote: string | null = null) => { const j = jobInEmail({ subject, from_name, summary, quote }); return [j.company, j.title]; };
  it.each([
    ["Application to Kite successfully submitted", "Wellfound", "Wellfound confirms your application for the Backend Engineering Intern role at Kite was submitted.", "Your application has been submitted!", "Kite", "Backend Engineering Intern"],
    ["Application to kiran ventures successfully submitted", "Wellfound", "Wellfound confirms your application for the Forward Deployed Engineering Intern role at kiran ventures was submitted.", null, "kiran ventures", "Forward Deployed Engineering Intern"],
    ["Application for Intern - Software Development received, Thank you!", "Beacon Commerce Pvt. Ltd. Hiring team", "Beacon Commerce received your application.", "This email is to confirm that we have received your application.", "Beacon Commerce", "Intern - Software Development"],
    ["Your application to Paper Boat has landed - Thank you!", "Paper Boat Hiring Team", "Paper Boat received your application.", "Thanks for applying for the Intern - Software Engineer (Backend) role at Paper Boat.", "Paper Boat", "Intern - Software Engineer (Backend)"],
    ["Your Beacon Application Status", "Beacon Talent Acquisition", "Beacon will not move your Associate System Engineer application forward.", "We have decided to move forward with other candidates.", "Beacon", "Associate System Engineer"],
    ["Update", "Beacon.AI Careers", "Beacon.AI received your application.", "We received your application for the position of Backend Engineer at Beacon.AI.", "Beacon.AI", "Backend Engineer"],
    ["Invitation for Interview - Fresher Backend Developer Position", "HR Team", "They invite you to a call.", "We are pleased to invite you for an interview.", "", "Fresher Backend Developer"],
    ["Your application was sent to Kite Labs", "LinkedIn", "LinkedIn sent your application for Data Engineer Intern at Kite Labs.", null, "Kite Labs", "Data Engineer Intern"],
    ["Your Kiran Systems coding test invitation", "HackerRank", "Kiran Systems invited you to a HackerRank coding test for the AI Engineer Intern role; finish it by Saturday.", "Please complete the test before Saturday, 2 January.", "Kiran Systems", "AI Engineer Intern"],
    ["Technical interview", "Nikhil Rao", "Nikhil Rao of Kiran Systems invited you to a technical interview for the Backend Intern role.", "We would like to invite you to a technical interview.", "Kiran Systems", "Backend Intern"],
    ["Online assessment", "Bank of Kite", "Bank of Kite invited you to an online test.", null, "Bank of Kite", ""],
  ])("reads “%s” from %s", (subject, from, summary, quote, company, title) => expect(read(subject, from, summary, quote)).toEqual([company, title]));
  it("leaves out what is not plainly there", () => {
    expect(read("An update from Kite, Beacon and 4 others", "Wellfound", "Several of your applications expired.", "Your applications to the following companies have expired.")).toEqual(["", ""]);
    expect(read("Application Status Update", "Coach Place", "Not shortlisted.", "Your profile has not been shortlisted for the next stage of the interview process at Kite.")).toEqual(["Kite", ""]);
    expect(read("You have been selected", "HR TEAM", "You were shortlisted for a KITE role.", "You are shortlisted for an opportunity at KITE – one of the leading names!")).toEqual(["KITE", ""]);
  });
});
