import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function BranchWorkspacePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  const role = String((session?.user as { role?: string } | undefined)?.role ?? "").toUpperCase();
  if (role !== "ADMIN" && role !== "SUPERVISOR") redirect("/not-authorized");

  const { id } = await params;
  const branch = await prisma.shop.findFirst({
    where: { id, platform: "POS", isActive: true },
    select: { id: true, name: true, location: true },
  });
  if (!branch) notFound();

  const receiptsHref = `/admin/receipts?shopId=${encodeURIComponent(branch.id)}`;

  return (
    <main className="space-y-6">
      <Link href="/admin/branches" className="inline-flex text-sm font-medium text-slate-300 hover:text-white">← All branches</Link>
      <section className="rounded-3xl border border-emerald-400/25 bg-slate-900/80 p-6 shadow-xl shadow-black/40">
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-emerald-300">Branch workspace</p>
        <h1 className="mt-2 text-3xl font-semibold text-white">{branch.name}</h1>
        <p className="mt-2 text-sm text-slate-400">{branch.location || "Physical branch"} · Sales and receipt records are filtered to this branch.</p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link href={receiptsHref} className="rounded-2xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400">Open sales & receipts</Link>
          <Link href="/admin/shops" className="rounded-2xl border border-white/15 px-5 py-3 text-sm font-semibold text-slate-100 transition hover:bg-white/5">Manage staff access</Link>
        </div>
      </section>
    </main>
  );
}
