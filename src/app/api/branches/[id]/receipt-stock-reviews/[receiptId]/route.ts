import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { recordBranchStockMovement } from "@/lib/branchInventory";
import { prisma } from "@/lib/prisma";

const bodySchema = z.object({
  action: z.enum(["ACCEPT", "REJECT"]),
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
        select: { id: true },
      });
      if (existing) throw new Error("This receipt stock review has already been completed.");

      const deducted = await tx.branchStockMovement.findMany({
        where: { shopId, reference: `KIT-RECEIPT:${receiptId}`, quantityDelta: { lt: 0 } },
        select: { productId: true, quantityDelta: true },
      });
      if (!deducted.length) throw new Error("There is no deducted stock to review for this receipt.");

      if (data.data.action === "REJECT") {
        for (const movement of deducted) {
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

      return tx.branchReceiptStockReview.create({
        data: {
          shopId,
          receiptId,
          attendantId: receipt.order.attendantId ?? receipt.issuedById ?? null,
          status: data.data.action === "ACCEPT" ? "ACCEPTED" : "RETURNED",
          note: data.data.note || null,
          reviewedById: actorId,
        },
      });
    });
    return NextResponse.json({ review });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not complete stock review" }, { status: 409 });
  }
}
