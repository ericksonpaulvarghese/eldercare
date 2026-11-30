import { mergeRanges, type VitalRanges } from "@eldercare/shared";
import TrendChart from "@/components/trend-chart";
import { createClient } from "@/lib/supabase/server";

// Categorical slots 1 and 2 from the validated reference palette.
const BLUE = "#257de0";
const ORANGE = "#f47230";

/** BP, sugar and weight over 30 or 90 days (US-25). */
export default async function ClientTrends({ clientId, timeZone, days }: { clientId: string; timeZone: string; days: number }) {
  const supabase = await createClient();
  const now = Date.now();
  const since = new Date(now - days * 86400000).toISOString();
  const [{ data }, { data: client }] = await Promise.all([
    supabase.from("vitals").select("recorded_at, bp_systolic, bp_diastolic, blood_sugar, weight_kg, spo2").eq("client_id", clientId).gte("recorded_at", since).order("recorded_at"),
    supabase.from("clients").select("vital_ranges").eq("id", clientId).single(),
  ]);
  const r = mergeRanges((client?.vital_ranges ?? null) as VitalRanges | null);
  const pts = (k: "bp_systolic" | "bp_diastolic" | "blood_sugar" | "weight_kg" | "spo2") =>
    (data ?? []).filter((v) => v[k] !== null).map((v) => ({ t: v.recorded_at as string, v: Number(v[k]) }));
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <TrendChart title="Blood pressure" unit="mmHg" days={days} timeZone={timeZone} now={now}
        band={{ min: r.bp_diastolic.min, max: r.bp_systolic.max }}
        series={[{ name: "Systolic", color: BLUE, points: pts("bp_systolic") }, { name: "Diastolic", color: ORANGE, points: pts("bp_diastolic") }]} />
      <TrendChart title="Blood sugar" unit="mg/dL" days={days} timeZone={timeZone} now={now} band={{ min: r.blood_sugar.min, max: r.blood_sugar.max }}
        series={[{ name: "Sugar", color: BLUE, points: pts("blood_sugar") }]} />
      <TrendChart title="Weight" unit="kg" days={days} timeZone={timeZone} now={now} series={[{ name: "Weight", color: BLUE, points: pts("weight_kg") }]} />
      <TrendChart title="Oxygen (SpO2)" unit="%" days={days} timeZone={timeZone} now={now} band={{ min: r.spo2.min, max: 100 }}
        series={[{ name: "SpO2", color: BLUE, points: pts("spo2") }]} />
    </div>
  );
}
