import { useState } from "react";
import { Alert, Image, Pressable, Text, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { File, Paths } from "expo-file-system";
import {
  LAB_FILES_MAX,
  LAB_FILE_MAX_BYTES,
  LAB_TESTS,
  blankLabValue,
  buildLabValues,
  evaluateLabValue,
  findLabTest,
  labRangeText,
  type LabValueDraft,
} from "@eldercare/shared";
import { todayIST } from "@/lib/data";
import type { LabDraft } from "@/lib/types";
import { Banner, Button, Card, Field, H2, colors, s } from "./ui";

function newId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

// Common tests first, so the nurse rarely needs "Other".
const QUICK = ["fasting_glucose", "pp_glucose", "hba1c", "hemoglobin", "creatinine", "sodium", "potassium", "total_cholesterol"];

/** Keeps a picked file in the app's own storage, so it survives until the visit syncs. */
function keep(uri: string, id: string, ext: string): string {
  try {
    const dest = new File(Paths.document, `lab-${id}.${ext}`);
    new File(uri).copy(dest);
    return dest.uri;
  } catch {
    return uri;
  }
}

/** Add one lab report at a visit: photos or a PDF of the report, and its key values. */
export default function LabEditor({ onSave, onCancel }: { onSave: (lab: LabDraft) => void; onCancel: () => void }) {
  const [title, setTitle] = useState("Blood test");
  const [labName, setLabName] = useState("");
  const [testedOn, setTestedOn] = useState(todayIST());
  const [files, setFiles] = useState<LabDraft["files"]>([]);
  const [values, setValues] = useState<LabValueDraft[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  const setValue = (i: number, patch: Partial<LabValueDraft>) => setValues((vs) => vs.map((v, j) => (j === i ? { ...v, ...patch } : v)));

  async function addPhoto(fromCamera: boolean) {
    if (files.length >= LAB_FILES_MAX) return;
    const perm = fromCamera ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) return;
    const res = fromCamera
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 1 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 1 });
    if (res.canceled || !res.assets[0]) return;
    // Reports need to stay readable: 2000 px wide, JPEG 80%.
    const img = await ImageManipulator.manipulate(res.assets[0].uri).resize({ width: 2000 }).renderAsync();
    const saved = await img.saveAsync({ compress: 0.8, format: SaveFormat.JPEG });
    const id = newId();
    setFiles((fs) => [...fs, { id, localUri: keep(saved.uri, id, "jpg"), name: `report-page-${fs.length + 1}.jpg`, mime: "image/jpeg" }]);
  }

  async function addPdf() {
    if (files.length >= LAB_FILES_MAX) return;
    const res = await DocumentPicker.getDocumentAsync({ type: "application/pdf", copyToCacheDirectory: true });
    if (res.canceled || !res.assets[0]) return;
    const a = res.assets[0];
    if (a.size && a.size > LAB_FILE_MAX_BYTES) {
      Alert.alert("File too large", "Please choose a PDF under 10 MB.");
      return;
    }
    const id = newId();
    setFiles((fs) => [...fs, { id, localUri: keep(a.uri, id, "pdf"), name: a.name || "report.pdf", mime: "application/pdf" }]);
  }

  function addTest(key: string) {
    const t = findLabTest(key);
    setValues((vs) => [...vs, { ...blankLabValue(), key, unit: t?.unit ?? "" }]);
  }

  function save() {
    setError(null);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(testedOn) || Number.isNaN(Date.parse(testedOn))) return setError("Test date must look like 2026-11-28.");
    if (testedOn > todayIST()) return setError("The test date is in the future.");
    const built = buildLabValues(values);
    if ("error" in built) return setError(built.error);
    if (!files.length && !built.values.length) return setError("Add a photo or PDF of the report, or at least one value.");
    onSave({ id: newId(), title: title.trim() || "Lab report", labName: labName.trim(), testedOn, files, values });
  }

  const tests = showAll ? LAB_TESTS : LAB_TESTS.filter((t) => QUICK.includes(t.key));

  return (
    <Card style={{ borderColor: colors.brand }}>
      <H2>New lab report</H2>
      <Field label="Title" value={title} onChangeText={setTitle} placeholder="e.g. Blood test" />
      <View style={s.row}>
        <Field label="Test date (YYYY-MM-DD)" value={testedOn} onChangeText={setTestedOn} keyboardType="numbers-and-punctuation" />
        <Field label="Lab (optional)" value={labName} onChangeText={setLabName} placeholder="e.g. DDRC" />
      </View>

      <Text style={s.label}>Report ({files.length}/{LAB_FILES_MAX})</Text>
      <View style={s.row}>
        {files.map((f) => (
          <Pressable key={f.id} onLongPress={() => setFiles((fs) => fs.filter((x) => x.id !== f.id))}>
            {f.mime.startsWith("image/") ? (
              <Image source={{ uri: f.localUri }} style={{ width: 80, height: 100, borderRadius: 8 }} />
            ) : (
              <View style={{ width: 80, height: 100, borderRadius: 8, backgroundColor: colors.brandLight, alignItems: "center", justifyContent: "center", padding: 4 }}>
                <Text style={{ fontWeight: "700", color: colors.brandDark }}>PDF</Text>
                <Text numberOfLines={2} style={{ fontSize: 11, color: colors.muted, textAlign: "center" }}>{f.name}</Text>
              </View>
            )}
          </Pressable>
        ))}
      </View>
      {files.length < LAB_FILES_MAX && (
        <View style={s.row}>
          <Button title="Photo of report" kind="secondary" style={{ flex: 1 }} onPress={() => addPhoto(true)} />
          <Button title="Gallery" kind="secondary" style={{ flex: 1 }} onPress={() => addPhoto(false)} />
          <Button title="PDF" kind="secondary" style={{ flex: 1 }} onPress={addPdf} />
        </View>
      )}
      {files.length > 0 && <Text style={s.muted}>Long-press a file to remove it.</Text>}

      <Text style={s.label}>Key values (optional, but they let the family see what is high or low)</Text>
      {values.map((v, i) => {
        const t = findLabTest(v.key);
        const num = Number(v.value.replace(",", "."));
        const ev = v.value.trim() && Number.isFinite(num)
          ? evaluateLabValue({ key: t?.key, value: num, refMin: v.refMin.trim() ? Number(v.refMin) : null, refMax: v.refMax.trim() ? Number(v.refMax) : null })
          : null;
        const usual = t ? labRangeText(t.min, t.max) : "";
        return (
          <View key={i} style={{ gap: 6, paddingVertical: 6, borderBottomWidth: 1, borderBottomColor: "#f1f5f9" }}>
            <View style={{ flexDirection: "row", justifyContent: "space-between" }}>
              <Text style={{ fontSize: 16, fontWeight: "600" }}>{t ? t.name : "Other test"}</Text>
              <Pressable onPress={() => setValues((vs) => vs.filter((_, j) => j !== i))}><Text style={{ color: colors.danger }}>Remove</Text></Pressable>
            </View>
            {!t && <Field label="Test name" value={v.name} onChangeText={(x) => setValue(i, { name: x })} placeholder="e.g. ESR" />}
            <View style={s.row}>
              <Field label={`Result${t ? ` (${t.unit})` : ""}`} keyboardType="decimal-pad" value={v.value} onChangeText={(x) => setValue(i, { value: x })}
                warn={ev && ev.flag !== "normal" ? `${ev.severity === "urgent" ? "URGENT: " : ""}${ev.flag === "high" ? "High" : "Low"}` : null} />
              {!t && <Field label="Unit" value={v.unit} onChangeText={(x) => setValue(i, { unit: x })} />}
            </View>
            <View style={s.row}>
              <Field label="Range low (from report)" keyboardType="decimal-pad" value={v.refMin} onChangeText={(x) => setValue(i, { refMin: x })}
                placeholder={t?.min !== undefined ? String(t.min) : ""} />
              <Field label="Range high" keyboardType="decimal-pad" value={v.refMax} onChangeText={(x) => setValue(i, { refMax: x })}
                placeholder={t?.max !== undefined ? String(t.max) : ""} />
            </View>
            {usual ? <Text style={s.muted}>Usual range {usual} {t?.unit}. Type the lab&apos;s range if it is different.</Text> : null}
          </View>
        );
      })}
      <View style={s.row}>
        {tests.map((t) => (
          <Pressable key={t.key} onPress={() => addTest(t.key)}
            style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.white }}>
            <Text>+ {t.name}</Text>
          </Pressable>
        ))}
        <Pressable onPress={() => addTest("other")}
          style={{ paddingVertical: 8, paddingHorizontal: 12, borderRadius: 999, borderWidth: 1, borderColor: colors.border }}>
          <Text>+ Other test</Text>
        </Pressable>
        {!showAll && (
          <Pressable onPress={() => setShowAll(true)} style={{ paddingVertical: 8, paddingHorizontal: 12 }}>
            <Text style={{ color: colors.brand, fontWeight: "600" }}>More tests</Text>
          </Pressable>
        )}
      </View>

      {error && <Banner kind="error">{error}</Banner>}
      <View style={s.row}>
        <Button title="Cancel" kind="secondary" style={{ flex: 1 }} onPress={onCancel} />
        <Button title="Add report" style={{ flex: 1 }} onPress={save} />
      </View>
    </Card>
  );
}
