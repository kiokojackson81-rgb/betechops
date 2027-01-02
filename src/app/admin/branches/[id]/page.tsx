import CancelledStockReturns from "./CancelledStockReturns";
import { stockDeductionBlock } from "@/lib/receiptStockEligibility";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import BranchInventoryPanel from "./BranchInventoryPanel";
import ReceiptStockReviewPanel from "./ReceiptStockReviewPanel";
import TransferToNairobi from "./TransferToNairobi";
import NairobiAllocationReview from "./NairobiAllocationReview";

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
    soldItems,
    receiptLedger,
    approvedLossMovements,
    receiptStockReviews,
    soldBranchProducts,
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
    prisma.orderItem.findMany({
      where: { order: { shopId: branch.id, status: { not: "CANCELED" } } },
      select: {
        quantity: true,
        sellingPrice: true,
        product: { select: { lastBuyingPrice: true } },
      },
    }),
    prisma.receipt.findMany({
      where: { order: { shopId: branch.id, status: { not: "CANCELED" } } },
      select: {
        id: true,
        receiptNumber: true,
        generatedAt: true,
        data: true,
        order: {
          select: {
            status: true, orderNumber: true,
            customerName: true,
            items: { select: { productId: true, quantity: true, product: { select: { name: true } } } },
          },
        },
      },
      orderBy: { generatedAt: "desc" },
      take: 300,
    }),
    prisma.branchStockMovement.findMany({
      where: { shopId: branch.id, reference: { startsWith: "STOCK-DEDUCTION:" }, quantityDelta: { lt: 0 } },
      select: { quantityDelta: true, product: { select: { lastBuyingPrice: true } } },
      take: 5000,
    }),
    prisma.branchReceiptStockReview.findMany({
      where: { shopId: branch.id },
      select: { receiptId: true, status: true, note: true, acknowledgedAt: true, items: { select: { productId: true, action: true } } },
    }),
    prisma.branchStockMovement.findMany({
      where: { shopId: branch.id, type: "SALE" },
      select: { productId: true },
      distinct: ["productId"],
      take: 5000,
    }),
  ]);
  const receiptAllocationMovements = await prisma.branchStockMovement.findMany({
    where: { shopId: branch.id, reference: { startsWith: "KIT-RECEIPT:" }, quantityDelta: { lt: 0 } },
    select: { productId: true, quantityDelta: true, reference: true, product: { select: { name: true } } },
    take: 5000,
  });
  const soldBranchProductIds = new Set(soldBranchProducts.map((movement) => movement.productId));
  const lowStockProductIds = inventory
    .filter((row) => row.quantity <= 1 && soldBranchProductIds.has(row.product.id))
    .map((row) => row.product.id);
  const salesSummary = soldItems.reduce(
    (summary, item) => {
      const quantity = item.quantity;
      const revenue = quantity * Number(item.sellingPrice);
      const cost = quantity * Number(item.product.lastBuyingPrice ?? 0);
      return {
        unitsSold: summary.unitsSold + quantity,
        revenue: summary.revenue + revenue,
        estimatedCost: summary.estimatedCost + cost,
      };
    },
    { unitsSold: 0, revenue: 0, estimatedCost: 0 },
  );
  const approvedLossSummary = approvedLossMovements.reduce(
    (summary, movement) => ({
      units: summary.units + Math.abs(movement.quantityDelta),
      value: summary.value + Math.abs(movement.quantityDelta) * Number(movement.product.lastBuyingPrice ?? 0),
    }),
    { units: 0, value: 0 },
  );
  const inventorySummary = inventory.reduce(
    (summary, row) => ({
      units: summary.units + row.quantity,
      cost: summary.cost + row.quantity * Number(row.product.lastBuyingPrice ?? 0),
      sellingValue: summary.sellingValue + row.quantity * Number(row.product.sellingPrice),
      lowStockProducts: summary.lowStockProducts + (lowStockProductIds.includes(row.product.id) ? 1 : 0),
    }),
    { units: 0, cost: 0, sellingValue: 0, lowStockProducts: 0 },
  );
  const expectedDeliverySummary = pendingRequests
    .filter((request) => request.status === "APPROVED")
    .reduce((summary, request) => ({ deliveries: summary.deliveries + 1, units: summary.units + request.quantity }), { deliveries: 0, units: 0 });
  const allocationByReceipt = new Map<string, Map<string, { quantity: number; name: string }>>();
  for (const movement of receiptAllocationMovements) {
    const receiptId = movement.reference?.replace("KIT-RECEIPT:", "").split(":")[0];
    if (!receiptId) continue;
    const allocations = allocationByReceipt.get(receiptId) ?? new Map<string, { quantity: number; name: string }>();
    const prior = allocations.get(movement.productId);
    allocations.set(movement.productId, { quantity: (prior?.quantity ?? 0) + Math.abs(movement.quantityDelta), name: movement.product.name });
    allocationByReceipt.set(receiptId, allocations);
  }
  const separatelyReviewed = new Set((await prisma.nairobiReceiptStockAllocation.findMany({
    where: { shopId: branch.id, receiptId: { in: receiptLedger.map(r => r.id) } }, select: { receiptId: true },
  })).map(entry => entry.receiptId));
  const receiptChecks = receiptLedger.filter(receipt => !separatelyReviewed.has(receipt.id) && !stockDeductionBlock(receipt)).map((receipt) => {
    const expected = new Map<string, { quantity: number; name: string }>();
    for (const item of receipt.order.items) {
      const prior = expected.get(item.productId);
      expected.set(item.productId, { quantity: (prior?.quantity ?? 0) + item.quantity, name: item.product.name });
    }
    const allocated = allocationByReceipt.get(receipt.id);
    const allocatedItems = allocated ?? new Map<string, { quantity: number; name: string }>();
    const matched = Boolean(allocated) && allocatedItems.size === expected.size && [...expected].every(([productId, item]) => allocatedItems.get(productId)?.quantity === item.quantity);
    const review = receiptStockReviews.find((review) => review.receiptId === receipt.id) ?? null;
    const receiptData = receipt.data && typeof receipt.data === "object" && !Array.isArray(receipt.data)
      ? receipt.data as Record<string, unknown>
      : {};
    const resolution = receiptData.branchStockResolution && typeof receiptData.branchStockResolution === "object" && !Array.isArray(receiptData.branchStockResolution)
      ? receiptData.branchStockResolution as Record<string, unknown>
      : {};
    const allocatedFromNairobi = resolution.source === "NAIROBI" && review?.status === "ACCEPTED" && !allocated;
    // An accepted review is a final administrator decision. The receipt should
    // leave the action queue even where the original catalogue lines differ.
    const reviewClosed = review?.status === "ACCEPTED" && (review?.items.length ?? 0) >= allocatedItems.size;
    const status: "WAITING" | "MATCHED" | "REVIEW" = allocatedFromNairobi
      ? "MATCHED"
      : !allocated
      ? "WAITING"
      : matched || reviewClosed
        ? "MATCHED"
        : "REVIEW";
    return {
      id: receipt.id,
      number: receipt.receiptNumber ?? receipt.order.orderNumber,
      customer: receipt.order.customerName,
      generatedAt: receipt.generatedAt,
      expectedUnits: [...expected.values()].reduce((total, item) => total + item.quantity, 0),
      allocatedUnits: [...allocatedItems.values()].reduce((total, item) => total + item.quantity, 0),
      expectedItems: [...expected.values()].map((item) => `${item.name} × ${item.quantity}`).join(", "),
      allocatedItems: allocated ? [...allocatedItems.values()].map((item) => `${item.name} × ${item.quantity}`).join(", ") : "No stock deduction yet",
      allocatedProductItems: allocated ? [...allocated.entries()].map(([productId, item]) => ({ productId, name: item.name, quantity: item.quantity })) : [],
      status,
      review,
      allocatedFromNairobi,
    };
  });
  const reconciliation = {
    matched: receiptChecks.filter((check) => check.status === "MATCHED").length,
    waiting: receiptChecks.filter((check) => check.status === "WAITING").length,
    review: receiptChecks.filter((check) => check.status === "REVIEW").length,
  };
  const stockTakeItems = await prisma.branchStockTakeItem.findMany({
    where: { stockTakeId: { in: pendingStockTakes.map((take) => take.id) } },
  });
  const pendingProducts = await prisma.product.findMany({
    where: { id: { in: pendingRequests.flatMap(request => request.productId ? [request.productId] : []) } },
    select: { id: true, name: true, sku: true },
  });
  const pendingStock = pendingRequests.map((request) => ({
    id: request.id,
    quantity: request.quantity,
    note: request.note,
    status: request.status,
    createdAt: request.createdAt,
    updatedAt: request.updatedAt,
    requestedName: request.requestedName,
    buyingPrice: request.buyingPrice,
    product: pendingProducts.find(
      (product) => product.id === request.productId,
    ) ?? { id: request.productId ?? "", name: request.requestedName ?? "Stock item", sku: "" },
  }));

  return (
    <main className="space-y-6">
      {role === "ADMIN" && <CancelledStockReturns shopId={branch.id} />}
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
      <section className="rounded-3xl border border-cyan-400/25 bg-slate-900/70 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-300">Stock control intelligence</p>
            <h2 className="mt-1 text-xl font-semibold text-white">Sales, margin and receipt-to-stock checks</h2>
            <p className="mt-1 text-sm text-slate-400">A receipt is safe only when its exact product quantities are deducted from branch stock.</p>
          </div>
          <Link href={receiptsHref} className="rounded-xl border border-cyan-300/40 px-4 py-2 text-sm font-semibold text-cyan-200 hover:bg-cyan-300/10">Review sales & receipts</Link>
        </div>
        <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
          {[
            ["Units sold", salesSummary.unitsSold.toLocaleString(), "text-white"],
            ["Sales revenue", `KES ${salesSummary.revenue.toLocaleString()}`, "text-emerald-300"],
            ["Estimated gross profit", `KES ${(salesSummary.revenue - salesSummary.estimatedCost).toLocaleString()}`, "text-emerald-300"],
            ["Approved stock loss", `KES ${approvedLossSummary.value.toLocaleString()}`, approvedLossSummary.value > 0 ? "text-rose-300" : "text-emerald-300"],
            ["Receipts needing action", String(reconciliation.waiting + reconciliation.review), reconciliation.waiting + reconciliation.review ? "text-amber-300" : "text-emerald-300"],
          ].map(([label, value, color]) => <div key={label} className="rounded-2xl bg-slate-950/80 p-4"><p className="text-xs uppercase tracking-wide text-slate-400">{label}</p><p className={`mt-2 text-xl font-semibold ${color}`}>{value}</p></div>)}
        </div>
        <div className="mt-3 rounded-2xl border border-white/10 bg-slate-950/55 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-cyan-300">Inventory position</p>
              <p className="mt-1 text-sm text-slate-400">Available branch stock only. Expected deliveries are shown separately until staff accept them.</p>
            </div>
            <p className="text-sm text-slate-400">{inventory.length} stocked SKUs</p>
          </div>
          <div className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
            {[
              ["Items in stock", inventorySummary.units.toLocaleString(), "text-white"],
              ["Stock at cost", `KES ${inventorySummary.cost.toLocaleString()}`, "text-cyan-200"],
              ["Expected selling value", `KES ${inventorySummary.sellingValue.toLocaleString()}`, "text-emerald-300"],
              ["Potential stock margin", `KES ${(inventorySummary.sellingValue - inventorySummary.cost).toLocaleString()}`, "text-emerald-300"],
              ["Low-stock products", String(inventorySummary.lowStockProducts), inventorySummary.lowStockProducts ? "text-amber-300" : "text-emerald-300"],
              ["Expected deliveries", expectedDeliverySummary.deliveries ? `${expectedDeliverySummary.deliveries} · ${expectedDeliverySummary.units} units` : "None", expectedDeliverySummary.deliveries ? "text-amber-300" : "text-emerald-300"],
            ].map(([label, value, color]) => <div key={label} className="rounded-xl bg-slate-900/80 p-3"><p className="text-xs uppercase tracking-wide text-slate-400">{label}</p><p className={`mt-2 text-lg font-semibold ${color}`}>{value}</p></div>)}
          </div>
        </div>
        <div className="mt-4 grid gap-3 text-sm md:grid-cols-3">
          <p className="rounded-xl border border-emerald-400/20 bg-emerald-400/5 p-3 text-emerald-200"><strong>{reconciliation.matched}</strong> receipts closed or fully matched to stock deduction</p>
          <p className="rounded-xl border border-amber-400/20 bg-amber-400/5 p-3 text-amber-200"><strong>{reconciliation.waiting}</strong> receipts waiting for approved stock deduction</p>
          <p className="rounded-xl border border-rose-400/20 bg-rose-400/5 p-3 text-rose-200"><strong>{reconciliation.review}</strong> receipts have a quantity or item mismatch</p>
        </div>
        {approvedLossSummary.units > 0 ? <p className="mt-3 text-sm text-rose-200">Approved loss, damage, exchange and fault requests have removed <strong>{approvedLossSummary.units}</strong> units at an estimated cost of <strong>KES {approvedLossSummary.value.toLocaleString()}</strong>. This is separated from sales margin for review.</p> : null}
        <ReceiptStockReviewPanel adminAllocation={role === "ADMIN" && /nairobi/i.test(branch.name + " " + branch.location)} branchId={branch.id} checks={receiptChecks} products={products.map((product) => ({ id: product.id, name: product.name, sku: product.sku }))} allowNairobiAllocation={!/nairobi/i.test(`${branch.name} ${branch.location || ""}`)} />
      </section>
      {role === "ADMIN" && /mombasa/i.test(`${branch.name} ${branch.location || ""}`) ? <TransferToNairobi branchId={branch.id} stock={inventory} /> : null}
      {(role === "ADMIN" || role === "SUPERVISOR") && /nairobi/i.test(`${branch.name} ${branch.location || ""}`) ? <NairobiAllocationReview branchId={branch.id} /> : null}
      <BranchInventoryPanel
        branchId={branch.id}
        initialRows={inventory}
        products={products}
        movements={movements}
        lowStockProductIds={lowStockProductIds}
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
