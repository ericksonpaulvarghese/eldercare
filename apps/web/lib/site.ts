/**
 * The public address of the website, used in invite and invoice links.
 * Set NEXT_PUBLIC_SITE_URL to the custom domain. Until then, fall back to the
 * Vercel production address instead of a localhost link that only works on a laptop.
 */
export function siteUrl(): string {
  const explicit = process.env.NEXT_PUBLIC_SITE_URL;
  const vercel = process.env.NEXT_PUBLIC_VERCEL_PROJECT_PRODUCTION_URL || process.env.VERCEL_PROJECT_PRODUCTION_URL;
  const base = explicit || (vercel ? `https://${vercel}` : "http://localhost:3000");
  return base.replace(/\/$/, "");
}
