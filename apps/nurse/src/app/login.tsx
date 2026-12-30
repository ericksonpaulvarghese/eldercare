import { useState } from "react";
import { Image, KeyboardAvoidingView, Platform, Text, View } from "react-native";
import { Redirect } from "expo-router";
import { toE164 } from "@eldercare/shared";
import { Banner, Button, Field, colors, s } from "@/components/ui";
import { useSession } from "@/lib/session";
import { supabase } from "@/lib/supabase";

type Mode = "phone" | "email";

// SMS sign-in stays hidden until the SMS provider is set up (EXPO_PUBLIC_SMS_SIGNIN=on).
const SMS_ON = process.env.EXPO_PUBLIC_SMS_SIGNIN === "on";
const sendFailure = (msg: string) => (/error sending|smtp|unexpected_failure/i.test(msg) ? "We could not send the email right now. Please try again in a few minutes. If it keeps happening, contact the care team." : msg);

// Only people the care team invited (or who already have an account) get a code.
async function known(target: { email?: string; phone?: string }): Promise<boolean> {
  const { data, error } = await supabase.rpc("can_sign_in", { p_email: target.email ?? null, p_phone: target.phone ?? null });
  return error ? true : data !== false;
}

const tooSoon = (msg: string) => /security purposes|only request this after/i.test(msg);
const friendly = (msg: string) =>
  /expired|invalid/i.test(msg) ? "That code is wrong or has expired. Use the newest message, or send a new code." : msg;

// US-01: sign in with a code sent by SMS or email (email works before an SMS provider is set up).
export default function Login() {
  const { session } = useSession();
  const [mode, setMode] = useState<Mode>("email");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [sentTo, setSentTo] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  if (session) return <Redirect href="/" />;

  async function send() {
    setError(null);
    setInfo(null);
    let target: string | null;
    let result;
    setBusy(true);
    if (mode === "phone") {
      target = toE164(phone);
      if (!target) {
        setBusy(false);
        return setError("Enter a valid mobile number.");
      }
      if (!(await known({ phone: target }))) {
        setBusy(false);
        return setError("This mobile number is not registered. Use the number the care team invited, or ask them to send you an invite.");
      }
      result = await supabase.auth.signInWithOtp({ phone: target });
    } else {
      target = email.trim().toLowerCase();
      if (!/^\S+@\S+\.\S+$/.test(target)) {
        setBusy(false);
        return setError("Enter a valid email address.");
      }
      if (!(await known({ email: target }))) {
        setBusy(false);
        return setError("This email is not registered. Use the email address the care team invited, or ask them to send you an invite.");
      }
      result = await supabase.auth.signInWithOtp({ email: target });
    }
    setBusy(false);
    if (result.error && !tooSoon(result.error.message)) return setError(sendFailure(result.error.message));
    if (result.error) setInfo("A code was sent a moment ago. Use the newest one.");
    setSentTo(target);
  }

  async function verify() {
    if (!sentTo) return;
    setError(null);
    setBusy(true);
    const { error } =
      mode === "phone"
        ? await supabase.auth.verifyOtp({ phone: sentTo, token: code, type: "sms" })
        : await supabase.auth.verifyOtp({ email: sentTo, token: code, type: "email" });
    setBusy(false);
    if (error) setError(friendly(error.message));
  }

  return (
    <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={[s.screen, { justifyContent: "center", padding: 24, gap: 16 }]}>
      <View style={{ gap: 4, marginBottom: 8, alignItems: "center" }}>
        <Image source={require("../../assets/logo-stacked.png")} accessibilityLabel="Nursly by ZELFX" style={{ width: 150, height: 191 }} resizeMode="contain" />
        <Text style={{ fontSize: 20, fontWeight: "700", color: colors.ink, marginTop: 8 }}>Nurse app</Text>
        <Text style={s.muted}>{SMS_ON ? "Sign in with your email or mobile number" : "Sign in with the email the care team invited"}</Text>
      </View>
      {!sentTo ? (
        <>
          {SMS_ON && <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Button title="Email" kind={mode === "email" ? "primary" : "secondary"} onPress={() => { setMode("email"); setError(null); }} />
            </View>
            <View style={{ flex: 1 }}>
              <Button title="Mobile" kind={mode === "phone" ? "primary" : "secondary"} onPress={() => { setMode("phone"); setError(null); }} />
            </View>
          </View>}
          {mode === "email" ? (
            <Field label="Email" keyboardType="email-address" autoCapitalize="none" autoComplete="email" value={email} onChangeText={setEmail} placeholder="you@example.com" />
          ) : (
            <Field label="Mobile number" keyboardType="phone-pad" autoComplete="tel" value={phone} onChangeText={setPhone} placeholder="98470 12345" />
          )}
          <Button title={busy ? "Sending..." : "Send code"} onPress={send} disabled={busy} />
        </>
      ) : (
        <>
          <Text style={s.muted}>Enter the code sent to {sentTo}</Text>
          {info && <Banner kind="ok">{info}</Banner>}
          <Field label="Code" keyboardType="number-pad" autoComplete={mode === "phone" ? "sms-otp" : "off"} maxLength={10} value={code}
            onChangeText={(t) => setCode(t.replace(/\D/g, ""))} style={{ letterSpacing: 8, textAlign: "center" }} />
          <Button title={busy ? "Checking..." : "Sign in"} onPress={verify} disabled={busy || code.length < 6} />
          <Button title={mode === "phone" ? "Use a different number" : "Use a different email"} kind="secondary" onPress={() => { setSentTo(null); setCode(""); setInfo(null); }} />
        </>
      )}
      {error && <Banner kind="error">{error}</Banner>}
    </KeyboardAvoidingView>
  );
}
