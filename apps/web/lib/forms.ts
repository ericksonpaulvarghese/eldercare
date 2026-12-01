import { z } from "zod";

const text = (max = 500) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim() : ""), z.string().max(max)).transform((v) => v || null);

const num = z.preprocess(
  (v) => (v === "" || v === null || v === undefined ? null : Number(v)),
  z.number().finite().nullable(),
);

const list = z.preprocess(
  (v) =>
    typeof v === "string"
      ? v.split(",").map((s) => s.trim()).filter(Boolean)
      : [],
  z.array(z.string().max(100)),
);

const required = (label: string, max: number) =>
  z.preprocess((v) => (typeof v === "string" ? v.trim() : ""), z.string().min(1, `${label} is required`).max(max, `${label} is too long`));

const phone = z
  .preprocess((v) => (typeof v === "string" ? v.trim() : ""), z.string().max(20))
  .refine((v) => v === "" || /^\+?[0-9][0-9 -]{5,18}$/.test(v), "Enter a valid phone number (digits, optional + at the start)")
  .transform((v) => v || null);

/** Fields that must be filled to create a client. Everything else can be added later. */
export const CLIENT_REQUIRED_FIELDS = ["full_name", "date_of_birth", "address_line", "locality", "city", "pincode"] as const;

export const clientSchema = z
  .object({
    full_name: required("Full name", 120).refine((v) => v.length >= 2, "Full name is too short"),
    date_of_birth: required("Date of birth", 10)
      .refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)), "Enter a valid date of birth")
      .refine((v) => Date.parse(v) < Date.now(), "Date of birth can't be in the future")
      .refine((v) => new Date().getFullYear() - Number(v.slice(0, 4)) <= 120, "Check the year of birth"),
    gender: text(20),
    language: z.preprocess((v) => (typeof v === "string" && v.trim() ? v.trim() : "Malayalam"), z.string().max(40)),
    address_line: required("House / street", 300),
    locality: required("Locality", 100),
    city: required("City", 60),
    pincode: required("PIN code", 6).refine((v) => /^\d{6}$/.test(v), "PIN code must be 6 digits"),
    latitude: num.refine((v) => v === null || (v >= -90 && v <= 90), "Latitude must be between -90 and 90"),
    longitude: num.refine((v) => v === null || (v >= -180 && v <= 180), "Longitude must be between -180 and 180"),
    blood_group: text(5),
    conditions: list,
    allergies: list,
    health_history: text(4000),
    nearest_hospital: text(200),
    nearest_hospital_phone: phone,
    ambulance_phone: phone,
    plan_id: text(40),
    preferred_time: z.preprocess((v) => (typeof v === "string" && v ? v.slice(0, 5) : "10:00"), z.string().regex(/^\d{2}:\d{2}$/, "Enter a valid time")),
  })
  .superRefine((c, ctx) => {
    if ((c.latitude === null) !== (c.longitude === null)) {
      ctx.addIssue({ code: "custom", path: [c.latitude === null ? "latitude" : "longitude"], message: "Fill both latitude and longitude, or leave both empty" });
    }
  });

export type ClientFieldErrors = Partial<Record<string, string>>;

export function parseClientForm(fd: FormData) {
  const raw: Record<string, unknown> = Object.fromEntries(fd.entries());
  // Allow pasting "9.9312, 76.2673" from Google Maps into the latitude box.
  const pasted = typeof raw.latitude === "string" ? parseLatLng(raw.latitude) : null;
  if (pasted && typeof raw.latitude === "string" && raw.latitude.includes(",")) {
    raw.latitude = String(pasted.lat);
    raw.longitude = String(pasted.lng);
  }
  const parsed = clientSchema.safeParse(raw);
  if (!parsed.success) {
    const fieldErrors: ClientFieldErrors = {};
    for (const i of parsed.error.issues) {
      const key = String(i.path[0] ?? "form");
      fieldErrors[key] ??= i.message;
    }
    return { error: Object.values(fieldErrors).join(". "), fieldErrors } as const;
  }
  const preferred_days = fd
    .getAll("preferred_days")
    .map((d) => Number(d))
    .filter((d) => d >= 1 && d <= 7);
  return { data: { ...parsed.data, preferred_days } } as const;
}

