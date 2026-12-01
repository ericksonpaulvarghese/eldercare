import Link from "next/link";

export default function NotFound() {
  return (
    <div className="mx-auto max-w-lg py-12">
      <div className="card space-y-3">
        <h1 className="text-lg font-semibold">Not found</h1>
        <p className="text-sm text-slate-600">
          This page doesn&apos;t exist, or your account can&apos;t see it. If you followed a link to a client, check that you are signed in
          with the right account.
        </p>
        <Link className="btn inline-block" href="/">Go to the home page</Link>
      </div>
    </div>
  );
}
