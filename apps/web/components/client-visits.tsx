import SubmitButton from "@/components/submit-button";
import { StatusBadge } from "@/components/app-shell";
import { istDate, istLabel, istTime } from "@/lib/time";

export interface VisitRow {
  id: string;
  scheduled_at: string;
  status: string;
  is_extra: boolean;
  check_in_at: string | null;
  check_out_at: string | null;
  check_in_distance_m: number | null;
  nurse: { full_name: string } | null;
}

type Bound = (fd: FormData) => Promise<void>;

/** Upcoming and recent visits with move / cancel / add (US-08). */
export default function ClientVisits({ active = true, upcoming, recent, generate, addExtra, move, cancel }: {
  active?: boolean;
  upcoming: VisitRow[];
  recent: VisitRow[];
  generate: () => Promise<void>;
  addExtra: Bound;
  move: (visitId: string) => Bound;
  cancel: (visitId: string) => () => Promise<void>;
}) {
  return (
    <section className="card">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-medium">Visits</h2>
        {active && <form action={generate}><SubmitButton className="btn-secondary">Fill next 4 weeks</SubmitButton></form>}
      </div>
      <h3 className="mb-1 text-sm font-medium text-slate-500">Upcoming</h3>
      <ul className="mb-4 divide-y divide-slate-100 text-sm">
        {upcoming.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center gap-2 py-2">
            <span className="w-40 font-medium">{istLabel(v.scheduled_at)}</span>
            <span className="text-slate-500">{v.nurse?.full_name ?? "No nurse"}</span>
            {v.is_extra && <span className="badge bg-sky-100 text-sky-800">extra</span>}
            <details className="ml-auto">
              <summary className="cursor-pointer text-xs text-brand-700 underline">Move or cancel</summary>
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <form action={move(v.id)} className="flex gap-2">
                  <input type="date" name="date" defaultValue={istDate(v.scheduled_at)} className="input w-40" />
                  <input type="time" name="time" defaultValue={istTime(v.scheduled_at)} className="input w-28" />
                  <SubmitButton className="btn-secondary">Move</SubmitButton>
                </form>
                <form action={cancel(v.id)}><SubmitButton className="text-xs text-red-700 underline">Cancel visit</SubmitButton></form>
              </div>
            </details>
          </li>
        ))}
        {!upcoming.length && <li className="py-2 text-slate-500">{active ? "Nothing scheduled. Press Fill next 4 weeks to book the regular visits." : "Visits are booked when the client is activated."}</li>}
      </ul>
      {active && <form action={addExtra} className="mb-4 flex flex-wrap items-end gap-2">
        <label className="text-sm"><span className="label">One-off visit (IST)</span><input type="date" name="date" className="input w-40" required /></label>
        <label className="text-sm"><span className="label">Time</span><input type="time" name="time" defaultValue="10:00" className="input w-32" required /></label>
        <SubmitButton className="btn-secondary">Add visit</SubmitButton>
      </form>}
      <h3 className="mb-1 text-sm font-medium text-slate-500">Last 2 weeks</h3>
      <ul className="divide-y divide-slate-100 text-sm">
        {recent.map((v) => (
          <li key={v.id} className="flex flex-wrap items-center gap-2 py-2">
            <span className="w-40">{istLabel(v.scheduled_at)}</span>
            <StatusBadge status={v.status} />
            {v.check_in_at && (
              <span className="text-slate-500">
                in {istTime(v.check_in_at)}{v.check_out_at ? `, out ${istTime(v.check_out_at)}` : ""}
                {v.check_in_distance_m !== null ? ` · ${v.check_in_distance_m} m from pin` : ""}
              </span>
            )}
          </li>
        ))}
        {!recent.length && <li className="py-2 text-slate-500">No visits yet.</li>}
      </ul>
    </section>
  );
}
