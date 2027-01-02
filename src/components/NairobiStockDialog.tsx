"use client";
import { useEffect, useState } from "react";

type Item = { id: string; quantity: number; productId: string; product: { name: string } };
type Stock = { quantity: number; product: { id: string; name: string; sku: string } };
type Entry = { receiptLineId: string; source: "INTERNAL" | "EXTERNAL" | "EXCHANGE" | "DAMAGED"; quantity: string; productId: string; externalName: string; note: string };

export default function NairobiStockDialog({ assignedBranchId, retryBranchId, receiptId, impersonateId, onClose, onSaved }: { assignedBranchId?: string; retryBranchId?: string; receiptId: string; impersonateId?: string | null; onClose: () => void; onSaved: () => void }) {
  const [receiptLabel, setReceiptLabel] = useState("");
  const [branchId, setBranchId] = useState("");
  const [items, setItems] = useState<Item[]>([]);
  const [stock, setStock] = useState<Stock[]>([]);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [retryVersion, setRetryVersion] = useState<string>();
  const [kitIds, setKitIds] = useState<string[]>([]);
  const suffix = (assignedBranchId ? "&branch=1" : "") + (impersonateId ? `&impersonateId=${encodeURIComponent(impersonateId)}` : "");
  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        let id = retryBranchId || assignedBranchId;
        if (!id) {
        const branchResponse = await fetch("/api/attendant/nairobi-stock-branch" + suffix.replace("&", "?"), { signal: controller.signal });
        const branchData = await branchResponse.json();
        if (!branchResponse.ok) throw new Error(branchData.error || "Could not find Nairobi stock.");
        id = branchData.branch.id as string;
        }
        const response = await fetch(`/api/branches/${encodeURIComponent(id)}/nairobi-allocations?receiptId=${encodeURIComponent(receiptId)}${suffix}${retryBranchId ? "&retry=1" : ""}`, { signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load receipt items.");
        if (data.allocated) throw new Error("Stock has already been allocated for this receipt.");
        const receiptItems = (data.receipt.order.items as Item[]).filter((item) => !/delivery\s*fee/i.test(item.product.name));
        setRetryVersion(data.retryVersion); if(data.partial) setMessage("Approved SKUs have already been deducted. Only the remaining items are shown."); if (data.reason) setMessage("Rejected — " + data.reason);
        setReceiptLabel([data.receipt.receiptNumber || data.receipt.order.orderNumber, data.receipt.order.customerName].filter(Boolean).join(" · "));
        setBranchId(id); setItems(receiptItems); setStock(data.stock);
        setEntries(receiptItems.map((item) => ({ receiptLineId: item.id, source: "INTERNAL", quantity: String(item.quantity), productId: data.stock.some((row:Stock)=>row.product.id===item.productId) ? item.productId : "", externalName: "", note: "" })));
      } catch (error) { if (!controller.signal.aborted) setMessage(error instanceof Error ? error.message : "Could not load receipt items."); }
      finally { if (!controller.signal.aborted) setLoading(false); }
    })();
    return () => controller.abort();
  }, [receiptId, suffix, retryBranchId, assignedBranchId]);
  function update(index: number, change: Partial<Entry>) { setEntries((rows) => rows.map((row, i) => i === index ? { ...row, ...change } : row)); }
  async function save() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/branches/${encodeURIComponent(branchId)}/nairobi-allocations?${assignedBranchId ? "branch=1&" : ""}${retryBranchId ? "retry=1&" : ""}${impersonateId ? `impersonateId=${encodeURIComponent(impersonateId)}` : ""}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ receiptId, kitIds, retryVersion, lines: entries.map((entry) => ({ ...entry, quantity: Number(entry.quantity), productId: entry.source === "EXTERNAL" ? null : entry.productId || null })) }) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Could not save stock allocation.");
      onSaved(); onClose();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not save stock allocation."); } finally { setBusy(false); }
  }
  return <div className="fixed inset-0 z-[1000] flex items-center justify-center bg-black/75 p-4" role="dialog" aria-modal="true" aria-labelledby="nairobi-stock-title">
    <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl border border-cyan-700 bg-slate-950 p-5 text-slate-100">
      <div className="flex items-center justify-between gap-3"><h2 id="nairobi-stock-title" className="text-xl font-semibold">Deduct stock for receipt</h2><button type="button" onClick={onClose} className="rounded border border-slate-600 px-3 py-1">Close</button></div>
      {receiptLabel && <p className="mt-2 font-semibold text-cyan-200">{receiptLabel}</p>}
      <p className="mt-2 text-sm text-slate-400">Account for every receipt item. You can split a quantity between internal and external stock by adding another line.</p>
      {items.map(item => <label key={item.id} className="mt-3 block text-sm text-cyan-200">
        <input type="checkbox" checked={kitIds.includes(item.id)} onChange={e=>setKitIds(e.target.checked ? [...kitIds,item.id] : kitIds.filter(id=>id!==item.id))}/> Allocate kit components for {item.product.name} × {item.quantity}
      </label>)}
      {!!kitIds.length && <p className="text-sm text-slate-300">Add a line for each component. Enter totals for all kits sold, including bulbs and accessories.</p>}
      {loading && <p className="mt-4">Loading stock and receipt items…</p>}{message && <p role="alert" className="mt-4 rounded border border-amber-500 p-3 text-amber-200">{message}</p>}
      <div className="mt-4 space-y-3">{entries.map((entry, index) => <div key={`${entry.receiptLineId}-${index}`} className="grid gap-2 rounded-xl border border-slate-700 p-3 sm:grid-cols-2">
        <label className="text-sm">Receipt item<select className="mt-1 w-full rounded border border-slate-600 bg-slate-900 p-2" value={entry.receiptLineId} onChange={(event) => update(index, { receiptLineId: event.target.value })}>{items.map((item) => <option key={item.id} value={item.id}>{item.product.name} · {item.quantity} on receipt</option>)}</select></label>
        <label className="text-sm">Source<select className="mt-1 w-full rounded border border-slate-600 bg-slate-900 p-2" value={entry.source} onChange={(event) => update(index, { source: event.target.value as Entry["source"], externalName: entry.externalName || items.find((item) => item.id === entry.receiptLineId)?.product.name || "" })}><option value="INTERNAL">Internal stock</option><option value="EXTERNAL">External stock</option><option value="EXCHANGE">Exchange</option><option value="DAMAGED">Damaged</option></select></label>
        {entry.source === "EXTERNAL" ? <label className="text-sm">External item<input className="mt-1 w-full rounded border border-slate-600 bg-slate-900 p-2" value={entry.externalName} onChange={(event) => update(index, { externalName: event.target.value })} placeholder="Enter item name" /></label> : <label className="text-sm">Nairobi stock item<select className="mt-1 w-full rounded border border-slate-600 bg-slate-900 p-2" value={entry.productId} onChange={(event) => update(index, { productId: event.target.value })}><option value="">Choose stock</option>{stock.map((row) => <option key={row.product.id} value={row.product.id}>{row.product.name} · {row.product.sku} · {row.quantity} available</option>)}</select></label>}
        <label className="text-sm">Quantity<input className="mt-1 w-full rounded border border-slate-600 bg-slate-900 p-2" type="number" min="1" step="1" value={entry.quantity} onChange={(event) => update(index, { quantity: event.target.value })} /></label>
        {(entry.source === "EXCHANGE" || entry.source === "DAMAGED") && <label className="text-sm sm:col-span-2">Reason<input className="mt-1 w-full rounded border border-slate-600 bg-slate-900 p-2" value={entry.note} onChange={(event) => update(index, { note: event.target.value })} /></label>}
        <button type="button" className="justify-self-start text-sm text-red-300" onClick={() => setEntries((rows) => rows.filter((_, i) => i !== index))}>Remove line</button>
      </div>)}</div>
      {!loading && items.length > 0 && <div className="mt-4 flex flex-wrap gap-3"><button type="button" className="rounded border border-cyan-600 px-4 py-2" onClick={() => setEntries((rows) => [...rows, { receiptLineId: items[0].id, source: "EXTERNAL", quantity: "1", productId: "", externalName: "", note: "" }])}>Add another line</button><button type="button" disabled={busy || !branchId || !entries.length} onClick={() => void save()} className="rounded bg-emerald-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">{busy ? "Saving…" : "Save stock allocation"}</button></div>}
    </div>
  </div>;
}
