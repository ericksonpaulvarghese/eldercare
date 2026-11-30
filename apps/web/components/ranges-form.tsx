import SubmitButton from "@/components/submit-button";
import { DEFAULT_VITAL_RANGES, VITAL_LABELS, type VitalKey, type VitalRanges } from "@eldercare/shared";

/** Per-client normal and urgent ranges set by the doctor (US-12). Blank = default. */
export default function RangesForm({ ranges, action }: { ranges: VitalRanges | null; action: (fd: FormData) => Promise<void> }) {
  const keys = Object.keys(DEFAULT_VITAL_RANGES) as VitalKey[];
  const bounds = [
    ["urgentMin", "Urgent below"],
    ["min", "Normal from"],
    ["max", "Normal to"],
    ["urgentMax", "Urgent above"],
  ] as const;
  return (
    <form action={action} className="card space-y-3">
      <h2 className="font-medium">Normal ranges for this client</h2>
      <p className="text-xs text-slate-500">Leave blank to use the default (shown as placeholder). New readings outside these raise Watch or Urgent alerts.</p>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead><tr className="text-left text-slate-500"><th className="py-1 pr-2 font-medium">Vital</th>{bounds.map(([, l]) => <th key={l} className="py-1 pr-2 font-medium">{l}</th>)}</tr></thead>
          <tbody>
            {keys.map((k) => (
              <tr key={k}>
                <td className="py-1 pr-2">{VITAL_LABELS[k]}</td>
                {bounds.map(([b]) => (
                  <td key={b} className="py-1 pr-2">
                    <input name={`${k}.${b}`} type="number" step="any" className="input w-24"
                      defaultValue={ranges?.[k]?.[b] ?? ""} placeholder={String(DEFAULT_VITAL_RANGES[k][b] ?? "-")} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <SubmitButton className="btn">Save ranges</SubmitButton>
    </form>
  );
}
