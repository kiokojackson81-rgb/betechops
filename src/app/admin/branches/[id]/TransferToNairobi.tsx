"use client";

import { useRef, useState } from "react";
import { useRouter } from "next/navigation";

type Stock = { product: { id: string; name: string; sku: string }; quantity: number };

export default function TransferToNairobi({ branchId, stock }: { branchId: string; stock: Stock[] }) {
  const router = useRouter();
  const requestId = useRef<string | null>(null);
  const [items, setItems] = useState<Array<{ productId: string; quantity: string }>>([{ productId: "", quantity: "1" }]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function submit() {
    const lines = items.map((item) => ({ productId: item.productId, quantity: Number(item.quantity) }));
    if (lines.some((item) => !item.productId || !Number.isSafeInteger(item.quantity) || item.quantity < 1)) return setMessage("Choose a stock item and enter a positive whole quantity for each line.");
    const description = lines.map((item) => `${stock.find((row) => row.product.id === item.productId)?.product.name || "Item"} × ${item.quantity}`).join(", ");
    if (!window.confirm(`Record transfer to Nairobi and deduct from Mombasa stock?\n\n${description}`)) return;
    requestId.current ??= crypto.randomUUID();
    setBusy(true); setMessage("");
    try {
      const response = await fetch(`/api/branches/${encodeURIComponent(branchId)}/transfer-to-nairobi`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: requestId.current, items: lines, note }) });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Could not record the transfer.");
      requestId.current = null;
      setItems([{ productId: "", quantity: "1" }]); setNote("");
      setMessage("Transfer recorded. Mombasa stock has been deducted and staff will see a notice for 12 hours.");
      router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not record the transfer."); }
    finally { setBusy(false); }
  }
  return <section className="rounded-3xl border border-sky-400/25 bg-slate-900/70 p-5">
    <h2 className="text-xl font-semibold text-white">Transfer stock from Mombasa to Nairobi</h2>
    <p className="mt-2 text-sm text-slate-300">Record items sent to Nairobi. This deducts them from Mombasa stock immediately; Nairobi receipt is not recorded by this action.</p>
    <div className="mt-4 space-y-2">{items.map((item, index) => <div key={index} className="flex flex-wrap gap-2">
      <select aria-label={`Transfer item ${index + 1}`} value={item.productId} disabled={busy} onChange={(event) => setItems(items.map((row, i) => i === index ? { ...row, productId: event.target.value } : row))} className="min-w-52 flex-1 rounded-xl border border-white/15 bg-slate-950 p-2 text-sm text-white"><option value="">Choose Mombasa stock</option>{stock.filter((row) => row.quantity > 0).map((row) => <option key={row.product.id} value={row.product.id}>{row.product.name} ({row.product.sku}) · {row.quantity} available</option>)}</select>
      <input aria-label={`Quantity for transfer item ${index + 1}`} type="number" min="1" step="1" value={item.quantity} disabled={busy} onChange={(event) => setItems(items.map((row, i) => i === index ? { ...row, quantity: event.target.value } : row))} className="w-24 rounded-xl border border-white/15 bg-slate-950 p-2 text-sm text-white" />
      {items.length > 1 ? <button type="button" disabled={busy} onClick={() => setItems(items.filter((_, i) => i !== index))} className="text-sm text-rose-200">Remove</button> : null}
    </div>)}</div>
    <button type="button" disabled={busy} onClick={() => setItems([...items, { productId: "", quantity: "1" }])} className="mt-3 text-sm font-semibold text-sky-200">+ Add item</button>
    <label className="mt-3 block text-sm text-slate-300">Transfer note (optional)<input value={note} maxLength={500} disabled={busy} onChange={(event) => setNote(event.target.value)} className="mt-1 block w-full rounded-xl border border-white/15 bg-slate-950 p-2 text-white" /></label>
    {message ? <p role="status" className="mt-3 text-sm text-amber-100">{message}</p> : null}
    <button type="button" disabled={busy} onClick={() => void submit()} className="mt-4 rounded-xl bg-sky-300 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50">{busy ? "Recording transfer…" : "Transfer stock to Nairobi"}</button>
  </section>;
}
