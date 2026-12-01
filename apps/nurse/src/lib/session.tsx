import { createContext, useCallback, useContext, useEffect, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { addNetworkStateListener } from "expo-network";
import { AppState } from "react-native";
import { outboxCount } from "./local";
import { supabase } from "./supabase";
import { syncNow, type SyncResult } from "./sync";

interface Ctx {
  session: Session | null;
  loading: boolean;
  role: string | null;
  name: string;
  pending: number;
  lastSync: SyncResult | null;
  refreshPending: () => Promise<void>;
  sync: () => Promise<void>;
}

const SessionContext = createContext<Ctx | null>(null);

export function SessionProvider({ children }: { children: React.ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [loading, setLoading] = useState(true);
  const [role, setRole] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [pending, setPending] = useState(0);
  const [lastSync, setLastSync] = useState<SyncResult | null>(null);

  const refreshPending = useCallback(async () => setPending(await outboxCount()), []);

  const sync = useCallback(async () => {
    const r = await syncNow();
    setLastSync(r);
    await refreshPending();
  }, [refreshPending]);

  useEffect(() => {
    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      setLoading(false);
    });
    const { data: sub } = supabase.auth.onAuthStateChange((_e, s) => setSession(s));
    return () => sub.subscription.unsubscribe();
  }, []);

  useEffect(() => {
    if (!session) return;
    const load = () => supabase.from("profiles").select("role, full_name").eq("id", session.user.id).maybeSingle();
    (async () => {
      // Create a missing profile and accept any invite sent after the account already existed.
      await supabase.rpc("claim_invitations").then(() => undefined, () => undefined);
      let { data } = await load();
      if (!data) {
        await supabase.rpc("ensure_profile");
        ({ data } = await load());
      }
      if (data) {
        setRole(data.role);
        setName(data.full_name);
      }
    })();
  }, [session]);

  // Sync when the app opens, comes back to the foreground, or the network returns (US-14).
  useEffect(() => {
    if (!session) return;
    sync();
    const net = addNetworkStateListener((s) => {
      if (s.isInternetReachable) sync();
    });
    const app = AppState.addEventListener("change", (s) => {
      if (s === "active") sync();
    });
    const timer = setInterval(sync, 2 * 60 * 1000);
    return () => {
      net.remove();
      app.remove();
      clearInterval(timer);
    };
  }, [session, sync]);

  return (
    <SessionContext.Provider value={{ session, loading, role, name, pending, lastSync, refreshPending, sync }}>
      {children}
    </SessionContext.Provider>
  );
}

export function useSession(): Ctx {
  const ctx = useContext(SessionContext);
  if (!ctx) throw new Error("useSession outside SessionProvider");
  return ctx;
}
