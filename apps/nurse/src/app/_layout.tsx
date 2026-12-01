import { Stack } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { colors } from "@/components/ui";
import { SessionProvider } from "@/lib/session";

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <SessionProvider>
        <StatusBar style="light" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: colors.brand },
            headerTintColor: colors.white,
            headerTitleStyle: { fontWeight: "600" },
          }}
        >
          <Stack.Screen name="index" options={{ title: "Today's visits" }} />
          <Stack.Screen name="login" options={{ title: "Sign in", headerShown: false }} />
          <Stack.Screen name="visit/[id]" options={{ title: "Visit" }} />
          <Stack.Screen name="messages/index" options={{ title: "Questions from families" }} />
          <Stack.Screen name="messages/[clientId]" options={{ title: "Messages" }} />
        </Stack>
      </SessionProvider>
    </SafeAreaProvider>
  );
}
