"use client";

import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { BarChart3, ClipboardList, FileText, HeartPulse, Package, PhoneCall, ReceiptText, WalletCards } from "lucide-react";

const cardClass = "group rounded-3xl border border-white/10 bg-slate-900/75 p-5 transition hover:-translate-y-0.5 hover:border-emerald-400/45 hover:bg-slate-900";

function MombasaStaffDashboardContent() {
  const searchParams = useSearchParams();
  const impersonateId = searchParams.get("impersonateId");
  const shopId = searchParams.get("shopId");
  const query = new URLSearchParams();
  if (impersonateId) query.set("impersonateId", impersonateId);
  const withIdentity = (href: string) => `${href}${href.includes("?") ? "&" : "?"}${query.toString()}`;
  const stockHref = shopId ? `/admin/branches/${encodeURIComponent(shopId)}` : "/admin/branches";
  const tools = [
    { label: "Dashboard", detail: "Daily sales and walk-in activity", href: withIdentity("/marketing/tracker"), icon: BarChart3 },
    { label: "POS receipts & POD", detail: "Walk-in sales, receipts and deliveries", href: withIdentity("/marketing/receipts?tab=pos"), icon: ReceiptText },
    { label: "Voice calls", detail: "Receive calls and follow up customers", href: withIdentity("/attendant/voice?tab=followups"), icon: PhoneCall },
    { label: "Lipa Mdogo Mdogo", detail: "Customer payment plans", href: withIdentity("/marketing/lipa-pole-pole"), icon: WalletCards },
    { label: "Quotations", detail: "Create and follow up proposals", href: withIdentity("/marketing/receipts?tab=quotations"), icon: FileText },
    { label: "Create receipt", detail: "Record a new walk-in sale", href: withIdentity("/receipts?view=create"), icon: ClipboardList },
    { label: "Stock management", detail: "View Mombasa stock and kit deductions", href: stockHref, icon: Package },
    { label: "Wellness", detail: "Leave, requests and support", href: withIdentity("/marketing/wellness"), icon: HeartPulse },
  ];
  return <main className="mx-auto max-w-6xl space-y-6 p-5 text-slate-100 sm:p-8">
    <section className="overflow-hidden rounded-[32px] border border-emerald-400/25 bg-gradient-to-br from-emerald-500/15 via-slate-900 to-slate-950 p-6 sm:p-8">
      <p className="text-xs font-semibold uppercase tracking-[0.28em] text-emerald-300">Betech Solar Mombasa</p>
      <h1 className="mt-3 text-3xl font-semibold tracking-tight sm:text-4xl">Branch staff dashboard</h1>
      <p className="mt-3 max-w-2xl text-sm text-slate-300">Serve walk-in customers, manage calls and quotations, record receipts, and keep Mombasa stock accurate.</p>
    </section>
    <section><h2 className="mb-3 text-lg font-semibold">Daily tools</h2><div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">{tools.map(({ label, detail, href, icon: Icon }) => <Link key={label} href={href} className={cardClass}><Icon className="h-6 w-6 text-emerald-300"/><h3 className="mt-4 font-semibold">{label}</h3><p className="mt-1 text-sm text-slate-400">{detail}</p><span className="mt-4 inline-block text-sm font-semibold text-emerald-200">Open →</span></Link>)}</div></section>
    <section className="grid gap-4 sm:grid-cols-3"><Link href={withIdentity("/marketing/earnings")} className={cardClass}><h2 className="font-semibold">Earnings & payroll</h2><p className="mt-2 text-sm text-slate-400">Commission and payroll status</p></Link><a href={withIdentity("/api/attendant/daily-report/performance-receipt/pdf")} className={cardClass}><h2 className="font-semibold">Performance report</h2><p className="mt-2 text-sm text-slate-400">Download daily performance PDF</p></a><a href={withIdentity("/api/attendant/payslip")} className={cardClass}><h2 className="font-semibold">Download payslip</h2><p className="mt-2 text-sm text-slate-400">Latest payroll statement</p></a></section>
  </main>;
}

export default function MombasaStaffDashboard() {
  return <Suspense fallback={<main className="min-h-screen bg-slate-950 p-8 text-slate-300">Loading Mombasa workspace…</main>}><MombasaStaffDashboardContent /></Suspense>;
}
