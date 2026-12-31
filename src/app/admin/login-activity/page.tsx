"use client";
import { useCallback, useEffect, useState } from "react";

type Activity = { id: string; outcome: string; method: string; ipAddress: string | null; userAgent: string | null; trusted: boolean; createdAt: string };
type Device = { id: string; label: string; current: boolean; createdAt: string; lastSeenAt: string | null };
const date = (value: string) => new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", dateStyle: "medium", timeStyle: "short" }).format(new Date(value));

export default function LoginActivity() {
  const [activity, setActivity] = useState<Activity[]>([]);
  const [devices, setDevices] = useState<Device[]>([]);
  const [label, setLabel] = useState("");
  const [password, setPassword] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    const response = await fetch("/api/admin/login-activity", { cache: "no-store" });
    if (!response.ok) throw new Error("Could not load login activity.");
    const data = await response.json(); setActivity(data.activity); setDevices(data.devices);
  }, []);
  useEffect(() => { load().catch((error) => setMessage(error.message)); }, [load]);
  async function change(method: "POST" | "DELETE", body: object) {
    setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/login-activity", { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      const data = await response.json(); if (!response.ok) throw new Error(data.error || "Request failed.");
      setPassword(""); setLabel(""); await load(); setMessage(method === "POST" ? "This browser is now trusted." : "Device removed.");
    } catch (error) { setMessage(error instanceof Error ? error.message : "Request failed."); } finally { setBusy(false); }
  }
  return <main className="mx-auto max-w-6xl space-y-8 p-6 text-slate-100">
    <div><h1 className="text-3xl font-bold">Login activity and trusted devices</h1><p className="mt-2 text-slate-400">Review your administrator account’s recent sign-ins. Times are shown in Nairobi time.</p></div>
    {message && <p role="status" className="rounded-lg border border-cyan-700 p-4">{message}</p>}
    <section className="rounded-2xl border border-slate-700 p-5"><h2 className="text-xl font-semibold">Trust this browser</h2><p className="mt-2 text-slate-400">Trusted devices are recognised in your activity. They do not bypass your password or verification.</p>
      <form className="mt-4 flex flex-wrap gap-3" onSubmit={(event) => { event.preventDefault(); void change("POST", { label, password }); }}>
        <input className="rounded border border-slate-600 bg-slate-950 p-2" aria-label="Device name" placeholder="Device name" value={label} onChange={(event) => setLabel(event.target.value)} required maxLength={80} />
        <input className="rounded border border-slate-600 bg-slate-950 p-2" aria-label="Current password" placeholder="Current password" type="password" autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} required />
        <button className="rounded bg-emerald-600 px-4 py-2 disabled:opacity-50" disabled={busy}>Trust this device</button>
      </form>
      <div className="mt-5 space-y-3">{devices.length === 0 ? <p className="text-slate-400">No trusted devices.</p> : devices.map((device) => <div className="flex flex-wrap items-center justify-between gap-3 rounded border border-slate-700 p-3" key={device.id}><div><strong>{device.label}</strong>{device.current && " · This browser"}<p className="text-sm text-slate-400">Added {date(device.createdAt)}{device.lastSeenAt && ` · Last used ${date(device.lastSeenAt)}`}</p></div><button className="rounded border border-red-500 px-3 py-1" disabled={busy} onClick={() => void change("DELETE", { id: device.id })}>Remove</button></div>)}</div>
    </section>
    <section className="rounded-2xl border border-slate-700 p-5"><h2 className="text-xl font-semibold">Recent login activity</h2><p className="mt-2 text-slate-400">Latest 100 attempts for your account. Password attempts and successful SMS sign-ins are shown.</p><div className="mt-4 space-y-3">{activity.length === 0 ? <p className="text-slate-400">No activity recorded yet.</p> : activity.map((item) => <article className="rounded border border-slate-700 p-3" key={item.id}><div className="flex flex-wrap justify-between gap-2"><strong className={item.outcome === "SUCCESS" ? "text-emerald-400" : "text-red-400"}>{item.outcome === "SUCCESS" ? "Successful" : "Failed"} · {item.method}</strong><span>{date(item.createdAt)}</span></div><p className="mt-1 text-sm text-slate-400">{item.trusted ? "Trusted browser" : "Unrecognised browser"} · IP: {item.ipAddress || "Unavailable"}</p><p className="break-all text-sm text-slate-400">{item.userAgent || "Browser details unavailable"}</p></article>)}</div></section>
  </main>;
}
