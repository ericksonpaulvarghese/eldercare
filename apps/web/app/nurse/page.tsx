import Link from "next/link";
import { PageHeader } from "@/components/app-shell";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";

export default async function NurseHome() {
  const profile = await requireRole("nurse");
  const supabase = await createClient();
  const { data } = await supabase.rpc("nurse_message_threads");
  const unread = ((data ?? []) as { unread: number }[]).reduce((n, t) => n + t.unread, 0);
  return (
    <>
      <PageHeader title={`Welcome${profile.full_name ? ", " + profile.full_name : ""}`} />
      <div className="space-y-4">
        <div className="card text-sm text-slate-700">
          Record visits, vitals, medicines, photos and lab reports in the nurse Android app. It works without network.
        </div>
        <Link href="/nurse/messages" className="card block hover:bg-slate-50">
          <div className="font-medium">Questions from families</div>
          <div className="text-sm text-slate-600">
            {unread > 0 ? `${unread} new question${unread > 1 ? "s" : ""} waiting for a reply` : "No new questions."}
          </div>
        </Link>
      </div>
    </>
  );
}
