"use client";
import { useEffect, useState } from "react";

type Product = { id: string; name: string; sku: string };
type Line = { productId?: string; name: string; sku?: string; quantity: string; buyingPrice: string };
const input = "min-w-0 rounded-xl border border-white/15 bg-slate-950 p-3 text-white";

export default function CatalogueRestock({ branchId, inventory }: {
  branchId: string;
  inventory: { product: Product; quantity: number }[];
}) {
  const endpoint = "/api/branches/" + encodeURIComponent(branchId) + "/stock-requests";
  const [query, setQuery] = useState("");
  const [matches, setMatches] = useState<Product[]>([]);
  const [lines, setLines] = useState<Line[]>([]);
  const [note, setNote] = useState("");
  const [message, setMessage] = useState("");
  const [state, setState] = useState<"loading" | "ready" | "failed">("ready");
  const [busy, setBusy] = useState(false);
  const term = query.trim();
  useEffect(() => {
    if (!term) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const response = await fetch(endpoint + "?search=" + encodeURIComponent(term), { signal: controller.signal });
        if (!response.ok) throw new Error();
        const data = await response.json();
        if (!controller.signal.aborted) {
          setMatches(data.products);
          setState("ready");
        }
      } catch {
        if (!controller.signal.aborted) setState("failed");
      }
    }, 250);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [term, endpoint]);

  function add(product?: Product) {
    if (lines.some(row => product ? row.productId === product.id : row.name.toLowerCase() === term.toLowerCase())) {
      setMessage("Already added. Change the quantity below.");
      return;
    }
    setLines([...lines, { productId: product?.id, name: product?.name ?? term, sku: product?.sku, quantity: "1", buyingPrice: "" }]);
    setQuery(""); setMatches([]); setMessage(""); setState("ready");
  }

  async function submit() {
    if (busy || !lines.length) return;
    setBusy(true); setMessage("");
    try {
      const items = lines.map(row => ({
        ...(row.productId ? { productId: row.productId } : { requestedName: row.name }),
        quantity: Number(row.quantity),
        ...(row.buyingPrice ? { buyingPrice: Number(row.buyingPrice) } : {}),
      }));
      const response = await fetch(endpoint, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ items, note }),
      });
      if (!response.ok) {
        const data = await response.json();
        setMessage(data.error || "Could not submit request.");
        return;
      }
      setLines([]); setNote(""); setMessage("Restock request sent to admin for approval.");
    } catch { setMessage("Could not verify submission. Check with admin before retrying."); }
    finally { setBusy(false); }
  }
  const results = term ? matches : inventory.filter(row => row.quantity <= 0).map(row => row.product);
  const exact = matches.some(p => [p.name, p.sku].some(value => value.toLowerCase() === term.toLowerCase()));
  return <section className="rounded-3xl border border-amber-400/20 bg-slate-900/70 p-5">
    <h2 className="text-xl font-semibold">Request restock</h2>
    <p className="mt-1 text-sm text-slate-400">Search the internal catalogue or suggest a new product. Approved deliveries appear under Available stock for acceptance.</p>
    <fieldset disabled={busy} className="mt-4 min-w-0 space-y-3">
      <label className="block text-sm">Product name or SKU
        <input className={input + " mt-2 w-full"} type="search" maxLength={200} placeholder="Type a product name or SKU" value={query}
          onChange={e => {
            const next = e.target.value;
            if (next.trim() !== term) { setMatches([]); setState(next.trim() ? "loading" : "ready"); }
            setQuery(next); setMessage("");
          }} />
      </label>
      {state === "loading" ? <p role="status">Searching catalogue…</p> : state === "failed" ?
        <p role="alert">Search failed. Edit your search to try again.</p> : <>
        {!term && results.length > 0 && <p className="text-sm text-rose-200">Out of stock</p>}
        {term && !results.length && <p className="text-sm text-slate-400">No catalogue matches.</p>}
        <div className="max-h-60 overflow-y-auto divide-y divide-white/10">
          {results.map(product => <button type="button" key={product.id} disabled={lines.length >= 30}
            className="flex w-full items-center justify-between gap-3 rounded-lg px-2 py-3 text-left hover:bg-cyan-400/10" onClick={() => add(product)}>
            <span>{product.name}<small className="block text-slate-400">{product.sku} · Nairobi quantity {inventory.find(row => row.product.id === product.id)?.quantity ?? 0}</small></span>
            <span className="shrink-0 text-cyan-300">+ Add</span>
          </button>)}
        </div>
        {term && !exact && <button type="button" className="rounded-xl border border-amber-400/40 px-4 py-3 text-left text-amber-200"
          disabled={lines.length >= 30} onClick={() => add()}>+ Request “{term}” as a new product</button>}
      </>}
      {lines.length > 0 && <form className="space-y-3 border-t border-white/10 pt-4" onSubmit={e => { e.preventDefault(); void submit(); }}>
        <h3 className="font-semibold">Requested items ({lines.length}/30)</h3>
        {lines.map((line, i) => <div key={line.productId ?? "new:" + line.name} className="flex flex-wrap items-center gap-3">
          <span className="min-w-0 flex-1 break-words">{line.name}<small className="block text-slate-400">{line.sku ?? "New product · admin review"}</small></span>
          <label className="grid gap-1 text-xs text-slate-300">Quantity
          <input aria-label={"Quantity for " + line.name} type="number" required min={1} max={100000} step={1} className={input + " w-24"} value={line.quantity}
            onChange={e => setLines(lines.map((row, index) => index === i ? { ...row, quantity: e.target.value } : row))} />
          </label>
          <label className="grid gap-1 text-xs text-slate-300">Buying price per unit (KSh)
            <input aria-label={"Buying price per unit (KSh) for " + line.name} type="number" inputMode="decimal"
              min="0.01" max="10000000" step="0.01" placeholder="Optional" className={input + " w-44 text-base"}
              value={line.buyingPrice} onChange={e => setLines(lines.map((row, index) => index === i ? { ...row, buyingPrice: e.target.value } : row))} />
          </label>
          {Number(line.buyingPrice) > 0 && Number(line.quantity) > 0 && <span className="text-sm text-cyan-200">Total KSh {(Number(line.buyingPrice) * Number(line.quantity)).toLocaleString("en-KE", { maximumFractionDigits: 2 })}</span>}
          <button type="button" className="text-sm text-rose-300" onClick={() => setLines(lines.filter((_, index) => index !== i))}>Remove</button>
        </div>)}
        <input className={input + " w-full"} aria-label="Delivery note" maxLength={500} placeholder="Reason or delivery note (optional)" value={note} onChange={e => setNote(e.target.value)} />
        <button type="submit" className="rounded-xl bg-amber-300 px-5 py-3 font-semibold text-slate-950">{busy ? "Sending…" : "Submit restock request"}</button>
      </form>}
    </fieldset>
    {message && <p role="status" className="mt-3 text-cyan-200">{message}</p>}
  </section>;
}
