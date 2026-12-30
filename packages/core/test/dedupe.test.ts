import { expect, it } from "vitest";
import { sameJob } from "../src/index.ts";

const job = (company: string, title: string) => ({ company, title });
it.each([
  [job("Beacon Commerce Solutions", "Intern - Software Development"), job("Beacon", "Intern - Software Development"), true],
  [job("Beacon.AI", "Software Engineer Internship"), job("Beacon", "SWE Intern"), true],
  [job("Beacon", "Backend Intern"), job("Beacon", "Frontend Intern"), false],
  [job("Beacon", "Backend Intern"), job("Beaconry", "Backend Intern"), false],
  [job("", "Backend Intern"), job("Beacon", "Backend Intern"), false],
  [job("Beacon", ""), job("Beacon", ""), false],
])("compares %o with %o", (a, b, same) => {
  expect(sameJob(a, b)).toBe(same);
  expect(sameJob(b, a)).toBe(same);
});
