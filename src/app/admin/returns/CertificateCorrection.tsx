"use client";

import { useState } from "react";

type Row = Record<string, unknown>;
type Draft = { updatedAt: string; equipment: Record<string, string | number>; evidence: Record<string, Array<{ url: string }>>; additionalEquipment: Row[]; systemEquipment: Row[] };
const object = (value: unknown): Row => value && typeof value === "object" && !Array.isArray(value) ? value as Row : {};
const input = "mt-1 w-full rounded-lg border border-white/20 bg-slate-950 p-2 text-sm text-white";
const fields = ["panelBrand", "panelModel", "panelRating", "panelQuantity", "panelSerial", "panelWarrantyYears", "inverterBrand", "inverterModel", "inverterCapacity", "inverterSerial", "inverterWarrantyYears", "batteryBrand", "batteryModel", "batteryCapacity", "batterySerial", "batteryWarrantyYears"];
const names: Record<string, string> = { panelBrand: "Panel brand", panelModel: "Panel model", panelRating: "Panel rating", panelQuantity: "Panel quantity", panelSerial: "Panel serial", panelWarrantyYears: "Panel warranty (years)", inverterBrand: "Inverter brand", inverterModel: "Inverter model", inverterCapacity: "Inverter capacity", inverterSerial: "Inverter serial", inverterWarrantyYears: "Inverter warranty (years)", batteryBrand: "Battery brand", batteryModel: "Battery model", batteryCapacity: "Battery capacity", batterySerial: "Battery serial", batteryWarrantyYears: "Battery warranty (years)" };
const evidenceKeys = ["panelLabel", "panelArray", "inverterLabel", "inverterInstallation", "batteryLabel", "batteryInstallation", "protection", "overall"];

