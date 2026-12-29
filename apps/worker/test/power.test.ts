import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { awakeTimeout, fullyAwake } from "../src/power.ts";

it("tells a Mac in use from one that woke for a moment", () => {
  expect(fullyAwake("Current System Capabilities are: CPU Graphics Audio Network \nCurrent Power State: 4")).toBe(true);
  expect(fullyAwake("Current System Capabilities are: CPU Network \nCurrent Power State: 2")).toBe(false);
  expect(fullyAwake("something new")).toBe(true);
});

describe("the time limit", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());
  const MINUTE = 60_000;

  it("does not count the time the Mac slept", () => {
    const limit = awakeTimeout(25 * MINUTE, new Error("too long"));
    vi.advanceTimersByTime(MINUTE);
    // Sleeping moves the clock forward without running any timer.
    vi.setSystemTime(Date.now() + 8 * 60 * MINUTE);
    vi.advanceTimersByTime(20 * MINUTE);
    expect(limit.signal.aborted).toBe(false);
    vi.advanceTimersByTime(5 * MINUTE);
    expect(limit.signal.aborted).toBe(true);
    expect((limit.signal.reason as Error).message).toBe("too long");
  });

  it("does nothing once it is cleared", () => {
    const limit = awakeTimeout(MINUTE, new Error("too long"));
    limit.clear();
    vi.advanceTimersByTime(5 * MINUTE);
    expect(limit.signal.aborted).toBe(false);
  });
});
