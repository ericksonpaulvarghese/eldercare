import SubmitButton from "@/components/submit-button";
import { activationGaps } from "@/lib/forms";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ageFrom, formatInZone, googleMapsLink, type Client, type Plan } from "@eldercare/shared";
import { Notice, PageHeader, StatusBadge } from "@/components/app-shell";
import ClientForm from "@/components/client-form";
import ClientSetup, { PinForm } from "@/components/client-setup";
import ClientMedicines, { type MedicineRow } from "@/components/client-medicines";
import ClientVisits, { type VisitRow } from "@/components/client-visits";
import InviteShare from "@/components/invite-share";
import { smsSignInEnabled } from "@/lib/signin";
import LabResultForm from "@/components/lab-result-form";
import LabResults from "@/components/lab-results";
import { deleteLabResultAction } from "@/app/actions/labs";
import { createClient } from "@/lib/supabase/server";
import {
  addEmergencyContactAction,
  addExtraVisitAction,
  cancelVisitAction,
  generateScheduleAction,
  moveVisitAction,
  saveMedicineAction,
  stopMedicineAction,
  assignDoctorAction,
  assignNurseAction,
  inviteFamilyAction,
  removeDoctorAction,
  removeEmergencyContactAction,
  setBillingContactAction,
  setPinAction,
  setPlanAction,
  setStatusAction,
  unlinkFamilyAction,
  updateClientAction,
  uploadConsentAction,
  viewConsentAction,
} from "../actions";

type Search = { ok?: string; error?: string; warn?: string; invite?: string; tab?: string };

