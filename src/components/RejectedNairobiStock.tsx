"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import NairobiStockDialog from "./NairobiStockDialog";

export default function RejectedNairobiStock({ branchId, rows }: { branchId: string; rows: {id: string; number: string; reason?: string | null}[] }) {
  const [id, select] = useState("");
  const router = useRouter();
  if (!rows.length) return null;
  return <section className="m-4 rounded-xl border border-rose-700 bg-slate-950 p-5 text-white">
    <h2 className="font-semibold text-rose-300">Rejected allocations · Reallocate stock</h2>
    {rows.map(row => <div key={row.id} className="mt-3 flex flex-wrap justify-between gap-3">
      <span>{row.number} · {row.reason}</span>
      <button className="text-cyan-300 underline" onClick={() => select(row.id)}>Reallocate stock</button>
    </div>)}
    {id && <NairobiStockDialog retryBranchId={branchId} receiptId={id} onClose={() => select("")} onSaved={() => { select(""); router.refresh(); }} />}
  </section>;
}
