"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";

type Employee = { id: string; name: string | null; email: string | null };
type Result = { name: string | null; amount: number; sms: string; detail?: string };

export default function ChristmasBonus({ employees }: { employees: Employee[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [results, setResults] = useState<Result[]>([]);
  const [message, setMessage] = useState("");
  const total = selected.reduce((sum, id) => sum + (Number(amounts[id] ?? 10000) || 0), 0);
  async function approve() {
    if (!selected.length || selected.some((id) => !Number.isSafeInteger(Number(amounts[id] ?? 10000)) || Number(amounts[id] ?? 10000) <= 0)) return setMessage("Select employees and enter a positive whole-shilling bonus for each.");
    if (!window.confirm(`Approve Christmas bonuses for ${selected.length} employees, totalling KSh ${total.toLocaleString("en-KE")}? SMS notifications will be sent immediately.`)) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/payroll/christmas-bonus", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ awards: selected.map((id) => ({ id, amount: Number(amounts[id] ?? 10000) })) }) });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Could not apply bonuses.");
      setResults(payload.results || []);
      setMessage(payload.skipped?.length ? `Already awarded this year: ${payload.skipped.join(", ")}.` : "Bonuses added to payroll.");
      setSelected([]); router.refresh();
    } catch (error) { setMessage(error instanceof Error ? error.message : "Could not apply bonuses."); }
    finally { setBusy(false); }
  }
  return <>
    <button type="button" onClick={() => setOpen(true)} className="rounded-xl border border-emerald-400/40 bg-emerald-500/10 px-4 py-2 text-sm font-semibold text-emerald-100">Christmas Bonus</button>
    {open ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"><div role="dialog" aria-modal="true" aria-labelledby="christmas-bonus-title" className="max-h-[85vh] w-full max-w-xl overflow-auto rounded-2xl border border-white/15 bg-slate-900 p-6 text-slate-100">
      <div className="flex justify-between gap-3"><h2 id="christmas-bonus-title" className="text-xl font-semibold">Christmas Bonus</h2><button type="button" disabled={busy} onClick={() => setOpen(false)}>Close</button></div>
      <p className="mt-2 text-sm text-slate-300">Select employees and confirm their bonus amounts. Each employee can receive one Christmas bonus per year.</p>
      <button type="button" onClick={() => setSelected(selected.length === employees.length ? [] : employees.map((employee) => employee.id))} className="mt-4 text-sm font-semibold text-cyan-200">{selected.length === employees.length ? "Clear selection" : "Select all employees"}</button>
      <div className="mt-3 space-y-2">{employees.map((employee) => <div key={employee.id} className="flex items-center gap-3 rounded-xl border border-white/10 p-3"><label className="flex min-w-0 flex-1 items-center gap-2"><input type="checkbox" checked={selected.includes(employee.id)} onChange={(event) => setSelected(event.target.checked ? [...selected, employee.id] : selected.filter((id) => id !== employee.id))} /><span>{employee.name || employee.email || employee.id}</span></label><label className="text-xs text-slate-400">KSh <input type="number" min="1" step="1" disabled={!selected.includes(employee.id) || busy} value={amounts[employee.id] ?? "10000"} onChange={(event) => setAmounts({ ...amounts, [employee.id]: event.target.value })} className="w-28 rounded-lg border border-white/15 bg-slate-950 px-2 py-1 text-sm text-white" /></label></div>)}</div>
      <p className="mt-4 font-semibold">Total: KSh {total.toLocaleString("en-KE")} · {selected.length} selected</p>
      {message ? <p role="status" className="mt-3 text-sm text-amber-200">{message}</p> : null}
      {results.map((result, index) => <p key={index} className="mt-1 text-sm text-slate-300">{result.name}: KSh {result.amount.toLocaleString("en-KE")} · SMS {result.sms.toLowerCase()}{result.detail ? ` (${result.detail})` : ""}</p>)}
      <button type="button" onClick={() => void approve()} disabled={busy || !selected.length} className="mt-4 rounded-xl bg-emerald-400 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">{busy ? "Applying bonuses…" : "Approve bonuses and send SMS"}</button>
    </div></div> : null}
  </>;
}
