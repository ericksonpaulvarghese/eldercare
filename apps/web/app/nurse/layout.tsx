import AppShell from "@/components/app-shell";
import { requireRole } from "@/lib/auth";

export default async function NurseLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireRole("nurse");
  return (
    <AppShell profile={profile} nav={[{ href: "/nurse", label: "Home" }, { href: "/nurse/messages", label: "Questions from families" }]}>
      {children}
    </AppShell>
  );
}
