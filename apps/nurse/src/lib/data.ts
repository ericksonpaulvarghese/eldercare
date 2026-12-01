import { cacheGet, cacheSet, medsKey, visitsKey } from "./local";
import { supabase } from "./supabase";
import type { DayVisit, Medicine } from "./types";

/** Today's date in IST as YYYY-MM-DD. Nurses work in Kochi. */
export function todayIST(now = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(now);
}

function dayBoundsIST(day: string): [string, string] {
  const start = new Date(`${day}T00:00:00+05:30`);
  const end = new Date(start.getTime() + 24 * 3600 * 1000);
  return [start.toISOString(), end.toISOString()];
}

export interface Loaded<T> {
  data: T;
  fromCache: boolean;
  updatedAt: string | null;
}

/** Loads the nurse's visits for a day, falling back to the phone's copy when offline. */
export async function loadDay(day = todayIST()): Promise<Loaded<DayVisit[]>> {
  const { data: auth } = await supabase.auth.getSession();
  const uid = auth.session?.user.id;
  try {
    if (!uid) throw new Error("signed out");
    const [from, to] = dayBoundsIST(day);
    const { data, error } = await supabase
      .from("nurse_day_visits")
      .select("*")
      .eq("nurse_id", uid)
      .gte("scheduled_at", from)
      .lt("scheduled_at", to)
      .neq("status", "cancelled")
      .order("scheduled_at");
    if (error) throw error;
    const visits = (data ?? []) as DayVisit[];
    await cacheSet(visitsKey(day), visits);
    // Prefetch medicines so the visit screen works offline.
    const clientIds = [...new Set(visits.map((v) => v.client_id))];
    if (clientIds.length) {
      const { data: meds } = await supabase
        .from("medicines")
        .select("id, client_id, name, dose, timing, doses_per_day, current_stock")
        .in("client_id", clientIds)
        .eq("is_active", true)
        .order("name");
      for (const id of clientIds) await cacheSet(medsKey(id), (meds ?? []).filter((m) => m.client_id === id));
    }
    return { data: visits, fromCache: false, updatedAt: new Date().toISOString() };
  } catch {
    const cached = await cacheGet<DayVisit[]>(visitsKey(day));
    return { data: cached?.value ?? [], fromCache: true, updatedAt: cached?.updatedAt ?? null };
  }
}

export async function loadMedicines(clientId: string): Promise<Medicine[]> {
  const cached = await cacheGet<Medicine[]>(medsKey(clientId));
  return cached?.value ?? [];
}

/** A visit from the phone's copy of today's list, or of the past week (a visit recorded offline yesterday). */
export async function findVisit(visitId: string, now = new Date()): Promise<DayVisit | null> {
  for (let back = 0; back < 7; back++) {
    const cached = await cacheGet<DayVisit[]>(visitsKey(todayIST(new Date(now.getTime() - back * 864e5))));
    const hit = cached?.value.find((v) => v.id === visitId);
    if (hit) return hit;
  }
  return null;
}
