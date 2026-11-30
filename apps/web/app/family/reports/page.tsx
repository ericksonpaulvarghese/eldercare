import Link from "next/link";
import { PageHeader } from "@/components/app-shell";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function FamilyReports() {
  await requireRole("family");
  const supabase = await createClient();
  const { data } = await supabase.from("monthly_reports").select("id, month, client:clients(full_name)").eq("status", "sent").order("month", { ascending: false });
  return (
    <>
      <PageHeader title="Monthly reports" subtitle="Open a report to read it or save it as PDF." />
      <ul className="card divide-y divide-slate-100 p-0">
        {(data ?? []).map((r) => (
          <li key={r.id}>
            <Link href={`/family/reports/${r.id}`} className="flex justify-between px-4 py-3 hover:bg-slate-50">
              <span className="font-medium">{(r.client as unknown as { full_name: string })?.full_name}</span>
              <span className="text-slate-500">{new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(new Date(r.month))}</span>
            </Link>
          </li>
        ))}
        {!data?.length && <li className="px-4 py-6 text-sm text-slate-500">Your first report arrives on the 1st of next month.</li>}
      </ul>
    </>
  );
}
