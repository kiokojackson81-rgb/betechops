"use client";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import AdminReceiptAllocation from "./AdminReceiptAllocation";
import { perUnit, type Sold } from "@/lib/stockKitUnit";
import type { NairobiAllocationLine } from "@/lib/nairobiStockAllocation";

type Line = NairobiAllocationLine & { productName?: string; sku?: string };
type Row = {
  id: string; receiptId: string; updatedAt: string; number: string; customer: string;
  reviewStatus: string; submittedByName: string; reviewedByName?: string; reviewedAt?: string;
  reviewNote?: string; restriction?: string; cancelled: boolean; lines: Line[];
  items: Sold[];
  history: { action: string; at: string; by: string; items?: string[]; note?: string }[];
};
type Rule = {productId:string; name:string; sku:string; version:string; components:{productId:string;quantity:number}[]};
type Data = { admin:boolean; rules:Rule[]; allocations: Row[]; stock: { quantity: number; product: { id: string; name: string; sku: string } }[] };
const field = "min-w-0 rounded-lg border border-slate-600 bg-slate-900 p-2 text-white";
const date = (value: string) => new Date(value).toLocaleString("en-KE", { timeZone: "Africa/Nairobi" });

const labels: Record<string, string> = {
  AUTO_ALLOCATE:"Automatically deducted", SUBMIT: "Submitted", RESUBMIT: "Resubmitted", REVIEW: "Reviewed", ACCEPT: "Accepted",
  REJECT: "Rejected", AMEND: "Amended", CANCELLED: "Cancelled",
};
const awaiting = (row: Row) => !row.cancelled && row.reviewStatus === "PENDING";
const archived = (row: Row) => !awaiting(row) || row.history.some(e => e.action !== "SUBMIT");
const latest = (row: Row) => Date.parse(row.history[0]?.at || row.updatedAt);

