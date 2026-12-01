import { describe, expect, it } from "vitest";
import { distanceMetres } from "@eldercare/shared";
import { buildLabPayload, buildSubmitPayload, clientNote, labStoragePath, routeOrder } from "./payload";
import type { VisitDraft } from "./types";

const base: VisitDraft = { visitId: "v1", clientId: "c1", vitals: {}, medicines: {}, notes: "", summary: "", photos: [] };

describe("buildSubmitPayload", () => {
  it("sends only the visit id for an empty draft", () => {
    expect(buildSubmitPayload(base)).toEqual({ visit_id: "v1" });
  });
  it("converts vitals and medicines", () => {
    const p = buildSubmitPayload({
      ...base,
      checkIn: { at: "2026-11-30T04:00:00Z", lat: 9.9, lng: 76.2, distanceM: 30 },
      vitals: { bp_systolic: "130", bp_diastolic: "85", spo2: "", temperature_c: "37,2", pulse: "72.4" },
      medicines: { m1: { status: "taken", remaining: "12" }, m2: { remaining: "5" } },
      notes: "  ok ",
      checkOutAt: "2026-11-30T04:20:00Z",
    });
    expect(p).toEqual({
      visit_id: "v1",
      check_in: { at: "2026-11-30T04:00:00Z", lat: 9.9, lng: 76.2, distance_m: 30, reason: "" },
      vitals: { ref: "v1:vitals", recorded_at: "2026-11-30T04:00:00Z", bp_systolic: 130, bp_diastolic: 85, pulse: 72, temperature_c: 37.2 },
      medicines: [{ medicine_id: "m1", status: "taken", remaining_count: 12 }],
      notes: "ok",
      check_out: { at: "2026-11-30T04:20:00Z" },
    });
  });
});

describe("routeOrder", () => {
  const v = (id: string, t: string, lat: number | null, status = "scheduled") => ({
    id, scheduled_at: t, latitude: lat, longitude: lat === null ? null : 76.3, status,
  });
  it("puts nearest first and finished visits last", () => {
    const list = [v("far", "09:00", 10.1), v("done", "08:00", 9.93, "completed"), v("near", "11:00", 9.94)];
    expect(routeOrder(list, { lat: 9.93, lng: 76.3 }, distanceMetres).map((x) => x.id)).toEqual(["near", "far", "done"]);
  });
  it("falls back to time order without GPS", () => {
    const list = [v("b", "11:00", 10.1), v("a", "09:00", 9.94)];
    expect(routeOrder(list, null, distanceMetres).map((x) => x.id)).toEqual(["a", "b"]);
  });
});

describe("lab reports", () => {
  const lab = {
    id: "l1", title: " Blood test ", labName: "", testedOn: "2026-11-28",
    values: [{ key: "hba1c", name: "", value: "8.1", unit: "", refMin: "", refMax: "" }],
    files: [{ id: "f1", localUri: "file:///a.pdf", name: "a.pdf", mime: "application/pdf" }],
  };
  it("builds a payload with a fixed ref so resends are safe", () => {
    expect(buildLabPayload(base, lab, [{ path: "p", name: "a.pdf", mime: "application/pdf" }])).toEqual({
      ref: "v1:lab:l1", client_id: "c1", visit_id: "v1", title: "Blood test", lab_name: null, tested_on: "2026-11-28",
      files: [{ path: "p", name: "a.pdf", mime: "application/pdf" }],
      values: [{ key: "hba1c", name: null, value: 8.1, unit: "%", ref_min: null, ref_max: null }],
    });
  });
  it("stores files in the client's folder under a fixed name", () => {
    expect(labStoragePath(base, lab, lab.files[0])).toBe("c1/v1/lab-l1/f1.pdf");
  });
});

import { isPermanentSyncError, rejectedText } from "./payload";

describe("isPermanentSyncError", () => {
  it("sets aside visits the server will always refuse", () => {
    expect(isPermanentSyncError("visit was cancelled")).toBe(true);
    expect(isPermanentSyncError("not allowed")).toBe(true);
    expect(isPermanentSyncError("visit not found")).toBe(true);
  });
  it("keeps retrying network and server hiccups", () => {
    expect(isPermanentSyncError("Network request failed")).toBe(false);
    expect(isPermanentSyncError("JWT expired")).toBe(false);
    expect(isPermanentSyncError("FetchError: timeout")).toBe(false);
  });
  it("tells the nurse what happened in plain words", () => {
    expect(rejectedText("Mary Joseph", "visit was cancelled")).toMatch(/Mary Joseph's visit was cancelled by the office/);
    expect(rejectedText(null, "not allowed")).toMatch(/A visit is no longer assigned to you/);
  });
});

describe("clientNote", () => {
  const coming = [{ client_id: "a", scheduled_at: "2026-12-02T04:30:00Z" }, { client_id: "a", scheduled_at: "2026-12-05T04:30:00Z" }];
  it("tells the nurse about a new client before it is activated", () => {
    expect(clientNote({ id: "n", status: "draft" }, [], [])).toMatch(/office activates/);
  });
  it("says when the next visit is", () => {
    expect(clientNote({ id: "a", status: "active" }, [], coming)).toBe("Next visit Wed 2 Dec.");
    expect(clientNote({ id: "a", status: "active" }, [{ client_id: "a", status: "scheduled" }], coming)).toBe("Visit today.");
    expect(clientNote({ id: "b", status: "active" }, [], coming)).toBe("No visit in the next 7 days.");
  });
});
