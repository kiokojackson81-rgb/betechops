"use client";
import NairobiStockDialog from "@/components/NairobiStockDialog";
import CatalogueRestock from "./CatalogueRestock";
import { useEffect, useState } from "react";
import { useSearchParams } from "next/navigation";
type Product = {
  id: string;
  name: string;
  sku: string;
  sellingPrice?: number;
  available?: number;
};
type Line = { productId: string; quantity: string };
type StockSection = "deduct" | "weekly" | "available" | "restock" | "deduction";
type Movement = {
  id: string;
  productId: string;
  quantityDelta: number;
  type: string;
  note: string | null;
  reference?: string | null;
  createdAt: Date;
  product: { name: string; sku: string };
};
type Props = {
  branch: { id: string; name: string };
  inventory: Array<{ id: string; quantity: number; product: Product }>;
  products: Product[];
  pendingProducts: Product[];
  receipts: Array<{
    id: string;
    receiptNumber: string | null;
    order: {
      orderNumber: string;
      customerName: string;
      items: Array<{ productId: string; quantity: number; product: Product }>;
    };
  }>;
  requests: Array<{
    id: string;
    productId: string | null;
    quantity: number;
    status: string;
    note: string | null;
  }>;
  deductionRequests: Array<{ id: string; productId: string; quantity: number; reason: string; status: string }>;
  receiptStockReviews: Array<{ id: string; receiptId: string; note: string | null; reviewedAt: Date; items: Array<{ productId: string; quantity: number }> }>;
  cancellationNotices: Array<{ reference: string; customerName: string; cancelledAt: string }>;
  nairobiAllocationNotices: Array<{ reference: string; customerName: string; allocatedAt: string; expiresAt: string }>;
  transferNotices: Array<{ id: string; reference: string; productName: string; quantity: number; transferredAt: string; note: string | null }>;
  nairobiAllocation?: boolean;
  defaultSection: "available" | "deduct";
  catalogueRestock: boolean;
  canReceive: boolean;
  unexplainedLosses: number;
  movements: Movement[];
};
export default function StockManagementClient({
  branch,
  inventory,
  products,
  pendingProducts,
  receipts,
  requests,
  deductionRequests,
  receiptStockReviews,
  cancellationNotices,
  nairobiAllocationNotices,
  transferNotices,
  nairobiAllocation,
  defaultSection,
  catalogueRestock,
  canReceive,
  unexplainedLosses,
  movements,
}: Props) {
  const params = useSearchParams();
  const sectionParam = params.get("section");
  const suffix = params.get("impersonateId")
    ? `?impersonateId=${encodeURIComponent(params.get("impersonateId")!)}`
    : "";
  const outOfStockInventory = inventory.filter((row) => row.quantity <= 0);
  const availableStockProducts = products.filter(
    (product) => Number(product.available ?? 0) > 0,
  );
  const initialRestockProductId =
    outOfStockInventory[0]?.product.id ?? inventory[0]?.product.id ?? "";
  const [receiptId, setReceiptId] = useState("");
  const [receiptError, setReceiptError] = useState("");
  const [lines, setLines] = useState<Line[]>([{ productId: "", quantity: "1" }]);
  const [stockSearches, setStockSearches] = useState<Record<number, string>>({});
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [activeSection, setActiveSection] = useState<StockSection>(
    sectionParam === "deduct" || sectionParam === "weekly" || sectionParam === "available" || sectionParam === "restock" || sectionParam === "deduction"
      ? sectionParam
      : defaultSection,
  );
  const [disputeId, setDisputeId] = useState("");
  const [disputeReason, setDisputeReason] = useState("SHORT_DELIVERY");
  const [disputeQuantity, setDisputeQuantity] = useState("");
  const [receivedQuantity, setReceivedQuantity] = useState("");
  const [disputeDetails, setDisputeDetails] = useState("");
  const [restockLines, setRestockLines] = useState<Line[]>([
    { productId: initialRestockProductId, quantity: "1" },
  ]);
  const [restockNote, setRestockNote] = useState("");
  const [restockSearch, setRestockSearch] = useState("");
  const [deductionProductId, setDeductionProductId] = useState("");
  const [deductionQuantity, setDeductionQuantity] = useState("1");
  const [deductionReason, setDeductionReason] = useState("DAMAGED");
  const [deductionExplanation, setDeductionExplanation] = useState("");
  const [deductionPhoto, setDeductionPhoto] = useState<File | null>(null);
  const [weeklyCounts, setWeeklyCounts] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      inventory.map((row) => [row.product.id, String(row.quantity)]),
    ),
  );
  const [weeklyReasons, setWeeklyReasons] = useState<Record<string, string>>(
    {},
  );
  const [weeklyNote, setWeeklyNote] = useState("");
  const [visibleCancellationNotices, setVisibleCancellationNotices] = useState(cancellationNotices);
  const [visibleNairobiAllocationNotices, setVisibleNairobiAllocationNotices] = useState(nairobiAllocationNotices);
  const [visibleTransferNotices, setVisibleTransferNotices] = useState(transferNotices);

  // A staff member can leave this screen open. Remove the notice at its exact
  // twelve-hour expiry instead of waiting for a manual page refresh.
  useEffect(() => {
    const expiryMs = 12 * 60 * 60 * 1000;
    let timer: number | undefined;
    const refresh = () => {
      setVisibleCancellationNotices(
        cancellationNotices.filter((notice) => Date.parse(notice.cancelledAt) + expiryMs > Date.now()),
      );
      const nextExpiry = cancellationNotices
        .map((notice) => Date.parse(notice.cancelledAt) + expiryMs - Date.now())
        .filter((delay) => Number.isFinite(delay) && delay > 0)
        .sort((left, right) => left - right)[0];
      if (nextExpiry) timer = window.setTimeout(refresh, nextExpiry + 50);
    };
    refresh();
    return () => { if (timer) window.clearTimeout(timer); };
  }, [cancellationNotices]);
  useEffect(() => {
    const refresh = () => setVisibleNairobiAllocationNotices(
      nairobiAllocationNotices.filter((notice) => Date.parse(notice.expiresAt) > Date.now()),
    );
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [nairobiAllocationNotices]);
  useEffect(() => {
    let timer: number | undefined;
    const refresh = () => {
      setVisibleTransferNotices(transferNotices.filter((notice) => Date.parse(notice.transferredAt) + 12 * 60 * 60 * 1000 > Date.now()));
      const next = transferNotices.map((notice) => Date.parse(notice.transferredAt) + 12 * 60 * 60 * 1000 - Date.now()).filter((delay) => Number.isFinite(delay) && delay > 0).sort((a, b) => a - b)[0];
      if (next) timer = window.setTimeout(refresh, next + 50);
    };
    refresh();
    return () => { if (timer) window.clearTimeout(timer); };
  }, [transferNotices]);
  useEffect(() => {
    let cancelled = false;
    const refresh = async () => {
      try {
        const response = await fetch(`/api/branches/${encodeURIComponent(branch.id)}/transfer-to-nairobi`, { cache: "no-store" });
        if (!response.ok) return;
        const data = await response.json();
        if (!cancelled && Array.isArray(data.notices)) setVisibleTransferNotices(data.notices.filter((notice: { transferredAt: string }) => Date.parse(notice.transferredAt) + 12 * 60 * 60 * 1000 > Date.now()));
      } catch { /* Keep the current notices until the next refresh. */ }
    };
    const timer = window.setInterval(() => void refresh(), 60_000);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [branch.id]);
  const selectSection = (section: StockSection) => {
    setActiveSection(section);
    const url = new URL(window.location.href);
    url.searchParams.set("section", section);
    window.history.replaceState({}, "", url);
  };
  async function allocate() {
    if (!receiptId) {
      setReceiptError("Select the printed receipt number before deducting stock.");
      return;
    }
    setReceiptError("");
    setBusy(true);
    const r = await fetch(
      `/api/branches/${branch.id}/receipt-allocations${suffix}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          receiptId,
          items: lines.map((x) => ({
            productId: x.productId,
            quantity: Number(x.quantity),
          })),
        }),
      },
    );
    const d = await r.json();
    setBusy(false);
    setMessage(
      r.ok
        ? selectedCorrectionReview
          ? "Corrected deduction submitted for admin review. Updating stock…"
          : "Receipt allocated. Updating stock…"
        : d.error || "Could not deduct stock",
    );
    if (r.ok) window.setTimeout(() => window.location.reload(), 350);
  }
  const selectReceiptForAllocation = (nextReceiptId: string) => {
    setReceiptId(nextReceiptId);
    setReceiptError("");
    const receipt = receipts.find((item) => item.id === nextReceiptId);
    const correctionReview = receiptStockReviews.find((review) => review.receiptId === nextReceiptId);
    const sourceLines = correctionReview?.items.length
      ? correctionReview.items
      : receipt?.order.items ?? [];
    setLines(
      sourceLines.length
        ? sourceLines.map((item) => ({
            // Use the receipt product when it is stocked; otherwise require the
            // attendant to select the actual available branch product.
            productId: availableStockProducts.some((product) => product.id === item.productId)
              ? item.productId
              : "",
            quantity: String(item.quantity),
          }))
        : [{ productId: "", quantity: "1" }],
    );
    setStockSearches(
      Object.fromEntries(
        sourceLines.map((item, index) => {
          const product = availableStockProducts.find((candidate) => candidate.id === item.productId);
          return [index, product ? `${product.name} — ${product.available} in stock` : ""];
        }),
      ),
    );
  };
  async function action(id: string, action: string, reason?: string) {
    if (
      action === "CONFIRM_RECEIVED" &&
      !window.confirm("Confirm this stock physically arrived.")
    )
      return;
    if (
      action === "DISPUTE" &&
      (!reason?.trim() || !Number.isInteger(Number(disputeQuantity)))
    )
      return setMessage("Choose a reason and valid disputed quantity.");
    setBusy(true);
    const r = await fetch(
      `/api/branches/${branch.id}/stock-requests/${id}${suffix}`,
      {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action,
          reason,
          disputedQuantity: Number(disputeQuantity),
        }),
      },
    );
    const d = await r.json();
    setBusy(false);
    if (r.ok) {
      setMessage(
        action === "DISPUTE"
          ? "Stock entry disputed and sent to admin."
          : "Stock confirmed and added to balance.",
      );
      window.setTimeout(() => window.location.reload(), 350);
      return;
    }
    setMessage(d.error || "Could not update stock entry");
  }
  async function confirmAllPendingStock() {
    const awaitingCount = requests.filter((request) => request.status === "APPROVED").length;
    if (!awaitingCount) return;
    if (!window.confirm(`Confirm that all ${awaitingCount} listed deliveries physically arrived?`)) return;
    setBusy(true);
    const response = await fetch(
      `/api/branches/${branch.id}/stock-requests/confirm-all${suffix}`,
      { method: "POST" },
    );
    const data = await response.json();
    setBusy(false);
    if (!response.ok) {
      setMessage(data.error || "Could not confirm all stock deliveries");
      return;
    }
    setMessage(`${data.confirmedCount} stock deliveries confirmed and added to balance.`);
    window.setTimeout(() => window.location.reload(), 350);
  }
  function startReceiptCorrection(reviewId: string) {
    const review = receiptStockReviews.find((item) => item.id === reviewId);
    if (!review) return;
    selectSection("deduct");
    selectReceiptForAllocation(review.receiptId);
  }
  async function requestRestock() {
    const items = restockLines.map((line) => ({
      productId: line.productId,
      quantity: Number(line.quantity),
    }));
    if (
      items.some(
        (item) =>
          !item.productId ||
          !Number.isInteger(item.quantity) ||
          item.quantity < 1,
      )
    )
      return setMessage("Choose each product and a valid restock quantity.");
    setBusy(true);
    const r = await fetch(
      `/api/branches/${branch.id}/stock-requests${suffix}`,
      {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ items, note: restockNote }),
      },
    );
    const d = await r.json();
    setBusy(false);
    if (!r.ok) return setMessage(d.error || "Could not submit restock request");
    setMessage("Restock request sent to admin for approval.");
    setRestockNote("");
    setRestockLines([
      { productId: initialRestockProductId, quantity: "1" },
    ]);
  }
  const matchingRestockInventory = inventory.filter((row) => {
    const search = restockSearch.trim().toLowerCase();
    if (!search) return outOfStockInventory.length > 0 ? row.quantity <= 0 : true;
    return `${row.product.name} ${row.product.sku}`.toLowerCase().includes(search);
  });
  const addRestockItem = (productId: string) => {
    setRestockLines((lines) =>
      lines.some((line) => line.productId === productId)
        ? lines
        : [...lines, { productId, quantity: "1" }],
    );
  };
  const downloadStockList = () => {
    window.location.assign(`/api/branches/${branch.id}/inventory/pdf${suffix}`);
  };
  const printStockList = () => {
    const query = suffix ? `${suffix}&print=1` : "?print=1";
    window.open(`/api/branches/${branch.id}/inventory/pdf${query}`, "_blank", "noopener,noreferrer");
  };
  async function submitDeductionRequest() {
    const quantity = Number(deductionQuantity);
    if (!deductionProductId || !Number.isInteger(quantity) || quantity < 1 || deductionExplanation.trim().length < 8 || !deductionPhoto) {
      return setMessage("Select stock, enter quantity, explanation, and attach a photo.");
    }
    setBusy(true);
    try {
      const form = new FormData();
      form.append("file", deductionPhoto);
      const upload = await fetch(`/api/branches/${branch.id}/stock-deduction-requests/upload${suffix}`, { method: "POST", body: form });
      const uploadData = await upload.json();
      if (!upload.ok) throw new Error(uploadData.error || "Could not upload photo");
      const response = await fetch(`/api/branches/${branch.id}/stock-deduction-requests${suffix}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ productId: deductionProductId, quantity, reason: deductionReason, explanation: deductionExplanation, photoUrl: uploadData.url }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not submit stock deduction request");
      setMessage("Stock deduction request sent to admin for approval. Stock has not changed.");
      setDeductionProductId(""); setDeductionQuantity("1"); setDeductionExplanation(""); setDeductionPhoto(null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not submit stock deduction request");
    } finally { setBusy(false); }
  }
  async function submitWeeklyCount() {
    const items = inventory.map((row) => ({
      productId: row.product.id,
      actualQuantity: Number(weeklyCounts[row.product.id]),
      varianceReason: weeklyReasons[row.product.id] || undefined,
    }));
    if (
      items.some(
        (item) =>
          !Number.isInteger(item.actualQuantity) || item.actualQuantity < 0,
      )
    )
      return setMessage("Enter a valid physical count for every product.");
    if (
      items.some(
        (item) =>
          item.actualQuantity !==
            inventory.find((row) => row.product.id === item.productId)
              ?.quantity && !item.varianceReason,
      )
    )
      return setMessage("Choose a reason for every stock variance.");
    setBusy(true);
    const r = await fetch(`/api/branches/${branch.id}/stock-takes${suffix}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items, note: weeklyNote }),
    });
    const d = await r.json();
    setBusy(false);
    setMessage(
      r.ok
        ? "Weekly stock take submitted for admin approval. Stock has not changed."
        : d.error || "Could not submit weekly stock take",
    );
  }
  const selectedReceipt = receipts.find((receipt) => receipt.id === receiptId);
  const selectedCorrectionReview = receiptStockReviews.find((review) => review.receiptId === receiptId);
  return (
    <main className="mx-auto max-w-6xl space-y-6 p-5 text-slate-100">
      <section className="rounded-3xl border border-emerald-400/25 bg-slate-900 p-6">
        <p className="text-xs uppercase tracking-[.25em] text-emerald-300">
          {branch.name}
        </p>
        <h1 className="mt-2 text-3xl font-semibold">Stock management</h1>
      </section>
      {visibleCancellationNotices.length ? (
        <section className="rounded-3xl border border-rose-400/40 bg-rose-500/10 p-5" role="status">
          <h2 className="text-lg font-semibold text-rose-100">Cancelled receipt notice</h2>
          <p className="mt-1 text-sm text-rose-100/90">An administrator cancelled the receipt below and returned its allocated stock to {branch.name}. This notice expires 12 hours after cancellation. If you dispute it, contact an administrator.</p>
          <div className="mt-3 space-y-2">
            {visibleCancellationNotices.map((notice) => (
              <div key={`${notice.reference}-${notice.cancelledAt}`} className="rounded-xl border border-rose-300/20 bg-slate-950/50 px-3 py-2 text-sm text-slate-100">
                <span className="font-semibold">{notice.reference}</span> · {notice.customerName}
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {visibleNairobiAllocationNotices.length ? (
        <section className="rounded-3xl border border-sky-400/40 bg-sky-500/10 p-5" role="status">
          <h2 className="text-lg font-semibold text-sky-100">Allocated from Nairobi</h2>
          <p className="mt-1 text-sm text-sky-100/90">Admin allocated these receipts from Nairobi. Nothing was deducted from {branch.name} stock. This notice expires after 12 hours. If you have an issue, contact an administrator.</p>
          <div className="mt-3 space-y-2">
            {visibleNairobiAllocationNotices.map((notice) => (
              <div key={`${notice.reference}-${notice.allocatedAt}`} className="rounded-xl border border-sky-300/20 bg-slate-950/50 px-3 py-2 text-sm text-slate-100">
                <span className="font-semibold">{notice.reference}</span> · {notice.customerName}
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {visibleTransferNotices.length ? (
        <section className="rounded-3xl border border-sky-400/40 bg-sky-500/10 p-5" role="status">
          <h2 className="text-lg font-semibold text-sky-100">Stock transferred to Nairobi</h2>
          <p className="mt-1 text-sm text-sky-100/90">Admin recorded the items below as sent to Nairobi and deducted them from {branch.name} stock. This notice expires after 12 hours. Contact admin if you have a question.</p>
          <div className="mt-3 space-y-2">{visibleTransferNotices.map((notice) => <div key={notice.id} className="rounded-xl border border-sky-300/20 bg-slate-950/50 px-3 py-2 text-sm text-slate-100"><span className="font-semibold">{notice.productName}</span> · {notice.quantity} transferred{notice.note ? <span className="block text-xs text-slate-400">{notice.note}</span> : null}</div>)}</div>
        </section>
      ) : null}
      <nav
        aria-label="Stock management sections"
        className="flex flex-wrap gap-2 rounded-2xl border border-white/10 bg-slate-900/70 p-3"
      >
        {(
          [
            ["deduct", "Deduct stock"],
            ["weekly", "Weekly stock take"],
            ["available", `Available ${branch.name} stock`],
            ["restock", "Request restock"],
            ["deduction", "Report loss / damage"],
          ] as Array<[StockSection, string]>
        ).map(([section, label]) => (
          <button
            key={section}
            type="button"
            onClick={() => selectSection(section)}
            aria-pressed={activeSection === section}
            className={`rounded-xl px-4 py-2 text-sm font-medium transition ${
              activeSection === section
                ? "bg-emerald-400 text-slate-950"
                : "border border-white/15 text-slate-200 hover:bg-white/5"
            }`}
          >
            {label}
          </button>
        ))}
      </nav>
      {unexplainedLosses > 0 && (
        <p className="rounded-xl border border-rose-400/40 p-3 text-rose-200">
          Stock control alert: {unexplainedLosses} unexplained negative
          adjustments need review.
        </p>
      )}
      {receiptStockReviews.length ? <section className="rounded-3xl border border-amber-400/35 bg-amber-400/5 p-5">
        <h2 className="text-xl font-semibold text-amber-100">Receipt stock correction needed</h2>
        <p className="mt-1 text-sm text-slate-300">An administrator returned stock from a receipt. Open it below, select the correct branch stock, then submit the corrected deduction for review.</p>
        <div className="mt-3 space-y-2">{receiptStockReviews.map((review) => <div key={review.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-950 p-3"><div><p className="font-semibold text-white">Receipt stock correction</p><p className="text-sm text-slate-300">{review.note || "No reason supplied by admin."}</p></div><button type="button" disabled={busy} onClick={() => startReceiptCorrection(review.id)} className="rounded-lg bg-amber-300 px-3 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50">Correct deduction</button></div>)}</div>
      </section> : null}
      {activeSection === "deduct" && nairobiAllocation && !selectedCorrectionReview ? <section className="rounded-3xl border border-white/10 p-5">
        <h2 className="text-xl font-semibold">Deduct remaining receipt items</h2>
        <select className="mt-4 w-full rounded-xl bg-slate-950 p-3" value={receiptId} onChange={e=>setReceiptId(e.target.value)}>
          <option value="">Select your printed receipt</option>
          {receipts.map(r=><option key={r.id} value={r.id}>{r.receiptNumber ?? r.order.orderNumber} — {r.order.customerName}</option>)}
        </select>
        {receiptId && <NairobiStockDialog assignedBranchId={branch.id} receiptId={receiptId} onClose={()=>setReceiptId("")} onSaved={()=>window.location.reload()} />}
      </section> : activeSection === "deduct" ? <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5">
        <h2 className="text-xl font-semibold">
          Deduct stock from a receipt
        </h2>
        <select
          value={receiptId}
          onChange={(e) => selectReceiptForAllocation(e.target.value)}
          className="mt-4 w-full rounded-xl border border-white/15 bg-slate-950 p-3"
        >
          <option value="">Select your printed receipt</option>
          {receipts.map((r) => (
            <option key={r.id} value={r.id}>
              {r.receiptNumber ?? r.order.orderNumber} — {r.order.customerName}
            </option>
          ))}
        </select>
        {selectedReceipt ? <a href={`/receipts/${encodeURIComponent(selectedReceipt.id)}`} target="_blank" rel="noreferrer" className="mt-3 inline-flex rounded-xl border border-cyan-400/40 px-4 py-2 text-sm font-semibold text-cyan-200 transition hover:border-cyan-300 hover:bg-cyan-400/10">Open this receipt</a> : null}
        {receiptError ? <p role="alert" className="mt-2 text-sm font-medium text-rose-300">{receiptError}</p> : null}
        <div className="mt-3 space-y-2">
          {lines.map((line, i) => (
            <div key={i} className="grid gap-2 md:grid-cols-[1fr_120px_auto]">
              <label className="rounded-xl border border-white/15 bg-slate-950 p-3">
                <span className="mb-1 block text-xs text-slate-400">Receipt item: {selectedCorrectionReview ? "Returned stock line — choose the correct replacement" : selectedReceipt?.order.items[i]?.product.name ?? "Select a receipt first"}</span>
                <input
                  value={stockSearches[i] ?? ""}
                  disabled={!selectedReceipt}
                  onChange={(event) => {
                    const query = event.target.value;
                    setStockSearches((current) => ({ ...current, [i]: query }));
                    setLines((current) => current.map((currentLine, index) => index === i ? { ...currentLine, productId: "" } : currentLine));
                  }}
                  placeholder="Search available stock by name or SKU"
                  className="w-full bg-transparent text-white outline-none placeholder:text-slate-500 disabled:text-slate-500"
                  aria-label="Search stock product to deduct"
                />
                {selectedReceipt && (stockSearches[i] ?? "").trim() ? <div className="mt-2 max-h-48 overflow-y-auto rounded-lg border border-white/10 bg-slate-900 p-1">
                  {availableStockProducts.filter((product) => `${product.name} ${product.sku}`.toLowerCase().includes((stockSearches[i] ?? "").trim().toLowerCase())).slice(0, 12).map((product) => (
                    <button key={product.id} type="button" onClick={() => {
                      setLines((current) => current.map((currentLine, index) => index === i ? { ...currentLine, productId: product.id } : currentLine));
                      setStockSearches((current) => ({ ...current, [i]: `${product.name} — ${product.available} in stock` }));
                    }} className="block w-full rounded px-2 py-2 text-left text-sm text-white hover:bg-cyan-400/15">
                      {product.name} <span className="text-slate-400">({product.sku}) — {product.available} in stock</span>
                    </button>
                  ))}
                  {!availableStockProducts.some((product) => `${product.name} ${product.sku}`.toLowerCase().includes((stockSearches[i] ?? "").trim().toLowerCase())) ? <p className="px-2 py-2 text-sm text-slate-400">No available stock matches this search.</p> : null}
                </div> : null}
              </label>
              <input
                type="number"
                value={line.quantity}
                min="1"
                onChange={(event) => setLines((current) => current.map((currentLine, index) => index === i ? { ...currentLine, quantity: event.target.value } : currentLine))}
                aria-label="Receipt quantity"
                className="rounded-xl border border-white/15 bg-slate-950 p-3"
              />
              {lines.length > 1 ? <button type="button" onClick={() => setLines((current) => current.filter((_, index) => index !== i))} className="rounded-xl border border-rose-400/40 px-3 py-2 text-sm text-rose-200">Remove</button> : null}
            </div>
          ))}
        </div>
        {selectedReceipt ? <p className="mt-2 text-sm text-slate-400">Only currently available branch stock is shown. You may change quantities, replace a product, or add missing stock lines. If the deduction differs from the printed receipt, it will be sent to admin for review before final acceptance.</p> : null}
        <div className="mt-3 flex gap-3">
          <button type="button" onClick={() => setLines((current) => [...current, { productId: "", quantity: "1" }])} className="rounded-xl border border-cyan-400/40 px-4 py-2 text-cyan-200">+ Add stock item</button>
          <button
            disabled={busy || !receiptId || !lines.length || lines.some((line) => !line.productId)}
            onClick={() => void allocate()}
            className="rounded-xl bg-rose-400 px-4 py-2 text-slate-950"
          >
            {selectedCorrectionReview ? "Submit corrected deduction" : "Deduct complete receipt"}
          </button>
        </div>
      </section> : null}
      {activeSection === "available" ? <>
      {canReceive ? <section className="rounded-3xl border border-cyan-400/20 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">Products waiting acceptance</h2>
            <p className="mt-1 text-sm text-slate-400">
              These are admin-entered deliveries. Confirming moves each item into
              available {branch.name} stock.
            </p>
          </div>
          {requests.some((request) => request.status === "APPROVED") ? (
            <button
              type="button"
              disabled={busy}
              onClick={() => void confirmAllPendingStock()}
              className="rounded-xl border border-cyan-400/50 px-4 py-2 text-sm font-semibold text-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {busy ? "Confirming…" : "Accept all stock"}
            </button>
          ) : null}
        </div>
        <div className="mt-3 space-y-2">
          {requests
            .filter((r) => r.status === "APPROVED")
            .map((r) => {
              const product = pendingProducts.find((p) => p.id === r.productId);
              const isDisputing = disputeId === r.id;
              return (
                <div key={r.id} className="rounded-xl bg-slate-950 p-3">
                  <div className="flex flex-wrap justify-between gap-3">
                    <span>
                      <strong>{product?.name ?? "Stock item"}</strong> ×{" "}
                      {r.quantity}
                      <span className="ml-2 text-sm text-slate-400">
                        Recommended price: KES{" "}
                        {Number(product?.sellingPrice ?? 0).toLocaleString()}
                      </span>
                    </span>
                    <span className="flex gap-3">
                      <button
                        onClick={() => void action(r.id, "CONFIRM_RECEIVED")}
                        className="text-cyan-300"
                      >
                        Accept stock
                      </button>
                      <button
                        onClick={() => {
                          setDisputeId(isDisputing ? "" : r.id);
                          setDisputeReason("SHORT_DELIVERY");
                          setDisputeQuantity(String(r.quantity));
                          setReceivedQuantity("");
                          setDisputeDetails("");
                        }}
                        className="text-rose-300"
                      >
                        Dispute
                      </button>
                    </span>
                  </div>
                  {isDisputing ? (
                    <div className="mt-3 grid gap-2 md:grid-cols-2">
                      <select
                        value={disputeReason}
                        onChange={(e) => setDisputeReason(e.target.value)}
                        className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm"
                      >
                        <option value="NOT_RECEIVED">Not received</option>
                        <option value="SHORT_DELIVERY">
                          Short delivery / missing pieces
                        </option>
                        <option value="DAMAGED_IN_TRANSIT">
                          Damaged in transit
                        </option>
                        <option value="DEFECTIVE">
                          Defective / not working
                        </option>
                        <option value="WRONG_ITEM">Wrong item delivered</option>
                        <option value="OTHER">Other</option>
                      </select>
                      <input
                        type="number"
                        min="1"
                        max={r.quantity}
                        value={disputeQuantity}
                        onChange={(e) => setDisputeQuantity(e.target.value)}
                        placeholder="Quantity disputed"
                        className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm"
                      />
                      <input
                        type="number"
                        min="0"
                        max={r.quantity}
                        value={receivedQuantity}
                        onChange={(e) => setReceivedQuantity(e.target.value)}
                        placeholder="Quantity physically received"
                        className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm"
                      />
                      <input
                        value={disputeDetails}
                        onChange={(e) => setDisputeDetails(e.target.value)}
                        placeholder="Details: delivery note, defect or damage"
                        className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2 text-sm"
                      />
                      <button
                        disabled={busy || !Number(disputeQuantity)}
                        onClick={() =>
                          void action(
                            r.id,
                            "DISPUTE",
                            `${disputeReason.replaceAll("_", " ")} | Quantity disputed: ${disputeQuantity} of ${r.quantity}${receivedQuantity !== "" ? ` | Quantity received: ${receivedQuantity}` : ""}${disputeDetails.trim() ? ` | Details: ${disputeDetails.trim()}` : ""}`,
                          )
                        }
                        className="rounded-lg bg-rose-400 px-3 py-2 text-sm font-semibold text-slate-950 md:col-span-2"
                      >
                        Submit dispute to admin
                      </button>
                    </div>
                  ) : null}
                </div>
              );
            })}
          {!requests.some((r) => r.status === "APPROVED") && (
            <p className="text-sm text-slate-400">
              No products are waiting acceptance.
            </p>
          )}
        </div>
      </section> : <p className="text-sm text-slate-400">Benjamin confirms incoming Nairobi stock from his own account.</p>}
      {requests.some(
        (r) => r.status === "REJECTED" && r.note?.includes("Staff dispute:"),
      ) ? (
        <section className="rounded-3xl border border-rose-400/25 bg-slate-900/70 p-5">
          <h2 className="text-xl font-semibold text-rose-100">
            Disputed stock entries
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            These entries remain recorded for admin review and stock correction.
          </p>
          <div className="mt-3 space-y-2">
            {requests
              .filter(
                (r) =>
                  r.status === "REJECTED" && r.note?.includes("Staff dispute:"),
              )
              .map((r) => {
                const product = pendingProducts.find(
                  (p) => p.id === r.productId,
                );
                return (
                  <div key={r.id} className="rounded-xl bg-slate-950 p-3">
                    <strong>{product?.name ?? "Stock item"}</strong> ×{" "}
                    {r.quantity}
                    <p className="mt-1 text-sm text-rose-200">
                      {r.note?.split("Staff dispute:").pop()}
                    </p>
                  </div>
                );
              })}
          </div>
        </section>
      ) : null}
      <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-semibold">Available {branch.name} stock</h2>
            <p className="mt-1 text-sm text-slate-400">
              Open any product to see only its own receipt sales, supplies,
              adjustments, and incidents.
            </p>
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              onClick={downloadStockList}
              disabled={!inventory.length}
              className="rounded-xl border border-cyan-400/45 px-4 py-2 text-sm font-semibold text-cyan-200 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Download A5 PDF
            </button>
            <button
              type="button"
              onClick={printStockList}
              disabled={!inventory.length}
              className="rounded-xl bg-cyan-300 px-4 py-2 text-sm font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-50"
            >
              Print A5
            </button>
          </div>
        </div>
        <div className="mt-4 space-y-2">
          {inventory.map((row) => {
            const audit = movements.filter(
              (m) => m.productId === row.product.id,
            );
            return (
              <details key={row.id} className="rounded-xl bg-slate-950/70 p-3">
                <summary className="cursor-pointer">
                  <span className="font-medium">{row.product.name}</span>
                  <span className="ml-2 text-sm font-normal text-slate-400">
                    Recommended price: KES{" "}
                    {Number(row.product.sellingPrice ?? 0).toLocaleString()}
                  </span>
                  <strong className="float-right">
                    {row.quantity} in stock
                  </strong>
                </summary>
                <div className="mt-3 space-y-1 border-t border-white/10 pt-3">
                  {audit.map((m) => (
                    <div
                      key={m.id}
                      className="flex flex-wrap justify-between gap-2 rounded bg-slate-900 p-2 text-xs"
                    >
                      <span>
                        {new Date(m.createdAt).toLocaleString("en-KE")} ·{" "}
                        {m.type.replaceAll("_", " ")}
                        {m.reference ? ` · ${m.reference}` : ""}
                        {m.note ? ` · ${m.note}` : ""}
                      </span>
                      <strong
                        className={
                          m.quantityDelta < 0
                            ? "text-rose-300"
                            : "text-emerald-300"
                        }
                      >
                        {m.quantityDelta > 0 ? "+" : ""}
                        {m.quantityDelta}
                      </strong>
                    </div>
                  ))}
                  {!audit.length && (
                    <p className="text-sm text-slate-400">
                      No history for this product yet.
                    </p>
                  )}
                </div>
              </details>
            );
          })}
        </div>
      </section>
      </> : null}
      {activeSection === "weekly" ? <section className="rounded-3xl border border-violet-400/20 bg-slate-900/70 p-5">
        <h2 className="text-xl font-semibold">Weekly stock take</h2>
        <p className="mt-1 text-sm text-slate-400">
          Count physical stock weekly. Differences are sent to admin for
          approval; this does not change stock automatically.
        </p>
        <div className="mt-3 space-y-2">
          {inventory.map((row) => {
            const actual = weeklyCounts[row.product.id] ?? "";
            const differs = Number(actual) !== row.quantity;
            return (
              <div
                key={row.id}
                className="grid gap-2 rounded-xl bg-slate-950 p-3 md:grid-cols-[1fr_130px_220px]"
              >
                <span>
                  <strong>{row.product.name}</strong>
                  <small className="ml-2 text-slate-400">
                    System: {row.quantity}
                  </small>
                </span>
                <input
                  min="0"
                  type="number"
                  value={actual}
                  onChange={(e) =>
                    setWeeklyCounts((counts) => ({
                      ...counts,
                      [row.product.id]: e.target.value,
                    }))
                  }
                  aria-label={`Physical count for ${row.product.name}`}
                  className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2"
                />
                {differs ? (
                  <select
                    value={weeklyReasons[row.product.id] ?? ""}
                    onChange={(e) =>
                      setWeeklyReasons((reasons) => ({
                        ...reasons,
                        [row.product.id]: e.target.value,
                      }))
                    }
                    className="rounded-lg border border-white/15 bg-slate-900 px-3 py-2"
                  >
                    <option value="">Reason for variance</option>
                    <option value="COUNTING_ERROR">Counting error</option>
                    <option value="DAMAGE">Damage</option>
                    <option value="DEFECTIVE">Defective</option>
                    <option value="RETURN_EXCHANGE">Return / exchange</option>
                    <option value="THEFT_LOSS_SUSPECTED">
                      Theft / loss suspected
                    </option>
                    <option value="OTHER">Other</option>
                  </select>
                ) : (
                  <span className="text-sm text-emerald-300">
                    Matches system
                  </span>
                )}
              </div>
            );
          })}
        </div>
        <input
          value={weeklyNote}
          onChange={(e) => setWeeklyNote(e.target.value)}
          placeholder="Weekly stock-take notes (optional)"
          className="mt-3 w-full rounded-xl border border-white/15 bg-slate-950 p-3"
        />
        <button
          disabled={busy || !inventory.length}
          onClick={() => void submitWeeklyCount()}
          className="mt-3 rounded-xl bg-violet-300 px-4 py-2 font-semibold text-slate-950"
        >
          Submit weekly stock take
        </button>
      </section> : null}
      {activeSection === "restock" && catalogueRestock ? <CatalogueRestock branchId={branch.id} inventory={inventory} /> : activeSection === "restock" ? <section className="rounded-3xl border border-amber-400/20 bg-slate-900/70 p-5">
        <h2 className="text-xl font-semibold">Request restock</h2>
        <p className="mt-1 text-sm text-slate-400">
          Out-of-stock items are shown first. Search to request any other stock item. Admin approval
          sends them to your acceptance list.
        </p>
        {outOfStockInventory.length ? (
          <div className="mt-3 rounded-xl border border-rose-400/25 bg-rose-950/20 p-3">
            <p className="text-sm font-semibold text-rose-200">
              Out of stock — request replenishment
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {outOfStockInventory.map((row) => (
                <button
                  key={row.id}
                  type="button"
                  onClick={() => addRestockItem(row.product.id)}
                  className="rounded-lg border border-rose-300/35 px-3 py-2 text-sm text-rose-100 hover:bg-rose-400/10"
                >
                  + {row.product.name}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <p className="mt-3 text-sm text-emerald-300">No items are currently out of stock.</p>
        )}
        <input
          value={restockSearch}
          onChange={(event) => setRestockSearch(event.target.value)}
          placeholder="Search stock by product name or SKU"
          className="mt-3 w-full rounded-xl border border-white/15 bg-slate-950 p-3"
        />
        <div className="mt-3 space-y-2">
          {restockLines.map((line, i) => (
            <div key={i} className="grid gap-2 md:grid-cols-[1fr_140px_auto]">
              <select
                value={line.productId}
                onChange={(e) =>
                  setRestockLines((rows) =>
                    rows.map((row, index) =>
                      index === i ? { ...row, productId: e.target.value } : row,
                    ),
                  )
                }
                className="rounded-xl border border-white/15 bg-slate-950 p-3"
              >
                {(matchingRestockInventory.some((row) => row.product.id === line.productId)
                  ? matchingRestockInventory
                  : [
                      ...matchingRestockInventory,
                      ...inventory.filter((row) => row.product.id === line.productId),
                    ]
                ).map((row) => (
                  <option key={row.product.id} value={row.product.id}>
                    {row.product.name} ({row.quantity} in stock)
                  </option>
                ))}
              </select>
              <input
                min="1"
                type="number"
                value={line.quantity}
                onChange={(e) =>
                  setRestockLines((rows) =>
                    rows.map((row, index) =>
                      index === i ? { ...row, quantity: e.target.value } : row,
                    ),
                  )
                }
                className="rounded-xl border border-white/15 bg-slate-950 p-3"
              />
              {restockLines.length > 1 ? (
                <button
                  onClick={() =>
                    setRestockLines((rows) =>
                      rows.filter((_, index) => index !== i),
                    )
                  }
                  className="text-rose-200"
                >
                  Remove
                </button>
              ) : null}
            </div>
          ))}
        </div>
        <input
          value={restockNote}
          onChange={(e) => setRestockNote(e.target.value)}
          placeholder="Reason or delivery note (optional)"
          className="mt-3 w-full rounded-xl border border-white/15 bg-slate-950 p-3"
        />
        <div className="mt-3 flex gap-3">
          <button
            onClick={() =>
              setRestockLines((rows) => [
                ...rows,
                {
                  productId:
                    matchingRestockInventory[0]?.product.id ??
                    initialRestockProductId,
                  quantity: "1",
                },
              ])
            }
            className="rounded-xl border border-cyan-400/40 px-4 py-2 text-cyan-200"
          >
            + Add item
          </button>
          <button
            disabled={busy || !inventory.length}
            onClick={() => void requestRestock()}
            className="rounded-xl bg-amber-300 px-4 py-2 font-semibold text-slate-950"
          >
            Submit restock request
          </button>
        </div>
      </section> : null}
      {activeSection === "deduction" ? <section className="rounded-3xl border border-rose-400/25 bg-slate-900/70 p-5">
        <h2 className="text-xl font-semibold">Report stock loss, damage or exchange</h2>
        <p className="mt-1 text-sm text-slate-400">Stock is deducted only after an admin approves this request.</p>
        <div className="mt-3 grid gap-3 md:grid-cols-2">
          <select value={deductionProductId} onChange={(event) => setDeductionProductId(event.target.value)} className="rounded-xl border border-white/15 bg-slate-950 p-3">
            <option value="">Select affected product</option>
            {inventory.filter((row) => row.quantity > 0).map((row) => <option key={row.id} value={row.product.id}>{row.product.name} ({row.quantity} available)</option>)}
          </select>
          <input type="number" min="1" value={deductionQuantity} onChange={(event) => setDeductionQuantity(event.target.value)} placeholder="Quantity to deduct" className="rounded-xl border border-white/15 bg-slate-950 p-3" />
          <select value={deductionReason} onChange={(event) => setDeductionReason(event.target.value)} className="rounded-xl border border-white/15 bg-slate-950 p-3">
            <option value="DAMAGED">Damaged</option><option value="FAULTY">Faulty / defective</option><option value="LOSS">Loss / missing stock</option><option value="EXCHANGE">Customer exchange</option><option value="EXPIRED">Expired / obsolete</option><option value="OTHER">Other</option>
          </select>
          <input type="file" accept="image/jpeg,image/png,image/webp" onChange={(event) => setDeductionPhoto(event.target.files?.[0] ?? null)} className="rounded-xl border border-white/15 bg-slate-950 p-3 text-sm" />
        </div>
        <textarea value={deductionExplanation} onChange={(event) => setDeductionExplanation(event.target.value)} placeholder="Explain what happened, where, and any customer or delivery reference" className="mt-3 min-h-28 w-full rounded-xl border border-white/15 bg-slate-950 p-3" />
        <button type="button" disabled={busy} onClick={() => void submitDeductionRequest()} className="mt-3 rounded-xl bg-rose-400 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">Submit for admin approval</button>
        {deductionRequests.length ? <p className="mt-3 text-sm text-slate-400">Your recent deduction requests: {deductionRequests.map((request) => `${request.reason} × ${request.quantity} (${request.status.toLowerCase()})`).join(" · ")}</p> : null}
      </section> : null}
      {message && (
        <p className="rounded-xl bg-white/5 p-3 text-amber-200">{message}</p>
      )}
    </main>
  );
}
