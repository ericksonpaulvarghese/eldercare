"use client";

import Link from "next/link";
import { useEffect } from "react";

/** Shown instead of a blank "Application error" page when a screen fails to load. */
export default function ScreenError({ error, retry }: { error: unknown; retry: () => void }) {
  const digest = (error as { digest?: string } | null)?.digest;
  useEffect(() => console.error(error), [error]);
  return (
    <div className="mx-auto max-w-lg py-12">
      <div className="card space-y-3">
        <h1 className="text-lg font-semibold">This page didn&apos;t load</h1>
        <p className="text-sm text-slate-600">
          Nothing you saved is lost. Try again; if it keeps happening, send a screenshot of this box to the person who set up the
          system{digest ? <> and mention the code <code className="rounded bg-slate-100 px-1">{digest}</code></> : null}.
        </p>
        <div className="flex flex-wrap gap-2">
          <button className="btn" onClick={() => retry()}>Try again</button>
          <Link className="btn-secondary" href="/">Go to the home page</Link>
        </div>
      </div>
    </div>
  );
}
