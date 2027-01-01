import { deliveryReceiver, visibleStockRequests } from "@/lib/branchDelivery";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

const requestSchema = z.object({
  items: z.array(z.object({ productId: z.string().min(1), quantity: z.coerce.number().int().min(1).max(100000) })).min(1).max(30),
  note: z.string().trim().max(500).optional(),
});

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const { id: shopId } = await params;
  const actorId = await getActorId();
  const privileged = auth.role === "ADMIN" || auth.role === "SUPERVISOR";
  const receiver = await deliveryReceiver(shopId);
  const requests = await visibleStockRequests(shopId, actorId ?? "", privileged, Boolean(actorId && actorId === receiver.userId));
  return NextResponse.json({ requests });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const { id: shopId } = await params;
  const payload = requestSchema.safeParse(await req.json().catch(() => null));
  if (!payload.success) return NextResponse.json({ error: "Add at least one product and a valid quantity" }, { status: 400 });
  const actorId = await getActorId();
  if (!actorId) return NextResponse.json({ error: "Unable to identify staff member" }, { status: 401 });
  const assigned = await prisma.userShop.findUnique({ where: { userId_shopId: { userId: actorId, shopId } }, select: { id: true } });
  if (!assigned && auth.role === "ATTENDANT") return NextResponse.json({ error: "You are not assigned to this branch" }, { status: 403 });
  const productIds = [...new Set(payload.data.items.map((item) => item.productId))];
  const products = await prisma.product.findMany({ where: { id: { in: productIds }, isActive: true }, select: { id: true } });
  if (products.length !== productIds.length) return NextResponse.json({ error: "One or more selected products no longer exist" }, { status: 400 });
  const requests = await prisma.$transaction(payload.data.items.map((item) => prisma.branchStockRequest.create({ data: { shopId, productId: item.productId, quantity: item.quantity, status: "PENDING", requestedById: actorId, note: payload.data.note || "Staff restock request" } })));
  return NextResponse.json({ ok: true, requests }, { status: 201 });
}