export default function NairobiAllocationReview({ branchId }: { branchId: string }) {
  const router = useRouter();
  const base = "/api/branches/" + encodeURIComponent(branchId) + "/nairobi-allocation-review";
  const [data, setData] = useState<Data>();
  const [error, setError] = useState("");
  const [history, showHistory] = useState(false);
  const [query, search] = useState("");
  const [limit, setLimit] = useState(25);
  const [saving, setSaving] = useState(false);
  async function saveRule(payload: object, question: string) {
    if (!window.confirm(question)) return;
    setSaving(true);
    try {
      const result = await fetch(base,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)});
      if (!result.ok) throw new Error((await result.json()).error);
      await load();
    } catch (e) { window.alert(e instanceof Error ? e.message : "Unable to save rule."); }
    finally {setSaving(false);}
  }
  function describe(parts: Rule["components"]) {
    return parts.map(c=>{
      const product = data?.stock.find(s=>s.product.id===c.productId)?.product;
      return (product ? product.name + " (" + product.sku + ")" : c.productId) + " × " + c.quantity;
    }).join(", ");
  }
  const pending = data?.allocations.filter(awaiting) ?? [];
  const past = data?.allocations.filter(archived).sort((a,b) => latest(b) - latest(a)) ?? [];
  const visible = history ? past.filter(row => [
    row.number, row.customer, row.submittedByName, row.reviewedByName, row.reviewStatus,
    row.cancelled ? "Cancelled" : "", row.reviewNote,
    ...row.history.flatMap(e => [labels[e.action], e.by, e.note]),
  ].join(" ").toLowerCase().includes(query.trim().toLowerCase())) : pending;
  const load = useCallback(async () => {
    try {
      const response = await fetch(base, { cache: "no-store" });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error);
      setData(body);
      setError("");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not load reviews."); }
  }, [base]);
  useEffect(() => { void load(); }, [load]);
  return <section className="my-5 space-y-4 rounded-2xl border border-cyan-900 bg-slate-950 p-5 text-white">
    <div className="flex flex-wrap justify-between gap-2">
      <h2 className="text-xl font-semibold">Nairobi receipt stock reviews</h2>
      <button className="text-cyan-300" onClick={load}>Refresh</button>
    </div>
    <div className="flex flex-wrap gap-2">
      {[false,true].map(tab => <button key={String(tab)} type="button" aria-pressed={history === tab}
        className={history === tab ? "rounded-lg bg-emerald-400 px-4 py-2 text-slate-950" : "rounded-lg border border-slate-600 px-4 py-2"}
        onClick={() => showHistory(tab)}>{tab ? "History (" + past.length + ")" : "Awaiting review (" + pending.length + ")"}</button>)}
    </div>
    {data?.admin && <details className="rounded-xl border border-slate-700 p-3">
      <summary className="cursor-pointer text-cyan-300">Automatic SKU deductions ({data.rules.length})</summary>
      <p className="my-2 text-sm text-slate-300">Accept or amend the first allocation, then approve each SKU in History. Rules apply to future eligible sales in this branch only.</p>
      {data.rules.map(rule=><div key={rule.productId} className="my-2 border-t border-slate-700 py-2">
        <strong>{rule.name} · {rule.sku}</strong><p>Per unit · {describe(rule.components)}</p>
        <button disabled={saving} className="text-rose-300" onClick={()=>saveRule({action:"DISABLE",productId:rule.productId,version:rule.version},"Stop future automatic deductions for "+rule.sku+"?")}>Disable rule</button>
      </div>)}
    </details>}
    {history ? <input className={field + " w-full"} placeholder="Search history by receipt, customer, staff, status or reason"
      value={query} onChange={e => { search(e.target.value); setLimit(25); }} /> :
      <p className="text-sm text-slate-400">Accept keeps stock unchanged. Amend adjusts the stock difference. Reject returns deducted stock and asks staff to allocate again.</p>}
    {error ? <p role="alert">{error}</p> : !data ? "Loading reviews…" : !visible.length ? (history ? "No matching history." : "No receipts awaiting review.") :
      visible.slice(0,history ? limit : undefined).map(row => <div key={row.id + row.updatedAt}><Review readOnly={history} row={row} stock={data.stock} base={base} saved={() => { void load(); router.refresh(); }} />
        {history && data.admin && !row.cancelled && ["PARTIAL","REJECTED"].includes(row.reviewStatus) &&
          <AdminReceiptAllocation branchId={branchId} receiptId={row.receiptId} retry={row.reviewStatus==="REJECTED"} partial={row.reviewStatus==="PARTIAL"} />}
        {history && data.admin && !row.cancelled && ["ACCEPTED","AMENDED","REVIEWED"].includes(row.reviewStatus) &&
          row.items.map(item=>{
            const parts = perUnit(item,row.lines);
            if (!parts.length || data.rules.some(r=>r.productId===item.productId)) return null;
            const description = describe(parts);
            return <div key={item.id} className="rounded-xl border border-cyan-900 bg-slate-900 p-4">
              <strong>{item.product.name} · {item.product.sku}</strong>
              <p className="my-2 text-sm">Per unit · {description}</p>
              <button disabled={saving} className="rounded-lg bg-cyan-300 px-3 py-2 text-slate-950"
                onClick={()=>saveRule({action:"APPROVE",receiptId:row.receiptId,lineId:item.id,version:row.updatedAt},
                  "Automatically deduct "+description+" for each "+item.product.sku+" sold by any staff member at this branch?")}>Approve automatic deduction</button>
            </div>;
          })}
      </div>)}
    {history && visible.length > limit && <button className="text-cyan-300" onClick={() => setLimit(limit + 25)}>Show older receipts</button>}
  </section>;
}

