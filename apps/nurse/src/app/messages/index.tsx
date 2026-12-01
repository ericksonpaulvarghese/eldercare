import { useCallback, useState } from "react";
import { Pressable, RefreshControl, ScrollView, Text, View } from "react-native";
import { router, useFocusEffect } from "expo-router";
import { Banner, Card, colors, s } from "@/components/ui";
import { loadThreads, type Thread } from "@/lib/messages";

// Questions from families about the nurse's own clients. Needs network.
export default function Threads() {
  const [threads, setThreads] = useState<Thread[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(async () => {
    setRefreshing(true);
    try {
      setThreads(await loadThreads());
      setError(null);
    } catch {
      setError("No network. Questions load when you are back online.");
    } finally {
      setRefreshing(false);
    }
  }, []);

  useFocusEffect(useCallback(() => { load(); }, [load]));

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content} refreshControl={<RefreshControl refreshing={refreshing} onRefresh={load} />}>
      {error && <Banner kind="warn">{error}</Banner>}
      {threads.map((t) => (
        <Pressable key={t.client_id} onPress={() => router.push(`/messages/${t.client_id}`)} accessibilityRole="button">
          <Card>
            <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
              <Text style={{ fontSize: 18, fontWeight: "600", flex: 1 }}>{t.full_name}</Text>
              {t.unread > 0 && (
                <View style={{ backgroundColor: colors.brand, borderRadius: 999, paddingHorizontal: 10, paddingVertical: 2 }}>
                  <Text style={{ color: colors.white, fontWeight: "700" }}>{t.unread} new</Text>
                </View>
              )}
            </View>
            <Text style={s.muted} numberOfLines={2}>{t.last_body ?? "No messages yet."}</Text>
          </Card>
        </Pressable>
      ))}
      {!threads.length && !refreshing && !error && <Text style={[s.muted, { textAlign: "center", marginTop: 32 }]}>No clients assigned to you yet.</Text>}
    </ScrollView>
  );
}
