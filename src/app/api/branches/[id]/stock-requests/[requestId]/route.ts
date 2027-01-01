import { randomUUID } from "node:crypto";
import { deliveryAccess } from "@/lib/branchDelivery";
import { NextResponse } from "next/server";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { recordBranchStockMovement } from "@/lib/branchInventory";
import { resolveTargetUserId } from "@/lib/resolveTargetUser";

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string; requestId: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]); if (!auth.ok) return auth.res;
  const { id: shopId, requestId } = await params; const body = await req.json().catch(() => ({})); const action = String(body?.action || "").toUpperCase();
  const identity = await resolveTargetUserId(req, { allowedImpersonationRoles: ["ADMIN", "SUPERVISOR"] });
  const actorId = identity.resolvedUserId || await getActorId(); const request = await prisma.branchStockRequest.findFirst({ where: { id: requestId, shopId } });
  if (!request || !actorId) return NextResponse.json({ error: "Stock request not found" }, { status: 404 });
  const privileged = auth.role === "ADMIN" || auth.role === "SUPERVISOR";
  if (action === "DELETE_PENDING") {
    if (auth.role !== "ADMIN") return NextResponse.json({ error: "Only admin can delete a pending delivery" }, { status: 403 });
    if (request.status !== "PENDING" && request.status !== "APPROVED") {
      return NextResponse.json({ error: "Only deliveries awaiting approval or acceptance can be deleted" }, { status: 400 });
    }
    await prisma.$transaction(async (tx) => {
      await tx.branchStockRequest.delete({ where: { id: request.id, status: request.status } });
      await tx.actionLog.create({
        data: {
          actorId,
          entity: "BranchStockRequest",
          entityId: request.id,
          action: "PENDING_DELIVERY_DELETED",
          before: {
            shopId,
            productId: request.productId,
            quantity: request.quantity,
            status: request.status,
            note: request.note,
          },
          after: { deleted: true },
        },
      });
    });
    return NextResponse.json({ ok: true, deleted: true });
  }
  if (action === "UPDATE_QUANTITY") {
    if (!privileged) return NextResponse.json({ error: "Only admin can change a pending delivery quantity" }, { status: 403 });
    if (request.status !== "PENDING" && request.status !== "APPROVED") {
      return NextResponse.json({ error: "Only deliveries awaiting approval or acceptance can be edited" }, { status: 400 });
    }
    const quantity = Number(body?.quantity);
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 100000) {
      return NextResponse.json({ error: "Enter a whole delivery quantity between 1 and 100,000" }, { status: 400 });
    }
    const updated = await prisma.branchStockRequest.update({
      where: { id: request.id, status: request.status },
      data: {
        quantity,
        note: `${request.note || "Admin stock entry"}${request.note ? " · " : ""}Admin corrected pending delivery quantity from ${request.quantity} to ${quantity}`,
      },
    });
    return NextResponse.json({ request: updated });
  }
  if (action === "APPROVE" || action === "REJECT") {
    if (!privileged) return NextResponse.json({ error: "Only admin can approve stock requests" }, { status: 403 });
    if (request.buyingPrice != null && auth.role !== "ADMIN") return NextResponse.json({ error: "Only admin can review a priced restock request." }, { status: 403 });
    if (request.requestedName && auth.role !== "ADMIN") return NextResponse.json({ error: "Only admin can review a new product." }, { status: 403 });
    if (request.status === "RECEIVED") return NextResponse.json({ error: "Stock already received" }, { status: 409 });
    const applyPrice = action === "APPROVE" && body?.applyBuyingPrice === true && request.buyingPrice != null;
    if (applyPrice && request.status !== "PENDING") return NextResponse.json({ error: "Request already reviewed." }, { status: 409 });
    if (action === "APPROVE" && !request.productId) {
      const name = request.requestedName?.trim();
      const sku = String(body?.existingSku ?? "").trim();
      const price = Number(body?.sellingPrice);
      if (!name || request.status !== "PENDING" || (!sku && (!Number.isFinite(price) || price <= 0))) {
        return NextResponse.json({ error: "Enter an existing SKU or a positive selling price for the new product." }, { status: 400 });
      }
      const match = sku ? await prisma.product.findFirst({
        where: { sku: { equals: sku, mode: "insensitive" }, isActive: true }, select: { id: true },
      }) : null;
      if (sku && !match) return NextResponse.json({ error: "Active SKU not found." }, { status: 400 });
      if (!match) {
        const duplicate = await prisma.product.findFirst({ where: { name: { equals: name, mode: "insensitive" }, isActive: true }, select: { sku: true } });
        if (duplicate) return NextResponse.json({ error: "Product already exists. Enter SKU " + duplicate.sku }, { status: 409 });
      }
      const updated = await prisma.$transaction(async tx => {
        const product = match ?? await tx.product.create({
          data: { name, sku: "POS-" + randomUUID().slice(0, 12).toUpperCase(), category: "pos", sellingPrice: price, isActive: true },
        });
        if (applyPrice) await tx.product.update({ where: { id: product.id }, data: { lastBuyingPrice: request.buyingPrice } });
        return tx.branchStockRequest.update({
          where: { id: request.id, status: "PENDING", productId: null },
          data: { productId: product.id, status: "APPROVED", approvedById: actorId, approvedAt: new Date() },
        });
      });
      return NextResponse.json({ request: updated });
    }
    if (applyPrice && request.productId) {
      const productId = request.productId;
      const updated = await prisma.$transaction(async tx => {
        const approved = await tx.branchStockRequest.update({
          where: { id: request.id, status: "PENDING", productId },
          data: { status: "APPROVED", approvedById: actorId, approvedAt: new Date() },
        });
        await tx.product.update({ where: { id: productId }, data: { lastBuyingPrice: request.buyingPrice } });
        return approved;
      });
      return NextResponse.json({ request: updated });
    }
    const status = action === "APPROVE" ? "APPROVED" : "REJECTED";
    const updated = await prisma.branchStockRequest.update({ where: { id: request.id, status: request.status }, data: { status, approvedById: actorId, approvedAt: new Date() } }); return NextResponse.json({ request: updated });
  }
  let receiver = false;
  if (action === "CONFIRM_RECEIVED" || action === "DISPUTE") {
    const access = await deliveryAccess(shopId, actorId, identity.actorId);
    if (!access.allowed) return NextResponse.json({ error: "Only Benjamin can receive or dispute Nairobi stock from his own account." }, { status: 403 });
    receiver = access.restricted;
  }
  if (action === "CONFIRM_RECEIVED") {
    if (!request.productId || request.status !== "APPROVED") return NextResponse.json({ error: "Only approved stock can be received" }, { status: 400 });
    if (!receiver && !privileged && request.requestedById !== actorId) return NextResponse.json({ error: "Only the requesting staff member can confirm receipt" }, { status: 403 });
    const updated = await prisma.$transaction(async tx => { await recordBranchStockMovement(tx, { shopId, productId: request.productId!, quantityDelta: request.quantity, type: "RECEIVE", actorId, reference: `STOCK-REQUEST:${request.id}`, note: `Confirmed stock request ${request.id}` }); return tx.branchStockRequest.update({ where: { id: request.id, status: "APPROVED", quantity: request.quantity }, data: { status: "RECEIVED", receivedById: actorId, receivedAt: new Date() } }); }); return NextResponse.json({ request: updated });
  }
  if (action === "DISPUTE") {
    if (request.status !== "APPROVED") return NextResponse.json({ error: "Only pending delivery confirmations can be disputed" }, { status: 400 });
    if (!receiver && !privileged && request.requestedById !== actorId) return NextResponse.json({ error: "Only assigned branch staff can dispute this stock entry" }, { status: 403 });
    const reason = String(body?.reason || "").trim();
    if (!reason) return NextResponse.json({ error: "Enter a reason for disputing this stock entry" }, { status: 400 });
    const disputedQuantity = Number(body?.disputedQuantity);
    if (!Number.isInteger(disputedQuantity) || disputedQuantity < 1 || disputedQuantity > request.quantity) return NextResponse.json({ error: `Disputed quantity must be between 1 and ${request.quantity}` }, { status: 400 });
    const updated = await prisma.branchStockRequest.update({ where: { id: request.id, status: "APPROVED" }, data: { status: "REJECTED", receivedById: actorId, receivedAt: new Date(), note: `${request.note || ""}${request.note ? " · " : ""}Staff dispute: ${reason}` } });
    return NextResponse.json({ request: updated });
  }
  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
}
