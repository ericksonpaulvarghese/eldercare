import type { AlertSeverity } from "./types";

/** A lab test the nurse or admin can pick when entering a report's key values. */
export interface LabTest {
  key: string;
  name: string;
  unit: string;
  /** Normal range printed on most Kochi lab reports for older adults. */
  min?: number;
  max?: number;
  /** Beyond these the result is Urgent: the doctor is alerted straight away. */
  urgentMin?: number;
  urgentMax?: number;
}

/**
 * Common tests for elderly clients. PLACEHOLDER ranges: the on-call doctor must confirm them.
 * The range printed on the lab's own report, when entered, wins over these.
 * Kept identical to public.lab_test_catalogue() in the database.
 */
export const LAB_TESTS: LabTest[] = [
  { key: "hba1c", name: "HbA1c", unit: "%", min: 4, max: 7, urgentMax: 10 },
  { key: "fasting_glucose", name: "Fasting blood sugar", unit: "mg/dL", min: 70, max: 110, urgentMin: 60, urgentMax: 300 },
  { key: "pp_glucose", name: "Post-meal blood sugar", unit: "mg/dL", min: 70, max: 180, urgentMin: 60, urgentMax: 350 },
  { key: "hemoglobin", name: "Haemoglobin", unit: "g/dL", min: 11.5, max: 16.5, urgentMin: 7 },
  { key: "wbc", name: "White cell count", unit: "x10³/µL", min: 4, max: 11, urgentMin: 2, urgentMax: 25 },
  { key: "platelets", name: "Platelets", unit: "x10³/µL", min: 150, max: 450, urgentMin: 50 },
  { key: "creatinine", name: "Creatinine", unit: "mg/dL", min: 0.6, max: 1.3, urgentMax: 4 },
  { key: "urea", name: "Urea", unit: "mg/dL", min: 15, max: 45, urgentMax: 150 },
  { key: "sodium", name: "Sodium", unit: "mmol/L", min: 135, max: 145, urgentMin: 125, urgentMax: 155 },
  { key: "potassium", name: "Potassium", unit: "mmol/L", min: 3.5, max: 5.1, urgentMin: 3, urgentMax: 6 },
  { key: "total_cholesterol", name: "Total cholesterol", unit: "mg/dL", max: 200 },
  { key: "ldl", name: "LDL cholesterol", unit: "mg/dL", max: 130 },
  { key: "hdl", name: "HDL cholesterol", unit: "mg/dL", min: 40 },
  { key: "triglycerides", name: "Triglycerides", unit: "mg/dL", max: 150 },
  { key: "tsh", name: "TSH (thyroid)", unit: "mIU/L", min: 0.4, max: 4.5 },
  { key: "vitamin_d", name: "Vitamin D", unit: "ng/mL", min: 30, max: 100 },
  { key: "vitamin_b12", name: "Vitamin B12", unit: "pg/mL", min: 200, max: 900 },
];

export function findLabTest(key: string | null | undefined): LabTest | undefined {
  return key ? LAB_TESTS.find((t) => t.key === key) : undefined;
}

export type LabFlag = "normal" | "low" | "high";

export interface LabValueInput {
  key?: string | null;
  value: number;
  refMin?: number | null;
  refMax?: number | null;
}

/**
 * Judges one lab value. The lab's own printed range (refMin/refMax) wins over the catalogue;
 * Urgent thresholds come only from the catalogue. Mirrors public.evaluate_lab_value().
 */
export function evaluateLabValue(v: LabValueInput): { flag: LabFlag; severity: AlertSeverity | null } {
  const t = findLabTest(v.key);
  const min = v.refMin ?? t?.min;
  const max = v.refMax ?? t?.max;
  if (t?.urgentMin !== undefined && v.value < t.urgentMin) return { flag: "low", severity: "urgent" };
  if (t?.urgentMax !== undefined && v.value > t.urgentMax) return { flag: "high", severity: "urgent" };
  if (min !== undefined && v.value < min) return { flag: "low", severity: "watch" };
  if (max !== undefined && v.value > max) return { flag: "high", severity: "watch" };
  return { flag: "normal", severity: null };
}

/** "70 to 110", "below 200", "40 or more", or "" when no range is known. */
export function labRangeText(min: number | null | undefined, max: number | null | undefined): string {
  const has = (n: number | null | undefined): n is number => n !== null && n !== undefined;
  if (has(min) && has(max)) return `${min} to ${max}`;
  if (has(max)) return `up to ${max}`;
  if (has(min)) return `${min} or more`;
  return "";
}

/** Lab report files: PDFs and photos, up to 10 MB each, 5 per result. */
export const LAB_FILE_TYPES = ["application/pdf", "image/jpeg", "image/png", "image/webp", "image/heic"];
export const LAB_FILE_MAX_BYTES = 10 * 1024 * 1024;
export const LAB_FILES_MAX = 5;

/** One row of the "key values" form, as typed (strings), in the web form and the nurse app. */
export interface LabValueDraft {
  /** A LAB_TESTS key, "other" for a test not in the list, or "" when not chosen yet. */
  key: string;
  name: string;
  value: string;
  unit: string;
  refMin: string;
  refMax: string;
}

export const blankLabValue = (): LabValueDraft => ({ key: "", name: "", value: "", unit: "", refMin: "", refMax: "" });

export interface LabValuePayload {
  key: string | null;
  name: string | null;
  value: number;
  unit: string | null;
  ref_min: number | null;
  ref_max: number | null;
}

function parseNum(s: string): number | null | undefined {
  const t = s.trim();
  if (!t) return null;
  const n = Number(t.replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}

/**
 * Turns typed rows into the values sent to save_lab_result. Empty rows are skipped.
 * Returns an error in plain words when a row can't be read.
 */
export function buildLabValues(rows: LabValueDraft[]): { values: LabValuePayload[]; abnormal: number } | { error: string } {
  const values: LabValuePayload[] = [];
  let abnormal = 0;
  for (const [i, r] of rows.entries()) {
    const test = findLabTest(r.key);
    const name = r.key === "other" ? r.name.trim() : test?.name ?? "";
    const label = name || `Value ${i + 1}`;
    if (!r.value.trim() && !r.name.trim() && (r.key === "" || r.key === "other")) continue;
    if (!test && !name) return { error: `${label}: choose a test or type its name.` };
    const value = parseNum(r.value);
    if (value === null || value === undefined) return { error: `${label}: enter the result as a number.` };
    const refMin = parseNum(r.refMin);
    const refMax = parseNum(r.refMax);
    if (refMin === undefined || refMax === undefined) return { error: `${label}: the range must be numbers.` };
    if (refMin !== null && refMax !== null && refMin >= refMax) return { error: `${label}: range low must be below range high.` };
    if (evaluateLabValue({ key: test?.key, value, refMin, refMax }).flag !== "normal") abnormal++;
    values.push({
      key: test?.key ?? null,
      name: test ? null : name,
      value,
      unit: r.unit.trim() || test?.unit || null,
      ref_min: refMin,
      ref_max: refMax,
    });
  }
  return { values, abnormal };
}

/** Storage path for a report file: "<client>/<result>/<safe name>" in the lab-reports bucket. */
export function labFilePath(clientId: string, resultKey: string, fileName: string): string {
  const dot = fileName.lastIndexOf(".");
  const ext = dot > 0 ? fileName.slice(dot + 1).toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 5) : "";
  const base = (dot > 0 ? fileName.slice(0, dot) : fileName).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "report";
  const rand = Math.random().toString(36).slice(2, 8);
  return `${clientId}/${resultKey}/${base}-${rand}${ext ? `.${ext}` : ""}`;
}
