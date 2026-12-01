import { useCallback, useEffect, useState } from "react";
import { ActivityIndicator, Linking, Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { Redirect, router, useFocusEffect } from "expo-router";
import * as Location from "expo-location";
import { distanceMetres, googleMapsLink } from "@eldercare/shared";
import { Banner, Button, Card, colors, s } from "@/components/ui";
import { loadDay, loadWeek, todayIST, type Week } from "@/lib/data";
import { clearLocalData, dismissRejected, rejectedVisits, type RejectedVisit } from "@/lib/local";
import { unreadCount } from "@/lib/messages";
import { clientNote, istDayLabel, rejectedText, routeOrder } from "@/lib/payload";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";
import type { DayVisit } from "@/lib/types";

const STATUS_LABEL: Record<string, string> = {
  scheduled: "To do",
  in_progress: "In progress",
  completed: "Done",
  missed: "Missed",
};

// US-09: today's visits in route order, with directions.
export default function Today() {
  const { session, loading, role, name, pending, lastSync, sync } = useSession();
  const [visits, setVisits] = useState<DayVisit[]>([]);
  const [here, setHere] = useState<{ lat: number; lng: number } | null>(null);
  const [fromCache, setFromCache] = useState(false);
  const [updatedAt, setUpdatedAt] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [questions, setQuestions] = useState<number | null>(null);
  const [rejected, setRejected] = useState<RejectedVisit[]>([]);
  const [week, setWeek] = useState<Week>({ coming: [], clients: [] });

  const load = useCallback(async () => {
    setRefreshing(true);
    await sync();
    const r = await loadDay();
    setVisits(r.data);
    setFromCache(r.fromCache);
    setUpdatedAt(r.updatedAt);
    setWeek((await loadWeek()).data);
    setQuestions(await unreadCount().catch(() => null));
    setRejected(await rejectedVisits());
    setRefreshing(false);
  }, [sync]);

  useFocusEffect(
    useCallback(() => {
      if (session) load();
    }, [session, load]),
  );

  useEffect(() => {
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (!perm.granted) return;
      const pos = (await Location.getLastKnownPositionAsync()) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      if (pos) setHere({ lat: pos.coords.latitude, lng: pos.coords.longitude });
    })().catch(() => {});
  }, []);

  if (loading) return <ActivityIndicator style={{ flex: 1 }} color={colors.brand} />;
  if (!session) return <Redirect href="/login" />;
  if (role && role !== "nurse" && role !== "admin") {
    return (
      <View style={[s.screen, s.content]}>
        <Banner kind="warn">This app is for nurses. Families and doctors use the web portal.</Banner>
        <Button title="Sign out" kind="secondary" onPress={() => supabase.auth.signOut()} />
      </View>
    );
  }

  const ordered = routeOrder(visits, here, distanceMetres);
  const done = visits.filter((v) => v.status === "completed").length;

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <View>
          <Text style={{ fontSize: 20, fontWeight: "700" }}>Hello{name ? `, ${name}` : ""}</Text>
          <Text style={s.muted}>{todayIST()} · {done}/{visits.length} done</Text>
        </View>
        <View style={{ alignItems: "flex-end" }}>
          <Text style={{ color: pending ? colors.warn : colors.brand, fontWeight: "600" }}>
            {pending ? `${pending} waiting to sync` : "All synced"}
          </Text>
          {lastSync && lastSync.failed > 0 && <Text style={{ color: colors.danger, fontSize: 12 }}>No network. Will retry.</Text>}
        </View>
      </View>

      <Pressable onPress={() => router.push("/messages")} accessibilityRole="button">
        <Card style={questions ? { borderColor: colors.brand, borderWidth: 2 } : undefined}>
          <Text style={{ fontSize: 16, fontWeight: "600" }}>Questions from families</Text>
          <Text style={questions ? { color: colors.brand, fontWeight: "600" } : s.muted}>
            {questions ? `${questions} new question${questions > 1 ? "s" : ""}. Tap to reply.` : "No new questions."}
          </Text>
        </Card>
      </Pressable>

      {rejected.length > 0 && (
        <View style={{ gap: 8 }}>
          {rejected.map((r) => <Banner key={r.visitId} kind="error">{rejectedText(r.clientName, r.error)}</Banner>)}
          <Button title="I've told the office" kind="secondary" onPress={async () => { await dismissRejected(); setRejected([]); }} />
        </View>
      )}

      {fromCache && (
        <Banner kind="warn">Offline. Showing the list saved {updatedAt ? new Date(updatedAt).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" }) : "earlier"}. You can still record visits.</Banner>
      )}

      {ordered.map((v) => {
        const dist = here && v.latitude !== null && v.longitude !== null ? distanceMetres(here.lat, here.lng, v.latitude, v.longitude) : null;
        const finished = v.status === "completed" || v.status === "missed";
        return (
          <Pressable key={v.id} onPress={() => router.push(`/visit/${v.id}`)} accessibilityRole="button">
            <Card style={finished ? { opacity: 0.6 } : undefined}>
              <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
                <Text style={{ fontSize: 18, fontWeight: "600", flex: 1 }}>{v.full_name}</Text>
                <Text style={{ color: v.status === "in_progress" ? colors.warn : colors.muted, fontWeight: "600" }}>{STATUS_LABEL[v.status] ?? v.status}</Text>
              </View>
              <Text style={s.muted}>
                {new Date(v.scheduled_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}
                {v.locality ? ` · ${v.locality}` : ""}
                {dist !== null ? ` · ${dist < 1000 ? `${dist} m` : `${(dist / 1000).toFixed(1)} km`}` : ""}
                {v.is_extra ? " · extra visit" : ""}
              </Text>
              {v.allergies.length > 0 && <Text style={{ color: colors.danger }}>Allergies: {v.allergies.join(", ")}</Text>}
              {!finished && (
                <Pressable onPress={() => Linking.openURL(googleMapsLink(v.latitude, v.longitude, `${v.address_line} ${v.locality ?? ""}`))}>
                  <Text style={{ color: colors.brand, fontWeight: "600" }}>Directions ›</Text>
                </Pressable>
              )}
            </Card>
          </Pressable>
        );
      })}

      {!visits.length && !refreshing && <Text style={[s.muted, { textAlign: "center", marginVertical: 16 }]}>No visits today.</Text>}

      {week.coming.length > 0 && (
        <View style={{ gap: 6, marginTop: 8 }}>
          <Text style={{ fontSize: 16, fontWeight: "700" }}>Coming up this week</Text>
          <Card>
            {week.coming.map((v) => (
              <View key={v.id} style={{ flexDirection: "row", gap: 8, paddingVertical: 4 }}>
                <Text style={{ width: 92, fontWeight: "600" }}>{istDayLabel(v.scheduled_at)}</Text>
                <Text style={{ width: 64 }}>{new Date(v.scheduled_at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}</Text>
                <Text style={{ flex: 1 }} numberOfLines={1}>{v.full_name}{v.is_extra ? " (extra)" : ""}</Text>
              </View>
            ))}
          </Card>
        </View>
      )}

      <View style={{ gap: 6, marginTop: 8 }}>
        <Text style={{ fontSize: 16, fontWeight: "700" }}>My clients ({week.clients.length})</Text>
        {week.clients.map((c) => (
          <Card key={c.id}>
            <Text style={{ fontSize: 16, fontWeight: "600" }}>{c.full_name}</Text>
            <Text style={s.muted}>{[c.address_line, c.locality].filter(Boolean).join(", ")}</Text>
            {c.allergies.length > 0 && <Text style={{ color: colors.danger }}>Allergies: {c.allergies.join(", ")}</Text>}
            <Text style={{ color: c.status === "active" ? colors.brand : colors.warn, fontWeight: "600" }}>{clientNote(c, visits, week.coming)}</Text>
            {c.latitude !== null && c.longitude !== null && (
              <Pressable onPress={() => Linking.openURL(googleMapsLink(c.latitude, c.longitude))} accessibilityRole="link">
                <Text style={{ color: colors.brand }}>Open in Maps ›</Text>
              </Pressable>
            )}
          </Card>
        ))}
        {!week.clients.length && !refreshing && (
          <Text style={s.muted}>No clients assigned to you yet. When the office assigns one, it shows up here. Pull down to refresh.</Text>
        )}
      </View>

      <Button
        title="Sign out"
        kind="secondary"
        style={{ marginTop: 24 }}
        onPress={async () => {
          if (pending) return; // never drop unsynced visits
          await clearLocalData();
          await supabase.auth.signOut();
        }}
        disabled={pending > 0}
      />
      {pending > 0 && <Text style={[s.muted, { textAlign: "center" }]}>Sign out is available once all visits have synced.</Text>}
    </ScrollView>
  );
}
