import { stockDeductionBlock } from "@/lib/receiptStockEligibility";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { recordBranchStockMovement, syncBranchSaleStock } from "@/lib/branchInventory";
import { prisma } from "@/lib/prisma";

const bodySchema = z.object({
  action: z.enum(["ACCEPT", "REJECT", "ADJUST", "REOPEN", "ALLOCATED_FROM_NAIROBI"]),
  productIds: z.array(z.string().min(1)).min(1).optional(),
  items: z.array(z.object({ productId: z.string().min(1), quantity: z.number().int().min(0) })).optional(),
  note: z.string().trim().max(1000).optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; receiptId: string }> },
) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR"]);
  if (!auth.ok) return auth.res;
  const data = bodySchema.safeParse(await req.json().catch(() => null));
  if (!data.success || (data.success && data.data.action === "ADJUST" && !data.data.items?.length)) return NextResponse.json({ error: "Choose a review action and valid stock quantities." }, { status: 400 });
  const actorId = await getActorId();
  const { id: shopId, receiptId } = await params;
  if (!actorId) return NextResponse.json({ error: "Unable to identify reviewer" }, { status: 401 });

  if (data.data.action === "ALLOCATED_FROM_NAIROBI") {
    const branch = await prisma.shop.findUnique({ where: { id: shopId }, select: { name: true, location: true } });
    if (!branch || /nairobi/i.test(`${branch.name} ${branch.location || ""}`)) {
      return NextResponse.json({ error: "Nairobi receipts cannot be marked as allocated from Nairobi without deducting stock." }, { status: 400 });
    }
  }

  const receipt = await prisma.receipt.findFirst({
    where: { id: receiptId, order: { shopId } },
    select: { id: true, issuedById: true, data: true, order: { select: { attendantId: true } } },
  });
  if (!receipt) return NextResponse.json({ error: "Receipt not found in this branch" }, { status: 404 });

  try {
    const review = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM "Receipt" WHERE id = ${receiptId} FOR UPDATE`;
      const current = await tx.receipt.findFirst({ where: { id: receiptId, order: { shopId } }, select: { data: true, order: { select: { status: true } } } });
      if (!current) throw new Error("Receipt no longer available.");
      const blocked = stockDeductionBlock(current);
      if (blocked) throw new Error(blocked);
      const existing = await tx.branchReceiptStockReview.findUnique({
        where: { shopId_receiptId: { shopId, receiptId } },
        include: { items: { select: { productId: true } } },
      });
      if (data.data.action === "ALLOCATED_FROM_NAIROBI") {
        if (existing) throw new Error("This receipt already has a branch stock review.");
        const branchDeduction = await tx.branchStockMovement.findFirst({
          where: { shopId, reference: { startsWith: `KIT-RECEIPT:${receiptId}` }, quantityDelta: { lt: 0 } },
          select: { id: true },
        });
        if (branchDeduction) throw new Error("This receipt already deducted Mombasa stock and cannot be marked as allocated from Nairobi.");
        const receiptData = receipt.data && typeof receipt.data === "object" && !Array.isArray(receipt.data)
          ? receipt.data as Record<string, unknown>
          : {};
        const allocatedAt = new Date().toISOString();
        await tx.receipt.update({
          where: { id: receiptId },
          data: {
            data: {
              ...receiptData,
              branchStockResolution: {
                source: "NAIROBI",
                allocatedAt,
                allocatedById: actorId,
                noticeExpiresAt: new Date(Date.now() + 12 * 60 * 60 * 1000).toISOString(),
              },
            },
          },
        });
        return tx.branchReceiptStockReview.create({
          data: {
            shopId,
            receiptId,
            attendantId: receipt.order.attendantId ?? receipt.issuedById ?? null,
            status: "ACCEPTED",
            note: "Allocated from Nairobi. No Mombasa branch stock was deducted.",
            reviewedById: actorId,
          },
        });
      }
      if (data.data.action === "REOPEN") {
        if (!existing || existing.status !== "ACCEPTED") throw new Error("Only an accepted deduction can be reopened.");
        const acceptedMovements = await tx.branchStockMovement.findMany({
          where: { shopId, reference: { startsWith: `KIT-RECEIPT:${receiptId}` }, quantityDelta: { lt: 0 } },
          select: { productId: true, quantityDelta: true, reference: true },
        });
        if (!acceptedMovements.length) throw new Error("There is no active deduction to restore for this receipt.");
        for (const movement of acceptedMovements) {
          await syncBranchSaleStock(tx, { shopId, productId: movement.productId, quantity: 0, reference: movement.reference!, actorId });
        }
        return tx.branchReceiptStockReview.update({
          where: { id: existing.id },
          data: {
            status: "RETURNED",
            note: "Accepted deduction reopened by admin for correction. Stock was restored.",
            reviewedById: actorId,
            reviewedAt: new Date(),
            acknowledgedAt: null,
            items: {
              deleteMany: {},
              create: acceptedMovements.map((movement) => ({ productId: movement.productId, quantity: Math.abs(movement.quantityDelta), action: "RETURNED" })),
            },
          },
        });
      }
      if (existing?.status === "ACKNOWLEDGED") {
        // Staff has supplied a replacement allocation. Clear the prior return
        // decision so the corrected deduction can go through the normal admin
        // accept/reject review again.
        await tx.branchReceiptStockReviewItem.deleteMany({ where: { reviewId: existing.id } });
        existing.items = [];
      }
      // Reviews created by the previous all-or-nothing workflow have no item
      // rows. Do not risk applying a duplicate stock return to those receipts.
      if (existing && !existing.items.length && existing.status !== "ACKNOWLEDGED") throw new Error("This receipt was already reviewed before product-level review was introduced.");

      const deducted = await tx.branchStockMovement.findMany({
        where: { shopId, reference: { startsWith: `KIT-RECEIPT:${receiptId}` }, quantityDelta: { lt: 0 } },
        select: { id: true, productId: true, quantityDelta: true },
      });
      if (!deducted.length) throw new Error("There is no deducted stock to review for this receipt.");
      const deductedByProduct = new Map(deducted.map((movement) => [movement.productId, movement]));
      const productIds = Array.from(new Set(data.data.productIds ?? []));
      if (data.data.action !== "ADJUST" && !productIds.length) throw new Error("Select at least one deducted product to review.");
      if (data.data.action === "ADJUST") {
        const targetByProduct = new Map((data.data.items ?? []).map((item) => [item.productId, item.quantity]));
        // Older correction forms could replace a selection without sending the
        // original product back as quantity zero. Treat every omitted existing
        // deduction as zero so the previous product is restored reliably.
        for (const productId of deductedByProduct.keys()) {
          if (!targetByProduct.has(productId)) targetByProduct.set(productId, 0);
        }
        const correctionProductIds = [...targetByProduct.keys()];
        const validProducts = await tx.product.count({ where: { id: { in: correctionProductIds } } });
        if (validProducts !== correctionProductIds.length) throw new Error("One selected correction product no longer exists in the catalogue.");
        for (const [productId, quantity] of targetByProduct) {
          await syncBranchSaleStock(tx, { shopId, productId, quantity, reference: `KIT-RECEIPT:${receiptId}`, actorId });
        }
        const correctionNote = `Admin corrected receipt deduction${data.data.note ? `: ${data.data.note}` : ""}`;
        if (existing) {
          return tx.branchReceiptStockReview.update({
            where: { id: existing.id },
            data: {
              // Saving a correction must not itself approve it. Keep it in the
              // standard review queue so an administrator can inspect and
              // explicitly accept the corrected deduction.
              status: "ACKNOWLEDGED",
              note: correctionNote,
              reviewedById: actorId,
              reviewedAt: new Date(),
              items: {
                deleteMany: {},
                create: correctionProductIds.map((productId) => ({ productId, quantity: targetByProduct.get(productId)!, action: "ACCEPTED" })),
              },
            },
          });
        }
        return tx.branchReceiptStockReview.create({
          data: {
            shopId, receiptId, attendantId: receipt.order.attendantId ?? receipt.issuedById ?? null,
            status: "ACKNOWLEDGED", note: correctionNote,
            reviewedById: actorId,
            items: { create: correctionProductIds.map((productId) => ({ productId, quantity: targetByProduct.get(productId)!, action: "ACCEPTED" })) },
          },
        });
      }
      const invalidProduct = productIds.find((productId) => !deductedByProduct.has(productId));
      if (invalidProduct) throw new Error("One selected product was not deducted against this receipt.");
      const alreadyReviewed = new Set(existing?.items.map((item) => item.productId) ?? []);
      if (productIds.some((productId) => alreadyReviewed.has(productId))) throw new Error("One selected product has already been reviewed.");

      if (data.data.action === "REJECT") {
        for (const productId of productIds) {
          const movement = deductedByProduct.get(productId)!;
          await recordBranchStockMovement(tx, {
            shopId,
            productId: movement.productId,
            quantityDelta: Math.abs(movement.quantityDelta),
            type: "ADJUSTMENT",
            actorId,
            reference: `RECEIPT-REVIEW-RETURN:${receiptId}`,
            note: `Receipt stock deduction rejected: ${data.data.note || "No reason supplied"}`,
          });
          // The original sale movement must be removed after the quantity is
          // restored. Staff can then submit a fresh, corrected deduction for
          // this specific receipt line without inheriting the old allocation.
          await tx.branchStockMovement.delete({ where: { id: movement.id } });
        }
      }

      const review = existing
        ? await tx.branchReceiptStockReview.update({
            where: { id: existing.id },
            data: {
              status: data.data.action === "REJECT" ? "RETURNED" : "ACCEPTED",
              note: data.data.note || existing.note,
              items: { create: productIds.map((productId) => ({ productId, quantity: Math.abs(deductedByProduct.get(productId)!.quantityDelta), action: data.data.action === "ACCEPT" ? "ACCEPTED" : "RETURNED" })) },
            },
          })
        : await tx.branchReceiptStockReview.create({
          data: {
          shopId,
          receiptId,
          attendantId: receipt.order.attendantId ?? receipt.issuedById ?? null,
          status: data.data.action === "ACCEPT" ? "ACCEPTED" : "RETURNED",
          note: data.data.note || null,
          reviewedById: actorId,
          items: { create: productIds.map((productId) => ({ productId, quantity: Math.abs(deductedByProduct.get(productId)!.quantityDelta), action: data.data.action === "ACCEPT" ? "ACCEPTED" : "RETURNED" })) },
        },
      });
      return review;
    });
    return NextResponse.json({ review });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not complete stock review" }, { status: 409 });
  }
}
