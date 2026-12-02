import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

const schema = z.object({
  productId: z.string().min(1),
  quantity: z.coerce.number().int().min(1).max(100000),
  reason: z.enum(["DAMAGED", "FAULTY", "LOSS", "EXCHANGE", "EXPIRED", "OTHER"]),
  explanation: z.string().trim().min(8).max(1200),
  photoUrl: z.string().url(),
});

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const { id: shopId } = await params;
  const payload = schema.safeParse(await req.json().catch(() => null));
  if (!payload.success) return NextResponse.json({ error: "Select a product, valid quantity, reason, explanation and photo" }, { status: 400 });
  const actorId = await getActorId();
  if (!actorId) return NextResponse.json({ error: "Unable to identify staff member" }, { status: 401 });
  const assigned = await prisma.userShop.findUnique({ where: { userId_shopId: { userId: actorId, shopId } }, select: { id: true } });
  if (!assigned && auth.role === "ATTENDANT") return NextResponse.json({ error: "You are not assigned to this branch" }, { status: 403 });
  const inventory = await prisma.branchInventory.findUnique({ where: { shopId_productId: { shopId, productId: payload.data.productId } }, select: { quantity: true } });
  if (!inventory || inventory.quantity < payload.data.quantity) return NextResponse.json({ error: "Requested deduction exceeds the stock currently available" }, { status: 400 });
  const request = await prisma.branchStockDeductionRequest.create({ data: { shopId, requestedById: actorId, ...payload.data } });
  return NextResponse.json({ ok: true, request }, { status: 201 });
}
