import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActivityIndicator, Alert, Image, Linking, Pressable, ScrollView, Switch, Text, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import * as Location from "expo-location";
import {
  CHECK_IN_RADIUS_M,
  buildLabValues,
  VITAL_LABELS,
  distanceMetres,
  evaluateVitals,
  googleMapsLink,
  worstSeverity,
  type VitalKey,
} from "@eldercare/shared";
import EmergencyPanel from "@/components/emergency";
import LabEditor from "@/components/lab-editor";
import { Banner, Button, Card, Field, H2, colors, s } from "@/components/ui";
import { findVisit, loadMedicines } from "@/lib/data";
import { enqueue, getDraft, saveDraft } from "@/lib/local";
import { vitalsNumbers } from "@/lib/payload";
import { useSession } from "@/lib/session";
import type { DayVisit, Medicine, MedStatus, VisitDraft } from "@/lib/types";

const MAX_PHOTOS = 5;

const VITAL_FIELDS: { key: keyof VisitDraft["vitals"] & string; label: string; unit: string; decimal?: boolean }[] = [
  { key: "bp_systolic", label: "BP systolic", unit: "mmHg" },
  { key: "bp_diastolic", label: "BP diastolic", unit: "mmHg" },
  { key: "pulse", label: "Pulse", unit: "/min" },
  { key: "spo2", label: "SpO2", unit: "%" },
  { key: "blood_sugar", label: "Blood sugar", unit: "mg/dL", decimal: true },
  { key: "temperature_c", label: "Temperature", unit: "°C", decimal: true },
  { key: "weight_kg", label: "Weight", unit: "kg", decimal: true },
];

const MED_OPTIONS: { value: MedStatus; label: string; color: string }[] = [
  { value: "taken", label: "Taken", color: colors.brand },
  { value: "missed", label: "Missed", color: colors.warn },
  { value: "refused", label: "Refused", color: colors.danger },
];

function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

