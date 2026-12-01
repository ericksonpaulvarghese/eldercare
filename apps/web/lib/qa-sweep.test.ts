import { describe, expect, it } from "vitest";
import { DEFAULT_VITAL_RANGES } from "@eldercare/shared";
import { rangeProblem } from "./forms";
import { safePath } from "./safe-path";

describe("safePath (where to go after signing in)", () => {
  it("keeps pages on this site", () => {
    expect(safePath("/admin/messages?client=1")).toBe("/admin/messages?client=1");
    expect(safePath("/family")).toBe("/family");
  });
  it("never sends people to another site", () => {
    for (const bad of ["//evil.example", "/\\evil.example", "https://evil.example", "evil.example", "/\\/evil.example", "/x\u0000y"]) {
      expect(safePath(bad)).toBe("/");
    }
  });
  it("falls back when there is nothing", () => {
    expect(safePath(undefined)).toBe("/");
    expect(safePath(null, "/login")).toBe("/login");
  });
});

describe("rangeProblem (doctor's normal ranges)", () => {
  const pulse = DEFAULT_VITAL_RANGES.pulse as Record<string, number | undefined>;
  it("accepts limits that fit with the defaults", () => {
    expect(rangeProblem("Pulse", { min: 50, max: 110 }, pulse)).toBeNull();
    expect(rangeProblem("Pulse", undefined, pulse)).toBeNull();
  });
  it("refuses limits in the wrong order", () => {
    expect(rangeProblem("Pulse", { min: 100, max: 60 }, pulse)).toBe("Pulse: normal low (100) must be below normal high (60).");
  });
  it("checks a limit against the default it sits next to", () => {
    expect(rangeProblem("Pulse", { max: 140 }, pulse)).toBe("Pulse: normal high (140) must be below urgent high (130, the default).");
    expect(rangeProblem("Pulse", { urgentMin: 60 }, pulse)).toBe("Pulse: urgent low (60) must be below normal low (55, the default).");
  });
  it("accepts a limit when the doctor moves both sides", () => {
    expect(rangeProblem("Pulse", { max: 140, urgentMax: 160 }, pulse)).toBeNull();
  });
});