export default function CertificateCorrection({ receiptId }: { receiptId: string }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const base = `/api/receipts/${encodeURIComponent(receiptId)}/commissioning/correction`;
  async function open() {
    setBusy(true); setMessage("");
    try {
      const response = await fetch(base, { cache: "no-store" }); const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to open certificate.");
      const equipment = Object.fromEntries(Object.entries(object(data.equipment)).filter(([, value]) => typeof value === "string" || typeof value === "number")) as Draft["equipment"];
      const evidence = Object.fromEntries(Object.entries(object(data.evidence)).filter(([, value]) => Array.isArray(value)).map(([key, value]) => [key, (value as unknown[]).map(object).filter((photo) => typeof photo.url === "string").map((photo) => ({ ...photo, url: String(photo.url) }))]));
      setDraft({ updatedAt: data.updatedAt, equipment, evidence, additionalEquipment: data.additionalEquipment, systemEquipment: data.systemEquipment });
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to open certificate."); } finally { setBusy(false); }
  }
  async function upload(file: File, key: string, group?: "additionalEquipment" | "systemEquipment", index?: number) {
    if (!draft) return;
    setBusy(true); setMessage("");
    try {
      const body = new FormData(); body.append("file", file);
      const response = await fetch(base, { method: "POST", body }); const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to upload image.");
      if (group !== undefined && index !== undefined) setDraft({ ...draft, [group]: draft[group].map((row, i) => i === index ? { ...row, [key]: [...(Array.isArray(row[key]) ? row[key] as unknown[] : []), { url: data.url }] } : row) });
      else setDraft({ ...draft, evidence: { ...draft.evidence, [key]: [...(draft.evidence[key] || []), { url: data.url }] } });
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to upload image."); } finally { setBusy(false); }
  }
  async function save() {
    if (!draft || reason.trim().length < 3) return setMessage("Enter a reason for the correction.");
    if (!window.confirm("Save these corrected details and regenerate the completion and warranty certificates?")) return;
    setBusy(true); setMessage("");
    try {
      const response = await fetch(base, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...draft, reason }) }); const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Unable to save corrections.");
      setDraft(null); setReason(""); setMessage(`Corrected documents saved. Warranty: ${data.certificateNo}. Reloading…`);
      window.setTimeout(() => window.location.reload(), 800);
    } catch (error) { setMessage(error instanceof Error ? error.message : "Unable to save corrections."); } finally { setBusy(false); }
  }
  return <div className="mt-3 space-y-3 rounded-xl border border-cyan-400/20 p-3 text-sm text-slate-200">
    <button type="button" disabled={busy} onClick={() => void open()} className="rounded-lg border border-cyan-300/50 px-3 py-2 text-cyan-100 disabled:opacity-50">Edit certificate details</button>
    {message ? <p role="status" className="text-amber-200">{message}</p> : null}
    {draft ? <div className="space-y-4">
      <p>Correct the entry data and save. Both completion and warranty documents will be updated.</p>
      <div className="grid gap-3 sm:grid-cols-2">{fields.map((key) => <label key={key}>{names[key]}<input className={input} value={String(draft.equipment[key] ?? "")} onChange={(event) => setDraft({ ...draft, equipment: { ...draft.equipment, [key]: event.target.value } })} /></label>)}</div>
      {(["systemEquipment", "additionalEquipment"] as const).map((group) => draft[group].map((row, index) => <div key={`${group}-${index}`} className="rounded-lg border border-white/10 p-3"><h4 className="font-semibold">{String(row.label || row.kind || "Equipment")} {index + 1}</h4><div className="mt-2 grid gap-3 sm:grid-cols-2">{["brand", "model", "capacity", "serial", "warrantyYears"].map((key) => <label key={key}>{key === "warrantyYears" ? "Warranty (years)" : key}<input className={input} value={String(row[key] ?? "")} onChange={(event) => setDraft({ ...draft, [group]: draft[group].map((item, i) => i === index ? { ...item, [key]: event.target.value } : item) })} /></label>)}</div>{(["labelPhotos", "installationPhotos"] as const).map((key) => <div key={key} className="mt-2"><p>{key === "labelPhotos" ? "Equipment label images" : "Installation images"}</p>{(Array.isArray(row[key]) ? row[key] as Array<{ url: string }> : []).map((photo, photoIndex) => <div key={photo.url}><a href={photo.url} target="_blank" rel="noreferrer" className="text-cyan-200 underline">View image {photoIndex + 1}</a><button type="button" className="ml-3 text-rose-200" onClick={() => setDraft({ ...draft, [group]: draft[group].map((item, i) => i === index ? { ...item, [key]: (row[key] as Array<{ url: string }>).filter((_, j) => j !== photoIndex) } : item) })}>Remove</button></div>)}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, key, group, index); event.target.value = ""; }} /></div>)}</div>))}
      <details><summary className="cursor-pointer font-semibold">Edit installation images</summary>{evidenceKeys.map((key) => <div key={key} className="mt-3"><p>{key.replace(/([A-Z])/g, " $1")}</p>{(draft.evidence[key] || []).map((photo, index) => <div key={photo.url}><a href={photo.url} target="_blank" rel="noreferrer" className="text-cyan-200 underline">View image {index + 1}</a><button type="button" className="ml-3 text-rose-200" onClick={() => setDraft({ ...draft, evidence: { ...draft.evidence, [key]: draft.evidence[key].filter((_, i) => i !== index) } })}>Remove</button></div>)}<input type="file" accept="image/jpeg,image/png,image/webp" disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; if (file) void upload(file, key); event.target.value = ""; }} /></div>)}</details>
      <label className="block">Reason for correction<textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={1200} className={input} /></label>
      <div className="flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void save()} className="rounded-lg bg-emerald-300 px-3 py-2 font-semibold text-slate-950 disabled:opacity-50">{busy ? "Working…" : "Save corrected documents"}</button><button type="button" disabled={busy} onClick={() => setDraft(null)} className="rounded-lg border border-white/20 px-3 py-2">Cancel</button></div>
    </div> : null}
  </div>;
}
