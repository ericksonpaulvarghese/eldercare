import SubmitButton from "@/components/submit-button";
export interface MedicineRow {
  id: string;
  name: string;
  dose: string;
  timing: string;
  doses_per_day: number;
  current_stock: number | null;
  is_active: boolean;
}

type Bound = (fd: FormData) => Promise<void>;

/** Current medicines with history-tracked edits (US-16) and stock (US-18). */
export default function ClientMedicines({ medicines, add, save, stop }: {
  medicines: MedicineRow[];
  add: Bound;
  save: (id: string) => Bound;
  stop: (id: string) => Bound;
}) {
  const active = medicines.filter((m) => m.is_active);
  return (
    <section className="card">
      <h2 className="mb-3 font-medium">Medicines</h2>
      <ul className="mb-4 divide-y divide-slate-100 text-sm">
        {active.map((m) => {
          const daysLeft = m.current_stock !== null ? Math.floor(m.current_stock / Math.max(Number(m.doses_per_day), 0.1)) : null;
          return (
            <li key={m.id} className="py-2">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">{m.name}</span>
                <span className="text-slate-500">{m.dose} · {m.timing} · {m.doses_per_day}/day</span>
                {daysLeft !== null && (
                  <span className={`badge ${daysLeft < 7 ? "bg-amber-100 text-amber-800" : "bg-slate-100 text-slate-700"}`}>
                    {m.current_stock} left (~{daysLeft} days)
                  </span>
                )}
              </div>
              <details className="mt-1">
                <summary className="cursor-pointer text-xs text-brand-700 underline">Change or stop</summary>
                <form action={save(m.id)} className="mt-2 grid gap-2 sm:grid-cols-6">
                  <input name="dose" defaultValue={m.dose} className="input" placeholder="Dose" aria-label="Dose" />
                  <input name="timing" defaultValue={m.timing} className="input" placeholder="Timing" aria-label="Timing" />
                  <input name="doses_per_day" type="number" step="0.5" min="0.5" defaultValue={m.doses_per_day} className="input" aria-label="Doses per day" />
                  {/* After a refill the stock must be correctable here, or the low-stock warning never goes away. */}
                  <input name="current_stock" type="number" min="0" defaultValue={m.current_stock ?? ""} className="input" placeholder="Tablets in stock" aria-label="Tablets in stock" />
                  <input name="reason" className="input" placeholder="Reason, e.g. refill bought" aria-label="Reason for change" required />
                  <SubmitButton className="btn-secondary">Save</SubmitButton>
                </form>
                <form action={stop(m.id)} className="mt-2 flex gap-2">
                  <input name="reason" className="input" placeholder="Reason for stopping" required />
                  <SubmitButton className="text-xs text-red-700 underline">Stop medicine</SubmitButton>
                </form>
              </details>
            </li>
          );
        })}
        {!active.length && <li className="py-2 text-slate-500">No medicines yet.</li>}
      </ul>
      <form action={add} className="grid gap-2 sm:grid-cols-6">
        <input name="name" className="input sm:col-span-2" placeholder="Medicine name" required />
        <input name="dose" className="input" placeholder="500 mg" />
        <input name="timing" className="input" placeholder="1-0-1 after food" />
        <input name="doses_per_day" type="number" step="0.5" min="0.5" defaultValue={1} className="input" aria-label="Doses per day" />
        <input name="current_stock" type="number" min="0" className="input" placeholder="Tablets in stock" />
        <div className="sm:col-span-6"><SubmitButton className="btn-secondary">Add medicine</SubmitButton></div>
      </form>
    </section>
  );
}