// US-11 check in/out, US-12 vitals, US-13 notes and photos, US-14 offline, US-17/18 medicines.
export default function VisitScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { refreshPending, sync } = useSession();
  const [visit, setVisit] = useState<DayVisit | null>(null);
  const [meds, setMeds] = useState<Medicine[]>([]);
  const [draft, setDraft] = useState<VisitDraft | null>(null);
  const [locating, setLocating] = useState(false);
  const [farReason, setFarReason] = useState("");
  const [pendingFar, setPendingFar] = useState<{ lat: number; lng: number; distanceM: number } | null>(null);
  const [showEmergency, setShowEmergency] = useState(false);
  const [addingLab, setAddingLab] = useState(false);
  const loaded = useRef(false);
  const [notFound, setNotFound] = useState(false);

  useEffect(() => {
    (async () => {
      const v = await findVisit(id);
      setVisit(v);
      if (!v) return setNotFound(true);
      setMeds(await loadMedicines(v.client_id));
      setDraft(
        (await getDraft(id)) ?? {
          visitId: v.id, clientId: v.client_id, vitals: {}, medicines: {}, notes: "", summary: "", photos: [],
          ...(v.check_in_at ? { checkIn: { at: v.check_in_at, lat: null, lng: null, distanceM: null } } : {}),
          ...(v.check_out_at ? { checkOutAt: v.check_out_at } : {}),
        },
      );
      loaded.current = true;
    })();
  }, [id]);

  // Save every change on the phone straight away.
  useEffect(() => {
    if (draft && loaded.current) saveDraft(draft);
  }, [draft]);

  const update = useCallback((fn: (d: VisitDraft) => VisitDraft) => setDraft((d) => (d ? fn(d) : d)), []);

  const flags = useMemo(() => (draft ? evaluateVitals({ ...vitalsNumbers(draft), blood_sugar_fasting: draft.vitals.blood_sugar_fasting }, visit?.vital_ranges) : []), [draft, visit]);
  const flagFor = (k: string) => flags.find((f) => f.key === (k as VitalKey));

  if (!visit || !draft) {
    return notFound ? (
      <View style={[s.screen, s.content]}><Banner kind="error">Visit not found on this phone. Go back and pull to refresh.</Banner></View>
    ) : (
      <ActivityIndicator style={{ flex: 1 }} color={colors.brand} />
    );
  }

  const checkedIn = Boolean(draft.checkIn);
  const checkedOut = Boolean(draft.checkOutAt);
  const readOnly = checkedOut || visit.status === "completed" || visit.status === "missed";

  async function checkIn() {
    setLocating(true);
    try {
      let lat: number | null = null;
      let lng: number | null = null;
      let dist: number | null = null;
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.granted) {
        const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High });
        lat = pos.coords.latitude;
        lng = pos.coords.longitude;
        if (visit!.latitude !== null && visit!.longitude !== null) dist = distanceMetres(lat, lng, visit!.latitude, visit!.longitude);
      }
      if (dist !== null && dist > CHECK_IN_RADIUS_M) {
        setPendingFar({ lat: lat!, lng: lng!, distanceM: dist });
        return;
      }
      if (!perm.granted) {
        Alert.alert("Location is off", "Check-in is saved without GPS. Please allow location for this app.");
      }
      update((d) => ({ ...d, checkIn: { at: new Date().toISOString(), lat, lng, distanceM: dist } }));
    } catch {
      update((d) => ({ ...d, checkIn: { at: new Date().toISOString(), lat: null, lng: null, distanceM: null, reason: "GPS unavailable" } }));
    } finally {
      setLocating(false);
    }
  }

  function confirmFarCheckIn() {
    if (!pendingFar || !farReason.trim()) return;
    update((d) => ({ ...d, checkIn: { at: new Date().toISOString(), ...pendingFar, reason: farReason.trim() } }));
    setPendingFar(null);
  }

  async function addPhoto(fromCamera: boolean) {
    if (draft!.photos.length >= MAX_PHOTOS) return;
    const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = fromCamera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
    if (res.canceled || !res.assets[0]) return;
    // Compress before storing: 1280 px wide, JPEG 70% (US-13).
    const img = await ImageManipulator.manipulate(res.assets[0].uri).resize({ width: 1280 }).renderAsync();
    const saved = await img.saveAsync({ compress: 0.7, format: SaveFormat.JPEG });
    update((d) => ({ ...d, photos: [...d.photos, { id: newId(), localUri: saved.uri }] }));
  }

  async function finish() {
    const severity = worstSeverity(flags);
    const go = async () => {
      const final = { ...draft!, checkOutAt: new Date().toISOString(), vitalsRecordedAt: draft!.vitalsRecordedAt ?? new Date().toISOString() };
      setDraft(final);
      await enqueue(final);
      await refreshPending();
      sync();
      router.back();
    };
    if (severity === "urgent") {
      Alert.alert(
        "Urgent readings",
        "Some readings are in the urgent range. The doctor and admin will be alerted when this syncs. If the client is unwell, call the doctor or ambulance now.",
        [{ text: "Go back", style: "cancel" }, { text: "Check out", onPress: go }],
      );
    } else {
      await go();
    }
  }

  return (
    <ScrollView style={s.screen} contentContainerStyle={s.content} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: visit.full_name }} />

      <Card>
        <Text style={s.muted}>{[visit.address_line, visit.locality].filter(Boolean).join(", ")}</Text>
        {visit.conditions.length > 0 && <Text>Conditions: {visit.conditions.join(", ")}</Text>}
        {visit.allergies.length > 0 && <Text style={{ color: colors.danger, fontWeight: "600" }}>Allergies: {visit.allergies.join(", ")}</Text>}
        <View style={s.row}>
          <Button title="Directions" kind="secondary" style={{ flex: 1 }}
            onPress={() => Linking.openURL(googleMapsLink(visit.latitude, visit.longitude, visit.address_line))} />
          <Button title="Emergency" kind="danger" style={{ flex: 1 }} onPress={() => setShowEmergency((v) => !v)} />
        </View>
      </Card>

      {showEmergency && (
        <EmergencyPanel clientId={visit.client_id} ambulance={visit.ambulance_phone}
          hospital={visit.nearest_hospital} hospitalPhone={visit.nearest_hospital_phone} />
      )}

      {!checkedIn && !pendingFar && (
        <Button title={locating ? "Getting location..." : "Check in"} onPress={checkIn} disabled={locating} />
      )}

      {pendingFar && (
        <Card>
          <Banner kind="warn">You are {pendingFar.distanceM} m from the client&apos;s home pin. Please give a reason to check in.</Banner>
          <Field label="Reason" value={farReason} onChangeText={setFarReason} placeholder="e.g. Client is at daughter's house" />
          <View style={s.row}>
            <Button title="Cancel" kind="secondary" style={{ flex: 1 }} onPress={() => setPendingFar(null)} />
            <Button title="Check in" style={{ flex: 1 }} onPress={confirmFarCheckIn} disabled={!farReason.trim()} />
          </View>
        </Card>
      )}

      {checkedIn && (
        <Text style={s.muted}>
          Checked in {new Date(draft.checkIn!.at).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}
          {draft.checkIn!.distanceM !== null ? ` · ${draft.checkIn!.distanceM} m from pin` : ""}
          {checkedOut ? ` · checked out ${new Date(draft.checkOutAt!).toLocaleTimeString("en-IN", { hour: "2-digit", minute: "2-digit" })}` : ""}
        </Text>
      )}

      {checkedIn && (
        <>
          <Card>
            <H2>Vitals</H2>
            <View style={s.row}>
              {VITAL_FIELDS.map((f) => {
                const flag = flagFor(f.key);
                return (
                  <View key={f.key} style={{ width: "47%" }}>
                    <Field
                      label={`${f.label} (${f.unit})`}
                      keyboardType={f.decimal ? "decimal-pad" : "number-pad"}
                      editable={!readOnly}
                      value={draft.vitals[f.key] as string | undefined}
                      onChangeText={(t) => update((d) => ({ ...d, vitals: { ...d.vitals, [f.key]: t } }))}
                      warn={flag ? `${flag.severity === "urgent" ? "URGENT" : "Outside range"}: ${flag.direction}` : null}
                    />
                  </View>
                );
              })}
            </View>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <Switch
                value={draft.vitals.blood_sugar_fasting ?? false}
                disabled={readOnly}
                onValueChange={(v) => update((d) => ({ ...d, vitals: { ...d.vitals, blood_sugar_fasting: v } }))}
              />
              <Text>Sugar taken fasting</Text>
            </View>
            {flags.length > 0 && (
              <Banner kind={worstSeverity(flags) === "urgent" ? "error" : "warn"}>
                {flags.map((f) => VITAL_LABELS[f.key]).join(", ")} outside the normal range. An alert will be sent when this visit syncs.
              </Banner>
            )}
          </Card>

          <Card>
            <H2>Medicines since last visit</H2>
            {meds.length === 0 && <Text style={s.muted}>No medicines on record.</Text>}
            {meds.map((m) => {
              const entry = draft.medicines[m.id] ?? {};
              return (
                <View key={m.id} style={{ gap: 6, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: "#f1f5f9" }}>
                  <Text style={{ fontSize: 16, fontWeight: "600" }}>{m.name} <Text style={s.muted}>{m.dose} · {m.timing}</Text></Text>
                  <View style={s.row}>
                    {MED_OPTIONS.map((o) => {
                      const on = entry.status === o.value;
                      return (
                        <Pressable
                          key={o.value}
                          disabled={readOnly}
                          onPress={() => update((d) => ({ ...d, medicines: { ...d.medicines, [m.id]: { ...entry, status: o.value } } }))}
                          style={{ paddingVertical: 10, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1,
                            borderColor: on ? o.color : colors.border, backgroundColor: on ? o.color : colors.white }}
                        >
                          <Text style={{ color: on ? colors.white : colors.text, fontWeight: "600" }}>{o.label}</Text>
                        </Pressable>
                      );
                    })}
                  </View>
                  <Field
                    label={`Tablets left${m.current_stock !== null ? ` (last: ${m.current_stock})` : ""}`}
                    keyboardType="number-pad"
                    editable={!readOnly}
                    value={entry.remaining}
                    onChangeText={(t) => update((d) => ({ ...d, medicines: { ...d.medicines, [m.id]: { ...entry, remaining: t.replace(/\D/g, "") } } }))}
                  />
                </View>
              );
            })}
          </Card>

          <Card>
            <H2>Notes for the family</H2>
            <Field label="Notes (Malayalam or English)" multiline editable={!readOnly} value={draft.notes}
              onChangeText={(t) => update((d) => ({ ...d, notes: t }))} style={{ minHeight: 90, textAlignVertical: "top" }} />
            <Field label="One-line summary" editable={!readOnly} value={draft.summary} placeholder="e.g. Stable, eating well"
              onChangeText={(t) => update((d) => ({ ...d, summary: t }))} />
            <Text style={s.label}>Photos ({draft.photos.length}/{MAX_PHOTOS})</Text>
            <View style={s.row}>
              {draft.photos.map((p) => (
                <Pressable key={p.id} disabled={readOnly}
                  onLongPress={() => update((d) => ({ ...d, photos: d.photos.filter((x) => x.id !== p.id) }))}>
                  <Image source={{ uri: p.localUri }} style={{ width: 90, height: 90, borderRadius: 8 }} />
                </Pressable>
              ))}
            </View>
            {!readOnly && draft.photos.length < MAX_PHOTOS && (
              <View style={s.row}>
                <Button title="Take photo" kind="secondary" style={{ flex: 1 }} onPress={() => addPhoto(true)} />
                <Button title="From gallery" kind="secondary" style={{ flex: 1 }} onPress={() => addPhoto(false)} />
              </View>
            )}
            {!readOnly && draft.photos.length > 0 && <Text style={s.muted}>Long-press a photo to remove it.</Text>}
          </Card>

          <Card>
            <H2>Lab reports</H2>
            {(draft.labs ?? []).length === 0 && !addingLab && <Text style={s.muted}>No lab report added at this visit.</Text>}
            {(draft.labs ?? []).map((l) => {
              const built = buildLabValues(l.values);
              const abnormal = "error" in built ? 0 : built.abnormal;
              return (
                <Pressable key={l.id} disabled={readOnly}
                  onLongPress={() => Alert.alert("Remove this lab report?", l.title, [
                    { text: "Keep", style: "cancel" },
                    { text: "Remove", style: "destructive", onPress: () => update((d) => ({ ...d, labs: (d.labs ?? []).filter((x) => x.id !== l.id) })) },
                  ])}
                  style={{ paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: "#f1f5f9" }}>
                  <Text style={{ fontSize: 16, fontWeight: "600" }}>{l.title} <Text style={s.muted}>· {l.testedOn}{l.labName ? ` · ${l.labName}` : ""}</Text></Text>
                  <Text style={abnormal ? { color: colors.warn, fontWeight: "600" } : s.muted}>
                    {l.files.length} file{l.files.length === 1 ? "" : "s"} · {l.values.length} value{l.values.length === 1 ? "" : "s"}
                    {abnormal ? ` · ${abnormal} outside normal range (alert will be sent)` : ""}
                  </Text>
                </Pressable>
              );
            })}
            {!readOnly && (draft.labs ?? []).length > 0 && <Text style={s.muted}>Long-press a report to remove it.</Text>}
            {!readOnly && !addingLab && <Button title="Add lab report" kind="secondary" onPress={() => setAddingLab(true)} />}
          </Card>
          {addingLab && !readOnly && (
            <LabEditor
              onCancel={() => setAddingLab(false)}
              onSave={(lab) => {
                update((d) => ({ ...d, labs: [...(d.labs ?? []), lab] }));
                setAddingLab(false);
              }}
            />
          )}

          {!readOnly && <Button title="Check out and send" onPress={finish} />}
          {readOnly && <Banner kind="ok">Visit finished. It will sync automatically.</Banner>}
        </>
      )}
    </ScrollView>
  );
}
