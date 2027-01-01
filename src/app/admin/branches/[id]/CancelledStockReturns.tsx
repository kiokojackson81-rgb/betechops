import { revalidatePath } from "next/cache";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export function pendingStockReturns(shopId: string) {
  return {
    shopId, returnReviewedAt: null, quantityDelta: { gt: 0 }, type: "ADJUSTMENT" as const,
    OR: ["KIT", "NAIROBI"].map(source => ({ reference: { startsWith: source + "-RECEIPT-CANCEL:" } })),
  };
}

export async function reviewStockReturn(shopId: string, id: string) {
  "use server";
  const session = await auth();
  if (session?.user?.role !== "ADMIN" || !session.user.id) throw new Error("Admin review required.");
  const actorId = session.user.id;
  await prisma.$transaction(async tx => {
    const result = await tx.branchStockMovement.updateMany({
      where: { ...pendingStockReturns(shopId), id },
      data: { returnReviewedAt: new Date(), returnReviewedBy: actorId },
    });
    if (result.count === 1) {
      await tx.actionLog.create({ data: {
        entity: "BranchStockMovement", entityId: id, action: "REVIEW_CANCELLED_STOCK_RETURN", actorId, after: { shopId },
      } });
    }
  });
  revalidatePath("/admin/branches/" + shopId);
}

export default async function CancelledStockReturns({ shopId }: { shopId: string }) {
  const rows = await prisma.branchStockMovement.findMany({
    where: pendingStockReturns(shopId), orderBy: { createdAt: "asc" },
    select: { id: true, quantityDelta: true, note: true, createdAt: true, product: { select: { name: true, sku: true } } },
  });
  if (!rows.length) return null;
  return <section className="rounded-2xl border border-amber-400/40 bg-slate-900 p-5">
    <h2 className="text-lg font-semibold text-amber-200">Cancelled receipts · {rows.length} stock returns awaiting review</h2>
    <p className="mt-1 text-sm text-slate-300">These units are already back in available stock. Verify each return against the receipt before marking it reviewed.</p>
    <ul className="mt-3 divide-y divide-white/10">
      {rows.map(row => <li key={row.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
        <div><strong>{row.product.name} × {row.quantityDelta}</strong> · {row.product.sku}
          <p className="text-sm text-slate-300">{row.note} · {row.createdAt.toLocaleString("en-KE", { timeZone: "Africa/Nairobi" })}</p>
        </div>
        <form action={reviewStockReturn.bind(null, shopId, row.id)}>
          <button className="rounded-lg bg-amber-300 px-3 py-2 text-sm font-semibold text-slate-950">Mark reviewed</button>
        </form>
      </li>)}
    </ul>
  </section>;
}