function Review({ row, stock, base, saved, readOnly }: { readOnly: boolean; row: Row; stock: Data["stock"]; base: string; saved: () => void }) {
  const [mode, setMode] = useState<"AMEND" | "REJECT" | null>(null);
  const [lines, setLines] = useState(row.lines);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const pending = awaiting(row);
  const change = (i: number, patch: Partial<Line>) => setLines(old => old.map((line, j) => i === j ? {...line, ...patch} : line));
  async function submit(action: "ACCEPT" | "REJECT" | "AMEND") {
    setBusy(true);
    setError("");
    try {
      const response = await fetch(base, { method: "PATCH", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: row.id, receiptId: row.receiptId, version: row.updatedAt, action, note,
          lines: action === "AMEND" ? lines.map(line => ({ ...line, productId: line.source === "EXTERNAL" ? null : line.productId,
            externalName: line.source === "EXTERNAL" ? line.externalName : null })) : undefined }) });
      if (!response.ok) throw new Error((await response.json()).error);
      saved();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save review."); setBusy(false); }
  }
  return <article className="space-y-3 rounded-xl border border-slate-700 p-4">
    <div className="flex flex-wrap justify-between gap-2">
      <a className="font-semibold text-cyan-300 underline" href={"/receipts/" + encodeURIComponent(row.receiptId)} target="_blank" rel="noreferrer">{row.number}</a>
      <span className={row.reviewStatus === "REJECTED" ? "text-rose-300" : "text-slate-200"}>{row.cancelled ? "Cancelled" : pending ? "Awaiting review" : row.reviewStatus === "PARTIAL" ? "Remaining items need allocation" : row.reviewStatus}</span>
    </div>
    <p className="text-sm text-slate-400">{row.customer} · Submitted by {row.submittedByName}</p>
    {row.lines.map((line,i) => <div key={i}>{line.productName || line.productId} {line.sku && "(" + line.sku + ")"} × {line.quantity} · {line.source.toLowerCase()} {line.note}</div>)}
    {row.reviewedByName && <p>Reviewed by {row.reviewedByName} {row.reviewedAt && date(row.reviewedAt)} · {row.reviewNote}</p>}
    {!!row.history.length && <details open={readOnly}><summary className="cursor-pointer text-cyan-300">Review history</summary>
      {row.history.map((event,i) => <p key={i}>{date(event.at)} · {labels[event.action] || event.action} · {event.by} {event.note && " — " + event.note}{!!event.items?.length && <span className="block pl-4 text-sm text-slate-400">{event.items.join(", ")}</span>}</p>)}</details>}
    {pending && !readOnly && (row.restriction ? <p className="text-amber-300">{row.restriction}</p> :
      <fieldset disabled={busy} className="min-w-0 space-y-3">
        {mode === "AMEND" && <>
          <p>Change stock components only. Keep at least one line per receipt item.</p>
          {lines.map((line,i) => <div key={i} className="grid gap-2 rounded-xl bg-slate-800 p-3 md:grid-cols-2">
            <select aria-label="Receipt item" className={field} value={line.receiptLineId} onChange={e => change(i,{receiptLineId:e.target.value})}>
              {row.items.map(item => <option key={item.id} value={item.id}>{item.product.name} × {item.quantity} sold</option>)}
            </select>
            <select aria-label="Source" className={field} value={line.source} onChange={e => change(i,{source:e.target.value as Line["source"]})}>
              {["INTERNAL","EXTERNAL","EXCHANGE","DAMAGED"].map(s => <option key={s}>{s}</option>)}
            </select>
            {line.source === "EXTERNAL" ? <input className={field} placeholder="External product" value={line.externalName || ""} onChange={e => change(i,{externalName:e.target.value})}/> :
              <select className={field} aria-label="Stock item" value={line.productId || ""} onChange={e => change(i,{productId:e.target.value})}>
                <option value="">Choose stock</option>
                {stock.map(({product,quantity}) => <option key={product.id} value={product.id}>{product.name} · {product.sku} · {quantity} available</option>)}
              </select>}
            <input className={field} type="number" min={1} aria-label="Quantity" value={line.quantity || ""} onChange={e => change(i,{quantity:Number(e.target.value)})}/>
            <input className={field} placeholder="Exchange or damage reason" value={line.note || ""} onChange={e => change(i,{note:e.target.value})}/>
            <button className="text-rose-300" onClick={() => setLines(lines.filter((_,j) => i !== j))}>Remove line</button>
          </div>)}
          <button className="text-cyan-300" onClick={() => setLines([...lines,{receiptLineId:row.items[0]?.id || "",source:"INTERNAL",quantity:1}])}>+ Add item</button>
        </>}
        {mode === "REJECT" && <p className="text-rose-300">Confirm to return deducted stock and send the reason to staff for reallocation.</p>}
        <input className={field + " w-full"} maxLength={1000} placeholder={mode === "REJECT" ? "Reason for rejection (required)" : "Optional review note"} value={note} onChange={e => setNote(e.target.value)}/>
        {error && <p role="alert" className="text-rose-300">{error}</p>}
        <div className="flex flex-wrap gap-3">
          <button disabled={mode === "REJECT" && !note.trim()} className={"rounded-lg px-4 py-2 disabled:opacity-50 " + (mode === "REJECT" ? "bg-rose-700" : "bg-emerald-700")} onClick={() => submit(mode || "ACCEPT")}>
            {mode === "AMEND" ? "Save and approve amendment" : mode === "REJECT" ? "Confirm rejection" : "Accept"}
          </button>
          {mode ? <button onClick={() => { setMode(null); setLines(row.lines); setError(""); }}>Cancel</button> : <>
            <button className="rounded-lg border border-cyan-700 px-4 text-cyan-300" onClick={() => setMode("AMEND")}>Amend</button>
            <button className="rounded-lg border border-rose-700 px-4 text-rose-300" onClick={() => setMode("REJECT")}>Reject</button>
          </>}
        </div>
      </fieldset>)}
  </article>;
}
