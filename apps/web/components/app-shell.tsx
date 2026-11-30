import SubmitButton from "@/components/submit-button";
import Link from "next/link";
import Image from "next/image";
import type { Profile } from "@eldercare/shared";
import { APP_NAME } from "@/lib/brand";

export interface NavItem {
  href: string;
  label: string;
}

export default function AppShell({ profile, nav, children }: { profile: Profile; nav: NavItem[]; children: React.ReactNode }) {
  return (
    <div className="min-h-screen">
      <header className="border-b-4 border-accent bg-ink text-white">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center gap-x-6 gap-y-2 px-4 py-3">
          <Link href="/" aria-label={APP_NAME} className="shrink-0">
            <Image src="/brand/logo-horizontal-reversed.png" alt={APP_NAME} width={162} height={40} priority className="h-10 w-auto" style={{ height: 40, width: "auto" }} />
          </Link>
          <nav className="flex flex-wrap gap-4 text-sm">
            {nav.map((n) => (
              <Link key={n.href} href={n.href} className="font-medium text-slate-200 hover:text-brand-400">{n.label}</Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-3 text-sm">
            <span className="text-slate-300">{profile.full_name || profile.phone || profile.email}</span>
            <form action="/auth/signout" method="post">
              <SubmitButton className="rounded-full border border-white/30 px-3 py-1 text-white hover:border-brand-400 hover:text-brand-400">Sign out</SubmitButton>
            </form>
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-6xl px-4 py-6">{children}</main>
    </div>
  );
}

export function PageHeader({ title, subtitle, actions }: { title: string; subtitle?: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
      </div>
      {actions}
    </div>
  );
}

const STATUS_STYLES: Record<string, string> = {
  draft: "bg-slate-100 text-slate-700",
  active: "bg-green-100 text-green-800",
  paused: "bg-amber-100 text-amber-800",
  ended: "bg-slate-200 text-slate-600",
  pending: "bg-amber-100 text-amber-800",
  accepted: "bg-green-100 text-green-800",
  expired: "bg-slate-200 text-slate-600",
  revoked: "bg-red-100 text-red-700",
  scheduled: "bg-slate-100 text-slate-700",
  in_progress: "bg-sky-100 text-sky-800",
  completed: "bg-green-100 text-green-800",
  missed: "bg-red-100 text-red-700",
  cancelled: "bg-slate-200 text-slate-600",
};

export function StatusBadge({ status }: { status: string }) {
  return <span className={`badge ${STATUS_STYLES[status] ?? "bg-slate-100 text-slate-700"}`}>{status}</span>;
}

export function Notice({ kind = "info", children }: { kind?: "info" | "warn" | "error" | "ok"; children: React.ReactNode }) {
  const style = {
    info: "bg-sky-50 text-sky-800",
    warn: "bg-amber-50 text-amber-800",
    error: "bg-red-50 text-red-700",
    ok: "bg-brand-50 text-brand-700",
  }[kind];
  return <div className={`mb-4 rounded-lg p-3 text-sm ${style}`}>{children}</div>;
}
