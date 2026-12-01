/**
 * A path on this site to send someone to after signing in or saving, or "/" when the value could
 * lead to another site ("//evil.example", "/\\evil.example", "https://...") or isn't a path at all.
 */
export function safePath(value: string | null | undefined, fallback = "/"): string {
  if (!value || typeof value !== "string") return fallback;
  if (!value.startsWith("/") || value.startsWith("//") || value.startsWith("/\\")) return fallback;
  if (/[\u0000-\u001f\\]/.test(value)) return fallback;
  return value;
}
