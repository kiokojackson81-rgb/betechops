"use client";
import { useCallback, useEffect, useState } from "react";

type Line = { receiptLineId: string; source: string; quantity: number; productName: string; sku: string | null; note?: string | null };
type Allocation = { id: string; receiptId: string; reviewStatus: string; createdAt: string; reviewedAt: string | null; reviewNote: string | null; submittedByName: string; reviewedByName: string | null; receipt: { receiptNumber: string | null; order: { orderNumber: string; customerName: string } } | null; lines: Line[] };

export default function NairobiAllocationReview({ branchId }: { branchId: string }) {
  const [rows, setRows] = useState<Allocation[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const base = `/api/branches/${encodeURIComponent(branchId)}/nairobi-allocation-review`;
  const load = useCallback(async () => {
    const response = await fetch(base, { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load stock allocations.");
    const payload = await response.json(); setRows(payload.allocations); setError("");
  }, [base]);
  useEffect(() => { void load().catch((cause) => setError(cause instanceof Error ? cause.message : "Could not load stock allocations.")); }, [load]);
  async function review(id: string) {
    setBusy(id); setError("");
    try {
      const response = await fetch(base, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, note: notes[id] || "" }) });
      const payload = await response.json(); if (!response.ok) throw new Error(payload.error || "Could not save review.");
      await load();
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not save review."); } finally { setBusy(null); }
  }
  return <section className="space-y-4 rounded-2xl border border-cyan-700/40 bg-slate-950 p-5 text-slate-100">
    <h2 className="text-xl font-semibold">Nairobi receipt stock reviews</h2>
    <p className="text-sm text-slate-400">Allocations have already changed the branch balance. Marking a record reviewed does not deduct stock again.</p>
    {error && <p role="alert" className="text-red-300">{error}</p>}
    {!rows.length && !error && <p className="text-slate-400">No allocations to review.</p>}
    {rows.map((row) => <article key={row.id} className="space-y-3 rounded-xl border border-slate-700 p-4">
      <div className="flex flex-wrap justify-between gap-2"><div><a className="font-semibold text-cyan-300 underline" href={`/receipts/${encodeURIComponent(row.receiptId)}`} target="_blank" rel="noreferrer">{row.receipt?.receiptNumber || row.receipt?.order.orderNumber || row.receiptId}</a><p className="text-sm text-slate-400">{row.receipt?.order.customerName || "Customer"} · Submitted by {row.submittedByName}</p></div><span className="text-sm">{row.reviewStatus === "REVIEWED" ? "Reviewed" : "Awaiting review"}</span></div>
      <ul className="space-y-1 text-sm">{row.lines.map((line, index) => <li key={`${line.receiptLineId}-${index}`}>{line.productName}{line.sku ? ` (${line.sku})` : ""} × {line.quantity} · {line.source.toLowerCase()}{line.note ? ` · ${line.note}` : ""}</li>)}</ul>
      {row.reviewStatus === "PENDING" ? <div className="flex flex-wrap gap-2"><input aria-label="Review note" className="min-w-48 flex-1 rounded border border-slate-600 bg-slate-900 px-3 py-2" placeholder="Optional review note" maxLength={1000} value={notes[row.id] || ""} onChange={(event) => setNotes((current) => ({ ...current, [row.id]: event.target.value }))} /><button type="button" disabled={Boolean(busy)} className="rounded bg-emerald-600 px-4 py-2 disabled:opacity-50" onClick={() => void review(row.id)}>{busy === row.id ? "Saving…" : "Mark reviewed"}</button></div> : <p className="text-sm text-emerald-300">Reviewed by {row.reviewedByName || "reviewer"}{row.reviewNote ? ` · ${row.reviewNote}` : ""}</p>}
    </article>)}
  </section>;
}
