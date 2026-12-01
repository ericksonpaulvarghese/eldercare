import type { LabValueDraft, VisitStatus, VitalRanges } from "@eldercare/shared";

/** A visit on the nurse's list, as cached on the phone. */
export interface DayVisit {
  id: string;
  client_id: string;
  scheduled_at: string;
  status: VisitStatus;
  check_in_at: string | null;
  check_out_at: string | null;
  is_extra: boolean;
  full_name: string;
  address_line: string;
  locality: string | null;
  latitude: number | null;
  longitude: number | null;
  allergies: string[];
  conditions: string[];
  ambulance_phone: string | null;
  nearest_hospital: string | null;
  nearest_hospital_phone: string | null;
  vital_ranges: VitalRanges | null;
}

export interface Medicine {
  id: string;
  client_id: string;
  name: string;
  dose: string;
  timing: string;
  doses_per_day: number;
  current_stock: number | null;
}

export type MedStatus = "taken" | "missed" | "refused";

/** Everything the nurse enters for one visit. Saved on the phone as they go (US-14). */
export interface VisitDraft {
  visitId: string;
  clientId: string;
  checkIn?: { at: string; lat: number | null; lng: number | null; distanceM: number | null; reason?: string };
  vitals: {
    bp_systolic?: string;
    bp_diastolic?: string;
    pulse?: string;
    spo2?: string;
    blood_sugar?: string;
    blood_sugar_fasting?: boolean;
    temperature_c?: string;
    weight_kg?: string;
  };
  vitalsRecordedAt?: string;
  medicines: Record<string, { status?: MedStatus; remaining?: string }>;
  notes: string;
  summary: string;
  photos: { localUri: string; id: string }[];
  /** Lab reports added at this visit; uploaded with the visit when it syncs. */
  labs?: LabDraft[];
  checkOutAt?: string;
}

/** A lab report the nurse adds at a visit: photos or PDFs of the report plus its key values. */
export interface LabDraft {
  id: string;
  title: string;
  labName: string;
  testedOn: string; // YYYY-MM-DD
  values: LabValueDraft[];
  files: { id: string; localUri: string; name: string; mime: string }[];
}
