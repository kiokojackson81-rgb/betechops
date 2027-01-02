"use client";

import AdminReceiptAllocation from "./AdminReceiptAllocation";
import { useState } from "react";

type Check = {
  id: string;
  number: string;
  customer: string;
  expectedUnits: number;
  allocatedUnits: number;
  expectedItems: string;
  allocatedItems: string;
  allocatedProductItems: Array<{ productId: string; name: string; quantity: number }>;
  status: "WAITING" | "REVIEW" | "MATCHED";
  allocatedFromNairobi?: boolean;
  review?: { status: string; note: string | null; acknowledgedAt: Date | string | null; items: Array<{ productId: string; action: string }> } | null;
};

type Product = { id: string; name: string; sku: string };

// These two receipts were created solely while testing the branch review flow.
// A permanent-delete control is deliberately limited to these exact records.
const testReceiptIds = new Set(["cmx62ew150005jm08zt5epead", "cmx5t1l010007jn086jrzt32y"]);

export default function ReceiptStockReviewPanel({ branchId, checks, products, adminAllocation = false, allowNairobiAllocation = true }: { branchId: string; checks: Check[]; products: Product[]; adminAllocation?: boolean; allowNairobiAllocation?: boolean }) {
  const [liveChecks, setLiveChecks] = useState(checks);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [selectedProducts, setSelectedProducts] = useState<Record<string, string[]>>({});
  const [correctingId, setCorrectingId] = useState<string | null>(null);
  const [correctionItems, setCorrectionItems] = useState<Record<string, Array<{ productId: string; quantity: string; originalProductId?: string }>>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [view, setView] = useState<"ACTION" | "HISTORY">("ACTION");

  async function review(check: Check, action: "ACCEPT" | "REJECT", productIds: string[]) {
    if (!productIds.length) {
      setMessage("Select at least one deducted product to review.");
      return;
    }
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
        credentials: "same-origin",
        body: JSON.stringify({ action, note, productIds }),
      });
      const responseBody = await response.text();
      const payload = responseBody ? (() => { try { return JSON.parse(responseBody) as { error?: string }; } catch { return null; } })() : null;
      if (!response.ok) throw new Error(payload?.error || `Could not complete stock review (HTTP ${response.status}).`);
      window.location.reload();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not complete stock review");
    } finally {
      setBusyId(null);
    }
  }

  async function reopenAcceptedDeduction(check: Check) {
    if (!window.confirm(`Restore all stock deducted for ${check.number} and send this receipt back for correction?`)) return;
    setBusyId(check.id);
    setMessage(null);
    try {
      const response = await fetch(`/api/branches/${encodeURIComponent(branchId)}/receipt-stock-reviews/${encodeURIComponent(check.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ action: "REOPEN" }),
      });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(payload?.error || "Could not reopen this deduction.");
      window.location.reload();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not reopen this deduction.");
    } finally {
      setBusyId(null);
    }
  }

  async function allocateFromNairobi(check: Check) {
    if (!window.confirm(`Confirm ${check.number} was allocated from Nairobi. No Mombasa stock will be deducted, the receipt will leave this action list, and the attendant will be notified for 12 hours.`)) return;
    setBusyId(check.id);
    setMessage(null);
    try {
      const response = await fetch(`/api/branches/${encodeURIComponent(branchId)}/receipt-stock-reviews/${encodeURIComponent(check.id)}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ action: "ALLOCATED_FROM_NAIROBI" }),
      });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(payload?.error || "Could not record Nairobi allocation.");
      window.location.reload();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not record Nairobi allocation.");
    } finally {
      setBusyId(null);
    }
  }

  async function deleteTestReceipt(check: Check) {
    if (!window.confirm(`Permanently delete test receipt ${check.number} and its linked test sale? This cannot be undone.`)) return;
    setBusyId(check.id);
    setMessage(null);
    try {
      const response = await fetch(`/api/receipts/${encodeURIComponent(check.id)}`, { method: "DELETE", credentials: "same-origin" });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(payload?.error || "Could not permanently delete test receipt.");
      setLiveChecks((current) => current.filter((currentCheck) => currentCheck.id !== check.id));
      setMessage(`${check.number} was permanently deleted.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not permanently delete test receipt.");
    } finally {
      setBusyId(null);
    }
  }

  function openCorrection(check: Check) {
    setCorrectingId(check.id);
    setCorrectionItems((current) => current[check.id] ? current : ({ ...current, [check.id]: check.allocatedProductItems.map((item) => ({ productId: item.productId, quantity: String(item.quantity), originalProductId: item.productId })) }));
  }
  async function saveCorrection(check: Check) {
    const enteredItems = correctionItems[check.id] ?? [];
    if (!enteredItems.length || enteredItems.some((item) => !item.productId || !Number.isInteger(Number(item.quantity)) || Number(item.quantity) < 0)) { setMessage("Enter a whole corrected quantity of zero or more for every stock item."); return; }
    // When a selector is changed, include zero for the replaced line so its
    // original stock deduction is restored as part of this correction.
    const quantitiesByProduct = new Map<string, number>();
    for (const item of enteredItems) quantitiesByProduct.set(item.productId, (quantitiesByProduct.get(item.productId) ?? 0) + Number(item.quantity));
    for (const item of enteredItems) {
      if (item.originalProductId && item.originalProductId !== item.productId && !quantitiesByProduct.has(item.originalProductId)) quantitiesByProduct.set(item.originalProductId, 0);
    }
    const items = [...quantitiesByProduct].map(([productId, quantity]) => ({ productId, quantity }));
    const note = notes[check.id]?.trim() || "";
    if (note.length < 5) { setMessage("Explain why the stock deduction was corrected."); return; }
    setBusyId(check.id); setMessage(null);
    try {
      const response = await fetch(`/api/branches/${encodeURIComponent(branchId)}/receipt-stock-reviews/${encodeURIComponent(check.id)}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ action: "ADJUST", items, note }) });
      const responseBody = await response.text();
      const payload = responseBody ? (() => { try { return JSON.parse(responseBody) as { error?: string }; } catch { return null; } })() : null;
      if (!response.ok) throw new Error(payload?.error || `Could not correct stock deduction (HTTP ${response.status}).`);
      const correctedProductItems = items
        .filter((item) => item.quantity > 0)
        .map((item) => ({
          productId: item.productId,
          name: products.find((product) => product.id === item.productId)?.name ?? "Stock item",
          quantity: item.quantity,
        }));
      setLiveChecks((current) => current.map((currentCheck) => currentCheck.id === check.id ? {
        ...currentCheck,
        allocatedUnits: correctedProductItems.reduce((total, item) => total + item.quantity, 0),
        allocatedItems: correctedProductItems.map((item) => `${item.name} × ${item.quantity}`).join(", ") || "No stock deducted",
        allocatedProductItems: correctedProductItems,
        status: "REVIEW",
        review: { status: "ACKNOWLEDGED", note: `Admin corrected receipt deduction: ${note}`, acknowledgedAt: null, items: [] },
      } : currentCheck));
      setCorrectingId(null);
      setOpenId(check.id);
      setMessage("Corrected deduction saved. Review the updated items and accept the deduction when ready.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not correct stock deduction"); }
    finally { setBusyId(null); }
  }

  const outstanding = liveChecks.filter((check) => check.status !== "MATCHED");
  const acceptedHistory = liveChecks.filter((check) => check.status === "MATCHED" && check.review?.status === "ACCEPTED");
  const visibleChecks = view === "ACTION" ? outstanding : acceptedHistory;
  return <div className="receipt-stock-review-panel mt-4 min-w-0 space-y-3 overflow-x-hidden">
    <style>{`
      .receipt-stock-review-panel .grid { min-width: 0; }
      .receipt-stock-review-panel select,
      .receipt-stock-review-panel input,
      .receipt-stock-review-panel textarea { min-width: 0; max-width: 100%; }
      .receipt-stock-review-panel .grid:has(select) {
        grid-template-columns: minmax(0, 1fr) 7.5rem !important;
      }
      @media (max-width: 640px) {
        .receipt-stock-review-panel .grid:has(select) {
          grid-template-columns: minmax(0, 1fr) 6rem !important;
        }
      }
    `}</style>
    <div className="flex flex-wrap gap-2 rounded-xl border border-white/10 bg-slate-950/60 p-2">
      <button type="button" onClick={() => setView("ACTION")} className={`rounded-lg px-3 py-2 text-sm font-semibold ${view === "ACTION" ? "bg-amber-300 text-slate-950" : "text-slate-300 hover:bg-white/5"}`}>Needs action ({outstanding.length})</button>
      <button type="button" onClick={() => setView("HISTORY")} className={`rounded-lg px-3 py-2 text-sm font-semibold ${view === "HISTORY" ? "bg-cyan-300 text-slate-950" : "text-slate-300 hover:bg-white/5"}`}>Accepted history ({acceptedHistory.length})</button>
    </div>
    {message ? <p role="alert" className="rounded-xl border border-amber-400/30 bg-amber-400/10 p-3 text-sm text-amber-100">{message}</p> : null}
    {!visibleChecks.length ? <p className="rounded-xl bg-emerald-400/10 p-3 text-sm text-emerald-200">{view === "ACTION" ? "All recorded branch receipts are matched to the stock deducted." : "No corrected deductions have been accepted yet."}</p> : null}
    {visibleChecks.slice(0, 50).map((check) => {
      const isOpen = openId === check.id;
      const reviewedProductIds = new Set(check.review?.status === "ACKNOWLEDGED" ? [] : check.review?.items.map((item) => item.productId) ?? []);
      const remainingProducts = check.allocatedProductItems.filter((item) => !reviewedProductIds.has(item.productId));
      const selectedForCheck = selectedProducts[check.id] ?? remainingProducts.map((item) => item.productId);
      const completed = remainingProducts.length === 0;
      return <article key={check.id} className="rounded-xl border border-white/10 bg-slate-950/70 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <a href={`/receipts/${encodeURIComponent(check.id)}`} target="_blank" rel="noopener noreferrer" className="font-semibold text-cyan-100 underline decoration-cyan-400/50 underline-offset-4 hover:text-cyan-300" title="Open receipt in a new tab">{check.number}</a>
            <p className="text-sm text-slate-400">{check.customer}</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={() => setOpenId(isOpen ? null : check.id)} className="rounded-lg border border-cyan-400/40 px-3 py-1.5 text-sm font-semibold text-cyan-200">{isOpen ? "Close preview" : "Preview"}</button>
            {check.status === "WAITING" ? adminAllocation ? <AdminReceiptAllocation branchId={branchId} receiptId={check.id} /> : !allowNairobiAllocation ? <span className="text-amber-200">Allocate from receipts</span> : <a href={`/attendant/online/stock?shopId=${encodeURIComponent(branchId)}&section=deduct`} className="rounded-lg bg-emerald-400 px-3 py-1.5 text-sm font-semibold text-slate-950">Allocate / deduct stock</a> : null}
            {allowNairobiAllocation && check.status === "WAITING" ? <button type="button" disabled={busyId === check.id} onClick={() => void allocateFromNairobi(check)} className="rounded-lg border border-sky-300/50 px-3 py-1.5 text-sm font-semibold text-sky-200 hover:bg-sky-300/10 disabled:opacity-50">Allocated from Nairobi</button> : null}
            {view === "HISTORY" && check.review?.status === "ACCEPTED" && !check.allocatedFromNairobi ? <button type="button" disabled={busyId === check.id} onClick={() => void reopenAcceptedDeduction(check)} className="rounded-lg border border-amber-300/50 px-3 py-1.5 text-sm font-semibold text-amber-100 disabled:opacity-50">Reopen & restore stock</button> : null}
            {testReceiptIds.has(check.id) ? <button type="button" disabled={busyId === check.id} onClick={() => void deleteTestReceipt(check)} className="rounded-lg border border-rose-400/50 px-3 py-1.5 text-sm font-semibold text-rose-200 disabled:opacity-50">Delete test receipt</button> : null}
          </div>
        </div>
        {check.review ? <p className={`mt-3 text-sm ${check.review.status === "ACCEPTED" ? "text-emerald-200" : "text-amber-200"}`}>{check.allocatedFromNairobi ? "Allocated from Nairobi; no branch stock was deducted." : check.review.status === "ACKNOWLEDGED" ? "Corrected deduction is ready for your final review and acceptance below." : check.review.status === "RETURNED" ? "Waiting for staff correction: returned stock is available for the attendant to re-enter correctly." : "Selected deduction items were accepted; stock was not changed."}{check.review.note && !check.allocatedFromNairobi ? ` Reason: ${check.review.note}` : ""}</p> : null}
        {isOpen ? <div className="mt-3 grid gap-3 rounded-lg border border-white/10 bg-slate-900 p-3 md:grid-cols-2">
          <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Printed receipt · {check.expectedUnits} units</p><p className="mt-1 text-sm text-white">{check.expectedItems}</p></div>
          <div><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Stock deducted · {check.allocatedUnits} units</p><p className="mt-1 text-sm text-white">{check.allocatedItems}</p></div>
          {check.status === "WAITING" ? <p className="md:col-span-2 rounded-lg border border-amber-400/25 bg-amber-400/5 p-3 text-sm text-amber-100">No branch stock has been allocated yet. Use <strong>Allocate / deduct stock</strong> to select the actual available items first; once deducted, this receipt will return here for review and acceptance.</p> : null}
          {!completed && check.status === "REVIEW" ? <div className="md:col-span-2"><p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Select deducted products to review</p><div className="mt-2 space-y-2">{check.allocatedProductItems.map((item) => { const reviewed = reviewedProductIds.has(item.productId); const checked = selectedForCheck.includes(item.productId); return <label key={item.productId} className={`flex items-center justify-between gap-3 rounded-lg border p-2 text-sm ${reviewed ? "border-white/5 bg-slate-950/40 text-slate-500" : "border-white/15 bg-slate-950"}`}><span><input type="checkbox" disabled={reviewed} checked={reviewed || checked} onChange={() => setSelectedProducts((current) => ({ ...current, [check.id]: checked ? selectedForCheck.filter((id) => id !== item.productId) : [...selectedForCheck, item.productId] }))} className="mr-2" />{item.name}</span><span>{item.quantity} deducted {reviewed ? "· already reviewed" : ""}</span></label>; })}</div><label className="mt-3 block"><span className="text-xs font-semibold uppercase tracking-wide text-slate-400">Reason for return or correction</span><textarea value={notes[check.id] ?? ""} onChange={(event) => setNotes((current) => ({ ...current, [check.id]: event.target.value }))} placeholder="Explain the wrong item or quantity. Staff will see this message." className="mt-1 min-h-20 w-full rounded-lg border border-white/15 bg-slate-950 p-2 text-sm" /></label><div className="mt-3 flex flex-wrap gap-2"><button type="button" disabled={busyId === check.id || !selectedForCheck.length} onClick={() => void review(check, "ACCEPT", selectedForCheck)} className="rounded-lg bg-emerald-400 px-3 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50">Accept selected deduction</button><button type="button" disabled={busyId === check.id || !selectedForCheck.length} onClick={() => void review(check, "REJECT", selectedForCheck)} className="rounded-lg border border-rose-400/50 px-3 py-2 text-sm font-semibold text-rose-200 disabled:opacity-50">Reject selected & return stock</button><button type="button" disabled={busyId === check.id} onClick={() => openCorrection(check)} className="rounded-lg border border-amber-300/50 px-3 py-2 text-sm font-semibold text-amber-200 disabled:opacity-50">Adjust quantities / add missing stock</button></div>{correctingId === check.id ? <div className="mt-4 space-y-2 rounded-xl border border-amber-300/30 bg-amber-300/5 p-3"><p className="text-sm font-semibold text-amber-100">Correct this receipt deduction</p>{(correctionItems[check.id] ?? []).map((item, index) => <div key={`${item.productId}-${index}`} className="grid gap-2 sm:grid-cols-[1fr_120px]"><select value={item.productId} onChange={(event) => setCorrectionItems((current) => ({ ...current, [check.id]: (current[check.id] ?? []).map((row, rowIndex) => rowIndex === index ? { ...row, productId: event.target.value } : row) }))} className="rounded-lg border border-white/15 bg-slate-950 p-2"><option value="">Select stock product</option>{products.map((product) => <option key={product.id} value={product.id}>{product.name} ({product.sku})</option>)}</select><input type="number" min="0" value={item.quantity} onChange={(event) => setCorrectionItems((current) => ({ ...current, [check.id]: (current[check.id] ?? []).map((row, rowIndex) => rowIndex === index ? { ...row, quantity: event.target.value } : row) }))} className="rounded-lg border border-white/15 bg-slate-950 p-2" /></div>)}<p className="text-xs text-slate-400">Set a wrong product to 0. To add a missing stock product, select it below and enter its quantity.</p><button type="button" onClick={() => setCorrectionItems((current) => ({ ...current, [check.id]: [...(current[check.id] ?? []), { productId: "", quantity: "1" }] }))} className="rounded-lg border border-cyan-400/40 px-3 py-2 text-sm text-cyan-200">+ Add missing stock item</button><button type="button" disabled={busyId === check.id} onClick={() => void saveCorrection(check)} className="ml-2 rounded-lg bg-amber-300 px-3 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50">Save corrected deduction</button></div> : null}</div> : null}
        </div> : null}
      </article>;
    })}
  </div>;
}
