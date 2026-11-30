import { formatInZone } from "@eldercare/shared";

export interface AlertRow {
  id: string;
  client_id: string;
  kind: string;
  severity: "watch" | "urgent";
  status: "open" | "acknowledged" | "handled";
  title: string;
  details: string | null;
  latitude: number | null;
  longitude: number | null;
  raised_at: string;
  acknowledged_at: string | null;
  escalated_at: string | null;
  handled_at: string | null;
  outcome: string | null;
  raiser?: { full_name: string } | null;
  acker?: { full_name: string } | null;
  handler?: { full_name: string } | null;
  client?: { full_name: string } | null;
}

export const ALERT_SELECT =
  "*, client:clients(full_name), raiser:profiles!alerts_raised_by_fkey(full_name), acker:profiles!alerts_acknowledged_by_fkey(full_name), handler:profiles!alerts_handled_by_fkey(full_name)";

export function SeverityBadge({ severity }: { severity: string }) {
  return severity === "urgent" ? (
    <span className="badge bg-red-600 text-white">⚠ Urgent</span>
  ) : (
    <span className="badge bg-amber-100 text-amber-800">● Watch</span>
  );
}

const ALERT_STATUS: Record<AlertRow["status"], { label: string; style: string }> = {
  open: { label: "Open", style: "bg-amber-100 text-amber-800" },
  acknowledged: { label: "Seen", style: "bg-sky-100 text-sky-800" },
  handled: { label: "Handled", style: "bg-green-100 text-green-800" },
};

export function AlertStatus({ a }: { a: Pick<AlertRow, "status" | "escalated_at"> }) {
  return (
    <span className="flex items-center gap-1">
      <span className={`badge ${ALERT_STATUS[a.status].style}`}>{ALERT_STATUS[a.status].label}</span>
      {a.escalated_at && a.status !== "handled" && <span className="badge bg-red-100 text-red-700">escalated</span>}
    </span>
  );
}

/** Timeline: raised, acknowledged, escalated, handled (US-22). */
export function AlertTimeline({ a, timeZone }: { a: AlertRow; timeZone: string }) {
  const minutes = (from: string, to: string | null) =>
    to ? `${Math.max(0, Math.round((new Date(to).getTime() - new Date(from).getTime()) / 60000))} min` : null;
  const steps = [
    { label: "Raised", at: a.raised_at, by: a.raiser?.full_name, extra: null },
    { label: "Acknowledged", at: a.acknowledged_at, by: a.acker?.full_name, extra: minutes(a.raised_at, a.acknowledged_at) },
    ...(a.escalated_at ? [{ label: "Escalated to owner", at: a.escalated_at, by: null, extra: null }] : []),
    { label: "Handled", at: a.handled_at, by: a.handler?.full_name, extra: minutes(a.raised_at, a.handled_at) },
  ];
  return (
    <ol className="space-y-2 text-sm">
      {steps.map((s) => (
        <li key={s.label} className="flex gap-3">
          <span className={`mt-1 h-2.5 w-2.5 shrink-0 rounded-full ${s.at ? "bg-brand-600" : "bg-slate-300"}`} />
          <span>
            <span className="font-medium">{s.label}</span>{" "}
            {s.at ? (
              <span className="text-slate-600">
                {formatInZone(s.at, timeZone)}{s.by ? ` by ${s.by}` : ""}{s.extra ? ` (${s.extra} after raised)` : ""}
              </span>
            ) : (
              <span className="text-slate-400">not yet</span>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}
