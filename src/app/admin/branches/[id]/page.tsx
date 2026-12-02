import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import BranchInventoryPanel from "./BranchInventoryPanel";

export const dynamic = "force-dynamic";

export default async function BranchWorkspacePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const session = await auth();
  const role = String(
    (session?.user as { role?: string } | undefined)?.role ?? "",
  ).toUpperCase();
  if (role !== "ADMIN" && role !== "SUPERVISOR") redirect("/not-authorized");

  const { id } = await params;
  const branch = await prisma.shop.findFirst({
    where: { id, platform: "POS", isActive: true },
    select: { id: true, name: true, location: true },
  });
  if (!branch) notFound();

  const receiptsHref = `/admin/receipts?shopId=${encodeURIComponent(branch.id)}`;
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const [
    today,
    inventory,
    products,
    movements,
    pendingRequests,
    pendingStockTakes,
    pendingDeductionRequests,
  ] = await Promise.all([
    prisma.order.aggregate({
      where: { shopId: branch.id, createdAt: { gte: startOfToday } },
      _count: { id: true },
      _sum: { totalAmount: true },
    }),
    prisma.branchInventory.findMany({
      where: { shopId: branch.id },
      include: {
        product: {
          select: {
            id: true,
            name: true,
            sku: true,
            sellingPrice: true,
            lastBuyingPrice: true,
          },
        },
      },
      // Keep the items worked on most recently at the top of the admin stock list.
      orderBy: [{ updatedAt: "desc" }, { product: { name: "asc" } }],
    }),
    prisma.product.findMany({
      where: { category: "pos", isActive: true },
      select: {
        id: true,
        name: true,
        sku: true,
        sellingPrice: true,
        lastBuyingPrice: true,
      },
      orderBy: { name: "asc" },
      take: 500,
    }),
    prisma.branchStockMovement.findMany({
      where: { shopId: branch.id },
      include: { product: { select: { name: true, sku: true } } },
      orderBy: { createdAt: "desc" },
      take: 200,
    }),
    prisma.branchStockRequest.findMany({
      where: {
        shopId: branch.id,
        status: { in: ["PENDING", "APPROVED", "REJECTED"] },
      },
      orderBy: { updatedAt: "desc" },
      take: 100,
    }),
    prisma.branchStockTake.findMany({
      where: { shopId: branch.id, status: "PENDING" },
      orderBy: { createdAt: "desc" },
      take: 30,
    }),
    prisma.branchStockDeductionRequest.findMany({
      where: { shopId: branch.id, status: "PENDING" },
      orderBy: { updatedAt: "desc" },
      take: 100,
    }),
  ]);
  const stockTakeItems = await prisma.branchStockTakeItem.findMany({
    where: { stockTakeId: { in: pendingStockTakes.map((take) => take.id) } },
  });
  const pendingProducts = await prisma.product.findMany({
    where: { id: { in: pendingRequests.map((request) => request.productId) } },
    select: { id: true, name: true, sku: true },
  });
  const pendingStock = pendingRequests.map((request) => ({
    id: request.id,
    quantity: request.quantity,
    note: request.note,
    status: request.status,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    product: pendingProducts.find(
      (product) => product.id === request.productId,
    ) ?? { id: request.productId, name: "Stock item", sku: "" },
  }));

  return (
    <main className="space-y-6">
      <Link
        href="/admin/branches"
        className="inline-flex text-sm font-medium text-slate-300 hover:text-white"
      >
        ← All branches
      </Link>
      <section className="rounded-3xl border border-emerald-400/25 bg-slate-900/80 p-6 shadow-xl shadow-black/40">
        <p className="text-xs font-semibold uppercase tracking-[0.25em] text-emerald-300">
          Branch workspace
        </p>
        <h1 className="mt-2 text-3xl font-semibold text-white">
          {branch.name}
        </h1>
        <p className="mt-2 text-sm text-slate-400">
          {branch.location || "Physical branch"} · Sales and receipt records are
          filtered to this branch.
        </p>
        <div className="mt-6 flex flex-wrap gap-3">
          <Link
            href={receiptsHref}
            className="rounded-2xl bg-emerald-500 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-emerald-400"
          >
            Open sales & receipts
          </Link>
          <Link
            href="/admin/shops"
            className="rounded-2xl border border-white/15 px-5 py-3 text-sm font-semibold text-slate-100 transition hover:bg-white/5"
          >
            Manage staff access
          </Link>
        </div>
      </section>
      <section className="grid gap-4 sm:grid-cols-2">
        <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-5">
          <p className="text-xs uppercase tracking-wide text-slate-400">
            Today’s branch sales
          </p>
          <p className="mt-2 text-2xl font-semibold text-emerald-300">
            KES {Number(today._sum.totalAmount ?? 0).toLocaleString()}
          </p>
        </div>
        <div className="rounded-2xl border border-white/10 bg-slate-900/70 p-5">
          <p className="text-xs uppercase tracking-wide text-slate-400">
            Sales records today
          </p>
          <p className="mt-2 text-2xl font-semibold text-white">
            {today._count.id}
          </p>
        </div>
      </section>
      <BranchInventoryPanel
        branchId={branch.id}
        initialRows={inventory}
        products={products}
        movements={movements}
        pendingStock={pendingStock}
        pendingStockTakes={pendingStockTakes.map((take) => ({
          id: take.id,
          note: take.note,
          items: stockTakeItems
            .filter((item) => item.stockTakeId === take.id)
            .map((item) => ({
              ...item,
              product: products.find(
                (product) => product.id === item.productId,
              ),
            })),
        }))}
        pendingDeductionRequests={pendingDeductionRequests.map((request) => ({
          id: request.id,
          quantity: request.quantity,
          reason: request.reason,
          explanation: request.explanation,
          photoUrl: request.photoUrl,
          product: products.find((product) => product.id === request.productId) ?? {
            id: request.productId, name: "Stock item", sku: "", sellingPrice: 0, lastBuyingPrice: null,
          },
        }))}
      />
    </main>
  );
}
