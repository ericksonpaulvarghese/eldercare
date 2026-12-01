import { useCallback, useEffect, useRef, useState, type ComponentRef } from "react";
import { KeyboardAvoidingView, Platform, ScrollView, Text, TextInput, View } from "react-native";
import { Stack, useLocalSearchParams } from "expo-router";
import { Banner, Button, colors, s } from "@/components/ui";
import { loadThread, sendReply, topicText, type ThreadMessage } from "@/lib/messages";
import { useSession } from "@/lib/session";

// One client's conversation. The nurse answers family questions; the admin sees the same thread.
export default function Conversation() {
  const { clientId, name } = useLocalSearchParams<{ clientId: string; name?: string }>();
  const { session } = useSession();
  const me = session?.user.id;
  const [messages, setMessages] = useState<ThreadMessage[]>([]);
  const [title, setTitle] = useState(name ?? "Messages");
  const [body, setBody] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);

  const load = useCallback(async () => {
    try {
      const r = await loadThread(clientId);
      setMessages(r.messages);
      if (r.clientName) setTitle(r.clientName);
      setError(null);
    } catch {
      setError("No network. Messages load when you are back online.");
    }
  }, [clientId]);

  useEffect(() => { load(); }, [load]);

  async function send() {
    if (!body.trim() || !me) return;
    setSending(true);
    try {
      await sendReply(clientId, me, body.trim());
      setBody("");
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not send. Check the network and try again.");
    } finally {
      setSending(false);
    }
  }

  return (
    <KeyboardAvoidingView style={s.screen} behavior={Platform.OS === "ios" ? "padding" : undefined}>
      <Stack.Screen options={{ title }} />
      <ScrollView ref={scroll} contentContainerStyle={s.content} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
        {error && <Banner kind="warn">{error}</Banner>}
        {messages.map((m) => {
          const mine = m.sender_id === me;
          const about = topicText(m);
          return (
            <View key={m.id} style={{ alignSelf: mine ? "flex-end" : "flex-start", maxWidth: "85%", borderRadius: 14, padding: 10,
              backgroundColor: mine ? colors.brand : colors.white, borderWidth: mine ? 0 : 1, borderColor: "#e2e8f0" }}>
              <Text style={{ fontSize: 12, color: mine ? colors.brandLight : colors.muted }}>
                {mine ? "You" : `${m.sender?.full_name || "Someone"} (${m.sender?.role === "family" ? "family" : m.sender?.role ?? "care team"})`}
                {" · "}{new Date(m.created_at).toLocaleString("en-IN", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" })}
              </Text>
              {about && <Text style={{ fontSize: 13, fontWeight: "600", color: mine ? colors.white : colors.brandDark }}>About: {about}</Text>}
              <Text style={{ fontSize: 16, color: mine ? colors.white : colors.text }}>{m.body}</Text>
            </View>
          );
        })}
        {!messages.length && !error && <Text style={[s.muted, { textAlign: "center", marginTop: 32 }]}>No messages yet.</Text>}
      </ScrollView>
      <View style={{ flexDirection: "row", gap: 8, padding: 12, borderTopWidth: 1, borderTopColor: "#e2e8f0", backgroundColor: colors.white }}>
        <TextInput value={body} onChangeText={setBody} placeholder="Type a reply" multiline placeholderTextColor={colors.muted}
          style={[s.input, { flex: 1, minHeight: 50, maxHeight: 140, fontSize: 16 }]} />
        <Button title={sending ? "..." : "Send"} onPress={send} disabled={sending || !body.trim()} />
      </View>
    </KeyboardAvoidingView>
  );
}
