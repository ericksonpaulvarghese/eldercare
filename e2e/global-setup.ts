import { admin, clearInbox } from "./helpers";
import { PHONES, SERVICE_ROLE_KEY, ANON_KEY } from "./env";

// Staff are invited the way the owner would do it; they become admin/nurse/doctor on first sign-in.
export default async function globalSetup() {
  if (!SERVICE_ROLE_KEY || !ANON_KEY) throw new Error("Set SUPABASE_SERVICE_ROLE_KEY and NEXT_PUBLIC_SUPABASE_ANON_KEY (see e2e/README.md).");
  const db = admin();
  const { data: users } = await db.auth.admin.listUsers({ perPage: 1000 });
  if (users?.users.some((u) => u.phone && `+${u.phone}` === PHONES.family)) {
    throw new Error("The database already has test data. Run `pnpm exec supabase db reset` and try again.");
  }
  const invites = [
    { role: "admin", full_name: "Owner Erickson", phone: PHONES.admin },
    { role: "admin", full_name: "Owner Erickson", email: "owner@e2e.test" },
    { role: "nurse", full_name: "Anu Thomas", phone: PHONES.nurse },
    { role: "doctor", full_name: "Dr. Mathew", phone: PHONES.doctor },
  ];
  const { error } = await db.from("invitations").insert(invites);
  if (error) throw new Error(`Could not invite staff: ${error.message}`);
  await clearInbox();
}
