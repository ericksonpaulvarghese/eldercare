import { describe, expect, it } from "vitest";
import { ageFrom, blankLabValue, buildLabValues, distanceMetres, evaluateLabValue, evaluateVitals, formatInZone, labFilePath, labRangeText, toE164, worstSeverity, type LabValueDraft } from "./index";

describe("toE164", () => {
  it("treats 10 digits as Indian", () => expect(toE164("98470 12345")).toBe("+919847012345"));
  it("keeps international numbers", () => expect(toE164("+971 50 123 4567")).toBe("+971501234567"));
  it("handles 00 prefix", () => expect(toE164("0044 7700 900123")).toBe("+447700900123"));
  it("handles leading 0", () => expect(toE164("09847012345")).toBe("+919847012345"));
  it("rejects junk", () => expect(toE164("123")).toBeNull());
});

describe("evaluateVitals", () => {
  it("passes normal readings", () => {
    expect(evaluateVitals({ bp_systolic: 128, bp_diastolic: 82, pulse: 76, spo2: 97 })).toEqual([]);
  });
  it("flags watch and urgent", () => {
    const flags = evaluateVitals({ bp_systolic: 160, spo2: 88 });
    expect(flags).toEqual([
      { key: "bp_systolic", value: 160, severity: "watch", direction: "high" },
      { key: "spo2", value: 88, severity: "urgent", direction: "low" },
    ]);
    expect(worstSeverity(flags)).toBe("urgent");
  });
  it("uses the client's custom range", () => {
    expect(evaluateVitals({ blood_sugar: 230 }, { blood_sugar: { max: 250 } })).toEqual([]);
  });
  it("ignores missing values", () => expect(evaluateVitals({ pulse: null })).toEqual([]));
});

describe("distanceMetres", () => {
  it("is about 111 km per degree of latitude", () => {
    expect(distanceMetres(9.9, 76.3, 10.9, 76.3)).toBeGreaterThan(110000);
  });
  it("detects within 200 m", () => {
    expect(distanceMetres(9.9312, 76.2673, 9.9322, 76.2673)).toBeLessThan(200);
  });
});

describe("time", () => {
  it("formats in a family member's zone", () => {
    expect(formatInZone("2026-11-30T04:30:00Z", "Asia/Dubai", { timeStyle: "short", dateStyle: undefined })).toMatch(/8:30/);
  });
  it("computes age", () => expect(ageFrom("1950-12-01", new Date("2026-11-30"))).toBe(75));
});

import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { DEFAULT_VITAL_RANGES, FASTING_SUGAR_RANGE, evaluateVitals as evaluate } from "./vitals";

describe("vital ranges parity", () => {
  it("matches public.default_vital_ranges() in the database", () => {
    const sql = readFileSync(
      fileURLToPath(new URL("../../../supabase/migrations/20261130000004_visits_engine.sql", import.meta.url)),
      "utf8",
    );
    const json = sql.match(/select '(\{[\s\S]*?\})'::jsonb/)![1];
    expect(JSON.parse(json)).toEqual(DEFAULT_VITAL_RANGES);
  });
  it("matches public.fasting_sugar_range() in the database", () => {
    const sql = readFileSync(
      fileURLToPath(new URL("../../../supabase/migrations/20261130000008_fasting_sugar.sql", import.meta.url)),
      "utf8",
    );
    const json = sql.match(/select '(\{[^']*\})'::jsonb/)![1];
    expect(JSON.parse(json)).toEqual(FASTING_SUGAR_RANGE);
  });
  it("checks a fasting sugar reading against the fasting range", () => {
    expect(evaluate({ blood_sugar: 182 })).toEqual([]);
    expect(evaluate({ blood_sugar: 182, blood_sugar_fasting: true })).toEqual([
      { key: "blood_sugar", value: 182, severity: "watch", direction: "high" },
    ]);
  });
});

describe("evaluateLabValue", () => {
  it("passes a normal HbA1c", () => expect(evaluateLabValue({ key: "hba1c", value: 6.2 })).toEqual({ flag: "normal", severity: null }));
  it("flags a high HbA1c as watch", () => expect(evaluateLabValue({ key: "hba1c", value: 8.1 })).toEqual({ flag: "high", severity: "watch" }));
  it("flags dangerous potassium as urgent", () => expect(evaluateLabValue({ key: "potassium", value: 6.4 })).toEqual({ flag: "high", severity: "urgent" }));
  it("uses the lab's printed range first", () => {
    expect(evaluateLabValue({ key: "fasting_glucose", value: 105, refMin: 70, refMax: 100 })).toEqual({ flag: "high", severity: "watch" });
  });
  it("judges an unknown test only by its printed range", () => {
    expect(evaluateLabValue({ value: 3, refMin: 5 })).toEqual({ flag: "low", severity: "watch" });
    expect(evaluateLabValue({ value: 3 })).toEqual({ flag: "normal", severity: null });
  });
  it("writes ranges in words", () => {
    expect(labRangeText(70, 110)).toBe("70 to 110");
    expect(labRangeText(null, 200)).toBe("up to 200");
    expect(labRangeText(40, undefined)).toBe("40 or more");
  });
});

describe("buildLabValues", () => {
  const row = (p: Partial<LabValueDraft>): LabValueDraft => ({ ...blankLabValue(), ...p });
  it("skips empty rows and fills names from the list", () => {
    expect(buildLabValues([row({ key: "hba1c", value: "8.1" }), row({})])).toEqual({
      values: [{ key: "hba1c", name: null, value: 8.1, unit: "%", ref_min: null, ref_max: null }], abnormal: 1,
    });
  });
  it("keeps an other test with its printed range", () => {
    expect(buildLabValues([row({ key: "other", name: "ESR", value: "12", unit: "mm/hr", refMax: "20" })])).toEqual({
      values: [{ key: null, name: "ESR", value: 12, unit: "mm/hr", ref_min: null, ref_max: 20 }], abnormal: 0,
    });
  });
  it("explains bad rows", () => {
    expect(buildLabValues([row({ key: "hba1c", value: "high" })])).toEqual({ error: "HbA1c: enter the result as a number." });
    expect(buildLabValues([row({ key: "other", value: "3" })])).toEqual({ error: "Value 1: choose a test or type its name." });
    expect(buildLabValues([row({ key: "tsh", value: "3", refMin: "5", refMax: "1" })])).toEqual({ error: "TSH (thyroid): range low must be below range high." });
  });
});

describe("labFilePath", () => {
  it("keeps files in the client's folder with a safe name", () => {
    expect(labFilePath("c1", "r1", "Blood Report (Nov).PDF")).toMatch(/^c1\/r1\/blood-report-nov-[a-z0-9]+\.pdf$/);
  });
});
