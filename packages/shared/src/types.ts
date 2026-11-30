// Shapes shared by the web app and (later) the nurse mobile app.
export type UserRole = "admin" | "nurse" | "family" | "doctor";
export type ClientStatus = "draft" | "active" | "paused" | "ended";
export type VisitStatus = "scheduled" | "in_progress" | "completed" | "missed" | "cancelled";
export type AlertSeverity = "watch" | "urgent";

export interface Profile {
  id: string;
  role: UserRole;
  full_name: string;
  phone: string | null;
  email: string | null;
  timezone: string;
  max_active_clients: number;
  is_active: boolean;
}

export interface Client {
  id: string;
  full_name: string;
  date_of_birth: string | null;
  gender: string | null;
  language: string;
  address_line: string;
  locality: string | null;
  city: string;
  pincode: string | null;
  latitude: number | null;
  longitude: number | null;
  blood_group: string | null;
  conditions: string[];
  allergies: string[];
  health_history: string | null;
  nearest_hospital: string | null;
  nearest_hospital_phone: string | null;
  ambulance_phone: string | null;
  consent_document_path: string | null;
  consent_signed_on: string | null;
  status: ClientStatus;
  primary_nurse_id: string | null;
  plan_id: string | null;
  preferred_days: number[];
  preferred_time: string;
  vital_ranges: VitalRanges | null;
}

export interface Plan {
  id: string;
  name: string;
  visits_per_week: number;
  monthly_price_inr: number;
  extra_visit_price_inr: number;
  gst_percent: number;
  is_active: boolean;
}

export interface EmergencyContact {
  id: string;
  client_id: string;
  name: string;
  relation: string | null;
  phone: string;
  priority: number;
}

export interface Invitation {
  id: string;
  role: UserRole;
  full_name: string;
  phone: string | null;
  email: string | null;
  client_id: string | null;
  is_billing_contact: boolean;
  status: "pending" | "accepted" | "expired" | "revoked";
  token: string;
  expires_at: string;
  created_at: string;
}

export type VitalKey = "bp_systolic" | "bp_diastolic" | "pulse" | "spo2" | "blood_sugar" | "temperature_c";

export interface Range {
  /** Below this is out of normal range. */
  min?: number;
  /** Above this is out of normal range. */
  max?: number;
  /** Below this is urgent. */
  urgentMin?: number;
  /** Above this is urgent. */
  urgentMax?: number;
}

export type VitalRanges = Partial<Record<VitalKey, Range>>;

export type VitalsReading = Partial<Record<VitalKey | "weight_kg", number | null>> & {
  /** True when the sugar reading was taken fasting; it is then checked against the fasting range. */
  blood_sugar_fasting?: boolean | null;
};
