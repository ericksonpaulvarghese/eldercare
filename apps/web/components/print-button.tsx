"use client";

/** Saves the page as PDF through the browser's print dialog ("Save as PDF"). */
export default function PrintButton({ label = "Download PDF" }: { label?: string }) {
  return (
    <button type="button" className="btn-secondary print:hidden" onClick={() => window.print()}>
      {label}
    </button>
  );
}
