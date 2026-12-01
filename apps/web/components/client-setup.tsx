import Link from "next/link";
import { googleMapsLink, type Client, type Plan } from "@eldercare/shared";
import SubmitButton from "@/components/submit-button";

type Bound = (fd: FormData) => Promise<void>;

export interface NurseOption {
  id: string;
  full_name: string;
  is_active: boolean;
  assigned: number;
  cap: number;
}

/** Paste box for the house's map pin. Used in the setup steps and on the client page. */
export function PinForm({ client: c, action, compact = false }: { client: Client; action: Bound; compact?: boolean }) {
  const address = [c.address_line, c.locality, c.city, c.pincode].filter(Boolean).join(", ");
  return (
    <form action={action} className="space-y-2" id="pin">
      <label className="block text-sm">
        {!compact && <span className="label">Location of the house</span>}
        <input name="pin" className="input" required placeholder="Paste from Google Maps, e.g. 9.9312, 76.2673 or a maps link"
          aria-label="Map pin from Google Maps" />
      </label>
      <p className="text-xs text-slate-500">
        In Google Maps, find the house, long-press on it and copy the numbers, or tap Share and copy the link. A location
        shared on WhatsApp works too.{" "}
        <a className="text-brand-700 underline" href={googleMapsLink(null, null, address)} target="_blank" rel="noreferrer">Find this address in Google Maps</a>
      </p>
      <SubmitButton className="btn-secondary w-full" pendingText="Finding the place...">Save location</SubmitButton>
    </form>
  );
}

function Step({ n, done, title, children }: { n: number; done: boolean; title: string; children: React.ReactNode }) {
  return (
    <li className="flex gap-3 border-t border-slate-100 py-4 first:border-0 first:pt-0">
      <span aria-hidden className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-sm font-semibold ${done ? "bg-brand-600 text-white" : "bg-slate-100 text-slate-600"}`}>
        {done ? "✓" : n}
      </span>
      <div className="min-w-0 flex-1">
        <h3 className="font-medium">{title} {done && <span className="sr-only">(done)</span>}</h3>
        <div className="mt-2 text-sm">{children}</div>
      </div>
    </li>
  );
}

/**
 * The four things a client needs before visits can start, each one fillable right here, in order,
 * with Activate at the end. Shown at the top of a client who isn't active yet.
 */
export default function ClientSetup({ client: c, plans, nurses, invitedNurses, actions }: {
  client: Client;
  plans: Plan[];
  nurses: NurseOption[];
  invitedNurses: string[];
  actions: { consent: Bound; viewConsent: () => Promise<void>; plan: Bound; nurse: Bound; pin: Bound; activate: () => Promise<void> };
}) {
  const hasPin = c.latitude !== null && c.longitude !== null;
  const steps = [Boolean(c.consent_document_path), Boolean(c.plan_id), Boolean(c.primary_nurse_id), hasPin];
  const ready = steps.every(Boolean);
  const nurse = nurses.find((n) => n.id === c.primary_nurse_id);
  const plan = plans.find((p) => p.id === c.plan_id);
  return (
    <section className="card mb-4 border-brand-200" aria-label="Get ready to start visits">
      <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-lg font-semibold">Get ready to start visits</h2>
        <span className="text-sm text-slate-500">{steps.filter(Boolean).length} of 4 done</span>
      </div>
      <ol>
        <Step n={1} done={steps[0]} title="Signed consent form">
          {c.consent_document_path ? (
            <div className="flex flex-wrap items-center gap-3">
              <span>Uploaded{c.consent_signed_on ? `, signed ${c.consent_signed_on}` : ""}.</span>
              <form action={actions.viewConsent}><SubmitButton className="text-brand-700 underline">View</SubmitButton></form>
            </div>
          ) : (
            <form action={actions.consent} className="flex flex-wrap items-end gap-2">
              <input type="file" name="consent" accept="application/pdf,image/*" className="block max-w-full text-sm" required aria-label="Consent form file" />
              <label className="text-xs text-slate-500">Date signed (optional)
                <input type="date" name="consent_signed_on" className="input" />
              </label>
              <SubmitButton className="btn-secondary" pendingText="Uploading...">Upload</SubmitButton>
            </form>
          )}
        </Step>
        <Step n={2} done={steps[1]} title="Plan">
          <form action={actions.plan} className="flex flex-wrap gap-2">
            <select name="plan_id" className="input max-w-xs" defaultValue={c.plan_id ?? ""} aria-label="Plan">
              <option value="">Choose a plan</option>
              {plans.map((p) => (
                <option key={p.id} value={p.id}>{p.name} · ₹{Number(p.monthly_price_inr).toLocaleString("en-IN")}/month{p.is_active ? "" : " (no longer offered)"}</option>
              ))}
            </select>
            <SubmitButton className="btn-secondary">{plan ? "Change" : "Save"}</SubmitButton>
          </form>
        </Step>
        <Step n={3} done={steps[2]} title="Nurse">
          <form action={actions.nurse} className="flex flex-wrap gap-2">
            <select name="nurse_id" className="input max-w-xs" defaultValue={c.primary_nurse_id ?? ""} aria-label="Nurse">
              <option value="">Choose a nurse</option>
              {nurses.map((n) => (
                <option key={n.id} value={n.id}>{n.full_name || "(name not set)"} · {n.assigned}/{n.cap} clients{n.is_active ? "" : " (switched off)"}</option>
              ))}
            </select>
            <SubmitButton className="btn-secondary">{nurse ? "Change" : "Save"}</SubmitButton>
          </form>
          {invitedNurses.length > 0 && (
            <p className="mt-2 text-xs text-amber-800">
              {invitedNurses.join(", ")} {invitedNurses.length > 1 ? "are" : "is"} invited but hasn&apos;t signed in yet. A nurse appears here after signing in once.
            </p>
          )}
          {!nurses.length && !invitedNurses.length && (
            <p className="mt-2 text-xs text-slate-500">No nurses yet. <Link className="text-brand-700 underline" href="/admin/team">Invite one on the Team page</Link>.</p>
          )}
        </Step>
        <Step n={4} done={steps[3]} title="Map pin of the house">
          {hasPin ? (
            <p>
              Saved: <a className="text-brand-700 underline" target="_blank" rel="noreferrer" href={googleMapsLink(c.latitude, c.longitude)}>{c.latitude}, {c.longitude}</a>.
              The nurse checks in within 200 m of it. <a className="text-slate-500 underline" href="#pin-card">Change</a>
            </p>
          ) : (
            <PinForm client={c} action={actions.pin} compact />
          )}
        </Step>
      </ol>
      <form action={actions.activate} className="mt-4 flex flex-wrap items-center gap-3 border-t border-slate-100 pt-4">
        <SubmitButton className="btn" disabled={!ready} pendingText="Activating...">Activate and schedule visits</SubmitButton>
        <span className="text-sm text-slate-500">
          {ready ? "Visits are booked for the next 4 weeks and show up in the nurse's app." : "Finish the steps above to activate."}
        </span>
      </form>
    </section>
  );
}
