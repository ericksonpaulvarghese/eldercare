import AppShell from "@/components/app-shell";
import { requireRole } from "@/lib/auth";

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const profile = await requireRole("admin");
  return (
    <AppShell
      profile={profile}
      nav={[
        { href: "/admin", label: "Today" },
        { href: "/admin/visits", label: "Visits" },
        { href: "/admin/alerts", label: "Alerts" },
        { href: "/admin/messages", label: "Messages" },
        { href: "/admin/enquiries", label: "Enquiries" },
        { href: "/admin/clients", label: "Clients" },
        { href: "/admin/reports", label: "Reports" },
        { href: "/admin/billing", label: "Billing" },
        { href: "/admin/team", label: "Team" },
        { href: "/admin/plans", label: "Plans" },
      ]}
    >
      {children}
    </AppShell>
  );
}
