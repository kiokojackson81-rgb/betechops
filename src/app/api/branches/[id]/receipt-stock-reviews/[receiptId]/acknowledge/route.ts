import { NextResponse } from "next/server";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; receiptId: string }> },
) {
  const auth = await requireRole(["ATTENDANT", "SUPERVISOR", "ADMIN"]);
  if (!auth.ok) return auth.res;
  const actorId = await getActorId();
  // The URL remains /receipt-stock-reviews/:reviewId/acknowledge. The parent
  // segment deliberately shares its name with the review route so Next.js has
  // one unambiguous dynamic segment at this path level.
  const { id: shopId, receiptId: reviewId } = await params;
  if (!actorId) return NextResponse.json({ error: "Unable to identify staff member" }, { status: 401 });
  const review = await prisma.branchReceiptStockReview.findFirst({
    where: {
      id: reviewId,
      shopId,
      status: "RETURNED",
      ...(auth.role === "ADMIN" || auth.role === "SUPERVISOR" ? {} : { attendantId: actorId }),
    },
  });
  if (!review) return NextResponse.json({ error: "Returned stock notice not found" }, { status: 404 });
  const updated = await prisma.branchReceiptStockReview.update({
    where: { id: review.id },
    data: { status: "ACKNOWLEDGED", acknowledgedAt: new Date() },
  });
  return NextResponse.json({ review: updated });
}
