"use client";

import { useState } from "react";

type Check = {
  id: string;
  number: string;
  customer: string;
  expectedUnits: number;
  allocatedUnits: number;
  expectedItems: string;
  allocatedItems: string;
  status: "WAITING" | "REVIEW" | "MATCHED";
  review?: { status: string; note: string | null; acknowledgedAt: Date | string | null } | null;
};

export default function ReceiptStockReviewPanel({ branchId, checks }: { branchId: string; checks: Check[] }) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

  async function review(check: Check, action: "ACCEPT" | "REJECT") {
    const note = notes[check.id]?.trim() || "";
    if (action === "REJECT" && note.length < 5) {
      setMessage("Enter a clear rejection reason so the staff member knows why stock was returned.");
      return;
    }
    if (action === "REJECT" && !window.confirm(`Return ${check.allocatedUnits} deducted stock units for ${check.number}?`)) return;
    setBusyId(check.id);
    setMessage(null);
    try {
      const response = await fetch(`/api/branches/${encodeURIComponent(branchId)}/receipt-stock-reviews/${encodeURIComponent(check.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, note }),
      });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not complete stock review");
      window.location.reload();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not complete stock review");
    } finally {
      setBusyId(null);
    }
  }

  const outstanding = checks.filter((check) => check.status !== "MATCHED");
  if (!outstanding.length) return <p className="mt-4 rounded-xl bg-emerald-400/10 p-3 text-sm text-emerald-200">All recorded branch receipts are matched to the stock deducted.</p>;
  return <div className="mt-4 space-y-3">
    {message ? <p role="alert" className="rounded-xl border border-rose-400/30 bg-rose-400/10 p-3 text-sm text-rose-200">{message}</p> : null}
    {outstanding.slice(0, 20).map((check) => {
      const isOpen = openId === check.id;
      const completed = Boolean(check.review);
      return <article key={check.id} className="rounded-xl border border-white/10 bg-slate-950/70 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="font-semibold text-white">{check.number}</p>
            <p className="text-sm text-slate-400">{check.customer}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setOpenId(isOpen ? null : check.id)} className="rounded-lg border border-cyan-400/40 px-3 py-1.5 text-sm font-semibold text-cyan-200">{isOpen ? "Close preview" : "Preview"}</button>
            {!completed && check.status === "REVIEW" ? <>
              <button type="button" disabled={busyId === check.id} onClick={() => void review(check, "ACCEPT")} className="rounded-lg bg-emerald-400 px-3 py-1.5 text-sm font-semibold text-slate-950 disabled:opacity-50">Accept deduction</button>
              <button type="button" disabled={busyId === check.id} onClick={() => void review(check, "REJECT")} className="rounded-lg border border-rose-400/50 px-3 py-1.5 text-sm font-semibold text-rose-200 disabled:opacity-50">Reject & return stock</button>
            </> : null}
          </div>
        </div>
        {completed ? <p className={`mt-3 text-sm ${check.review?.status === "ACCEPTED" ? "text-emerald-200" : "text-amber-200"}`}>{check.review?.status === "ACCEPTED" ? "Deduction accepted; stock was not changed." : check.review?.status === "ACKNOWLEDGED" ? "Stock was returned and staff acknowledged the correction." : "Stock was returned; staff acknowledgement is pending."}{check.review?.note ? ` Reason: ${check.review.note}` : ""}</p> : null}
        {isOpen ? <div className="mt-3 grid gap-3 rounded-lg border border-white/10 bg-slate-900 p-3 md:grid-cols-2">
          <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Printed receipt · {check.expectedUnits} units</p><p className="mt-1 text-sm text-white">{check.expectedItems}</p></div>
          <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Stock deducted · {check.allocatedUnits} units</p><p className="mt-1 text-sm text-white">{check.allocatedItems}</p></div>
          {!completed && check.status === "REVIEW" ? <label className="md:col-span-2"><span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Reason if rejecting</span><textarea value={notes[check.id] ?? ""} onChange={(event) => setNotes((current) => ({ ...current, [check.id]: event.target.value }))} placeholder="Explain the wrong item or quantity. Staff will see this message." className="mt-1 min-h-20 w-full rounded-lg border border-white/15 bg-slate-950 p-2 text-sm" /></label> : null}
        </div> : null}
      </article>;
    })}
  </div>;
}
