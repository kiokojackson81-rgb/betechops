import { deliveryAccess } from "@/lib/branchDelivery";
import { NextResponse } from "next/server";
import { getActorId, requireRole } from "@/lib/api";
import { recordBranchStockMovement } from "@/lib/branchInventory";
import { prisma } from "@/lib/prisma";
import { resolveTargetUserId } from "@/lib/resolveTargetUser";

/** Confirm every approved delivery visible to the current branch attendant. */
export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;

  const { id: shopId } = await params;
  const identity = await resolveTargetUserId(req, {
    allowedImpersonationRoles: ["ADMIN", "SUPERVISOR"],
  });
  const actorId = identity.resolvedUserId || (await getActorId());
  if (!actorId) {
    return NextResponse.json({ error: "Could not identify the staff member" }, { status: 401 });
  }

  const access = await deliveryAccess(shopId, actorId, identity.actorId);
  if (!access.allowed) return NextResponse.json({ error: "Only Benjamin can receive or dispute Nairobi stock from his own account." }, { status: 403 });
  const privileged = access.restricted || auth.role === "ADMIN" || auth.role === "SUPERVISOR";
  const requests = await prisma.branchStockRequest.findMany({
    where: {
      shopId,
      status: "APPROVED",
      ...(privileged ? {} : { requestedById: actorId }),
    },
    orderBy: { updatedAt: "desc" },
  });
  if (!requests.length) {
    return NextResponse.json({ error: "There are no approved deliveries waiting for acceptance" }, { status: 400 });
  }

  await prisma.$transaction(async (tx) => {
    for (const request of requests) {
      if (!request.productId) throw new Error("Approved request missing product");
      await recordBranchStockMovement(tx, {
        shopId,
        productId: request.productId,
        quantityDelta: request.quantity,
        type: "RECEIVE",
        actorId,
        reference: `STOCK-REQUEST:${request.id}`,
        note: `Confirmed with bulk stock acceptance for request ${request.id}`,
      });
      await tx.branchStockRequest.update({
        where: { id: request.id, status: "APPROVED", quantity: request.quantity },
        data: { status: "RECEIVED", receivedById: actorId, receivedAt: new Date() },
      });
    }
  });

  return NextResponse.json({ ok: true, confirmedCount: requests.length });
}
