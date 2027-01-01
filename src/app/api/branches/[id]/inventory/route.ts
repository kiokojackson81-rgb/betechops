import { stockDeductionBlock } from "@/lib/receiptStockEligibility";
import { deliveryReceiver } from "@/lib/branchDelivery";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { recordBranchStockMovement, syncBranchSaleStock } from "@/lib/branchInventory";

const movementSchema = z.object({
  productId: z.string().min(1).optional(),
  manualProduct: z.object({ name: z.string().trim().min(2).max(255), sku: z.string().trim().max(80).optional(), sellingPrice: z.coerce.number().min(0).max(10000000), buyingPrice: z.coerce.number().min(0).max(10000000).optional() }).optional(),
  quantity: z.coerce.number().int().min(1).max(100000),
  setQuantity: z.coerce.number().int().min(0).max(100000).optional(),
  type: z.enum(["RECEIVE", "ADJUSTMENT", "TRANSFER_IN", "TRANSFER_OUT", "SALE"]),
  receiptNumber: z.string().trim().max(120).optional(),
  note: z.string().trim().max(500).optional(),
  lossReason: z.enum(["DAMAGE", "DEFECTIVE", "LOSS", "THEFT_SUSPECTED"]).optional(),
  buyingPrice: z.coerce.number().min(0).max(10000000).optional(),
  sellingPrice: z.coerce.number().min(0).max(10000000).optional(),
});

