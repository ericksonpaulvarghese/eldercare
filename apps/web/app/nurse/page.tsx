import AppShell, { PageHeader } from "@/components/app-shell";
import { requireRole } from "@/lib/auth";

export default async function NurseHome() {
  const profile = await requireRole("nurse");
  return (
    <AppShell profile={profile} nav={[]}>
      <PageHeader title={`Welcome${profile.full_name ? ", " + profile.full_name : ""}`} />
      <div className="card text-sm text-slate-600">You are signed in. This area arrives with the nurse Android app (milestone 2).</div>
    </AppShell>
  );
}