export default async function ClientDetail({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<Search> }) {
  const { id } = await params;
  const sp = await searchParams;
  const supabase = await createClient();

  const { data: client } = await supabase.from("clients").select("*").eq("id", id).maybeSingle();
  if (!client) notFound();
  const c = client as Client;
  await supabase.rpc("log_client_view", { p_client: id, p_what: "client" }); // US-02 audit

  const now = new Date();
  const twoWeeksAgo = new Date(now.getTime() - 14 * 86400000).toISOString();
  const twoWeeksAhead = new Date(now.getTime() + 14 * 86400000).toISOString();
  const visitCols = "id, scheduled_at, status, is_extra, check_in_at, check_out_at, check_in_distance_m, nurse:profiles!visits_nurse_id_fkey(full_name)";
  const [plans, contacts, family, doctors, staff, load, invites, upcoming, recent, medicines, nurseInvites] = await Promise.all([
    supabase.from("plans").select("*").order("visits_per_week"),
    supabase.from("emergency_contacts").select("*").eq("client_id", id).order("priority"),
    supabase.from("family_links").select("is_billing_contact, relation, member:profiles(id, full_name, phone, email, timezone)").eq("client_id", id),
    supabase.from("client_doctors").select("doctor:profiles(id, full_name, phone)").eq("client_id", id),
    supabase.from("profiles").select("id, full_name, role, is_active").in("role", ["nurse", "doctor"]).order("full_name"),
    supabase.from("nurse_load").select("*"),
    supabase.from("invitations").select("*").eq("client_id", id).eq("status", "pending"),
    supabase.from("visits").select(visitCols).eq("client_id", id).eq("status", "scheduled")
      .gte("scheduled_at", now.toISOString()).lte("scheduled_at", twoWeeksAhead).order("scheduled_at"),
    supabase.from("visits").select(visitCols).eq("client_id", id).neq("status", "cancelled")
      .gte("scheduled_at", twoWeeksAgo).lt("scheduled_at", now.toISOString()).order("scheduled_at", { ascending: false }),
    supabase.from("medicines").select("*").eq("client_id", id).order("name"),
    supabase.from("invitations").select("full_name").eq("role", "nurse").eq("status", "pending"),
  ]);
  // Plans on offer, plus the client's own plan if it has since been switched off: without it the
  // plan boxes showed "No plan" and the next save quietly took the client off their plan.
  const planList = ((plans.data ?? []) as Plan[]).filter((p) => p.is_active || p.id === c.plan_id);
  // The client's own nurse stays in the list even if switched off, so the box shows who it really is.
  const nurses = (staff.data ?? []).filter((s) => s.role === "nurse" && (s.is_active || s.id === c.primary_nurse_id));
  const doctorOptions = (staff.data ?? []).filter((s) => s.role === "doctor" && s.is_active);
  const loadById = new Map((load.data ?? []).map((l) => [l.nurse_id, l]));
  const plan = planList.find((p) => p.id === c.plan_id);
  const pendingInvite = sp.invite ? (invites.data ?? []).find((i) => i.token === sp.invite) : null;
  const missing = activationGaps(c);
  const canActivate = missing.length === 0;
  // New clients (and paused ones with something missing) get the step-by-step setup card on top.
  const showSetup = c.status === "draft" || (c.status === "paused" && !canActivate);
  const nurseOptions = nurses.map((n) => {
    const l = loadById.get(n.id);
    return { id: n.id, full_name: n.full_name, is_active: n.is_active, assigned: l?.assigned_clients ?? 0, cap: l?.max_active_clients ?? 20 };
  });
  const pinAction = setPinAction.bind(null, id);
  const hasPin = c.latitude !== null && c.longitude !== null;

  return (
    <>
      <PageHeader
        title={c.full_name}
        subtitle={[ageFrom(c.date_of_birth) ? `${ageFrom(c.date_of_birth)} yrs` : null, c.locality, c.city].filter(Boolean).join(" · ")}
        actions={
          <div className="flex items-center gap-2">
            <StatusBadge status={c.status} />
            {c.status !== "active" && !showSetup && (
              <form action={setStatusAction.bind(null, id, "active")}>
                <SubmitButton className="btn" disabled={!canActivate} title={canActivate ? "" : `Still needed: ${missing.join(", ")}`}>
                  {c.status === "paused" ? "Resume visits" : "Activate"}
                </SubmitButton>
              </form>
            )}
            {c.status === "active" && (
              <form action={setStatusAction.bind(null, id, "paused")}><SubmitButton className="btn-secondary">Pause</SubmitButton></form>
            )}
            {c.status !== "ended" && c.status !== "draft" && (
              <form action={setStatusAction.bind(null, id, "ended")}><SubmitButton className="btn-secondary">End service</SubmitButton></form>
            )}
          </div>
        }
      />

      {sp.ok && <Notice kind="ok">{sp.ok}</Notice>}
      {sp.warn && <Notice kind="warn">{sp.warn}</Notice>}
      {sp.error && <Notice kind="error">{sp.error}</Notice>}
      {pendingInvite && (
        <InviteShare token={pendingInvite.token} name={pendingInvite.full_name} phone={pendingInvite.phone} email={pendingInvite.email} />
      )}
      {!canActivate && c.status === "active" && (
        <Notice kind="warn">Missing for this client: {missing.join(", ")}.</Notice>
      )}
      {showSetup && sp.tab !== "edit" && (
        <ClientSetup client={c} plans={planList} nurses={nurseOptions}
          invitedNurses={(nurseInvites.data ?? []).map((i) => i.full_name).filter(Boolean)}
          actions={{
            consent: uploadConsentAction.bind(null, id),
            viewConsent: viewConsentAction.bind(null, id),
            plan: setPlanAction.bind(null, id),
            nurse: assignNurseAction.bind(null, id),
            pin: pinAction,
            activate: setStatusAction.bind(null, id, "active"),
          }} />
      )}

      <div className="mb-4 flex gap-4 border-b border-slate-200 text-sm">
        <Link href={`/admin/clients/${id}`} className={`-mb-px border-b-2 px-1 py-2 ${sp.tab !== "edit" ? "border-brand-600 font-medium" : "border-transparent text-slate-500"}`}>Overview</Link>
        <Link href={`/admin/clients/${id}?tab=edit`} className={`-mb-px border-b-2 px-1 py-2 ${sp.tab === "edit" ? "border-brand-600 font-medium" : "border-transparent text-slate-500"}`}>Edit profile</Link>
      </div>

      {sp.tab === "edit" ? (
        <ClientForm client={c} plans={planList} action={updateClientAction.bind(null, id)} submitLabel="Save changes" />
      ) : (
        <div className="grid gap-4 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <section className="card">
              <h2 className="mb-3 font-medium">Profile</h2>
              <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                <Item k="Address" v={[c.address_line, c.locality, c.city, c.pincode].filter(Boolean).join(", ")} />
                <Item k="Map pin" v={c.latitude !== null && c.longitude !== null
                  ? <a className="text-brand-700 underline" target="_blank" rel="noreferrer" href={googleMapsLink(c.latitude, c.longitude)}>{c.latitude}, {c.longitude}</a>
                  : <a className="text-amber-700 underline" href="#pin-card">Not set (needed for check-in)</a>} />
                <Item k="Language" v={c.language} />
                <Item k="Blood group" v={c.blood_group} />
                <Item k="Conditions" v={c.conditions.join(", ")} />
                <Item k="Allergies" v={c.allergies.length ? <span className="font-medium text-red-700">{c.allergies.join(", ")}</span> : "None recorded"} />
                <Item k="Nearest hospital" v={[c.nearest_hospital, c.nearest_hospital_phone].filter(Boolean).join(" · ")} />
                <Item k="Ambulance" v={c.ambulance_phone} />
              </dl>
              {c.health_history && <p className="mt-3 whitespace-pre-wrap text-sm text-slate-700">{c.health_history}</p>}
            </section>

            <ClientVisits
              active={c.status === "active"}
              upcoming={(upcoming.data ?? []) as unknown as VisitRow[]}
              recent={(recent.data ?? []) as unknown as VisitRow[]}
              generate={generateScheduleAction.bind(null, id)}
              addExtra={addExtraVisitAction.bind(null, id)}
              move={(visitId) => moveVisitAction.bind(null, id, visitId)}
              cancel={(visitId) => cancelVisitAction.bind(null, id, visitId)}
            />

            <ClientMedicines
              medicines={(medicines.data ?? []) as MedicineRow[]}
              add={saveMedicineAction.bind(null, id, null)}
              save={(medId) => saveMedicineAction.bind(null, id, medId)}
              stop={(medId) => stopMedicineAction.bind(null, id, medId)}
            />

            <section className="card" id="labs">
              <h2 className="mb-3 font-medium">Lab results</h2>
              <div className="mb-4">
                <LabResultForm clientId={id} visits={((recent.data ?? []) as unknown as VisitRow[])
                  .filter((v) => v.status === "completed")
                  .map((v) => ({ id: v.id, label: `Visit ${formatInZone(v.check_in_at ?? v.scheduled_at, "Asia/Kolkata")}` }))} />
              </div>
              <LabResults clientId={id} timeZone="Asia/Kolkata" limit={10}
                actions={(r) => (
                  <form action={deleteLabResultAction.bind(null, r.id, `/admin/clients/${id}`)}>
                    <SubmitButton className="text-xs text-red-700 hover:underline">Remove</SubmitButton>
                  </form>
                )} />
            </section>

            <section className="card">
              <h2 className="mb-3 font-medium">Family members</h2>
              <ul className="mb-4 divide-y divide-slate-100 text-sm">
                {(family.data ?? []).map((f) => {
                  const m = f.member as unknown as { id: string; full_name: string; phone: string | null; email: string | null; timezone: string };
                  return (
                    <li key={m.id} className="flex flex-wrap items-center gap-2 py-2">
                      <span className="font-medium">{m.full_name || "(name not set)"}</span>
                      <span className="text-slate-500">{[m.phone && `+${m.phone.replace(/^\+/, "")}`, m.email, m.timezone].filter(Boolean).join(" · ")}</span>
                      {f.is_billing_contact && <span className="badge bg-brand-100 text-brand-700">Billing contact</span>}
                      <span className="ml-auto flex gap-2">
                        {!f.is_billing_contact && (
                          <form action={setBillingContactAction.bind(null, id, m.id)}><SubmitButton className="text-xs text-brand-700 underline">Make billing contact</SubmitButton></form>
                        )}
                        <form action={unlinkFamilyAction.bind(null, id, m.id)}><SubmitButton className="text-xs text-red-700 underline">Unlink</SubmitButton></form>
                      </span>
                    </li>
                  );
                })}
                {(invites.data ?? []).filter((i) => i.role === "family").map((i) => (
                  <li key={i.id} className="flex flex-wrap items-center gap-2 py-2 text-slate-500">
                    <span>{i.full_name}</span>
                    <span>{[i.phone, i.email].filter(Boolean).join(" · ")}</span>
                    <StatusBadge status="pending" />
                    <Link className="ml-auto text-xs text-brand-700 underline" href={`/admin/clients/${id}?invite=${i.token}`}>Share invite</Link>
                  </li>
                ))}
                {!family.data?.length && !invites.data?.length && <li className="py-2 text-slate-500">No family members yet.</li>}
              </ul>
              <form action={inviteFamilyAction.bind(null, id)} className="grid gap-3 sm:grid-cols-2">
                <input name="full_name" className="input" placeholder="Name (e.g. Anil, son in Dubai)" required />
                <input name="phone" className="input" placeholder="Mobile with country code" inputMode="tel" />
                <input name="email" type="email" className="input" placeholder={smsSignInEnabled() ? "Email (optional)" : "Email (needed to sign in)"} required={!smsSignInEnabled()} />
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" name="is_billing_contact" /> Billing contact</label>
                <div className="sm:col-span-2"><SubmitButton className="btn-secondary">Invite family member</SubmitButton></div>
              </form>
            </section>

            <section className="card">
              <h2 className="mb-3 font-medium">Emergency contacts</h2>
              <ul className="mb-4 divide-y divide-slate-100 text-sm">
                {(contacts.data ?? []).map((e) => (
                  <li key={e.id} className="flex items-center gap-2 py-2">
                    <span className="font-medium">{e.name}</span>
                    <span className="text-slate-500">{e.relation}</span>
                    <a href={`tel:${e.phone}`} className="text-brand-700">{e.phone}</a>
                    <form action={removeEmergencyContactAction.bind(null, id, e.id)} className="ml-auto">
                      <SubmitButton className="text-xs text-red-700 underline">Remove</SubmitButton>
                    </form>
                  </li>
                ))}
                {!contacts.data?.length && <li className="py-2 text-slate-500">None yet.</li>}
              </ul>
              <form action={addEmergencyContactAction.bind(null, id)} className="grid gap-3 sm:grid-cols-4">
                <input name="name" className="input" placeholder="Name" required />
                <input name="relation" className="input" placeholder="Relation" />
                <input name="phone" className="input" placeholder="Phone" inputMode="tel" required />
                <SubmitButton className="btn-secondary">Add</SubmitButton>
              </form>
            </section>
          </div>

          <div className="space-y-4">
            {!(showSetup && !hasPin) && <section className="card" id="pin-card">
              <h2 className="mb-1 font-medium">Map pin of the house</h2>
              {c.latitude !== null && c.longitude !== null ? (
                <p className="mb-3 text-sm">
                  <a className="text-brand-700 underline" target="_blank" rel="noreferrer" href={googleMapsLink(c.latitude, c.longitude)}>{c.latitude}, {c.longitude}</a>
                  <span className="block text-xs text-slate-500">The nurse can check in within 200 m of this point. Paste a new one below to change it.</span>
                </p>
              ) : (
                <p className="mb-3 text-sm text-amber-700">Not set yet. The nurse can&apos;t check in without it.</p>
              )}
              <PinForm client={c} action={pinAction} compact />
            </section>}

            {!showSetup && <>
            <section className="card">
              <h2 className="mb-3 font-medium">Primary nurse</h2>
              <form action={assignNurseAction.bind(null, id)} className="space-y-3">
                <select name="nurse_id" className="input" defaultValue={c.primary_nurse_id ?? ""}>
                  <option value="">Unassigned</option>
                  {nurses.map((n) => {
                    const l = loadById.get(n.id);
                    return <option key={n.id} value={n.id}>{n.full_name} ({l?.assigned_clients ?? 0}/{l?.max_active_clients ?? 20}){n.is_active ? "" : ", switched off"}</option>;
                  })}
                </select>
                <SubmitButton className="btn-secondary w-full">Save nurse</SubmitButton>
              </form>
              {!nurses.length && <p className="mt-2 text-xs text-slate-500">No nurse has signed in yet. <Link className="text-brand-700 underline" href="/admin/team">Invite one on the Team page</Link>; they show up here after their first sign-in.</p>}
            </section>

            <section className="card">
              <h2 className="mb-3 font-medium">Plan</h2>
              <form action={setPlanAction.bind(null, id)} className="space-y-3">
                <select name="plan_id" className="input" defaultValue={c.plan_id ?? ""}>
                  <option value="">No plan</option>
                  {planList.map((p) => <option key={p.id} value={p.id}>{p.name}{p.is_active ? "" : " (no longer offered)"}</option>)}
                </select>
                <SubmitButton className="btn-secondary w-full">Save plan</SubmitButton>
              </form>
              {plan && <p className="mt-2 text-xs text-slate-500">₹{Number(plan.monthly_price_inr).toLocaleString("en-IN")}/month + GST · {plan.visits_per_week} visit(s)/week</p>}
            </section>
            </>}

            <section className="card">
              <h2 className="mb-3 font-medium">Doctors</h2>
              <ul className="mb-3 space-y-1 text-sm">
                {(doctors.data ?? []).map((d) => {
                  const doc = d.doctor as unknown as { id: string; full_name: string };
                  return (
                    <li key={doc.id} className="flex items-center justify-between">
                      <span>{doc.full_name}</span>
                      <form action={removeDoctorAction.bind(null, id, doc.id)}><SubmitButton className="text-xs text-red-700 underline">Remove</SubmitButton></form>
                    </li>
                  );
                })}
              </ul>
              <form action={assignDoctorAction.bind(null, id)} className="flex gap-2">
                <select name="doctor_id" className="input" defaultValue="">
                  <option value="" disabled>Add a doctor</option>
                  {doctorOptions.map((d) => <option key={d.id} value={d.id}>{d.full_name}</option>)}
                </select>
                <SubmitButton className="btn-secondary">Add</SubmitButton>
              </form>
            </section>

            {!showSetup && <section className="card">
              <h2 className="mb-3 font-medium">Consent form</h2>
              {c.consent_document_path ? (
                <div className="mb-3 flex items-center justify-between text-sm">
                  <span>Uploaded{c.consent_signed_on ? `, signed ${c.consent_signed_on}` : ""}</span>
                  <form action={viewConsentAction.bind(null, id)}><SubmitButton className="text-brand-700 underline">View</SubmitButton></form>
                </div>
              ) : (
                <p className="mb-3 text-sm text-amber-700">Not uploaded yet.</p>
              )}
              <form action={uploadConsentAction.bind(null, id)} className="space-y-2">
                <input type="file" name="consent" accept="application/pdf,image/*" className="block w-full text-sm" required />
                <input type="date" name="consent_signed_on" className="input" aria-label="Date signed" />
                <SubmitButton className="btn-secondary w-full">{c.consent_document_path ? "Replace" : "Upload"}</SubmitButton>
              </form>
            </section>}
          </div>
        </div>
      )}
    </>
  );
}

function Item({ k, v }: { k: string; v: React.ReactNode }) {
  return (
    <div>
      <dt className="text-slate-500">{k}</dt>
      <dd>{v || "-"}</dd>
    </div>
  );
}
