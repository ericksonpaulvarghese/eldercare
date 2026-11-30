import AppShell from "@/components/app-shell";
import { requireRole } from "@/lib/auth";

export default async function DoctorLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireRole("doctor");
  return <AppShell profile={profile} nav={[{ href: "/doctor", label: "Alerts and clients" }]}>{children}</AppShell>;
}
