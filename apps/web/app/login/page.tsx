import { redirect } from "next/navigation";
import Image from "next/image";
import { APP_NAME } from "@/lib/brand";
import { getAccount, HOME_FOR_ROLE } from "@/lib/auth";
import { safePath } from "@/lib/safe-path";
import LoginForm from "./login-form";
import { smsSignInEnabled } from "@/lib/signin";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next: rawNext, error } = await searchParams;
  // Only ever continue to a page on this site, never to "//other-site.example".
  const next = safePath(rawNext);
  const account = await getAccount();
  // Already signed in with a working account: go straight in instead of showing the form again.
  if (account.kind === "ok" && account.profile.is_active) {
    redirect(next !== "/" ? next : HOME_FOR_ROLE[account.profile.role]);
  }
  return (
    <main className="flex min-h-screen p-4">
      <div className="m-auto w-full max-w-sm">
        <h1 className="mb-4 flex justify-center">
          <Image src="/brand/logo-stacked.png" alt={APP_NAME} width={160} height={204} priority data-testid="login-logo" className="h-auto w-40 max-w-full" style={{ width: 160, height: "auto" }} />
        </h1>
        <p className="mb-6 text-center text-sm text-slate-500">{smsSignInEnabled() ? "Sign in with your mobile number or email" : "Sign in with the email address you were invited with"}</p>
        {account.kind === "no_profile" && (
          <div className="mb-4 rounded-lg bg-red-50 p-3 text-sm text-red-800">
            <p className="font-medium">You are signed in as {account.email ?? account.phone}, but this account can&apos;t be opened.</p>
            <p className="mt-1">{account.reason}</p>
            <form action="/auth/signout" method="post" className="mt-2">
              <button className="underline">Sign out and try another account</button>
            </form>
          </div>
        )}
        {error === "inactive" && (
          <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            Your account is not active. Please contact the care team.
          </p>
        )}
        {error === "link" && (
          <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            That sign-in link didn&apos;t work. It may be old, already used, or opened in a different browser.
            Ask for a new email and type the code from it below instead.
          </p>
        )}
        <LoginForm next={next} />
      </div>
    </main>
  );
}
