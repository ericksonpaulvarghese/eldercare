import Link from "next/link";
import { PageHeader } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";

export default async function AdminHome() {
  const supabase = await createClient();
  const count = (q: PromiseLike<{ count: number | null }>) => q.then((r) => r.count ?? 0);
  const [urgent, openAlerts, unread, active, draft, unassigned, nurses, invites] = await Promise.all([
    count(supabase.from("alerts").select("*", { count: "exact", head: true }).eq("severity", "urgent").neq("status", "handled")),
    count(supabase.from("alerts").select("*", { count: "exact", head: true }).neq("status", "handled")),
    count(supabase.from("messages").select("*", { count: "exact", head: true }).is("read_by_admin_at", null)),
    count(supabase.from("clients").select("*", { count: "exact", head: true }).eq("status", "active")),
    count(supabase.from("clients").select("*", { count: "exact", head: true }).eq("status", "draft")),
    count(supabase.from("clients").select("*", { count: "exact", head: true }).is("primary_nurse_id", null).neq("status", "ended")),
    count(supabase.from("profiles").select("*", { count: "exact", head: true }).eq("role", "nurse").eq("is_active", true)),
    count(supabase.from("invitations").select("*", { count: "exact", head: true }).eq("status", "pending")),
  ]);
  const tiles = [
    { label: "Urgent alerts open", value: urgent, href: "/admin/alerts" },
    { label: "All open alerts", value: openAlerts, href: "/admin/alerts" },
    { label: "Unread family messages", value: unread, href: "/admin/messages" },
    { label: "Active clients", value: active, href: "/admin/clients?status=active" },
    { label: "Draft clients (need consent)", value: draft, href: "/admin/clients?status=draft" },
    { label: "Clients without a nurse", value: unassigned, href: "/admin/clients" },
    { label: "Active nurses", value: nurses, href: "/admin/team" },
    { label: "Pending invitations", value: invites, href: "/admin/team" },
  ];
  return (
    <>
      <PageHeader title="Overview" subtitle="The full owner dashboard arrives with milestone 4." />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        {tiles.map((t) => (
          <Link key={t.label} href={t.href} className="card hover:border-brand-500">
            <div className="text-3xl font-semibold text-brand-700">{t.value}</div>
            <div className="mt-1 text-sm text-slate-600">{t.label}</div>
          </Link>
        ))}
      </div>
    </>
  );
}
