import { buildLabValues } from "@eldercare/shared";
import type { LabDraft, VisitDraft } from "./types";

const VITAL_INTS = ["bp_systolic", "bp_diastolic", "pulse", "spo2"] as const;
const VITAL_DECIMALS = ["blood_sugar", "temperature_c", "weight_kg"] as const;

function num(v: string | undefined): number | undefined {
  if (v === undefined || v.trim() === "") return undefined;
  const n = Number(v.replace(",", "."));
  return Number.isFinite(n) ? n : undefined;
}

/** Numeric vitals from the form (blank fields left out). */
export function vitalsNumbers(d: VisitDraft): Record<string, number> {
  const out: Record<string, number> = {};
  for (const k of [...VITAL_INTS, ...VITAL_DECIMALS]) {
    const n = num(d.vitals[k]);
    if (n !== undefined) out[k] = VITAL_INTS.includes(k as (typeof VITAL_INTS)[number]) ? Math.round(n) : n;
  }
  return out;
}

/** Builds the payload for the submit_visit database function. Safe to send more than once. */
export function buildSubmitPayload(d: VisitDraft) {
  const payload: Record<string, unknown> = { visit_id: d.visitId };
  if (d.checkIn) {
    payload.check_in = {
      at: d.checkIn.at,
      lat: d.checkIn.lat,
      lng: d.checkIn.lng,
      distance_m: d.checkIn.distanceM,
      reason: d.checkIn.reason ?? "",
    };
  }
  const v = vitalsNumbers(d);
  if (Object.keys(v).length) {
    payload.vitals = {
      ref: `${d.visitId}:vitals`,
      recorded_at: d.vitalsRecordedAt ?? d.checkIn?.at,
      ...v,
      ...(d.vitals.blood_sugar_fasting !== undefined ? { blood_sugar_fasting: d.vitals.blood_sugar_fasting } : {}),
    };
  }
  const meds = Object.entries(d.medicines)
    .filter(([, m]) => m.status)
    .map(([id, m]) => {
      const remaining = num(m.remaining);
      return { medicine_id: id, status: m.status, ...(remaining !== undefined ? { remaining_count: Math.round(remaining) } : {}) };
    });
  if (meds.length) payload.medicines = meds;
  if (d.notes.trim()) payload.notes = d.notes.trim();
  if (d.summary.trim()) payload.nurse_summary = d.summary.trim();
  if (d.checkOutAt) payload.check_out = { at: d.checkOutAt };
  return payload;
}

/** Visits in route order: nearest first from where the nurse is, else by time (US-09). */
export function routeOrder<T extends { scheduled_at: string; latitude: number | null; longitude: number | null; status: string }>(
  visits: T[],
  here: { lat: number; lng: number } | null,
  distance: (a: number, b: number, c: number, d: number) => number,
): T[] {
  const done = (s: string) => s === "completed" || s === "missed" || s === "cancelled";
  return [...visits].sort((a, b) => {
    if (done(a.status) !== done(b.status)) return done(a.status) ? 1 : -1;
    if (here && a.latitude !== null && a.longitude !== null && b.latitude !== null && b.longitude !== null) {
      return distance(here.lat, here.lng, a.latitude, a.longitude) - distance(here.lat, here.lng, b.latitude, b.longitude);
    }
    return a.scheduled_at.localeCompare(b.scheduled_at);
  });
}

/** The save_lab_result payload for a lab report added at a visit. Same ref on every resend. */
export function buildLabPayload(d: VisitDraft, lab: LabDraft, files: { path: string; name: string; mime: string }[]) {
  const built = buildLabValues(lab.values);
  return {
    ref: `${d.visitId}:lab:${lab.id}`,
    client_id: d.clientId,
    visit_id: d.visitId,
    title: lab.title.trim() || "Lab report",
    lab_name: lab.labName.trim() || null,
    tested_on: lab.testedOn,
    files,
    values: "error" in built ? [] : built.values,
  };
}

/** Where a lab file goes in storage. Fixed per file, so a resend after a dropped connection is safe. */
export function labStoragePath(d: VisitDraft, lab: LabDraft, file: LabDraft["files"][number]): string {
  const ext = file.mime === "application/pdf" ? "pdf" : file.mime === "image/png" ? "png" : "jpg";
  return `${d.clientId}/${d.visitId}/lab-${lab.id}/${file.id}.${ext}`;
}

/**
 * Errors the server will give every time, however often the visit is sent again (the admin
 * cancelled the visit, or moved the client to another nurse). Retrying these for ever kept the
 * visit "waiting to sync" and blocked signing out, so they are set aside and shown instead.
 */
export function isPermanentSyncError(message: string): boolean {
  return /visit was cancelled|visit not found|not allowed|is for another client|only an admin can/i.test(message);
}

/** What to tell the nurse about a visit the server refused. */
export function rejectedText(clientName: string | null, error: string): string {
  const who = clientName ? `${clientName}'s visit` : "A visit";
  if (/cancelled/i.test(error)) return `${who} was cancelled by the office, so it wasn't saved. Please tell the office what you recorded.`;
  if (/not allowed|only an admin/i.test(error)) return `${who} is no longer assigned to you, so it wasn't saved. Please tell the office what you recorded.`;
  return `${who} couldn't be saved (${error}). Please tell the office.`;
}

/** "Wed 2 Dec" in IST, for the coming-week list. */
export function istDayLabel(iso: string): string {
  return new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Kolkata", weekday: "short", day: "numeric", month: "short" }).format(new Date(iso));
}

/** What the nurse's client list says under each client's name. */
export function clientNote(
  c: { id: string; status: string },
  today: { client_id: string; status: string }[],
  coming: { client_id: string; scheduled_at: string }[],
): string {
  if (c.status === "draft") return "New client. Visits start once the office activates.";
  if (c.status === "paused") return "Visits paused.";
  if (today.some((v) => v.client_id === c.id && v.status !== "completed" && v.status !== "missed")) return "Visit today.";
  const next = coming.find((v) => v.client_id === c.id);
  return next ? `Next visit ${istDayLabel(next.scheduled_at)}.` : "No visit in the next 7 days.";
}
