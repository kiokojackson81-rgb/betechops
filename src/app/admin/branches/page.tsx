import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function BranchesPage() {
  const session = await auth();
  const role = String((session?.user as { role?: string } | undefined)?.role ?? "").toUpperCase();
  if (role !== "ADMIN" && role !== "SUPERVISOR") redirect("/not-authorized");

  const branches = await prisma.shop.findMany({
    where: { platform: "POS", isActive: true },
    select: { id: true, name: true, location: true },
    orderBy: { name: "asc" },
  });

  return (
    <main className="space-y-6">
      <section className="rounded-3xl border border-white/10 bg-slate-900/80 p-6 shadow-xl shadow-black/40">
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-emerald-300">Physical branches</p>
        <h1 className="mt-2 text-3xl font-semibold text-white">Open a branch workspace</h1>
        <p className="mt-2 text-sm text-slate-400">Choose a branch to view its sales desk and receipts.</p>
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {branches.map((branch) => (
          <Link
            key={branch.id}
            href={`/admin/branches/${encodeURIComponent(branch.id)}`}
            className="rounded-3xl border border-white/10 bg-slate-900/70 p-5 transition hover:border-emerald-400/50 hover:bg-slate-900"
          >
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-slate-400">POS branch</p>
            <h2 className="mt-2 text-xl font-semibold text-white">{branch.name}</h2>
            <p className="mt-1 text-sm text-slate-400">{branch.location || "Location not set"}</p>
            <span className="mt-5 inline-flex rounded-xl bg-emerald-400/10 px-3 py-2 text-sm font-semibold text-emerald-200">Open workspace →</span>
          </Link>
        ))}
      </section>

      {!branches.length ? <p className="rounded-2xl border border-dashed border-white/15 p-5 text-sm text-slate-400">No active physical branches yet.</p> : null}
    </main>
  );
}
