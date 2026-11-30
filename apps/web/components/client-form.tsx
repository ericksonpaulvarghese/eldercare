import type { Client, Plan } from "@eldercare/shared";

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const BLOOD_GROUPS = ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];

function Field({ label, name, defaultValue, type = "text", placeholder, required, hint }: {
  label: string; name: string; defaultValue?: string | number | null; type?: string; placeholder?: string; required?: boolean; hint?: string;
}) {
  return (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <input id={name} name={name} type={type} className="input" defaultValue={defaultValue ?? ""} placeholder={placeholder}
        required={required} step={type === "number" ? "any" : undefined} />
      {hint && <p className="mt-1 text-xs text-slate-500">{hint}</p>}
    </div>
  );
}

/** Client profile form (US-04), used for both create and edit. */
export default function ClientForm({ client, plans, action, submitLabel }: {
  client?: Partial<Client>; plans: Plan[]; action: (fd: FormData) => Promise<void>; submitLabel: string;
}) {
  const c = client ?? {};
  return (
    <form action={action} className="space-y-6">
      <section className="card space-y-4">
        <h2 className="font-medium">Personal details</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" name="full_name" defaultValue={c.full_name} required />
          <Field label="Date of birth" name="date_of_birth" type="date" defaultValue={c.date_of_birth} />
          <div>
            <label className="label" htmlFor="gender">Gender</label>
            <select id="gender" name="gender" className="input" defaultValue={c.gender ?? ""}>
              <option value="">Not set</option>
              <option>Female</option>
              <option>Male</option>
              <option>Other</option>
            </select>
          </div>
          <Field label="Language" name="language" defaultValue={c.language ?? "Malayalam"} />
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="font-medium">Address and map pin</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2">
            <Field label="House / street" name="address_line" defaultValue={c.address_line} />
          </div>
          <Field label="Locality" name="locality" defaultValue={c.locality} placeholder="e.g. Kakkanad" />
          <Field label="City" name="city" defaultValue={c.city ?? "Kochi"} />
          <Field label="PIN code" name="pincode" defaultValue={c.pincode} />
          <div />
          <Field label="Latitude" name="latitude" type="number" defaultValue={c.latitude} placeholder="9.9312"
            hint="In Google Maps, long-press the house and copy the numbers shown." />
          <Field label="Longitude" name="longitude" type="number" defaultValue={c.longitude} placeholder="76.2673" />
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="font-medium">Health</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="blood_group">Blood group</label>
            <select id="blood_group" name="blood_group" className="input" defaultValue={c.blood_group ?? ""}>
              {BLOOD_GROUPS.map((b) => <option key={b} value={b}>{b || "Not known"}</option>)}
            </select>
          </div>
          <div />
          <Field label="Conditions" name="conditions" defaultValue={c.conditions?.join(", ")} placeholder="Diabetes, Hypertension"
            hint="Separate with commas." />
          <Field label="Allergies" name="allergies" defaultValue={c.allergies?.join(", ")} placeholder="Penicillin" />
          <div className="sm:col-span-2">
            <label className="label" htmlFor="health_history">Health history</label>
            <textarea id="health_history" name="health_history" rows={4} className="input" defaultValue={c.health_history ?? ""} />
          </div>
          <Field label="Nearest hospital" name="nearest_hospital" defaultValue={c.nearest_hospital} />
          <Field label="Hospital phone" name="nearest_hospital_phone" type="tel" defaultValue={c.nearest_hospital_phone} />
          <Field label="Ambulance phone" name="ambulance_phone" type="tel" defaultValue={c.ambulance_phone} />
        </div>
      </section>

      <section className="card space-y-4">
        <h2 className="font-medium">Plan and visit preference</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="plan_id">Plan</label>
            <select id="plan_id" name="plan_id" className="input" defaultValue={c.plan_id ?? ""}>
              <option value="">No plan yet</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>{p.name} (₹{Number(p.monthly_price_inr).toLocaleString("en-IN")}/month)</option>
              ))}
            </select>
          </div>
          <Field label="Preferred time" name="preferred_time" type="time" defaultValue={(c.preferred_time ?? "10:00").slice(0, 5)} />
          <fieldset className="sm:col-span-2">
            <legend className="label">Preferred days</legend>
            <div className="flex flex-wrap gap-3">
              {DAYS.map((d, i) => (
                <label key={d} className="flex items-center gap-1.5 text-sm">
                  <input type="checkbox" name="preferred_days" value={i + 1} defaultChecked={c.preferred_days?.includes(i + 1)} />
                  {d}
                </label>
              ))}
            </div>
          </fieldset>
        </div>
      </section>

      <div className="flex justify-end">
        <button className="btn">{submitLabel}</button>
      </div>
    </form>
  );
}
