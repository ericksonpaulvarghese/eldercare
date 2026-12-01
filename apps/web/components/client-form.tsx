"use client";
import { useActionState } from "react";
import type { Client, Plan } from "@eldercare/shared";
import SubmitButton from "@/components/submit-button";
import type { ClientFormState } from "@/app/admin/clients/actions";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const BLOOD_GROUPS = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

type Values = Record<string, string | string[] | undefined>;

function Label({ htmlFor, children, required }: { htmlFor: string; children: React.ReactNode; required?: boolean }) {
  return (
    <label className="label" htmlFor={htmlFor}>
      {children}
      {required ? <span className="text-red-600" aria-hidden> *</span> : <span className="font-normal text-slate-400"> (optional)</span>}
    </label>
  );
}

function ErrorText({ id, error }: { id: string; error?: string }) {
  return error ? <p id={`${id}-error`} className="mt-1 text-xs text-red-700">{error}</p> : null;
}

function Field({ label, name, value, error, type = "text", placeholder, required, hint, inputMode }: {
  label: string; name: string; value: string; error?: string; type?: string; placeholder?: string; required?: boolean; hint?: string;
  inputMode?: React.HTMLAttributes<HTMLInputElement>["inputMode"];
}) {
  return (
    <div>
      <Label htmlFor={name} required={required}>{label}</Label>
      <input id={name} name={name} type={type} defaultValue={value} placeholder={placeholder} required={required}
        inputMode={inputMode} step={type === "number" ? "any" : undefined} aria-invalid={Boolean(error)}
        aria-describedby={error ? `${name}-error` : undefined}
        className={`input ${error ? "border-red-500 ring-1 ring-red-500" : ""}`} />
      <ErrorText id={name} error={error} />
      {hint && !error && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

/** Client profile form (US-04), used for both create and edit. Required fields are marked with *. */
export default function ClientForm({ client, plans, action, submitLabel }: {
  client?: Partial<Client>;
  plans: Plan[];
  action: (prev: ClientFormState, fd: FormData) => Promise<ClientFormState>;
  submitLabel: string;
}) {
  const [state, formAction] = useActionState(action, {});
  const c = client ?? {};
  const errors = state.fieldErrors ?? {};
  // After a failed save, show what was typed (not the stored values), so nothing is lost.
  const typed: Values | null = state.values ?? null;
  const val = (name: string, stored: string | number | null | undefined) =>
    typed ? String(typed[name] ?? "") : stored === null || stored === undefined ? "" : String(stored);
  const days = typed ? ((typed.preferred_days as string[] | undefined) ?? []).map(Number) : (c.preferred_days ?? []);
  // A new key after each failed save re-applies the typed values to the inputs.
  const formKey = JSON.stringify(state.values ?? null);

  return (
    <form action={formAction} key={formKey} className="space-y-6" noValidate>
      <p className="text-sm text-slate-500">Fields marked <span className="text-red-600">*</span> are required. Everything else can be added later.</p>
      {state.error && (
        <div role="alert" className="rounded-lg bg-red-50 p-3 text-sm text-red-800">
          {state.error}
          {Object.keys(errors).length > 0 && (
            <ul className="mt-1 list-disc pl-5">{Object.values(errors).map((e) => <li key={e}>{e}</li>)}</ul>
          )}
        </div>
      )}
      <section className="card space-y-4">
        <h2 className="font-medium">Personal details</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" name="full_name" value={val("full_name", c.full_name)} error={errors.full_name} required />
          <Field label="Date of birth" name="date_of_birth" type="date" value={val("date_of_birth", c.date_of_birth)} error={errors.date_of_birth} required />
          <div>
            <Label htmlFor="gender">Gender</Label>
            <select id="gender" name="gender" className="input" defaultValue={val("gender", c.gender)}>
              <option value="">Not set</option>
              <option>Female</option>
              <option>Male</option>
              <option>Other</option>
            </select>
          </div>
          <Field label="Language" name="language" value={val("language", c.language ?? "Malayalam")} error={errors.language} />
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="font-medium">Address and map pin</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="House / street" name="address_line" value={val("address_line", c.address_line)} error={errors.address_line} required />
          </div>
          <Field label="Locality" name="locality" value={val("locality", c.locality)} error={errors.locality} placeholder="e.g. Kakkanad" required />
          <Field label="City" name="city" value={val("city", c.city ?? "Kochi")} error={errors.city} required />
          <Field label="PIN code" name="pincode" value={val("pincode", c.pincode)} error={errors.pincode} placeholder="682030" inputMode="numeric" required />
          <div />
          <Field label="Latitude" name="latitude" value={val("latitude", c.latitude)} error={errors.latitude} placeholder="9.9312" inputMode="decimal"
            hint="Needed before visits can start. In Google Maps, long-press the house and paste the numbers here (e.g. 9.9312, 76.2673). You can also leave it now and paste a Google Maps link on the client page later." />
          <Field label="Longitude" name="longitude" value={val("longitude", c.longitude)} error={errors.longitude} placeholder="76.2673" inputMode="decimal" />
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="font-medium">Health</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="blood_group">Blood group</Label>
            <select id="blood_group" name="blood_group" className="input" defaultValue={val("blood_group", c.blood_group)}>
              {BLOOD_GROUPS.map((b) => <option key={b} value={b}>{b || "Not known"}</option>)}
            </select>
          </div>
          <div />
          <Field label="Conditions" name="conditions" value={val("conditions", c.conditions?.join(", "))} error={errors.conditions} placeholder="Diabetes, Hypertension"
            hint="Separate with commas." />
          <Field label="Allergies" name="allergies" value={val("allergies", c.allergies?.join(", "))} error={errors.allergies} placeholder="Penicillin" />
          <div className="sm:col-span-2">
            <Label htmlFor="health_history">Health history</Label>
            <textarea id="health_history" name="health_history" rows={4} className="input" defaultValue={val("health_history", c.health_history)} />
          </div>
          <Field label="Nearest hospital" name="nearest_hospital" value={val("nearest_hospital", c.nearest_hospital)} error={errors.nearest_hospital} />
          <Field label="Hospital phone" name="nearest_hospital_phone" type="tel" value={val("nearest_hospital_phone", c.nearest_hospital_phone)} error={errors.nearest_hospital_phone} />
          <Field label="Ambulance phone" name="ambulance_phone" type="tel" value={val("ambulance_phone", c.ambulance_phone)} error={errors.ambulance_phone} />
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="font-medium">Plan and visit preference</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="plan_id">Plan</Label>
            <select id="plan_id" name="plan_id" className="input" defaultValue={val("plan_id", c.plan_id)}>
              <option value="">No plan yet</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>{p.name} (₹{Number(p.monthly_price_inr).toLocaleString("en-IN")}/month){p.is_active ? "" : ", no longer offered"}</option>
              ))}
            </select>
            <p className="mt-1 text-xs text-slate-500">Needed before activation.</p>
          </div>
          <Field label="Preferred time" name="preferred_time" type="time" value={val("preferred_time", (c.preferred_time ?? "10:00").slice(0, 5))} error={errors.preferred_time} />
          <fieldset className="sm:col-span-2">
            <legend className="label">Preferred days <span className="font-normal text-slate-400">(optional)</span></legend>
            <div className="flex flex-wrap gap-3">
              {DAYS.map((d, i) => (
                <label key={d} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" name="preferred_days" value={i + 1} defaultChecked={days.includes(i + 1)} />
                  {d}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </section>

      <div className="flex justify-end">
        <SubmitButton className="btn" pendingText="Saving...">{submitLabel}</SubmitButton>
      </div>
    </form>
  );
}
