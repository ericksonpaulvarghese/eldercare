import AppShell, { PageHeader } from "@/components/app-shell";
import { requireRole } from "@/lib/auth";

export default async function DoctorHome() {
  const profile = await requireRole("doctor");
  return (
    <AppShell profile={profile} nav={[]}>
      <PageHeader title={`Welcome${profile.full_name ? ", " + profile.full_name : ""}`} />
      <div className="card text-sm text-slate-600">You are signed in. This area arrives with the doctor review screens (milestone 3).</div>
    </AppShell>
  );
}
