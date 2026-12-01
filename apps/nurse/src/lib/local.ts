import * as SQLite from "expo-sqlite";
import type { DayVisit, Medicine, VisitDraft } from "./types";

// Everything the nurse does is saved here first, so weak signal never loses a visit (US-14).
const db = SQLite.openDatabaseSync("nurse.db");

db.execSync(`
  create table if not exists cache (key text primary key, json text not null, updated_at text not null);
  create table if not exists drafts (visit_id text primary key, json text not null);
  create table if not exists outbox (
    visit_id text primary key,
    json text not null,
    attempts integer not null default 0,
    last_error text,
    queued_at text not null
  );
`);

export async function cacheSet(key: string, value: unknown) {
  await db.runAsync("insert or replace into cache (key, json, updated_at) values (?, ?, ?)", key, JSON.stringify(value), new Date().toISOString());
}

export async function cacheGet<T>(key: string): Promise<{ value: T; updatedAt: string } | null> {
  const row = await db.getFirstAsync<{ json: string; updated_at: string }>("select json, updated_at from cache where key = ?", key);
  return row ? { value: JSON.parse(row.json) as T, updatedAt: row.updated_at } : null;
}

export const visitsKey = (day: string) => `visits:${day}`;
export const medsKey = (clientId: string) => `meds:${clientId}`;
export type CachedVisits = DayVisit[];
export type CachedMeds = Medicine[];

export async function getDraft(visitId: string): Promise<VisitDraft | null> {
  const row = await db.getFirstAsync<{ json: string }>("select json from drafts where visit_id = ?", visitId);
  return row ? (JSON.parse(row.json) as VisitDraft) : null;
}

export async function saveDraft(d: VisitDraft) {
  await db.runAsync("insert or replace into drafts (visit_id, json) values (?, ?)", d.visitId, JSON.stringify(d));
}

/** Queue the visit for upload. Re-queuing replaces the earlier copy (the server call is idempotent). */
export async function enqueue(d: VisitDraft) {
  await saveDraft(d);
  await db.runAsync(
    "insert or replace into outbox (visit_id, json, attempts, last_error, queued_at) values (?, ?, 0, null, ?)",
    d.visitId, JSON.stringify(d), new Date().toISOString(),
  );
}

export interface OutboxItem {
  visit_id: string;
  draft: VisitDraft;
  attempts: number;
  last_error: string | null;
}

export async function outboxItems(): Promise<OutboxItem[]> {
  const rows = await db.getAllAsync<{ visit_id: string; json: string; attempts: number; last_error: string | null }>(
    "select * from outbox order by queued_at",
  );
  return rows.map((r) => ({ visit_id: r.visit_id, draft: JSON.parse(r.json), attempts: r.attempts, last_error: r.last_error }));
}

export async function outboxCount(): Promise<number> {
  const r = await db.getFirstAsync<{ n: number }>("select count(*) as n from outbox");
  return r?.n ?? 0;
}

export async function outboxDone(visitId: string, draftJson: string) {
  // Only remove if nothing newer was queued while we were uploading.
  await db.runAsync("delete from outbox where visit_id = ? and json = ?", visitId, draftJson);
}

export async function outboxFailed(visitId: string, error: string) {
  await db.runAsync("update outbox set attempts = attempts + 1, last_error = ? where visit_id = ?", error, visitId);
}

export interface RejectedVisit {
  visitId: string;
  clientName: string | null;
  error: string;
  at: string;
}

/** Takes a visit the server refuses for good out of the queue, and remembers why for the nurse. */
export async function outboxReject(visitId: string, clientName: string | null, error: string) {
  const list = (await cacheGet<RejectedVisit[]>("rejected"))?.value ?? [];
  const next = [...list.filter((r) => r.visitId !== visitId), { visitId, clientName, error, at: new Date().toISOString() }];
  await cacheSet("rejected", next);
  await db.runAsync("delete from outbox where visit_id = ?", visitId);
}

export async function rejectedVisits(): Promise<RejectedVisit[]> {
  return (await cacheGet<RejectedVisit[]>("rejected"))?.value ?? [];
}

export async function dismissRejected() {
  await cacheSet("rejected", []);
}

export async function clearLocalData() {
  await db.execAsync("delete from cache; delete from drafts; delete from outbox;");
}
