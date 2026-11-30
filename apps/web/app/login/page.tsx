import { APP_NAME } from "@/lib/brand";
import LoginForm from "./login-form";

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string; error?: string }> }) {
  const { next, error } = await searchParams;
  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="w-full max-w-sm">
        <h1 className="mb-1 text-center text-2xl font-semibold text-brand-700">{APP_NAME}</h1>
        <p className="mb-6 text-center text-sm text-slate-500">Sign in with your mobile number or email</p>
        {error === "inactive" && (
          <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            Your account is not active. Please contact the care team.
          </p>
        )}
        {error === "link" && (
          <p className="mb-4 rounded-lg bg-amber-50 p-3 text-sm text-amber-800">
            That sign-in link didn&apos;t work. It may be old, already used, or opened in a different browser.
            Ask for a new email and type the 6-digit code from it below instead.
          </p>
        )}
        <LoginForm next={next && next.startsWith("/") ? next : "/"} />
      </div>
    </main>
  );
}
