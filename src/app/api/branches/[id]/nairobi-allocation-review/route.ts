import { NextResponse } from "next/server";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { isBenjaminSupervisorEmail, requireRoleOrBenjamin } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { isDeliveryFeeLabel } from "@/lib/supportPricing";
import { isReceiptCancelledForSales } from "@/lib/receiptSalesEligibility";
import { stockDeductionBlock } from "@/lib/receiptStockEligibility";
import { allocationLines, reviewOwners, reviewRestriction, reviseStock, validateAmendment } from "@/lib/nairobiStockReview";

const error = (message: string, status = 409) => NextResponse.json({ error: message }, { status });
async function access(shopId: string) {
  const auth = await requireRoleOrBenjamin(["ADMIN", "SUPERVISOR"]);
  if (!auth.ok) return auth;
  const actorId = auth.session?.user?.id;
  if (!actorId) return { ok: false as const, res: error("Unauthorized", 401) };
  const shop = await prisma.shop.findFirst({ where: { id: shopId, platform: "POS", isActive: true }, select: { name: true, location: true } });
  if (!shop || !/nairobi/i.test(shop.name + " " + shop.location)) return { ok: false as const, res: error("Nairobi branch not found", 404) };
  if (auth.role !== "ADMIN") {
    const assigned = await prisma.userShop.findUnique({ where: { userId_shopId: { userId: actorId, shopId } }, select: { id: true } });
    if (!assigned) return { ok: false as const, res: error("Not assigned to this branch", 403) };
  }
  return { ok: true as const, actorId, admin: auth.role === "ADMIN" };
}

const receiptSelect = {
  id: true, issuedById: true, receiptNumber: true, data: true,
  order: { select: { orderNumber: true, customerName: true, attendantId: true, status: true,
    items: { select: { id: true, quantity: true, product: { select: { name: true } } } } } },
} as const;
type Params = { params: Promise<{ id: string }> };

export async function GET(_req: Request, { params }: Params) {
  const { id: shopId } = await params;
  const gate = await access(shopId);
  if (!gate.ok) return gate.res;
  const [rows, stock] = await Promise.all([
    prisma.nairobiReceiptStockAllocation.findMany({ where: { shopId }, orderBy: { updatedAt: "desc" } }),
    prisma.branchInventory.findMany({ where: { shopId }, select: { quantity: true, product: { select: { id: true, name: true, sku: true } } }, orderBy: { product: { name: "asc" } } }),
  ]);

  const [receipts, history] = await Promise.all([
    prisma.receipt.findMany({ where: { id: { in: rows.map(row => row.receiptId) } }, select: receiptSelect }),
    prisma.actionLog.findMany({
      where: { OR: [
        { entity: "NairobiReceiptStockAllocation", entityId: { in: rows.map(row => row.id) }, action: { in: ["SUBMIT", "ACCEPT", "REJECT", "AMEND", "RESUBMIT", "REVIEW"] } },
        { entity: "Receipt", entityId: { in: rows.map(row => row.receiptId) }, action: "CANCELLED_AND_CALCULATIONS_REVERSED" },
      ] },
      select: { entity: true, entityId: true, action: true, createdAt: true, after: true, actor: { select: { name: true, email: true } } },
      orderBy: { createdAt: "desc" },
    }),
  ]);
  const receiptsById = new Map(receipts.map(r => [r.id, r]));
  const ids = new Set<string>([gate.actorId]);
  for (const row of rows) {
    const receipt = receiptsById.get(row.receiptId);
    if (receipt) reviewOwners(receipt, row.submittedBy).forEach(id => ids.add(id));
    if (row.reviewedBy) ids.add(row.reviewedBy);
  }
  const users = await prisma.user.findMany({ where: { id: { in: [...ids] } }, select: { id: true, name: true, email: true } });
  const names = new Map(users.map(u => [u.id, u.name || u.email]));
  const benjamin = new Set(users.filter(u => isBenjaminSupervisorEmail(u.email)).map(u => u.id));
  const products = new Map(stock.map(s => [s.product.id, s.product]));
  const allocationIds = new Map(rows.map(row => [row.receiptId, row.id]));
  const timelines = new Map<string, { action: string; at: Date; by: string; note?: string; items: string[] }[]>();
  for (const event of history) {
    const cancellation = event.entity === "Receipt";
    const id = cancellation ? allocationIds.get(event.entityId) : event.entityId;
    if (!id) continue;
    const after = event.after as { reason?: string; reasonCode?: string; note?: string; lines?: unknown } | null;
    const lines = allocationLines.safeParse(after?.lines);
    const timeline = timelines.get(id) ?? [];
    timeline.push({
      action: cancellation ? "CANCELLED" : event.action, at: event.createdAt, by: event.actor.name || event.actor.email || "Unknown user",
      note: cancellation ? after?.reason || after?.reasonCode?.replaceAll("_", " ") : after?.note,
      items: lines.success ? lines.data.map(line => {
        const product = products.get(line.productId || "");
        return ((line.source === "EXTERNAL" && line.externalName) || product?.name || line.productId) + " × " + line.quantity + " · " + line.source.toLowerCase();
      }) : [],
    });
    timelines.set(id, timeline);
  }
  const allocations = rows.map(row => {
    const receipt = receiptsById.get(row.receiptId);
    const restriction = receipt ? stockDeductionBlock(receipt) || reviewRestriction(gate.actorId, gate.admin, reviewOwners(receipt, row.submittedBy), benjamin) : "Receipt unavailable";
    return {
      ...row, restriction, cancelled: isReceiptCancelledForSales(receipt),
      number: receipt?.receiptNumber || receipt?.order?.orderNumber || row.receiptId,
      customer: receipt?.order?.customerName,
      items: receipt?.order?.items.filter(i => !isDeliveryFeeLabel(i.product.name)) ?? [],
      submittedByName: names.get(row.submittedBy) || row.submittedBy,
      reviewedByName: row.reviewedBy ? names.get(row.reviewedBy) || row.reviewedBy : null,
      history: timelines.get(row.id) ?? [],
      lines: allocationLines.parse(row.lines).map(line => ({
        ...line, productName: line.source === "EXTERNAL" ? line.externalName : products.get(line.productId!)?.name || line.productId,
        sku: products.get(line.productId ?? "")?.sku,
      })),
    };
  });
  return NextResponse.json({ allocations, stock }, { headers: { "Cache-Control": "private, no-store" } });
}

