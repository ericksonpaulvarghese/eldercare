import type { AlertSeverity, Range, VitalKey, VitalRanges, VitalsReading } from "./types";

/**
 * Starting ranges for older adults. PLACEHOLDERS: the on-call doctor must confirm these
 * (spec open question), and can override them per client (US-12).
 */
export const DEFAULT_VITAL_RANGES: Required<VitalRanges> = {
  bp_systolic: { min: 90, max: 150, urgentMin: 80, urgentMax: 180 },
  bp_diastolic: { min: 60, max: 95, urgentMin: 50, urgentMax: 110 },
  pulse: { min: 55, max: 100, urgentMin: 45, urgentMax: 130 },
  spo2: { min: 94, urgentMin: 90 },
  blood_sugar: { min: 80, max: 200, urgentMin: 60, urgentMax: 350 },
  temperature_c: { min: 35.5, max: 37.8, urgentMin: 35, urgentMax: 39 },
};

/**
 * Fasting blood sugar is judged on a tighter range than a random reading. PLACEHOLDER for the
 * doctor to confirm. Kept identical to public.fasting_sugar_range() in the database.
 */
export const FASTING_SUGAR_RANGE: Range = { min: 70, max: 130, urgentMin: 60, urgentMax: 300 };

export const VITAL_LABELS: Record<VitalKey, string> = {
  bp_systolic: "BP systolic",
  bp_diastolic: "BP diastolic",
  pulse: "Pulse",
  spo2: "SpO2",
  blood_sugar: "Blood sugar",
  temperature_c: "Temperature",
};

export interface VitalFlag {
  key: VitalKey;
  value: number;
  severity: AlertSeverity;
  direction: "low" | "high";
}

export function mergeRanges(custom: VitalRanges | null | undefined): Required<VitalRanges> {
  const out = { ...DEFAULT_VITAL_RANGES };
  for (const [k, r] of Object.entries(custom ?? {}) as [VitalKey, Range][]) {
    out[k] = { ...out[k], ...r };
  }
  return out;
}

/** Which readings are outside the client's ranges, and how badly (US-12, US-20). */
export function evaluateVitals(reading: VitalsReading, custom?: VitalRanges | null): VitalFlag[] {
  const ranges = mergeRanges(custom);
  const flags: VitalFlag[] = [];
  for (const key of Object.keys(ranges) as VitalKey[]) {
    const value = reading[key] as number | null | undefined;
    if (value === null || value === undefined || Number.isNaN(value)) continue;
    const r = key === "blood_sugar" && reading.blood_sugar_fasting ? FASTING_SUGAR_RANGE : ranges[key];
    if (r.urgentMin !== undefined && value < r.urgentMin) flags.push({ key, value, severity: "urgent", direction: "low" });
    else if (r.urgentMax !== undefined && value > r.urgentMax) flags.push({ key, value, severity: "urgent", direction: "high" });
    else if (r.min !== undefined && value < r.min) flags.push({ key, value, severity: "watch", direction: "low" });
    else if (r.max !== undefined && value > r.max) flags.push({ key, value, severity: "watch", direction: "high" });
  }
  return flags;
}

export function worstSeverity(flags: VitalFlag[]): AlertSeverity | null {
  if (flags.some((f) => f.severity === "urgent")) return "urgent";
  return flags.length ? "watch" : null;
}
