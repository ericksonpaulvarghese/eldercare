import { Pressable, StyleSheet, Text, TextInput, View, type TextInputProps, type ViewStyle } from "react-native";

export const colors = {
  // Evergreen by ZELFX brand
  brand: "#02806f",
  brandDark: "#036b5d",
  brandLight: "#e8f7f4",
  accent: "#fdb50e",
  ink: "#011634",
  text: "#011634",
  muted: "#64748b",
  border: "#cbd5e1",
  bg: "#f5f2ea",
  danger: "#b91c1c",
  dangerBg: "#fef2f2",
  warn: "#92400e",
  warnBg: "#fffbeb",
  white: "#ffffff",
};

// Large touch targets: nurses work fast, often one-handed (spec: under 3 minutes per visit).
export function Button({ title, onPress, kind = "primary", disabled, style }: {
  title: string; onPress: () => void; kind?: "primary" | "secondary" | "danger"; disabled?: boolean; style?: ViewStyle;
}) {
  const bg = kind === "primary" ? colors.brand : kind === "danger" ? colors.danger : colors.white;
  const fg = kind === "secondary" ? colors.text : colors.white;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      disabled={disabled}
      style={({ pressed }) => [
        s.button,
        { backgroundColor: bg, opacity: disabled ? 0.5 : pressed ? 0.85 : 1 },
        kind === "secondary" && { borderWidth: 1, borderColor: colors.border },
        style,
      ]}
    >
      <Text style={[s.buttonText, { color: fg }]}>{title}</Text>
    </Pressable>
  );
}

export function Field({ label, warn, ...props }: TextInputProps & { label: string; warn?: string | null }) {
  return (
    <View style={{ flex: 1, minWidth: 120 }}>
      <Text style={s.label}>{label}</Text>
      <TextInput placeholderTextColor={colors.muted} {...props} style={[s.input, warn ? { borderColor: colors.danger, backgroundColor: colors.dangerBg } : null, props.style]} />
      {warn ? <Text style={s.warnText}>{warn}</Text> : null}
    </View>
  );
}

export function Card({ children, style }: { children: React.ReactNode; style?: ViewStyle }) {
  return <View style={[s.card, style]}>{children}</View>;
}

export function H2({ children }: { children: React.ReactNode }) {
  return <Text style={s.h2}>{children}</Text>;
}

export function Banner({ kind, children }: { kind: "warn" | "error" | "ok"; children: React.ReactNode }) {
  const bg = kind === "error" ? colors.dangerBg : kind === "warn" ? colors.warnBg : colors.brandLight;
  const fg = kind === "error" ? colors.danger : kind === "warn" ? colors.warn : colors.brandDark;
  return (
    <View style={[s.banner, { backgroundColor: bg }]}>
      <Text style={{ color: fg, fontSize: 15 }}>{children}</Text>
    </View>
  );
}

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.bg },
  content: { padding: 16, gap: 12, paddingBottom: 48 },
  button: { minHeight: 52, borderRadius: 12, paddingHorizontal: 16, alignItems: "center", justifyContent: "center" },
  buttonText: { fontSize: 17, fontWeight: "600" },
  label: { fontSize: 14, color: colors.muted, marginBottom: 4 },
  input: { borderWidth: 1, borderColor: colors.border, borderRadius: 10, paddingHorizontal: 12, minHeight: 50, fontSize: 18, backgroundColor: colors.white, color: colors.text },
  warnText: { color: colors.danger, fontSize: 13, marginTop: 2 },
  card: { backgroundColor: colors.white, borderRadius: 14, padding: 14, borderWidth: 1, borderColor: "#e2e8f0", gap: 10 },
  h2: { fontSize: 18, fontWeight: "600", color: colors.text },
  banner: { borderRadius: 10, padding: 12 },
  row: { flexDirection: "row", gap: 10, flexWrap: "wrap" },
  muted: { color: colors.muted, fontSize: 14 },
});
