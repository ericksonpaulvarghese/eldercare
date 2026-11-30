import { APP_NAME } from "@/lib/brand";

export interface InvoiceData {
  number: string;
  period_month: string;
  status: string;
  subtotal_inr: number;
  gst_inr: number;
  total_inr: number;
  due_on: string | null;
  paid_at: string | null;
  razorpay_payment_link_url: string | null;
  client: { full_name: string } | null;
  payer: { full_name: string } | null;
  invoice_lines: { description: string; quantity: number; unit_price_inr: number; amount_inr: number }[];
}

export const INVOICE_SELECT =
  "*, client:clients(full_name), payer:profiles!invoices_billed_to_fkey(full_name), invoice_lines(description, quantity, unit_price_inr, amount_inr)";

export const inr = (n: number) => `₹${Number(n).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/** Printable invoice in INR with GST (US-30). */
export default function InvoiceView({ inv }: { inv: InvoiceData }) {
  const month = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric" }).format(new Date(inv.period_month));
  return (
    <article className="card space-y-4">
      <header className="flex flex-wrap justify-between gap-2">
        <div>
          <div className="text-sm text-brand-700">{APP_NAME}</div>
          <h1 className="text-xl font-semibold">Invoice {inv.number}</h1>
          <p className="text-sm text-slate-500">{month} · care for {inv.client?.full_name}</p>
        </div>
        <div className="text-right text-sm">
          <div>Billed to: <b>{inv.payer?.full_name ?? "-"}</b></div>
          {inv.due_on && <div>Due: {inv.due_on}</div>}
          <div className="mt-1 font-medium uppercase">{inv.status}{inv.paid_at ? ` · ${inv.paid_at.slice(0, 10)}` : ""}</div>
        </div>
      </header>
      <table className="w-full text-sm">
        <thead className="border-b border-slate-200 text-left text-slate-500">
          <tr><th className="py-2 font-medium">Item</th><th className="py-2 text-right font-medium">Qty</th><th className="py-2 text-right font-medium">Rate</th><th className="py-2 text-right font-medium">Amount</th></tr>
        </thead>
        <tbody>
          {inv.invoice_lines.map((l, i) => (
            <tr key={i} className="border-b border-slate-100">
              <td className="py-2">{l.description}</td>
              <td className="py-2 text-right">{Number(l.quantity)}</td>
              <td className="py-2 text-right">{inr(l.unit_price_inr)}</td>
              <td className="py-2 text-right">{inr(l.amount_inr)}</td>
            </tr>
          ))}
        </tbody>
        <tfoot>
          <tr><td colSpan={3} className="pt-2 text-right text-slate-500">Subtotal</td><td className="pt-2 text-right">{inr(inv.subtotal_inr)}</td></tr>
          <tr><td colSpan={3} className="text-right text-slate-500">GST</td><td className="text-right">{inr(inv.gst_inr)}</td></tr>
          <tr><td colSpan={3} className="pt-1 text-right font-semibold">Total</td><td className="pt-1 text-right text-lg font-semibold">{inr(inv.total_inr)}</td></tr>
        </tfoot>
      </table>
      <p className="text-xs text-slate-500">GSTIN and business address are added once the business is registered.</p>
    </article>
  );
}
