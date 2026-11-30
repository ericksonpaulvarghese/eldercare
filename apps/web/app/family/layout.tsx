import AppShell from "@/components/app-shell";
import { requireRole } from "@/lib/auth";

export default async function FamilyLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireRole("family");
  return (
    <AppShell profile={profile} nav={[
      { href: "/family", label: "Home" },
      { href: "/family/messages", label: "Messages" },
      { href: "/family/reports", label: "Reports" },
      { href: "/family/invoices", label: "Invoices" },
      { href: "/family/settings", label: "Settings" },
    ]}>
      {children}
    </AppShell>
  );
}
