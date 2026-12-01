import SubmitButton from "@/components/submit-button";
import Link from "next/link";
import { ageFrom } from "@eldercare/shared";
import { PageHeader, StatusBadge } from "@/components/app-shell";
import { createClient } from "@/lib/supabase/server";

export default async function ClientsPage({ searchParams }: { searchParams: Promise<{ q?: string; status?: string }> }) {
  const { q, status } = await searchParams;
  const supabase = await createClient();
  let query = supabase
    .from("clients")
    .select("id, full_name, date_of_birth, locality, status, nurse:profiles!clients_primary_nurse_id_fkey(full_name), plan:plans(name)")
    .order("full_name");
  if (q) query = query.ilike("full_name", `%${q.replace(/[%_]/g, "")}%`);
  if (status) query = query.eq("status", status);
  const { data: clients, error } = await query;

  return (
    <>
      <PageHeader title="Clients" subtitle={`${clients?.length ?? 0} shown`}
        actions={<Link href="/admin/clients/new" className="btn">Add client</Link>} />
      <form className="mb-4 flex flex-wrap gap-2">
        <input name="q" defaultValue={q} placeholder="Search by name" className="input max-w-xs" />
        <select name="status" defaultValue={status ?? ""} className="input max-w-40">
          <option value="">All statuses</option>
          <option value="draft">Draft</option>
          <option value="active">Active</option>
          <option value="paused">Paused</option>
          <option value="ended">Ended</option>
        </select>
        <SubmitButton className="btn-secondary">Filter</SubmitButton>
      </form>
      {error && <p className="text-sm text-red-700">{error.message}</p>}
      {/* Phones: one tappable card per client. */}
      <ul className="space-y-2 sm:hidden">
        {(clients ?? []).map((c) => {
          const nurse = c.nurse as unknown as { full_name: string } | null;
          const plan = c.plan as unknown as { name: string } | null;
          return (
            <li key={c.id}>
              <Link href={`/admin/clients/${c.id}`} className="card block active:bg-slate-50">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-medium text-brand-700">{c.full_name}</span>
                  <StatusBadge status={c.status} />
                </div>
                <div className="mt-1 text-sm text-slate-500">
                  {[ageFrom(c.date_of_birth) ? `${ageFrom(c.date_of_birth)} yrs` : null, c.locality, plan?.name].filter(Boolean).join(" · ")}
                </div>
                <div className="text-sm">{nurse?.full_name ? `Nurse: ${nurse.full_name}` : <span className="text-amber-700">No nurse yet</span>}</div>
              </Link>
            </li>
          );
        })}
        {!clients?.length && <li className="card text-center text-sm text-slate-500">No clients found.</li>}
      </ul>
      <div className="card hidden overflow-x-auto p-0 sm:block">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-slate-200 bg-slate-50 text-slate-500">
            <tr>
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 font-medium">Age</th>
              <th className="px-4 py-2 font-medium">Locality</th>
              <th className="px-4 py-2 font-medium">Nurse</th>
              <th className="px-4 py-2 font-medium">Plan</th>
              <th className="px-4 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {(clients ?? []).map((c) => {
              const nurse = c.nurse as unknown as { full_name: string } | null;
              const plan = c.plan as unknown as { name: string } | null;
              return (
                <tr key={c.id} className="relative cursor-pointer border-b border-slate-100 last:border-0 hover:bg-slate-50">
                  {/* The link covers the whole row, so a click anywhere opens the client. */}
                  <td className="px-4 py-2"><Link href={`/admin/clients/${c.id}`} className="font-medium text-brand-700 after:absolute after:inset-0 hover:underline">{c.full_name}</Link></td>
                  <td className="px-4 py-2">{ageFrom(c.date_of_birth) ?? "-"}</td>
                  <td className="px-4 py-2">{c.locality ?? "-"}</td>
                  <td className="px-4 py-2">{nurse?.full_name ?? <span className="text-amber-700">Unassigned</span>}</td>
                  <td className="px-4 py-2">{plan?.name ?? "-"}</td>
                  <td className="px-4 py-2"><StatusBadge status={c.status} /></td>
                </tr>
              );
            })}
            {!clients?.length && (
              <tr><td colSpan={6} className="px-4 py-8 text-center text-slate-500">{q || status ? "No clients match. Clear the search to see everyone." : "No clients yet. Add the first one."}</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
