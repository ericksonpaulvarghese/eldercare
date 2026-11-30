import { File } from "expo-file-system";
import { buildSubmitPayload } from "./payload";
import { outboxDone, outboxFailed, outboxItems, saveDraft } from "./local";
import { supabase } from "./supabase";
import type { VisitDraft } from "./types";

export interface SyncResult {
  sent: number;
  failed: number;
  flags: { visitId: string; alerts: number }[];
}

async function uploadPhotos(d: VisitDraft): Promise<void> {
  for (const photo of d.photos) {
    const path = `${d.clientId}/${d.visitId}/${photo.id}.jpg`;
    const bytes = await new File(photo.localUri).arrayBuffer();
    const { error } = await supabase.storage.from("visit-photos").upload(path, bytes, { contentType: "image/jpeg", upsert: false });
    if (error && !/exists|duplicate/i.test(error.message)) throw error;
    const { error: rowErr } = await supabase
      .from("visit_photos")
      .upsert({ visit_id: d.visitId, client_id: d.clientId, storage_path: path }, { onConflict: "storage_path", ignoreDuplicates: true });
    if (rowErr) throw rowErr;
  }
}

let running: Promise<SyncResult> | null = null;

/** Uploads every queued visit. Safe to call often; only one run happens at a time. */
export function syncNow(): Promise<SyncResult> {
  if (running) return running;
  running = (async () => {
    const result: SyncResult = { sent: 0, failed: 0, flags: [] };
    for (const item of await outboxItems()) {
      const json = JSON.stringify(item.draft);
      try {
        await uploadPhotos(item.draft);
        const { data, error } = await supabase.rpc("submit_visit", { p: buildSubmitPayload(item.draft) });
        if (error) throw error;
        await outboxDone(item.visit_id, json);
        await saveDraft({ ...item.draft, photos: item.draft.photos });
        result.sent++;
        const alerts = (data as { alerts_created?: number } | null)?.alerts_created ?? 0;
        if (alerts) result.flags.push({ visitId: item.visit_id, alerts });
      } catch (e) {
        result.failed++;
        await outboxFailed(item.visit_id, e instanceof Error ? e.message : String(e));
      }
    }
    return result;
  })().finally(() => {
    running = null;
  });
  return running;
}