async function getBranch(id: string) {
  return prisma.shop.findFirst({ where: { id, platform: "POS", isActive: true }, select: { id: true } });
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const { id } = await params;
  if (!await getBranch(id)) return NextResponse.json({ error: "Branch not found" }, { status: 404 });
  const rows = await prisma.branchInventory.findMany({
    where: { shopId: id },
    include: { product: { select: { id: true, name: true, sku: true, sellingPrice: true } } },
    orderBy: [{ quantity: "asc" }, { product: { name: "asc" } }],
  });
  return NextResponse.json({ items: rows });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const { id } = await params;
  if (!await getBranch(id)) return NextResponse.json({ error: "Branch not found" }, { status: 404 });
  const parsed = movementSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  let product = parsed.data.productId ? await prisma.product.findUnique({ where: { id: parsed.data.productId }, select: { id: true } }) : null;
  if (!product && parsed.data.manualProduct) {
    const rawSku = parsed.data.manualProduct.sku || `MANUAL-${Date.now().toString(36).toUpperCase()}`;
    let sku = rawSku.toUpperCase().replace(/[^A-Z0-9-]/g, "-"); let suffix = 1;
    while (await prisma.product.findUnique({ where: { sku }, select: { id: true } })) { sku = `${rawSku}-${suffix++}`; }
    product = await prisma.product.create({ data: { sku, name: parsed.data.manualProduct.name, category: "pos", sellingPrice: parsed.data.manualProduct.sellingPrice, lastBuyingPrice: parsed.data.manualProduct.buyingPrice, isActive: true } });
  }
  if (!product) return NextResponse.json({ error: "Choose a product or add a manual item" }, { status: 400 });
  try {
    const actorId = await getActorId();
    const isPrivileged = auth.role === "ADMIN" || auth.role === "SUPERVISOR";
    const assigned = actorId ? await prisma.userShop.findUnique({ where: { userId_shopId: { userId: actorId, shopId: id } }, select: { id: true } }) : null;
    if (!isPrivileged && !assigned) return NextResponse.json({ error: "You are not assigned to this branch" }, { status: 403 });
    if (!isPrivileged && parsed.data.type !== "SALE") return NextResponse.json({ error: "Only supervisors can receive, transfer, or adjust branch stock" }, { status: 403 });
    if (parsed.data.type === "SALE" && !parsed.data.receiptNumber) return NextResponse.json({ error: "Receipt number is required for a stock deduction" }, { status: 400 });
    if (parsed.data.lossReason && (!isPrivileged || !parsed.data.note)) return NextResponse.json({ error: "Damage, defect, loss, and theft records require a supervisor note" }, { status: 400 });
    if ((parsed.data.buyingPrice !== undefined || parsed.data.sellingPrice !== undefined) && !isPrivileged) return NextResponse.json({ error: "Only admin can set stock prices" }, { status: 403 });
    if (isPrivileged && (parsed.data.buyingPrice !== undefined || parsed.data.sellingPrice !== undefined)) await prisma.product.update({ where: { id: product.id }, data: { ...(parsed.data.buyingPrice !== undefined ? { lastBuyingPrice: parsed.data.buyingPrice } : {}), ...(parsed.data.sellingPrice !== undefined ? { sellingPrice: parsed.data.sellingPrice } : {}) } });
    // Stock entered by admin is not available until the assigned branch staff
    // confirms physical receipt. This prevents unverified deliveries from
    // inflating the balance.
    if (isPrivileged && parsed.data.type === "RECEIVE" && parsed.data.setQuantity === undefined) {
      const policy = await deliveryReceiver(id);
      const receiver = policy.restricted ? policy : await prisma.userShop.findFirst({
        where: { shopId: id, roleAtShop: "ATTENDANT", user: { isActive: true } },
        select: { userId: true },
      });
      if (!receiver?.userId) {
        return NextResponse.json(
          { error: policy.restricted ? "Assign Benjamin to Nairobi before sending stock." : "Assign an active branch attendant before sending stock for acceptance." },
          { status: 400 },
        );
      }
      const request = await prisma.branchStockRequest.create({ data: { shopId: id, productId: product.id, quantity: parsed.data.quantity, status: "APPROVED", requestedById: receiver.userId, approvedById: actorId, approvedAt: new Date(), note: parsed.data.note || "Admin stock entry awaiting staff confirmation" } });
      return NextResponse.json({ ok: true, pendingConfirmation: true, request });
    }
    const inventory = await prisma.$transaction(async (tx) => {
      if (parsed.data.type === "SALE") {
        const number = parsed.data.receiptNumber!;
        const receipt = await tx.receipt.findFirst({
          where: { order: { shopId: id }, OR: [{ receiptNumber: number }, { order: { orderNumber: number } }] },
          select: { id: true },
        });
        if (!receipt) throw new Error("Receipt not found for this branch.");
        await tx.$queryRaw`SELECT id FROM "Receipt" WHERE id = ${receipt.id} FOR UPDATE`;
        const current = await tx.receipt.findUnique({
          where: { id: receipt.id }, select: { data: true, order: { select: { status: true } } },
        });
        if (!current) throw new Error("Receipt no longer available.");
        const blocked = stockDeductionBlock(current);
        if (blocked) throw new Error(blocked);
        if (await tx.nairobiReceiptStockAllocation.findUnique({ where: { receiptId: receipt.id } }) ||
            await tx.branchStockMovement.findFirst({ where: { shopId: id, reference: { startsWith: "KIT-RECEIPT:" + receipt.id }, type: "SALE" } })) {
          throw new Error("Receipt already allocated.");
        }
        await syncBranchSaleStock(tx, { shopId: id, productId: product.id, quantity: parsed.data.quantity, reference: `RECEIPT:${parsed.data.receiptNumber}`, actorId });
        return tx.branchInventory.findUnique({ where: { shopId_productId: { shopId: id, productId: product.id } } });
      }
      const current = await tx.branchInventory.findUnique({ where: { shopId_productId: { shopId: id, productId: product.id } }, select: { quantity: true } });
      const signedQuantity = parsed.data.setQuantity !== undefined
        ? parsed.data.setQuantity - (current?.quantity ?? 0)
        : parsed.data.type === "TRANSFER_OUT" || parsed.data.lossReason ? -parsed.data.quantity : parsed.data.quantity;
      if (!signedQuantity) return current ?? { shopId: id, productId: product.id, quantity: 0, minStockLevel: 0 };
      return recordBranchStockMovement(tx, {
        shopId: id, productId: product.id, quantityDelta: signedQuantity, type: parsed.data.type, note: parsed.data.lossReason ? `[${parsed.data.lossReason}] ${parsed.data.note}` : (parsed.data.note || null), actorId,
      });
    });
    return NextResponse.json({ ok: true, inventory });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update branch stock" }, { status: 400 });
  }
}
