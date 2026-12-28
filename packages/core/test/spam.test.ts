import { describe, expect, it } from "vitest";
import { fitsCompany } from "../src/senders.ts";
import { asksForMoney, gradeMail, NO_HISTORY, type Mail, type MailClaim, type MailJob, type SenderHistory } from "../src/index.ts";

const INVITE = "Congratulations! You have been shortlisted for an opportunity at Globex. Schedule your interview now.";
const mail = (over: Partial<Mail> = {}): Mail => ({ id: "18c1", thread: "18c1", from_name: "Riya, HR Team", from_email: "noreply@hiring.talent-hub.example", subject: "Schedule your interview now", snippet: "", received_at: "2026-12-25T05:00:00Z", sender_ok: true, bulk: false, text: INVITE, ...over });
const claim = (over: Partial<MailClaim> = {}): MailClaim => ({ n: 1, kind: "interview", application_id: null, summary: "An invitation.", quote: "Schedule your interview now.", clear: true, company: "Globex", ...over });
const copies = (n: number, m = mail()) => ({ mails: Array.from({ length: n }, () => ({ from: m.from_email, subject: m.subject })) });
const job: MailJob = { id: "a1", title: "Backend Intern", company: "Globex", website: "https://globex.example", stage: "applied", people: [], wrote_to: [] };
const check = (m: Partial<Mail> = {}, c: Partial<MailClaim> = {}, h: Partial<SenderHistory> = {}, jobs: MailJob[] = []) => { const r = gradeMail(claim(c), mail(m), jobs, { ...NO_HISTORY, ...h }); return { spam: r.spam, signs: r.spam_signs!, reasons: r.reasons!, clear: r.clear }; };

describe("asking for money", () => {
  it.each(["Membership Fees: ₹692 only.", "Pay a refundable security deposit to confirm.", "A one-time registration fee of Rs. 499 applies.", "Please pay Rs. 1,500 today.", "The training fee is non-refundable.", "Kindly make the payment of INR 999."])("sees %s", (t) => expect(asksForMoney(t)).toBe(true));
  it.each(["We never ask for a registration fee.", "There is no application fee.", "Beware of fraud: anyone asking for a security deposit is not from Globex.", "The stipend is ₹18,000 a month.", "Training is paid, with a stipend of Rs. 15,000.", "Free of any processing charges.", "Design a payment API that charges a card."])("leaves alone %s", (t) => expect(asksForMoney(t)).toBe(false));
});

it("knows which addresses fit a company", () => {
  for (const [domain, company] of [["tcs.com", "Tata Consultancy Services"], ["mail.globex.example", "Globex Pvt Ltd"], ["globexcareers.example", "Globex Corporation"], ["setu.example", "Setu Robotics"]] as const) expect(fitsCompany(domain, company), domain).toBe(true);
  for (const [domain, company] of [["hiring.talent-hub.example", "Globex"], ["tcs-jobs.example", "Tata Consultancy Services"], ["gmail.com", "Globex"]] as const) expect(fitsCompany(domain, company), domain).toBe(false);
});

describe("fake invitations", () => {
  it("are set aside when two signs agree, and the signs are named", () => {
    expect(check({}, {}, copies(4))).toEqual({ spam: true, clear: false, signs: ["It speaks for Globex but was sent from hiring.talent-hub.example", "The same email came 4 times"], reasons: expect.arrayContaining(["The same email came 4 times"]) });
    expect(check({}, { doubt: { why: "mass", words: "You have been shortlisted" } }).spam).toBe(true);
    expect(check({ from_email: "globex.hr@gmail.com", text: `${INVITE} WhatsApp us on +91 98765 43210.` }).spam).toBe(true);
  });
  it("need only one sign when it is money", () => {
    const pay = { from_email: "hr@globex.example", text: "Globex offers you an internship. Membership fees: ₹692." };
    expect(check(pay, { kind: "offer", quote: "Globex offers you an internship." })).toMatchObject({ spam: true, signs: ["It asks you to pay. A real job does not cost money"] });
    // From a saved company's own address you see it, with the warning.
    expect(check(pay, { kind: "offer", quote: "Globex offers you an internship." }, {}, [job])).toMatchObject({ spam: false, clear: false, signs: ["It asks you to pay. A real job does not cost money"] });
  });
  it("stay in review with one sign", () => expect(check()).toMatchObject({ spam: false, clear: false, signs: ["It speaks for Globex but was sent from hiring.talent-hub.example"] }));
  it("need more than Claude's word", () => {
    expect(check({ from_email: "hr@globex.example" }, { doubt: { why: "mass", words: "You have been shortlisted" } }).spam).toBe(false);
    expect(check({}, { doubt: { why: "money", words: "transfer the amount today" } }).signs).toHaveLength(1);
    expect(check({}, { doubt: { why: "mass", words: "words that are not in the email" } }).signs).toHaveLength(1);
  });
});

describe("real invitations", () => {
  const phone = `${INVITE} Call me on 98765 43210.`;
  it.each([
    ["from a hiring service", { from_email: "no-reply@ashbyhq.com", text: phone }, {}, []],
    ["from a job site", { from_email: "team@mail.internshala.com", text: phone }, {}, []],
    ["from a saved company", { from_email: "riya@globex.example", text: phone }, {}, [job]],
    ["from a company that confirmed your application", { from_email: "riya@globex.in", text: phone }, { applied: ["Globex"] }, []],
  ] as const)("%s are never set aside", (_, m, h, jobs) => expect(check(m, { doubt: { why: "mass", words: "You have been shortlisted" } }, { ...copies(5, mail(m)), ...h, applied: [...("applied" in h ? h.applied : [])] }, [...jobs])).toMatchObject({ spam: false, signs: [] }));
  it("lose that trust when Gmail could not confirm the sender", () => expect(check({ from_email: "riya@globex.example", text: phone, sender_ok: false }, {}, {}, [job]).spam).toBe(true));
});

describe("your own answer", () => {
  const from = "noreply@hiring.talent-hub.example";
  it("always wins", () => {
    expect(check({}, {}, { ...copies(4), fine: [from] }).spam).toBe(false);
    expect(check({}, {}, { spam: [from] })).toMatchObject({ spam: true, signs: ["You marked this sender as spam"] });
  });
  it("does not block a service that many companies use", () => expect(check({ from_email: "no-reply@ashbyhq.com" }, {}, { spam: ["no-reply@ashbyhq.com"] }).spam).toBe(false));
  it("only invitations, tests, offers and replies are checked", () => expect(check({}, { kind: "rejection", quote: "Schedule your interview now." }, copies(9))).toMatchObject({ spam: false, signs: [] }));
});
