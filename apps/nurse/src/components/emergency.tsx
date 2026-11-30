import { useState } from "react";
import { Alert, Linking, Text, View } from "react-native";
import * as Location from "expo-location";
import { supabase } from "@/lib/supabase";
import { Banner, Button, Card, colors } from "./ui";

/** US-21: one tap raises an urgent alert with location; ambulance and hospital are one tap away. */
export default function EmergencyPanel({ clientId, ambulance, hospital, hospitalPhone }: {
  clientId: string; ambulance: string | null; hospital: string | null; hospitalPhone: string | null;
}) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "offline">("idle");

  async function raise() {
    setState("sending");
    let lat: number | null = null;
    let lng: number | null = null;
    try {
      const pos = (await Location.getLastKnownPositionAsync()) ?? (await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.Balanced }));
      lat = pos?.coords.latitude ?? null;
      lng = pos?.coords.longitude ?? null;
    } catch {
      // location is optional
    }
    const { error } = await supabase.rpc("raise_emergency", { p_client: clientId, p_lat: lat, p_lng: lng });
    setState(error ? "offline" : "sent");
  }

  function confirm() {
    Alert.alert("Raise emergency?", "Admin, doctor and family will be alerted right away with your location.", [
      { text: "Cancel", style: "cancel" },
      { text: "Raise emergency", style: "destructive", onPress: raise },
    ]);
  }

  return (
    <Card style={{ borderColor: colors.danger }}>
      <Text style={{ fontSize: 18, fontWeight: "700", color: colors.danger }}>Emergency</Text>
      {state === "sent" && <Banner kind="ok">Alert sent. Admin, doctor and family are being notified.</Banner>}
      {state === "offline" && <Banner kind="error">Could not send the alert (no network). Call the ambulance and the owner directly.</Banner>}
      <View style={{ gap: 10 }}>
        {state !== "sent" && (
          <Button title={state === "sending" ? "Sending..." : "Raise emergency alert"} kind="danger" onPress={confirm} disabled={state === "sending"} />
        )}
        {ambulance && <Button title={`Call ambulance ${ambulance}`} kind="danger" onPress={() => Linking.openURL(`tel:${ambulance}`)} />}
        {hospitalPhone && <Button title={`Call ${hospital ?? "hospital"}`} kind="secondary" onPress={() => Linking.openURL(`tel:${hospitalPhone}`)} />}
        {!ambulance && <Button title="Call 108 (ambulance)" kind="danger" onPress={() => Linking.openURL("tel:108")} />}
      </View>
    </Card>
  );
}
