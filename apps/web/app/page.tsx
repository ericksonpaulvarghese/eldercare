import { redirect } from "next/navigation";
import { getAccount, HOME_FOR_ROLE } from "@/lib/auth";

export default async function Home() {
  const a = await getAccount();
  if (a.kind !== "ok") redirect(a.kind === "signed_out" ? "/login" : "/login?error=account");
  if (!a.profile.is_active) redirect("/login?error=inactive");
  redirect(HOME_FOR_ROLE[a.profile.role]);
}
