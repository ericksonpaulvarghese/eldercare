import type { Metadata } from "next";
import { redirect } from "next/navigation";
import Landing from "@/components/landing";
import { getAccount, HOME_FOR_ROLE } from "@/lib/auth";
import { APP_NAME } from "@/lib/brand";
import { COPY, pickLang } from "@/lib/landing-copy";

type Props = { searchParams: Promise<{ lang?: string | string[]; utm_source?: string | string[] }> };
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function generateMetadata({ searchParams }: Props): Promise<Metadata> {
  const t = COPY[pickLang(one((await searchParams).lang))];
  return { title: `${APP_NAME}: ${t.title}`, description: t.lead, openGraph: { title: t.title, description: t.lead, siteName: APP_NAME } };
}

/** Signed-in people go to their own home; everyone else sees the public page. */
export default async function Home({ searchParams }: Props) {
  const a = await getAccount();
  if (a.kind === "no_profile") redirect("/login?error=account");
  if (a.kind === "ok") redirect(a.profile.is_active ? HOME_FOR_ROLE[a.profile.role] : "/login?error=inactive");
  const sp = await searchParams;
  return <Landing lang={pickLang(one(sp.lang))} source={(one(sp.utm_source) ?? "").slice(0, 60)} />;
}
