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

export const clientSchema = z.object({
  full_name: z.string().trim().min(2, "Name is required").max(120),
  date_of_birth: text(10),
  gender: text(20),
  language: z.string().trim().max(40).default("Malayalam"),
  address_line: z.string().trim().max(300).default(""),
  locality: text(100),
  city: z.string().trim().max(60).default("Kochi"),
  pincode: text(10),
  latitude: num.refine((v) => v === null || (v >= -90 && v <= 90), "Latitude must be between -90 and 90"),
  longitude: num.refine((v) => v === null || (v >= -180 && v <= 180), "Longitude must be between -180 and 180"),
  blood_group: text(5),
  conditions: list,
  allergies: list,
  health_history: text(4000),
  nearest_hospital: text(200),
  nearest_hospital_phone: text(20),
  ambulance_phone: text(20),
  plan_id: text(40),
  preferred_time: z.string().regex(/^\d{2}:\d{2}$/).default("10:00"),
});

export function parseClientForm(fd: FormData) {
  const raw: Record<string, unknown> = Object.fromEntries(fd.entries());
  const parsed = clientSchema.safeParse(raw);
  if (!parsed.success) return { error: parsed.error.issues.map((i) => i.message).join(". ") } as const;
  const preferred_days = fd
    .getAll("preferred_days")
    .map((d) => Number(d))
    .filter((d) => d >= 1 && d <= 7);
  return { data: { ...parsed.data, preferred_days } } as const;
}

/** "lat, lng" pasted from Google Maps → numbers. */
export function parseLatLng(s: string): { lat: number; lng: number } | null {
  const m = s.match(/(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)/);
  if (!m) return null;
  return { lat: Number(m[1]), lng: Number(m[2]) };
}
