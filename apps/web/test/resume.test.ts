import { profileSchema, resumeContent, resumeFromProfile } from "@fairlead/core";
import { strFromU8, unzipSync } from "fflate";
import { extractText } from "unpdf";
import { describe, expect, it } from "vitest";
import { resumeDocx } from "../src/lib/resume-docx";
import { printable } from "../src/lib/resume-layout";
import { resumePdf } from "../src/lib/resume-pdf";

const bullets = (n: number) => Array.from({ length: n }, (_, i) => `Built part ${i + 1} of a service & kept its <behaviour> documented in the project notes for reviewers.`);
const make = (projects: number, each: number) => resumeFromProfile(profileSchema.parse({
  name: "Asha Example", headline: "Final-year student", email: "asha@mail.test", phone: "+91 90000 11111", location: "Noida",
  summary: "Backend student. Earned ₹5,000 – once.", links: [{ label: "GitHub", url: "https://github.com/asha-codes" }],
  education: [{ school: "Example University", degree: "B.Tech Computer Science", period: "2023 to 2027", result: "CGPA 7.1" }],
  skills: [{ group: "Languages", items: ["Python", "C++"] }],
  projects: Array.from({ length: projects }, (_, i) => ({ name: `Project ${i + 1}`, stack: "TypeScript", period: "Sep 2026", url: "https://example.com/p", bullets: bullets(each) })),
  experience: [{ org: "Example Trust", role: "Volunteer", period: "2025", bullets: ["Supported sessions."] }], achievements: ["Won a contest."], certifications: ["SQL (Intermediate)"],
}));
const words = (s: string) => s.replace(/\s+/g, " ");
const ORDER = ["Asha Example", "asha@mail.test", "+91 90000 11111", "github.com/asha-codes", "Summary", "Skills", "C++", "Projects", "Project 1", "Achievements", "Certifications", "SQL (Intermediate)", "Experience", "Volunteer, Example Trust", "Education", "CGPA 7.1"];
const inOrder = (text: string) => { let at = -1; for (const w of ORDER) { const next = text.indexOf(w, at + 1); expect(next, w).toBeGreaterThan(at); at = next; } };

describe("resume files", () => {
  it("makes a one-page PDF whose text can be read in order", async () => {
    const { file, pages } = await resumePdf(make(2, 3));
    expect(file.subarray(0, 5).toString()).toBe("%PDF-");
    const read = await extractText(new Uint8Array(file), { mergePages: true });
    expect([pages, read.totalPages]).toEqual([1, 1]);
    inOrder(words(read.text));
    expect(words(read.text)).toContain("INR 5,000 – once");
    expect(words(read.text)).toContain("service & kept its <behaviour>");
  });
  it("tightens a full page, then uses a second one without losing text", async () => {
    const full = await resumePdf(resumeContent.parse({ name: "A", achievements: Array.from({ length: 30 }, () => ({ text: "Built part of a service." })), certifications: Array.from({ length: 19 }, () => "A course") }));
    expect(full.pages).toBe(1);
    expect(full.scale).toBeLessThan(1);
    const long = await resumePdf(make(6, 8));
    expect(long.pages).toBeGreaterThan(1);
    const { text, totalPages } = await extractText(new Uint8Array(long.file), { mergePages: true });
    expect(totalPages).toBe(long.pages);
    expect(words(text).match(/Built part/g)).toHaveLength(48);
  });
  it("makes a Word file with real headings, bullets and links", async () => {
    const files = unzipSync(new Uint8Array(await resumeDocx(make(2, 3))));
    const xml = strFromU8(files["word/document.xml"]!);
    inOrder(words(xml.replace(/<w:tab\/>|<\/w:p>/g, " ").replace(/<[^>]+>/g, "").replace(/&amp;/g, "&")));
    expect(xml.match(/w:val="Heading1"/g)).toHaveLength(7);
    expect(xml).not.toContain("<w:tbl>");
    expect(xml).toContain("kept its &lt;behaviour&gt;");
    expect(strFromU8(files["word/_rels/document.xml.rels"]!)).toContain("https://github.com/asha-codes");
  });
  it("copes with almost nothing", async () => expect((await resumePdf(resumeContent.parse({ name: "A" }))).pages).toBe(1));
  it("never prints a wrong letter", () => expect(printable("Zoë → अ ₹10 “ok” ﬁt")).toBe("Zoë to INR 10 “ok” fit"));
});
