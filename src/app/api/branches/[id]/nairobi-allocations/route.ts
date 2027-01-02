import { benjaminNairobiBranch } from "@/lib/nairobiReceiptAccess";
import { stockDeductionBlock } from "@/lib/receiptStockEligibility";
import { NextResponse } from "next/server";
import { z } from "zod";
import { Prisma } from "@prisma/client";
import { requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { resolveTargetUserId } from "@/lib/resolveTargetUser";
import { isDeliveryFeeLabel } from "@/lib/supportPricing";
import { isNairobiStockPilotReceipt, validateNairobiAllocation } from "@/lib/nairobiStockAllocation";

import { allocationLines } from "@/lib/nairobiStockReview";
const input = z.object({
  receiptId: z.string().min(1).max(200),
  kitIds: z.array(z.string()).max(200).default([]), lines: allocationLines, retryVersion: z.string().datetime().optional(),
});

async function gate(req: Request, shopId: string) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth;
  const identity = await resolveTargetUserId(req, { allowedImpersonationRoles: ["ADMIN", "SUPERVISOR"] });
  const actorId = identity.actorId;
  const userId = identity.resolvedUserId;
  if (!actorId || !userId) return { ok: false as const, res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const shop = await prisma.shop.findFirst({ where: { id: shopId, platform: "POS", isActive: true }, select: { name: true, location: true } });
  if (!shop || !/nairobi/i.test(`${shop.name} ${shop.location || ""}`)) return { ok: false as const, res: NextResponse.json({ error: "Nairobi branch not found" }, { status: 404 }) };
  const retry = new URL(req.url).searchParams.get("retry") === "1";
  // An admin working directly on the branch page acts as themselves.
  if (auth.role === "ADMIN" && actorId === userId && new URL(req.url).searchParams.get("branch") === "1") {
    return { ok: true as const, actorId, userId, privileged: true, directAdmin: true, retry, assignedReceiver: false };
  }
  if (retry && (actorId !== userId || !await prisma.userShop.findUnique({ where: { userId_shopId: { userId, shopId } } }))) return { ok: false as const, res: NextResponse.json({error:"Branch assignment required."},{status:403}) };
  const full = process.env.NAIROBI_STOCK_ALLOCATION_ENABLED === "true";
  const branchAccess = new URL(req.url).searchParams.get("branch") === "1" && (actorId === userId || auth.role === "ADMIN") && Boolean(await prisma.userShop.findUnique({where:{userId_shopId:{userId,shopId}}}));
  const assignedReceiver = branchAccess || !full && (actorId === userId || auth.role === "ADMIN") && (await benjaminNairobiBranch(userId))?.id === shopId;
  if (!retry && !full && !assignedReceiver && !process.env.NAIROBI_STOCK_PILOT_RECEIPT) {
    return { ok: false as const, res: NextResponse.json({ error: "Nairobi stock allocation is not enabled yet." }, { status: 503 }) };
  }
  const privileged = !retry && !assignedReceiver && (auth.role === "ADMIN" || auth.role === "SUPERVISOR") && actorId === userId;
  return { ok: true as const, actorId, userId, privileged, directAdmin: false, retry, assignedReceiver };
}

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: shopId } = await params;
  const auth = await gate(req, shopId);
  if (!auth.ok) return auth.res;
  const receiptId = new URL(req.url).searchParams.get("receiptId")?.trim();
  if (!receiptId) return NextResponse.json({ error: "Select a receipt." }, { status: 400 });
  const receipt = await prisma.receipt.findFirst({
    where: { id: receiptId, order: { status: { not: "CANCELED" }, ...(auth.directAdmin ? { shopId } : { OR: [{ shopId }, { shop: { platform: { not: "POS" } } }] }) }, ...(auth.privileged ? {} : { OR: [{ issuedById: auth.userId }, { order: { attendantId: auth.userId } }] }) },
    select: { id: true, data: true, receiptNumber: true, order: { select: { status: true, orderNumber: true, customerName: true, items: { select: { id: true, quantity: true, productId: true, product: { select: { name: true } } } } } } },
  });
  if (!receipt) return NextResponse.json({ error: "Receipt is not available for Nairobi stock allocation." }, { status: 404 });
  if (process.env.NAIROBI_STOCK_ALLOCATION_ENABLED !== "true" && !auth.directAdmin && !auth.retry && !auth.assignedReceiver && !isNairobiStockPilotReceipt(receipt.receiptNumber, receipt.order.orderNumber)) return NextResponse.json({ error: "Nairobi stock allocation is not enabled for this receipt." }, { status: 403 });
  const blocked = stockDeductionBlock(receipt);
  if (blocked) return NextResponse.json({ error: blocked }, { status: 409 });
  const [stock, allocation, movement] = await Promise.all([
    prisma.branchInventory.findMany({ where: { shopId, quantity: { gt: 0 } }, select: { quantity: true, product: { select: { id: true, name: true, sku: true } } }, orderBy: { product: { name: "asc" } } }),
    prisma.nairobiReceiptStockAllocation.findUnique({ where: { receiptId }, select: { id: true, lines: true, reviewStatus: true, shopId: true, updatedAt: true, reviewNote: true } }),
    prisma.branchStockMovement.findFirst({ where: { shopId, OR: [{ reference: { startsWith: `KIT-RECEIPT:${receiptId}` } }, { reference: `RECEIPT:${receipt.receiptNumber || receipt.order.orderNumber}` }], type: "SALE", quantityDelta: { lt: 0 } }, select: { id: true } }),
  ]);
  if (auth.retry && (allocation?.reviewStatus !== "REJECTED" || allocation.shopId !== shopId)) return NextResponse.json({error:"Reallocation no longer required."},{status:409});
  const partial = allocation?.reviewStatus === "PARTIAL" && allocation.shopId === shopId && !auth.retry;
  const auto = partial ? allocationLines.parse(allocation.lines) : [];
  const items = receipt.order.items.filter(i=>!auto.some(line=>line.receiptLineId===i.id));
  return NextResponse.json({ partial, retryVersion: auth.retry || partial ? allocation?.updatedAt : undefined, reason: auth.retry ? allocation?.reviewNote : undefined, receipt: { ...receipt, order:{...receipt.order,items}, data: undefined }, stock, allocated: Boolean((allocation && !auth.retry && !partial) || movement) }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: shopId } = await params;
  const auth = await gate(req, shopId);
  if (!auth.ok) return auth.res;
  const parsed = input.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the receipt and allocation details." }, { status: 400 });
  try {
    const result = await prisma.$transaction(async (tx) => {
      // A receipt row lock serializes this action with concurrent submissions.
      await tx.$queryRaw`SELECT id FROM "Receipt" WHERE id = ${parsed.data.receiptId} FOR UPDATE`;
      const receipt = await tx.receipt.findFirst({
        where: { id: parsed.data.receiptId, order: { status: { not: "CANCELED" }, ...(auth.directAdmin ? { shopId } : { OR: [{ shopId }, { shop: { platform: { not: "POS" } } }] }) }, ...(auth.privileged ? {} : { OR: [{ issuedById: auth.userId }, { order: { attendantId: auth.userId } }] }) },
        select: { id: true, issuedById: true, data: true, receiptNumber: true, order: { select: { attendantId: true, status: true, orderNumber: true, items: { select: { id: true, quantity: true, product: { select: { name: true } } } } } } },
      });
      if (!receipt) throw new Error("Receipt not found for this branch and account.");
      if (process.env.NAIROBI_STOCK_ALLOCATION_ENABLED !== "true" && !auth.directAdmin && !auth.retry && !auth.assignedReceiver && !isNairobiStockPilotReceipt(receipt.receiptNumber, receipt.order.orderNumber)) throw new Error("Nairobi stock allocation is not enabled for this receipt.");
      const blocked = stockDeductionBlock(receipt);
      if (blocked) throw new Error(blocked);
      const existing = await tx.nairobiReceiptStockAllocation.findUnique({ where: { receiptId: receipt.id }, select: { id: true, lines: true, reviewStatus: true, shopId: true, updatedAt: true } });
      if (auth.retry && (existing?.reviewStatus !== "REJECTED" || existing.shopId !== shopId || parsed.data.retryVersion !== existing.updatedAt.toISOString())) throw new Error("Allocation changed. Reload the receipt.");
      const partial = existing?.reviewStatus === "PARTIAL" && existing.shopId === shopId && !auth.retry && parsed.data.retryVersion === existing.updatedAt.toISOString();
      const auto = partial ? allocationLines.parse(existing.lines) : [];
      if (existing && !auth.retry && !partial) throw new Error("This receipt has already been allocated. Contact an administrator for a correction.");
      // Automatic branch deductions and the older Mombasa-style workflow use
      // this reference; refuse a second deduction rather than guessing a match.
      const existingMovement = await tx.branchStockMovement.findFirst({ where: { shopId, OR: [
        { reference: { startsWith: `KIT-RECEIPT:${receipt.id}` } },
        { reference: `RECEIPT:${receipt.receiptNumber || receipt.order.orderNumber}` },
      ], type: "SALE", quantityDelta: { lt: 0 } }, select: { id: true } });
      if (existingMovement) throw new Error("Stock has already been deducted for this receipt. Ask an administrator to review it.");
      const receiptLines = receipt.order.items.filter((item) => !isDeliveryFeeLabel(item.product.name)).map((item) => ({ id: item.id, quantity: item.quantity }));
      const remaining = receiptLines.filter(i=>!auto.some(line=>line.receiptLineId===i.id));
      for (const item of remaining) {
        if (!parsed.data.kitIds.includes(item.id)) continue;
        const parts = parsed.data.lines.filter(l=>l.receiptLineId===item.id);
        if (!parts.length || parts.some(p=>p.quantity % item.quantity !== 0)) throw new Error("Enter whole component quantities for each kit sold.");
        item.quantity = parts.reduce((sum,p)=>sum+p.quantity,0);
      }
      const checked = validateNairobiAllocation(remaining, parsed.data.lines);
      const combined = allocationLines.parse([...auto,...parsed.data.lines]);
      if (!checked.complete) throw new Error("Account for the full quantity of every receipt item before saving.");
      const reference = `NAIROBI-RECEIPT:${receipt.id}`;
      for (const item of checked.deductions) {
        const changed = await tx.branchInventory.updateMany({ where: { shopId, productId: item.productId, quantity: { gte: item.quantity } }, data: { quantity: { decrement: item.quantity } } });
        if (changed.count !== 1) throw new Error("An internal item is unavailable or has insufficient stock. Refresh and try again.");
        const damaged = parsed.data.lines.filter((line) => line.source === "DAMAGED" && line.productId?.trim() === item.productId);
        const damagedQuantity = damaged.reduce((sum, line) => sum + line.quantity, 0);
        const saleQuantity = item.quantity - damagedQuantity;
        if (saleQuantity > 0) await tx.branchStockMovement.create({ data: { shopId, productId: item.productId, quantityDelta: -saleQuantity, type: "SALE", reference, actorId: auth.actorId, note: "Nairobi receipt allocation" } });
        // Damaged stock stays deducted if the associated sale is cancelled.
        if (damagedQuantity > 0) await tx.branchStockMovement.create({ data: { shopId, productId: item.productId, quantityDelta: -damagedQuantity, type: "ADJUSTMENT", reference: `NAIROBI-DAMAGE:${receipt.id}`, actorId: auth.actorId, note: `Damaged: ${damaged.map((line) => line.note).filter(Boolean).join("; ").slice(0, 450)}` } });
      }
      const allocation = existing ? await tx.nairobiReceiptStockAllocation.update({
        where: { id: existing.id, reviewStatus: existing.reviewStatus, updatedAt: existing.updatedAt },
        data: { lines: combined as Prisma.InputJsonValue, submittedBy: auth.actorId, reviewStatus: "PENDING", reviewedAt: null, reviewedBy: null, reviewNote: null },
      }) : await tx.nairobiReceiptStockAllocation.create({ data: { receiptId: receipt.id, shopId, lines: combined as Prisma.InputJsonValue, submittedBy: auth.actorId } });
      await tx.actionLog.create({ data: { actorId: auth.actorId, entity: "NairobiReceiptStockAllocation", entityId: allocation.id, action: auth.retry ? "RESUBMIT" : "SUBMIT", after: { receiptId: receipt.id, shopId, staffId: receipt.order.attendantId || receipt.issuedById || auth.userId, directAdmin: auth.directAdmin, lines: combined } as Prisma.InputJsonValue } });
      return { id: allocation.id, receiptId: receipt.id, status: allocation.reviewStatus };
    });
    return NextResponse.json({ ok: true, allocation: result }, { status: 201 });
  } catch (error) {
    console.error("[nairobi-allocation] failed", error);
    const message = error instanceof Error && !(error instanceof Prisma.PrismaClientKnownRequestError) ? error.message : "Could not save the allocation. Please retry.";
    return NextResponse.json({ error: message }, { status: 409 });
  }
}
