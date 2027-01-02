"use client";

import { useRef, useState } from "react";

type Row = {
  id: string;
  quantity: number;
  minStockLevel: number;
  updatedAt: Date | string;
  product: {
    id: string;
    name: string;
    sku: string;
    sellingPrice: number;
    lastBuyingPrice: number | null;
  };
};
type Product = {
  id: string;
  name: string;
  sku: string;
  sellingPrice: number;
  lastBuyingPrice: number | null;
};
type Movement = {
  id: string;
  productId: string;
  quantityDelta: number;
  type: string;
  reference: string | null;
  note: string | null;
  createdAt: Date;
  product: { name: string; sku: string };
};
type PendingStock = {
  requestedName?: string | null;
  buyingPrice?: number | null;
  id: string;
  quantity: number;
  note: string | null;
  createdAt: Date;
  updatedAt: Date | string;
  status?: string;
  product: { id: string; name: string; sku: string };
};

export default function BranchInventoryPanel({
  branchId,
  initialRows,
  products,
  movements,
  lowStockProductIds,
  pendingStock,
  pendingStockTakes,
  pendingDeductionRequests,
}: {
  branchId: string;
  initialRows: Row[];
  products: Product[];
  movements: Movement[];
  lowStockProductIds: string[];
  pendingStock: PendingStock[];
  pendingStockTakes: Array<{
    id: string;
    note: string | null;
    items: Array<{
      id: string;
      expectedQuantity: number;
      actualQuantity: number;
      varianceReason: string | null;
      product?: Product;
    }>;
  }>;
  pendingDeductionRequests: Array<{
    id: string;
    quantity: number;
    reason: string;
    explanation: string;
    photoUrl: string;
    product: Product;
  }>;
}) {
  const [rows, setRows] = useState(initialRows);
  const [productId, setProductId] = useState("");
  const [productQuery, setProductQuery] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [type, setType] = useState<
    "RECEIVE" | "ADJUSTMENT" | "TRANSFER_IN" | "TRANSFER_OUT" | "SET"
  >("RECEIVE");
  const [note, setNote] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [manual, setManual] = useState(false);
  const [manualName, setManualName] = useState("");
  const [manualSku, setManualSku] = useState("");
  const [buyingPrice, setBuyingPrice] = useState("");
  const [sellingPrice, setSellingPrice] = useState("");
  const [editingCataloguePrices, setEditingCataloguePrices] = useState(false);
  const [view, setView] = useState<"AVAILABLE" | "LOW_STOCK" | "DELIVERIES" | "HISTORY">("AVAILABLE");
  const [inventoryQuery, setInventoryQuery] = useState("");
  const [pendingQuantityEdits, setPendingQuantityEdits] = useState<Record<string, string>>(() =>
    Object.fromEntries(pendingStock.map((entry) => [entry.id, String(entry.quantity)])),
  );
  const stockFormRef = useRef<HTMLFormElement>(null);
  const selectedInventory = rows.find((row) => row.product.id === productId);
  const normalizedInventoryQuery = inventoryQuery.trim().toLowerCase();
  const visibleRows = normalizedInventoryQuery
    ? rows.filter((row) => `${row.product.name} ${row.product.sku}`.toLowerCase().includes(normalizedInventoryQuery))
    : rows;
  const lowStockRows = rows.filter((row) => lowStockProductIds.includes(row.product.id));
  const receiptReference = (reference: string) => {
    const match = reference.match(/^KIT-RECEIPT:([^:]+)/);
    if (!match) return reference;
    return <><span>Receipt / ref: </span><a href={`/receipts/${encodeURIComponent(match[1])}`} target="_blank" rel="noopener noreferrer" title="Open receipt in a new tab" className="text-cyan-200 underline underline-offset-2 hover:text-cyan-100">{match[1]}</a>{reference.includes(":CORRECTION:") ? <span> · corrected deduction</span> : null}</>;
  };
  const normaliseProduct = (value: string) =>
    value.toLowerCase().replace(/[^a-z0-9]/g, "");
  const loadProductForStock = (product: Product) => {
    setManual(false);
    setProductId(product.id);
    setProductQuery(`${product.name} (${product.sku})`);
    setType("RECEIVE");
    setQuantity("1");
    setBuyingPrice(
      product.lastBuyingPrice == null ? "" : String(product.lastBuyingPrice),
    );
    setSellingPrice(String(product.sellingPrice));
    setEditingCataloguePrices(false);
    const existing = rows.find((row) => row.product.id === product.id);
    setMessage(
      existing
        ? `${product.name} is already in this branch (${existing.quantity} pieces). Add the delivery quantity below; it will be sent to staff for acceptance.`
        : `${product.name} is ready for a new branch stock entry.`,
    );
    window.setTimeout(() => stockFormRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 0);
  };
  const selectCatalogueProduct = (value: string) => {
    const normalized = normaliseProduct(value);
    if (!normalized) {
      setProductId("");
      return;
    }
    const match = products.find((product) => {
      const name = product.name.toLowerCase().replace(/[^a-z0-9]/g, "");
      const sku = product.sku.toLowerCase().replace(/[^a-z0-9]/g, "");
      return (
        name.includes(normalized) ||
        sku.includes(normalized) ||
        normalized.includes(name) ||
        normalized.includes(sku)
      );
    });
    if (!match) {
      setProductId("");
      return;
    }
    setProductId(match.id);
    setBuyingPrice(match.lastBuyingPrice == null ? "" : String(match.lastBuyingPrice));
    setSellingPrice(String(match.sellingPrice));
    setEditingCataloguePrices(false);
    const existing = rows.find((row) => row.product.id === match.id);
    if (existing) {
      setMessage(
        `${match.name} is already in this branch (${existing.quantity} pieces). Add the new delivery quantity; it will not create a duplicate.`,
      );
    }
  };

  async function setBalance(row: Row, nextQuantity: number, remove = false) {
    if (
      remove &&
      !window.confirm(
        `Remove ${row.product.name} from available branch stock? The audit history will remain.`,
      )
    )
      return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/branches/${encodeURIComponent(branchId)}/inventory`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId: row.product.id,
            quantity: Math.max(1, row.quantity),
            type: "ADJUSTMENT",
            setQuantity: Math.max(0, nextQuantity),
            note: remove
              ? "Admin removed item from branch available stock"
              : "Admin corrected branch stock count",
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not update stock");
      setRows((current) =>
        current.map((item) =>
          item.id === row.id
            ? {
                ...item,
                quantity: Number(data.inventory?.quantity ?? nextQuantity),
              }
            : item,
        ),
      );
      setMessage(
        remove
          ? "Item removed from available stock. Audit history retained."
          : "Stock count updated.",
      );
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Could not update stock",
      );
    } finally {
      setSaving(false);
    }
  }

  async function deleteTestProduct(row: Row) {
    if (!window.confirm(`Permanently delete ${row.product.name} and its test stock history? This cannot be undone.`)) return;
    setSaving(true);
    setMessage(null);
    try {
      const response = await fetch(`/api/branches/${encodeURIComponent(branchId)}/test-products/${encodeURIComponent(row.product.id)}`, {
        method: "DELETE",
        credentials: "same-origin",
      });
      const payload = await response.json().catch(() => null) as { error?: string } | null;
      if (!response.ok) throw new Error(payload?.error || "Could not delete test product.");
      setRows((current) => current.filter((currentRow) => currentRow.id !== row.id));
      setMessage(`${row.product.name} was permanently deleted.`);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not delete test product.");
    } finally {
      setSaving(false);
    }
  }

  const [review, setReview] = useState<Record<string, { existingSku?: string; sellingPrice?: string; applyBuyingPrice?: boolean }>>({});
  async function reviewRestock(id: string, action: "APPROVE" | "REJECT") {
    setSaving(true);
    const res = await fetch(
      `/api/branches/${encodeURIComponent(branchId)}/stock-requests/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, ...review[id] }),
      },
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok)
      return setMessage(data.error || "Could not update restock request");
    window.location.reload();
  }
  async function reviewDeduction(id: string, action: "APPROVE" | "REJECT") {
    setSaving(true);
    const res = await fetch(
      `/api/branches/${encodeURIComponent(branchId)}/stock-deduction-requests/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      },
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok) return setMessage(data.error || "Could not review stock deduction request");
    window.location.reload();
  }
  async function updatePendingQuantity(entry: PendingStock) {
    const quantity = Number(pendingQuantityEdits[entry.id] ?? entry.quantity);
    if (!Number.isInteger(quantity) || quantity < 1) {
      setMessage("Enter a whole delivery quantity of at least 1 piece.");
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/branches/${encodeURIComponent(branchId)}/stock-requests/${encodeURIComponent(entry.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "UPDATE_QUANTITY", quantity }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not update delivery quantity");
      setMessage(`${entry.product.name} delivery quantity changed to ${quantity} pieces. Staff will confirm the corrected quantity.`);
      window.setTimeout(() => window.location.reload(), 250);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not update delivery quantity");
    } finally {
      setSaving(false);
    }
  }
  async function deletePendingDelivery(entry: PendingStock) {
    if (!window.confirm(`Delete the pending delivery for ${entry.product.name} (${entry.quantity} pieces)? It has not affected available stock.`)) return;
    setSaving(true);
    setMessage(null);
    try {
      const res = await fetch(
        `/api/branches/${encodeURIComponent(branchId)}/stock-requests/${encodeURIComponent(entry.id)}`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "DELETE_PENDING" }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not delete pending delivery");
      setMessage("Pending delivery deleted. Available stock was not changed.");
      window.setTimeout(() => window.location.reload(), 250);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "Could not delete pending delivery");
    } finally {
      setSaving(false);
    }
  }
  async function reviewStockTake(id: string, action: "APPROVE" | "REJECT") {
    setSaving(true);
    const res = await fetch(
      `/api/branches/${encodeURIComponent(branchId)}/stock-takes/${encodeURIComponent(id)}`,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      },
    );
    const data = await res.json();
    setSaving(false);
    if (!res.ok)
      return setMessage(data.error || "Could not review weekly stock take");
    window.location.reload();
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (manual) {
      const normalizedManualName = normaliseProduct(manualName);
      const existingProduct = products.find(
        (item) => normaliseProduct(item.name) === normalizedManualName,
      );
      if (existingProduct) {
        loadProductForStock(existingProduct);
        return;
      }
    }
    setSaving(true);
    setMessage(null);
    try {
      const selected = products.find((item) => item.id === productId);
      const res = await fetch(
        `/api/branches/${encodeURIComponent(branchId)}/inventory`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            productId: manual ? undefined : productId,
            manualProduct: manual
              ? {
                  name: manualName,
                  sku: manualSku || undefined,
                  sellingPrice: Number(sellingPrice),
                  buyingPrice:
                    buyingPrice === "" ? undefined : Number(buyingPrice),
                }
              : undefined,
            buyingPrice:
              !manual &&
              (editingCataloguePrices || selected?.lastBuyingPrice == null) &&
              buyingPrice !== ""
                ? Number(buyingPrice)
                : undefined,
            sellingPrice:
              !manual && editingCataloguePrices && sellingPrice !== ""
                ? Number(sellingPrice)
                : undefined,
            quantity: Math.max(1, Number(quantity)),
            type: type === "SET" ? "ADJUSTMENT" : type,
            setQuantity: type === "SET" ? Number(quantity) : undefined,
            note,
          }),
        },
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Stock update failed");
      const product = products.find((item) => item.id === productId);
      if (product && data.inventory) {
        setRows((current) => {
          const next = current.filter((row) => row.product.id !== product.id);
          // A stock change is the latest activity, so retain it at the top
          // without waiting for the next full page load.
          return [{ ...data.inventory, product }, ...next];
        });
      }
      setMessage(
        data.pendingConfirmation
          ? "Stock delivery sent to the branch attendant for acceptance. It will not be added to available stock until confirmed."
          : "Stock movement saved.",
      );
      setProductId("");
      setProductQuery("");
      setQuantity("1");
      setType("RECEIVE");
      setNote("");
      setManual(false);
      setManualName("");
      setManualSku("");
      setBuyingPrice("");
      setSellingPrice("");
      setEditingCataloguePrices(false);
    } catch (error) {
      setMessage(
        error instanceof Error ? error.message : "Stock update failed",
      );
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className="rounded-3xl border border-white/10 bg-slate-900/70 p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <div>
          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">
            Independent inventory
          </p>
          <h2 className="mt-1 text-xl font-semibold text-white">
            Branch stock
          </h2>
        </div>
        <span className="text-sm text-slate-400">
          {rows.length} stocked products
        </span>
      </div>
      <div className="mt-5 flex flex-wrap gap-2 rounded-xl border border-white/10 bg-slate-950/60 p-2">
        <button type="button" onClick={() => setView("AVAILABLE")} className={`rounded-lg px-3 py-2 text-sm font-semibold ${view === "AVAILABLE" ? "bg-emerald-400 text-slate-950" : "text-slate-300 hover:bg-white/5"}`}>Available stock ({rows.length})</button>
        <button type="button" onClick={() => setView("LOW_STOCK")} className={`rounded-lg px-3 py-2 text-sm font-semibold ${view === "LOW_STOCK" ? "bg-rose-300 text-slate-950" : "text-slate-300 hover:bg-white/5"}`}>Low stock ({lowStockRows.length})</button>
        <button type="button" onClick={() => setView("DELIVERIES")} className={`rounded-lg px-3 py-2 text-sm font-semibold ${view === "DELIVERIES" ? "bg-amber-300 text-slate-950" : "text-slate-300 hover:bg-white/5"}`}>Deliveries & approvals ({pendingStock.length + pendingDeductionRequests.length + pendingStockTakes.length})</button>
        <button type="button" onClick={() => setView("HISTORY")} className={`rounded-lg px-3 py-2 text-sm font-semibold ${view === "HISTORY" ? "bg-cyan-300 text-slate-950" : "text-slate-300 hover:bg-white/5"}`}>Stock history</button>
      </div>
      {view === "AVAILABLE" ? <form ref={stockFormRef} onSubmit={submit} className="mt-5 grid gap-3 md:grid-cols-5">
        {!manual ? (
          <div className="md:col-span-2">
            <input
              required
              list="branch-catalogue-products"
              value={productQuery}
              onChange={(e) => {
                const value = e.target.value;
                setProductQuery(value);
                selectCatalogueProduct(value);
              }}
              placeholder="Search catalogue e.g. 300W Inverter"
              className="w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm"
            />
            <datalist id="branch-catalogue-products">
              {products.map((product) => (
                <option
                  key={product.id}
                  value={`${product.name} (${product.sku})`}
                />
              ))}
            </datalist>
            {selectedInventory ? (
              <p className="mt-1 text-xs text-amber-200">
                Already in this branch: {selectedInventory.quantity} pieces.
                Recording stock will update this existing balance, not create a
                duplicate.
              </p>
            ) : productQuery.trim() ? (
              <p className="mt-1 text-xs text-cyan-200">
                No catalogue match.{" "}
                <button
                  type="button"
                  onClick={() => {
                    setManual(true);
                    setManualName(productQuery);
                  }}
                  className="underline"
                >
                  Add this as a manual product
                </button>
                .
              </p>
            ) : null}
          </div>
        ) : (
          <>
            <input
              required
              value={manualName}
              onChange={(e) => setManualName(e.target.value)}
              placeholder="New product name"
              className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm"
            />
            <input
              value={manualSku}
              onChange={(e) => setManualSku(e.target.value)}
              placeholder="SKU (optional)"
              className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm"
            />
          </>
        )}
        <select
          value={type}
          onChange={(e) => setType(e.target.value as typeof type)}
          className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm"
        >
          <option value="RECEIVE">Receive stock</option>
          <option value="TRANSFER_IN">Transfer in</option>
          <option value="TRANSFER_OUT">Transfer out</option>
          <option value="ADJUSTMENT">Manual entry / adjustment</option>
          <option value="SET">Set exact stock level</option>
        </select>
        <input
          required
          min={type === "SET" ? "0" : "1"}
          type="number"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm"
        />
        <button
          disabled={saving || (!manual && !productId)}
          className="rounded-xl bg-emerald-400 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50"
        >
          {saving
            ? "Saving…"
            : type === "RECEIVE"
              ? selectedInventory
                ? "Send added stock for acceptance"
                : "Send stock for acceptance"
              : selectedInventory
                ? "Update stock"
                : "Record stock"}
        </button>
        <input
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Delivery note / reason (optional)"
          className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm md:col-span-5"
        />
        {manual || editingCataloguePrices ||
        products.find((item) => item.id === productId)?.lastBuyingPrice == null ? (
          <input
            type="number"
            min="0"
            value={buyingPrice}
            onChange={(e) => setBuyingPrice(e.target.value)}
            placeholder="Buying price (required if missing)"
            className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm"
          />
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm text-slate-400">
            <span>
              Buying price from catalogue: KES{" "}
              {Number(
                products.find((item) => item.id === productId)?.lastBuyingPrice ??
                  0,
              ).toLocaleString()}
            </span>
            <button
              type="button"
              onClick={() => setEditingCataloguePrices(true)}
              aria-label="Edit buying and selling prices"
              title="Edit prices for this stock entry"
              className="ml-auto rounded-md border border-cyan-400/40 px-2 py-0.5 text-xs font-semibold text-cyan-100"
            >
              ✎ Edit
            </button>
          </div>
        )}
        {manual || editingCataloguePrices ? (
          <input
            type="number"
            min="0"
            value={sellingPrice}
            onChange={(e) => setSellingPrice(e.target.value)}
            placeholder="Selling price"
            className="rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm"
          />
        ) : (
          <div className="flex items-center gap-2 rounded-xl border border-white/10 px-3 py-2 text-sm text-slate-400">
            <span>
              Selling price from catalogue: KES{" "}
              {Number(
                products.find((item) => item.id === productId)?.sellingPrice ?? 0,
              ).toLocaleString()}
            </span>
            <button
              type="button"
              onClick={() => setEditingCataloguePrices(true)}
              aria-label="Edit buying and selling prices"
              title="Edit prices for this stock entry"
              className="ml-auto rounded-md border border-cyan-400/40 px-2 py-0.5 text-xs font-semibold text-cyan-100"
            >
              ✎ Edit
            </button>
          </div>
        )}
        {!manual && editingCataloguePrices ? (
          <button
            type="button"
            onClick={() => {
              const product = products.find((item) => item.id === productId);
              setBuyingPrice(product?.lastBuyingPrice == null ? "" : String(product.lastBuyingPrice));
              setSellingPrice(product ? String(product.sellingPrice) : "");
              setEditingCataloguePrices(false);
            }}
            className="text-left text-sm font-semibold text-slate-300"
          >
            Cancel price edit
          </button>
        ) : null}
        <button
          type="button"
          onClick={() => setManual(!manual)}
          className="text-left text-sm font-semibold text-cyan-200"
        >
          {manual
            ? "← Use catalogue product"
            : "+ Manual item not in catalogue"}
        </button>
      </form> : null}
      {message ? (
        <p className="mt-3 text-sm text-amber-200">{message}</p>
      ) : null}
      {view === "DELIVERIES" && pendingStock.some((entry) => entry.status === "APPROVED") ? (
        <section className="mt-5 rounded-2xl border border-cyan-400/25 bg-cyan-950/15 p-4">
          <h3 className="font-semibold text-cyan-100">
            Expected deliveries — waiting acceptance
          </h3>
          <p className="mt-1 text-sm text-slate-400">
            These expected items are not included in available stock or stock
            value until assigned staff confirm physical receipt.
          </p>
          <div className="mt-3 space-y-2">
            {pendingStock
              .filter((entry) => entry.status === "APPROVED")
              .map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-950/70 px-3 py-2 text-sm"
                >
                  <span>
                    <strong className="text-white">{entry.product.name}</strong>
                    {entry.product.sku ? (
                      <span className="text-slate-400">
                        {" "}
                        · {entry.product.sku}
                      </span>
                    ) : null}
                  </span>
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="sr-only" htmlFor={`pending-quantity-${entry.id}`}>
                      Delivery quantity for {entry.product.name}
                    </label>
                    <input
                      id={`pending-quantity-${entry.id}`}
                      type="number"
                      min="1"
                      value={pendingQuantityEdits[entry.id] ?? String(entry.quantity)}
                      onChange={(event) =>
                        setPendingQuantityEdits((current) => ({
                          ...current,
                          [entry.id]: event.target.value,
                        }))
                      }
                      className="w-20 rounded-lg border border-amber-300/40 bg-slate-900 px-2 py-1 text-right text-sm text-white"
                    />
                    <span className="text-sm text-amber-200">pieces</span>
                    <button
                      type="button"
                      disabled={saving || (pendingQuantityEdits[entry.id] ?? String(entry.quantity)) === String(entry.quantity)}
                      onClick={() => void updatePendingQuantity(entry)}
                      className="rounded-lg border border-cyan-400/40 px-2 py-1 text-xs font-semibold text-cyan-100 disabled:opacity-40"
                    >
                      Save quantity
                    </button>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => void deletePendingDelivery(entry)}
                      className="rounded-lg border border-rose-400/40 px-2 py-1 text-xs font-semibold text-rose-200 disabled:opacity-40"
                    >
                      Delete delivery
                    </button>
                    <span className="text-sm font-semibold text-amber-200">Waiting for acceptance</span>
                  </div>
                  {entry.note ? (
                    <span className="w-full text-xs text-slate-400">
                      {entry.note}
                    </span>
                  ) : null}
                </div>
              ))}
          </div>
        </section>
      ) : null}
      {view === "DELIVERIES" && pendingStock.some((entry) => entry.status === "PENDING") ? (
        <section className="mt-5 rounded-2xl border border-amber-400/25 bg-amber-950/10 p-4">
          <h3 className="font-semibold text-amber-100">
            Staff restock requests
          </h3>
          <p className="mt-1 text-sm text-slate-400">
            Approve to send the item to staff for physical acceptance.
          </p>
          <div className="mt-3 space-y-2">
            {pendingStock
              .filter((entry) => entry.status === "PENDING")
              .map((entry) => (
                <div
                  key={entry.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-950/70 px-3 py-2 text-sm"
                >
                  <span>
                    <strong>{entry.product.name}</strong> · {entry.quantity}{" "}
                    pieces
                    {entry.note && <span className="block text-slate-400">{entry.note}</span>}
                    {entry.buyingPrice != null && <span className="mt-2 block text-cyan-200">
                      Buying price KSh {entry.buyingPrice.toLocaleString("en-KE")} per unit · Total KSh {(entry.buyingPrice * entry.quantity).toLocaleString("en-KE", { maximumFractionDigits: 2 })}
                      <label className="mt-1 flex items-center gap-2 text-slate-200">
                        <input type="checkbox" checked={review[entry.id]?.applyBuyingPrice ?? false}
                          onChange={e => setReview({ ...review, [entry.id]: { ...review[entry.id], applyBuyingPrice: e.target.checked } })} />
                        Update the shared catalogue buying price on approval
                      </label>
                    </span>}
                    {entry.requestedName && !entry.product.id && <span className="mt-2 block space-y-2">
                      <span className="block text-amber-300">New item request. Match an existing SKU or set a selling price to create the product on approval.</span>
                      <input aria-label="Existing SKU" placeholder="Existing SKU" className="rounded-lg bg-slate-950 p-2"
                        value={review[entry.id]?.existingSku ?? ""}
                        onChange={e => setReview({ ...review, [entry.id]: { ...review[entry.id], sellingPrice: undefined, existingSku: e.target.value } })} />
                      <input aria-label="New product selling price in KSh" placeholder="New price (KSh)" type="number" min="0.01" step="0.01" className="rounded-lg bg-slate-950 p-2"
                        value={review[entry.id]?.sellingPrice ?? ""}
                        onChange={e => setReview({ ...review, [entry.id]: { ...review[entry.id], existingSku: undefined, sellingPrice: e.target.value } })} />
                    </span>}
                  </span>
                  <span className="flex gap-2">
                    <button
                      disabled={saving}
                      onClick={() => void reviewRestock(entry.id, "APPROVE")}
                      className="rounded-lg bg-emerald-400 px-3 py-1 text-slate-950"
                    >
                      Approve
                    </button>
                    <button
                      disabled={saving}
                      onClick={() => void reviewRestock(entry.id, "REJECT")}
                      className="rounded-lg border border-rose-400/40 px-3 py-1 text-rose-200"
                    >
                      Reject
                    </button>
                  </span>
                </div>
              ))}
          </div>
        </section>
      ) : null}
      {view === "DELIVERIES" && pendingDeductionRequests.length ? (
        <section className="mt-5 rounded-2xl border border-rose-400/30 bg-rose-950/10 p-4">
          <h3 className="font-semibold text-rose-100">Stock deductions awaiting approval</h3>
          <p className="mt-1 text-sm text-slate-400">Approving deducts stock and records the approved reason in the product audit trail.</p>
          <div className="mt-3 space-y-3">
            {pendingDeductionRequests.map((entry) => (
              <div key={entry.id} className="rounded-xl bg-slate-950/70 p-3 text-sm">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <strong>{entry.product.name}</strong> · {entry.quantity} pieces · {entry.reason.replaceAll("_", " ")}
                    <p className="mt-1 text-slate-300">{entry.explanation}</p>
                    {entry.photoUrl && <a href={entry.photoUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-cyan-300 underline">View attached photo</a>}
                  </div>
                  <div className="flex gap-2">
                    <button disabled={saving} onClick={() => void reviewDeduction(entry.id, "APPROVE")} className="rounded-lg bg-rose-400 px-3 py-1 text-slate-950">Approve & deduct</button>
                    <button disabled={saving} onClick={() => void reviewDeduction(entry.id, "REJECT")} className="rounded-lg border border-white/20 px-3 py-1 text-slate-200">Reject</button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        </section>
      ) : null}
      {view === "DELIVERIES" && pendingStockTakes.length ? (
        <section className="mt-5 rounded-2xl border border-violet-400/25 bg-violet-950/10 p-4">
          <h3 className="font-semibold text-violet-100">
            Weekly stock takes awaiting review
          </h3>
          {pendingStockTakes.map((take) => (
            <div
              key={take.id}
              className="mt-3 rounded-xl bg-slate-950/70 p-3 text-sm"
            >
              <div className="space-y-1">
                {take.items.map((item) => (
                  <p key={item.id}>
                    <strong>{item.product?.name || "Product"}</strong>: system{" "}
                    {item.expectedQuantity}, counted {item.actualQuantity}
                    {item.varianceReason
                      ? ` · ${item.varianceReason.replaceAll("_", " ")}`
                      : ""}
                  </p>
                ))}
              </div>
              {take.note ? (
                <p className="mt-2 text-slate-400">{take.note}</p>
              ) : null}
              <div className="mt-3 flex gap-2">
                <button
                  disabled={saving}
                  onClick={() => void reviewStockTake(take.id, "APPROVE")}
                  className="rounded-lg bg-emerald-400 px-3 py-1 text-slate-950"
                >
                  Approve & adjust
                </button>
                <button
                  disabled={saving}
                  onClick={() => void reviewStockTake(take.id, "REJECT")}
                  className="rounded-lg border border-rose-400/40 px-3 py-1 text-rose-200"
                >
                  Reject
                </button>
              </div>
            </div>
          ))}
        </section>
      ) : null}
      {view === "DELIVERIES" && pendingStock.some(
        (entry) =>
          entry.status === "REJECTED" && entry.note?.includes("Staff dispute:"),
      ) ? (
        <section className="mt-5 rounded-2xl border border-rose-400/25 bg-rose-950/10 p-4">
          <h3 className="font-semibold text-rose-100">Staff-disputed stock</h3>
          <p className="mt-1 text-sm text-slate-400">
            Review the reason, then correct the product quantity below or record
            a replacement delivery.
          </p>
          <div className="mt-3 space-y-2">
            {pendingStock
              .filter(
                (entry) =>
                  entry.status === "REJECTED" &&
                  entry.note?.includes("Staff dispute:"),
              )
              .map((entry) => (
                <div
                  key={entry.id}
                  className="rounded-xl bg-slate-950/70 px-3 py-2 text-sm"
                >
                  <strong className="text-white">{entry.product.name}</strong> ·{" "}
                  {entry.quantity} pieces
                  <p className="mt-1 text-rose-200">
                    {entry.note?.split("Staff dispute:").pop()}
                  </p>
                </div>
              ))}
          </div>
        </section>
      ) : null}
      {view === "LOW_STOCK" ? <section className="mt-5 rounded-2xl border border-rose-400/30 bg-rose-950/10 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h3 className="font-semibold text-rose-100">Low-stock restock queue</h3>
            <p className="mt-1 text-sm text-slate-400">Only products with 1 or fewer units remaining that have already sold from this branch are shown. Items that have not sold are not flagged for restocking.</p>
          </div>
          <span className="rounded-lg bg-rose-400/15 px-3 py-1 text-sm font-semibold text-rose-200">{lowStockRows.length} need attention</span>
        </div>
        <div className="mt-3 space-y-2">
          {lowStockRows.map((row) => <div key={row.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-slate-950/70 p-3 text-sm">
            <div><strong className="text-white">{row.product.name}</strong><span className="text-slate-400"> · {row.product.sku}</span><p className="mt-1 text-rose-200">Only {row.quantity} {row.quantity === 1 ? "unit" : "units"} left</p></div>
            <div className="flex flex-wrap gap-2">
              <button type="button" disabled={saving} onClick={() => { setView("AVAILABLE"); loadProductForStock(row.product); }} className="rounded-lg bg-emerald-400 px-3 py-2 font-semibold text-slate-950 disabled:opacity-50">Restock</button>
              {row.product.name.match(/^Test product [1-3]$/) ? <button type="button" disabled={saving} onClick={() => void deleteTestProduct(row)} className="rounded-lg border border-rose-400/50 px-3 py-2 font-semibold text-rose-200 disabled:opacity-50">Delete test product</button> : null}
            </div>
          </div>)}
          {!lowStockRows.length ? <p className="rounded-xl bg-emerald-400/10 p-3 text-sm text-emerald-200">No sold products are at 1 unit or below.</p> : null}
        </div>
      </section> : null}
      {view === "AVAILABLE" ? <>
      <input
        value={inventoryQuery}
        onChange={(event) => setInventoryQuery(event.target.value)}
        placeholder="Search available stock by product name or SKU"
        className="mt-5 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-sm"
      />
      <div className="mt-5 overflow-x-auto">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-white/10 text-xs uppercase tracking-wide text-slate-400">
            <tr>
              <th className="pb-2">Product</th>
              <th className="pb-2">SKU</th>
              <th className="pb-2 text-right">In stock</th>
              <th className="pb-2 text-right">Buying price</th>
              <th className="pb-2 text-right">Selling price</th>
              <th className="pb-2 text-right">Admin actions</th>
            </tr>
          </thead>
          <tbody>
            {visibleRows.map((row) => (
              <>
                <tr key={row.id} className="border-b border-white/5">
                  <td className="py-3 font-medium text-white">
                    {row.product.name}
                  </td>
                  <td className="py-3 text-slate-400">{row.product.sku}</td>
                  <td
                    className={`py-3 text-right font-semibold ${row.quantity <= row.minStockLevel ? "text-rose-300" : "text-emerald-300"}`}
                  >
                    {row.quantity}
                  </td>
                  <td className="py-3 text-right text-slate-300">
                    KES{" "}
                    {Number(row.product.lastBuyingPrice ?? 0).toLocaleString()}
                  </td>
                  <td className="py-3 text-right text-slate-300">
                    KES {Number(row.product.sellingPrice).toLocaleString()}
                  </td>
                  <td className="py-3">
                    <div className="flex justify-end gap-2">
                      <input
                        defaultValue={row.quantity}
                        min="0"
                        type="number"
                        aria-label={`Set ${row.product.name} quantity`}
                        className="w-20 rounded-lg border border-white/15 bg-slate-950 px-2 py-1 text-right"
                        onBlur={(e) => {
                          const value = Number(e.currentTarget.value);
                          if (Number.isInteger(value) && value !== row.quantity)
                            void setBalance(row, value);
                        }}
                      />
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => void setBalance(row, 0, true)}
                        className="rounded-lg border border-rose-400/40 px-2 py-1 text-xs text-rose-200"
                      >
                        Remove
                      </button>
                      <button
                        type="button"
                        disabled={saving}
                        onClick={() => loadProductForStock(row.product)}
                        className="rounded-lg border border-cyan-400/40 px-2 py-1 text-xs text-cyan-100"
                      >
                        Add stock
                      </button>
                    </div>
                  </td>
                </tr>
                <tr key={`${row.id}-audit`}>
                  <td colSpan={6} className="pb-3">
                    <details className="rounded-lg bg-slate-950/60 px-3 py-2">
                      <summary className="cursor-pointer text-xs font-semibold text-cyan-200">
                        Audit trail for this product (
                        {
                          movements.filter(
                            (m) => m.productId === row.product.id,
                          ).length
                        }{" "}
                        movements)
                      </summary>
                      <div className="mt-2 space-y-1 text-xs">
                        {movements
                          .filter((m) => m.productId === row.product.id)
                          .map((m) => (
                            <div
                              key={m.id}
                              className="flex flex-wrap justify-between gap-2 rounded bg-slate-900 p-2"
                            >
                              <span>
                                {new Date(m.createdAt).toLocaleString("en-KE")}{" "}
                                · {m.type.replaceAll("_", " ")}
                              </span>
                              <span
                                className={
                                  m.quantityDelta < 0
                                    ? "text-rose-300"
                                    : "text-emerald-300"
                                }
                              >
                                {m.quantityDelta > 0 ? "+" : ""}
                                {m.quantityDelta} pieces
                              </span>
                              <span>
                                {m.reference
                                  ? receiptReference(m.reference)
                                  : m.note || "Stock record"}
                                {m.note && m.reference ? ` · ${m.note}` : ""}
                              </span>
                            </div>
                          ))}
                        {!movements.some(
                          (m) => m.productId === row.product.id,
                        ) && (
                          <p className="text-slate-400">
                            No movements for this item yet.
                          </p>
                        )}
                      </div>
                    </details>
                  </td>
                </tr>
              </>
            ))}
            {!visibleRows.length ? (
              <tr>
                <td colSpan={6} className="py-6 text-center text-slate-400">
                  {rows.length ? "No available stock matches that search." : "No stock has been received into this branch yet."}
                </td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>
      </> : null}
      {view === "HISTORY" ? <section className="mt-5 rounded-2xl border border-cyan-400/20 bg-slate-950/50 p-4">
        <h3 className="font-semibold text-cyan-100">Recent stock history</h3>
        <p className="mt-1 text-sm text-slate-400">Latest deliveries, corrections, transfers and receipt deductions for this branch.</p>
        <div className="mt-3 space-y-2">
          {movements.map((movement) => <div key={movement.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-slate-900/80 px-3 py-2 text-sm">
            <div><strong className="text-white">{movement.product.name}</strong><span className="text-slate-400"> · {movement.product.sku}</span><p className="text-xs text-slate-400">{new Date(movement.createdAt).toLocaleString("en-KE")} · {movement.type.replaceAll("_", " ")}{movement.reference ? <span> · {receiptReference(movement.reference)}</span> : movement.note ? ` · ${movement.note}` : ""}</p></div>
            <span className={movement.quantityDelta < 0 ? "font-semibold text-rose-300" : "font-semibold text-emerald-300"}>{movement.quantityDelta > 0 ? "+" : ""}{movement.quantityDelta} pieces</span>
          </div>)}
          {!movements.length ? <p className="text-sm text-slate-400">No stock movements recorded yet.</p> : null}
        </div>
      </section> : null}
    </section>
  );
}