/**
 * A map pin from what people paste: "9.9312, 76.2673", or a Google Maps link such as
 * https://www.google.com/maps/place/.../@9.93,76.26,17z/data=!3d9.9312!4d76.2673 or
 * https://maps.google.com/?q=9.93,76.26. (Short maps.app.goo.gl links are opened first by resolvePin.)
 */
export function parseLatLng(s: string): { lat: number; lng: number } | null {
  const text = decodeURIComponent(s.replace(/\+/g, " "));
  const pick = (a: string, b: string) => ({ lat: Number(a), lng: Number(b) });
  const exact = text.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/); // the pin itself, not the map centre
  if (exact) return pick(exact[1], exact[2]);
  const param = text.match(/[?&](?:q|query|ll|destination|daddr)=(?:loc:)?(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (param) return pick(param[1], param[2]);
  const at = text.match(/@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)/);
  if (at) return pick(at[1], at[2]);
  if (/^https?:/i.test(text.trim())) return null; // a link without coordinates in it
  const m = text.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  return pick(m[1], m[2]);
}

/** Roughly India, so a swapped or mistyped pin (e.g. "76.26, 9.93") is caught before the nurse drives there. */
export function pinProblem(p: { lat: number; lng: number } | null): string | null {
  if (!p || !Number.isFinite(p.lat) || !Number.isFinite(p.lng)) {
    return "Paste the location from Google Maps: long-press the house, then copy the numbers (like 9.9312, 76.2673) or use Share > Copy link.";
  }
  if (p.lat >= 68 && p.lat <= 98 && p.lng >= 6 && p.lng <= 37) return "The two numbers look swapped. The first one (latitude) is the smaller one, around 9 to 10 for Kochi.";
  if (p.lat < 6 || p.lat > 37 || p.lng < 68 || p.lng > 98) return "That place is outside India. Check the location and paste it again.";
  return null;
}

/** What is still missing before a client can be activated (visits need a plan, a nurse, a map pin and consent). */
export function activationGaps(c: { consent_document_path?: string | null; plan_id?: string | null; primary_nurse_id?: string | null; latitude?: number | null; longitude?: number | null }): string[] {
  const gaps: string[] = [];
  if (!c.consent_document_path) gaps.push("upload the signed consent form");
  if (!c.plan_id) gaps.push("choose a plan");
  if (!c.primary_nurse_id) gaps.push("assign a nurse");
  if (c.latitude === null || c.latitude === undefined || c.longitude === null || c.longitude === undefined) gaps.push("add the map pin of the house");
  return gaps;
}

export const RANGE_BOUNDS: Record<string, string> = { min: "normal low", max: "normal high", urgentMin: "urgent low", urgentMax: "urgent high" };

/**
 * Checks a vital's normal and urgent limits are in order (urgent low < normal low < normal high <
 * urgent high). Limits left blank use the default, so they are checked too: "normal high 200" with
 * the default "urgent high 180" would make 190 urgent but 170 fine. Returns the problem, or null.
 */
export function rangeProblem(label: string, set: Record<string, number> | undefined, defaults: Record<string, number | undefined>): string | null {
  if (!set) return null;
  const merged: Record<string, number | undefined> = { ...defaults, ...set };
  const order: [string, string][] = [["urgentMin", "min"], ["min", "max"], ["max", "urgentMax"], ["urgentMin", "max"], ["min", "urgentMax"], ["urgentMin", "urgentMax"]];
  for (const [lo, hi] of order) {
    if (set[lo] === undefined && set[hi] === undefined) continue; // both defaults: fine as shipped
    const a = merged[lo];
    const b = merged[hi];
    if (a !== undefined && b !== undefined && a >= b) {
      const name = (k: string, v: number) => `${RANGE_BOUNDS[k]} (${v}${set[k] === undefined ? ", the default" : ""})`;
      return `${label}: ${name(lo, a)} must be below ${name(hi, b)}.`;
    }
  }
  return null;
}
