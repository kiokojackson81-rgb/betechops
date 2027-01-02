import { NextResponse } from "next/server";
import { getActorId, requireRole } from "@/lib/api";
import { recordBranchStockMovement } from "@/lib/branchInventory";
import { prisma } from "@/lib/prisma";

export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; requestId: string }> },
) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR"]);
  if (!auth.ok) return auth.res;
  const { id: shopId, requestId } = await params;
  const action = String((await req.json().catch(() => ({})))?.action || "").toUpperCase();
  if (action !== "APPROVE" && action !== "REJECT") {
    return NextResponse.json({ error: "Choose approve or reject" }, { status: 400 });
  }
  const actorId = await getActorId();
  const request = await prisma.branchStockDeductionRequest.findFirst({ where: { id: requestId, shopId } });
  if (!request || !actorId) return NextResponse.json({ error: "Stock deduction request not found" }, { status: 404 });
  if (request.status !== "PENDING") return NextResponse.json({ error: "This request has already been reviewed" }, { status: 400 });

  if (action === "REJECT") {
    const updated = await prisma.branchStockDeductionRequest.update({
      where: { id: request.id, status:"PENDING" },
      data: { status: "REJECTED", reviewedById: actorId, reviewedAt: new Date() },
    });
    return NextResponse.json({ request: updated });
  }

  try {
    const updated = await prisma.$transaction(async (tx) => {
      const claimed=await tx.branchStockDeductionRequest.updateMany({
        where:{id:request.id,shopId,status:"PENDING"},
        data:{status:"APPROVED",reviewedById:actorId,reviewedAt:new Date()},
      });
      if (!claimed.count) throw new Error("Already reviewed.");
      await recordBranchStockMovement(tx, {
        shopId,
        productId: request.productId,
        quantityDelta: -request.quantity,
        type: "ADJUSTMENT",
        actorId,
        reference: `STOCK-DEDUCTION:${request.id}`,
        note: `Approved ${request.reason.toLowerCase()} deduction: ${request.explanation}`,
      });
      return tx.branchStockDeductionRequest.findUnique({where:{id:request.id}});
    });
    return NextResponse.json({ request: updated });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not approve stock deduction" }, { status: 409 });
  }
}
