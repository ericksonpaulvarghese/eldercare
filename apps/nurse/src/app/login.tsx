import { useState } from "react";
import { KeyboardAvoidingView, Platform, Text, View } from "react-native";
import { Redirect } from "expo-router";
import { toE164 } from "@eldercare/shared";
import { Banner, Button, Field, colors, s } from "@/components/ui";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";

// US-01: sign in with mobile number and OTP.
export default function Login() {
  const { session } = useSession();
  const [phone, setPhone] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (session) return <Redirect href="/" />;

  async function send() {
    setError(null);
    const e164 = toE164(phone);
    if (!e164) return setError("Enter a valid mobile number.");
    setBusy(true);
    const { error } = await supabase.auth.signInWithOtp({ phone: e164 });
    setBusy(false);
    if (error) return setError(error.message);
    setSentTo(e164);
  }

  async function verify() {
    if (!sentTo) return;
    setError(null);
    setBusy(true);
    const { error } = await supabase.auth.verifyOtp({ phone: sentTo, token: code, type: "sms" });
    setBusy(false);
    if (error) setError(error.message);
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[s.screen, { justifyContent: "center", padding: 24, gap: 16 }]}>
      <View style={{ gap: 4, marginBottom: 8 }}>
        <Text style={{ fontSize: 26, fontWeight: "700", color: colors.brandDark }}>ZELFX Evergreen Nurse</Text>
        <Text style={s.muted}>Sign in with your mobile number</Text>
      </View>
      {!sentTo ? (
        <>
          <Field label="Mobile number" keyboardType="phone-pad" autoComplete="tel" value={phone} onChangeText={setPhone} placeholder="98470 12345" />
          <Button title={busy ? "Sending..." : "Send OTP"} onPress={send} disabled={busy} />
        </>
      ) : (
        <>
          <Text style={s.muted}>Enter the 6-digit code sent to {sentTo}</Text>
          <Field label="OTP" keyboardType="number-pad" autoComplete="sms-otp" maxLength={6} value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, ""))} style={{ letterSpacing: 8, textAlign: "center" }} />
          <Button title={busy ? "Checking..." : "Sign in"} onPress={verify} disabled={busy || code.length < 6} />
          <Button title="Use a different number" kind="secondary" onPress={() => { setSentTo(null); setCode(""); }} />
        </>
      )}
      {error && <Banner kind="error">{error}</Banner>}
    </KeyboardAvoidingView>
  );
}
