import { deliveryReceiver, visibleStockRequests } from "@/lib/branchDelivery";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

const requestSchema = z.object({
  items: z.array(z.object({ productId: z.string().min(1).optional(), buyingPrice: z.number().positive().max(10000000).multipleOf(0.01).optional(), requestedName: z.string().trim().min(1).max(200).optional(), quantity: z.coerce.number().int().min(1).max(100000) }).refine(item => Boolean(item.productId) !== Boolean(item.requestedName))).min(1).max(30),
  note: z.string().trim().max(500).optional(),
});

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const { id: shopId } = await params;
  const actorId = await getActorId();
  const privileged = auth.role === "ADMIN" || auth.role === "SUPERVISOR";
  const receiver = await deliveryReceiver(shopId);
  const q = new URL(req.url).searchParams.get("search")?.trim();
  if (q) {
    if (!actorId || actorId !== receiver.userId) return NextResponse.json({ error: "Only the Nairobi receiver can search here" }, { status: 403 });
    const terms = q.slice(0, 200).split(/\s+/).slice(0, 8);
    const products = await prisma.product.findMany({
      where: { isActive: true, AND: terms.map(term => ({ OR: [
        { name: { contains: term, mode: "insensitive" as const } },
        { sku: { contains: term, mode: "insensitive" as const } },
      ] })) },
      select: { id: true, name: true, sku: true },
      orderBy: [{ name: "asc" }, { id: "asc" }], take: 25,
    });
    return NextResponse.json({ products }, { headers: { "Cache-Control": "private, no-store" } });
  }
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
  const receiver = await deliveryReceiver(shopId);
  if (payload.data.items.some(item => item.buyingPrice !== undefined) && actorId !== receiver.userId) {
    return NextResponse.json({ error: "Only Benjamin can enter Nairobi restock buying prices." }, { status: 403 });
  }
  const manual = payload.data.items.filter(item => item.requestedName);
  if (manual.length && actorId !== receiver.userId) return NextResponse.json({ error: "Only Benjamin can suggest new Nairobi products" }, { status: 403 });
  const productIds = [...new Set(payload.data.items.flatMap(item => item.productId ? [item.productId] : []))];
  if (productIds.length + new Set(manual.map(item => item.requestedName!.toLowerCase())).size !== payload.data.items.length) {
    return NextResponse.json({ error: "Combine duplicate products into one quantity." }, { status: 400 });
  }
  if (manual.length) {
    const existing = await prisma.product.findFirst({
      where: { isActive: true, OR: manual.flatMap(item => [
        { name: { equals: item.requestedName!, mode: "insensitive" as const } },
        { sku: { equals: item.requestedName!, mode: "insensitive" as const } },
      ]) }, select: { sku: true },
    });
    if (existing) return NextResponse.json({ error: "Already in the catalogue. Select SKU " + existing.sku }, { status: 409 });
  }
  const products = await prisma.product.findMany({ where: { id: { in: productIds }, isActive: true }, select: { id: true } });
  if (products.length !== productIds.length) return NextResponse.json({ error: "One or more selected products no longer exist" }, { status: 400 });
  const requests = await prisma.$transaction(payload.data.items.map((item) => prisma.branchStockRequest.create({ data: { shopId, productId: item.productId, requestedName: item.requestedName, buyingPrice: item.buyingPrice, quantity: item.quantity, status: "PENDING", requestedById: actorId, note: payload.data.note || "Staff restock request" } })));
  return NextResponse.json({ ok: true, requests }, { status: 201 });
}