const reviewInput = z.object({
  id: z.string().min(1), receiptId: z.string().min(1), version: z.string().datetime(),
  action: z.enum(["ACCEPT", "AMEND", "REJECT"]), note: z.string().trim().max(1000).optional(),
  lines: allocationLines.optional(),
});
export async function PATCH(req: Request, { params }: Params) {
  const { id: shopId } = await params;
  const gate = await access(shopId);
  if (!gate.ok) return gate.res;
  const input = reviewInput.safeParse(await req.json().catch(() => null));
  if (!input.success) return error("Invalid review. Refresh and check quantities and products.", 400);
  const { id, receiptId, version, action, note, lines } = input.data;
  if (action === "REJECT" && !note) return error("Explain what staff need to correct.", 400);
  try {
    return await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "Receipt" WHERE id = ${receiptId} FOR UPDATE`;
      const row = await tx.nairobiReceiptStockAllocation.findUnique({ where: { receiptId } });
      if (!row || row.id !== id || row.shopId !== shopId || row.reviewStatus !== "PENDING" || row.updatedAt.toISOString() !== version) {
        return error("This allocation changed. Reload before reviewing.");
      }
      const receipt = await tx.receipt.findUnique({ where: { id: receiptId }, select: receiptSelect });
      if (!receipt?.order) return error("Receipt no longer available.");
      const owners = reviewOwners(receipt, row.submittedBy);
      const benjamin = await tx.user.findMany({ where: { id: { in: [...owners, gate.actorId] }, email: { equals: "benjamin@betech.co.ke", mode: "insensitive" } }, select: { id: true } });
      const restriction = reviewRestriction(gate.actorId, gate.admin, owners, new Set(benjamin.map(u => u.id)));
      if (restriction) return error(restriction, 403);
      const blocked = stockDeductionBlock(receipt);
      if (blocked) return error(blocked);
      const previous = allocationLines.parse(row.lines);
      if (action === "AMEND") {
        if (!lines) return error("Provide the corrected allocation.", 400);
        validateAmendment(receipt.order.items.filter(i => !isDeliveryFeeLabel(i.product.name)).map(i => i.id), lines);
      }
      const status = { ACCEPT: "ACCEPTED", REJECT: "REJECTED", AMEND: "AMENDED" }[action];
      const reviewed = await tx.nairobiReceiptStockAllocation.updateMany({
        where: { id, shopId, reviewStatus: "PENDING", updatedAt: row.updatedAt },
        data: { reviewStatus: status, reviewedBy: gate.actorId, reviewedAt: new Date(), reviewNote: note || null,
          ...(action === "AMEND" ? { lines: lines as Prisma.InputJsonValue } : {}) },
      });
      if (!reviewed.count) return error("Allocation already reviewed.");
      if (action !== "ACCEPT") await reviseStock(tx, shopId, receiptId, gate.actorId, previous, action === "AMEND" ? lines! : []);
      await tx.actionLog.create({ data: {
        actorId: gate.actorId, entity: "NairobiReceiptStockAllocation", entityId: id, action,
        before: { lines: previous, status: row.reviewStatus } as Prisma.InputJsonValue,
        after: { shopId, receiptId, status, note: note || null, lines: action === "AMEND" ? lines : action === "REJECT" ? [] : previous } as Prisma.InputJsonValue,
      } });
      return NextResponse.json({ ok: true, status });
    });
  } catch (cause) { return error(cause instanceof Error && !cause.message.includes("prisma") ? cause.message : "Could not save review. Refresh and try again."); }
}
