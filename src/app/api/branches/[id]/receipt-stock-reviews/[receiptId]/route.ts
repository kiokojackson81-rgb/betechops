import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { recordBranchStockMovement } from "@/lib/branchInventory";
import { prisma } from "@/lib/prisma";

const bodySchema = z.object({
  action: z.enum(["ACCEPT", "REJECT"]),
  productIds: z.array(z.string().min(1)).min(1),
  note: z.string().trim().max(1000).optional(),
});

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; receiptId: string }> },
) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR"]);
  if (!auth.ok) return auth.res;
  const data = bodySchema.safeParse(await req.json().catch(() => null));
  if (!data.success) return NextResponse.json({ error: "Choose accept or reject and enter a valid note." }, { status: 400 });
  const actorId = await getActorId();
  const { id: shopId, receiptId } = await params;
  if (!actorId) return NextResponse.json({ error: "Unable to identify reviewer" }, { status: 401 });

  const receipt = await prisma.receipt.findFirst({
    where: { id: receiptId, order: { shopId } },
    select: { id: true, issuedById: true, order: { select: { attendantId: true } } },
  });
  if (!receipt) return NextResponse.json({ error: "Receipt not found in this branch" }, { status: 404 });

  try {
    const review = await prisma.$transaction(async (tx) => {
      const existing = await tx.branchReceiptStockReview.findUnique({
        where: { shopId_receiptId: { shopId, receiptId } },
        include: { items: { select: { productId: true } } },
      });
      if (existing?.status === "ACKNOWLEDGED") throw new Error("This stock return has already been acknowledged by staff.");
      // Reviews created by the previous all-or-nothing workflow have no item
      // rows. Do not risk applying a duplicate stock return to those receipts.
      if (existing && !existing.items.length) throw new Error("This receipt was already reviewed before product-level review was introduced.");

      const deducted = await tx.branchStockMovement.findMany({
        where: { shopId, reference: `KIT-RECEIPT:${receiptId}`, quantityDelta: { lt: 0 } },
        select: { productId: true, quantityDelta: true },
      });
      if (!deducted.length) throw new Error("There is no deducted stock to review for this receipt.");
      const deductedByProduct = new Map(deducted.map((movement) => [movement.productId, movement]));
      const productIds = Array.from(new Set(data.data.productIds));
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
        }
      }

      const review = existing
        ? await tx.branchReceiptStockReview.update({
            where: { id: existing.id },
            data: {
              status: data.data.action === "REJECT" ? "RETURNED" : existing.status,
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
