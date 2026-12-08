import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { syncBranchSaleStock } from "@/lib/branchInventory";
import { resolveTargetUserId } from "@/lib/resolveTargetUser";

const bodySchema = z.object({
  receiptId: z.string().min(1),
  items: z.array(z.object({ productId: z.string().min(1), quantity: z.coerce.number().int().min(1).max(100000) })).min(1),
});

async function access(req: Request, shopId: string) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth;
  const identity = await resolveTargetUserId(req, { allowedImpersonationRoles: ["ADMIN", "SUPERVISOR"] });
  const actorId = identity.resolvedUserId ?? await getActorId();
  if (!actorId) return { ok: false as const, res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const privileged = (auth.role === "ADMIN" || auth.role === "SUPERVISOR") && identity.resolvedUserId === identity.actorId;
  if (!privileged && !await prisma.userShop.findUnique({ where: { userId_shopId: { userId: actorId, shopId } }, select: { id: true } })) {
    return { ok: false as const, res: NextResponse.json({ error: "You are not assigned to this branch" }, { status: 403 }) };
  }
  return { ok: true as const, actorId, privileged };
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: shopId } = await params;
  const gate = await access(_, shopId); if (!gate.ok) return gate.res;
  const allocated = await prisma.branchStockMovement.findMany({ where: { shopId, reference: { startsWith: "KIT-RECEIPT:" } }, select: { reference: true }, distinct: ["reference"] });
  const allocatedIds = allocated.map(row => row.reference?.replace("KIT-RECEIPT:", "").split(":")[0]).filter((value): value is string => Boolean(value));
  const receipts = await prisma.receipt.findMany({
    where: {
      order: { shopId, status: { not: "CANCELED" }, ...(gate.privileged ? {} : { OR: [{ attendantId: gate.actorId }] }) },
      ...(gate.privileged ? {} : { issuedById: gate.actorId }),
      id: { notIn: allocatedIds },
    },
    select: {
      id: true,
      receiptNumber: true,
      generatedAt: true,
      order: {
        select: {
          orderNumber: true,
          customerName: true,
          items: {
            select: {
              productId: true,
              quantity: true,
              product: { select: { id: true, name: true, sku: true, sellingPrice: true } },
            },
          },
        },
      },
    },
    orderBy: { generatedAt: "desc" }, take: 100,
  });
  const stock = await prisma.branchInventory.findMany({
    where: { shopId, quantity: { gt: 0 } }, include: { product: { select: { id: true, name: true, sku: true } } }, orderBy: { product: { name: "asc" } },
  });
  return NextResponse.json({ receipts, products: stock.map(row => ({ ...row.product, available: row.quantity })) });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: shopId } = await params;
  const gate = await access(req, shopId); if (!gate.ok) return gate.res;
  const parsed = bodySchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const receipt = await prisma.receipt.findFirst({
    where: { id: parsed.data.receiptId, order: { shopId, status: { not: "CANCELED" }, ...(gate.privileged ? {} : { attendantId: gate.actorId }) }, ...(gate.privileged ? {} : { issuedById: gate.actorId }) },
    select: { id: true, receiptNumber: true, order: { select: { orderNumber: true, items: { select: { productId: true, quantity: true } } } } },
  });
  if (!receipt) return NextResponse.json({ error: "This receipt is not available for your branch account" }, { status: 404 });
  const correctionReview = await prisma.branchReceiptStockReview.findFirst({
    where: {
      shopId,
      receiptId: receipt.id,
      status: { in: ["RETURNED", "ACKNOWLEDGED"] },
      ...(gate.privileged ? {} : { attendantId: gate.actorId }),
    },
    include: { items: { where: { action: "RETURNED" }, select: { quantity: true } } },
  });
  const grouped = Object.values(parsed.data.items.reduce<Record<string, { productId: string; quantity: number }>>((all, item) => { all[item.productId] = { productId: item.productId, quantity: (all[item.productId]?.quantity ?? 0) + item.quantity }; return all; }, {}));
  const receiptQuantities = (correctionReview?.items.length
    ? correctionReview.items.map((item) => item.quantity)
    : receipt.order.items.map((item) => item.quantity)).sort((a, b) => a - b);
  const selectedQuantities = parsed.data.items.map((item) => item.quantity).sort((a, b) => a - b);
  // The receipt fixes the number of lines and quantities. Attendants may
  // substitute only an available branch product when the receipt product is
  // wrong or not stocked; the admin reconciliation trail records the mismatch.
  const allocationMatchesReceipt = Boolean(correctionReview) || (
    parsed.data.items.length === receiptQuantities.length &&
    receiptQuantities.every((quantity, index) => selectedQuantities[index] === quantity)
  );
  if (!allocationMatchesReceipt) {
    return NextResponse.json(
      {
        error: "Stock quantities must exactly match the printed receipt. You may select only available branch stock to replace a wrong receipt product.",
      },
      { status: 409 },
    );
  }
  try {
    await prisma.$transaction(async tx => {
      const alreadyAllocated = await tx.branchStockMovement.findFirst({ where: { shopId, reference: `KIT-RECEIPT:${receipt.id}` }, select: { id: true } });
      if (alreadyAllocated && !correctionReview) throw new Error("This receipt has already been allocated to branch stock.");
      const stockRows = await tx.branchInventory.findMany({
        where: { shopId, productId: { in: grouped.map((item) => item.productId) } },
        select: { productId: true, quantity: true },
      });
      const availableByProduct = new Map(stockRows.map((row) => [row.productId, row.quantity]));
      const unavailable = grouped.find((item) => (availableByProduct.get(item.productId) ?? 0) < item.quantity);
      if (unavailable) throw new Error("The selected stock product is unavailable or does not have enough quantity. Choose an available product and try again.");
      const reference = correctionReview
        ? `KIT-RECEIPT:${receipt.id}:CORRECTION:${correctionReview.id}`
        : `KIT-RECEIPT:${receipt.id}`;
      for (const item of grouped) await syncBranchSaleStock(tx, { shopId, productId: item.productId, quantity: item.quantity, reference, actorId: gate.actorId });
      if (correctionReview) await tx.branchReceiptStockReview.update({ where: { id: correctionReview.id }, data: { status: "ACKNOWLEDGED", acknowledgedAt: new Date() } });
    });
    return NextResponse.json({ ok: true, receiptId: receipt.id, reference: receipt.receiptNumber ?? receipt.order.orderNumber });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Could not allocate receipt stock" }, { status: 400 }); }
}
