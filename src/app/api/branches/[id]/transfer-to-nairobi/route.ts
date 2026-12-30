import { randomUUID } from "crypto";
import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

const inputSchema = z.object({
  requestId: z.string().uuid(),
  items: z.array(z.object({ productId: z.string().min(1), quantity: z.number().int().positive().max(100000) })).min(1).max(100),
  note: z.string().trim().max(500).optional(),
});

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const userId = (auth.session?.user as { id?: string } | undefined)?.id;
  const { id: shopId } = await params;
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  if (auth.role === "ATTENDANT" && !await prisma.userShop.findUnique({ where: { userId_shopId: { userId, shopId } }, select: { id: true } })) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const movements = await prisma.branchStockMovement.findMany({ where: { shopId, type: "TRANSFER_OUT", reference: { startsWith: "MOMBASA-NAIROBI-TRANSFER:" }, createdAt: { gt: new Date(Date.now() - 12 * 60 * 60 * 1000) } }, select: { id: true, reference: true, quantityDelta: true, createdAt: true, note: true, product: { select: { name: true } } }, orderBy: { createdAt: "desc" } });
  return NextResponse.json({ notices: movements.map((movement) => ({ id: movement.id, reference: movement.reference || "", productName: movement.product.name, quantity: Math.abs(movement.quantityDelta), transferredAt: movement.createdAt.toISOString(), note: movement.note })) }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole("ADMIN");
  if (!auth.ok) return auth.res;
  const actorId = (auth.session?.user as { id?: string } | undefined)?.id;
  if (!actorId) return NextResponse.json({ error: "Administrator identity is required." }, { status: 403 });
  const { id: shopId } = await params;
  const parsed = inputSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Choose stock items and positive whole quantities." }, { status: 400 });
  const branch = await prisma.shop.findFirst({ where: { id: shopId, platform: "POS", isActive: true }, select: { id: true, name: true, location: true } });
  if (!branch || !/mombasa/i.test(`${branch.name} ${branch.location || ""}`)) return NextResponse.json({ error: "This transfer is only available for the Mombasa branch." }, { status: 400 });
  const grouped = new Map<string, number>();
  for (const item of parsed.data.items) grouped.set(item.productId, (grouped.get(item.productId) ?? 0) + item.quantity);
  const reference = `MOMBASA-NAIROBI-TRANSFER:${parsed.data.requestId}`;
  try {
    const result = await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(hashtext(${reference}))::text AS locked`;
      const existing = await tx.branchStockMovement.findMany({ where: { shopId, reference }, select: { productId: true, quantityDelta: true } });
      if (existing.length) {
        if (existing.length !== grouped.size || existing.some((movement) => grouped.get(movement.productId) !== -movement.quantityDelta)) throw new Error("This transfer request was already processed with different items. Refresh the page before starting another transfer.");
        return { alreadyProcessed: true };
      }
      for (const [productId, quantity] of grouped) {
        const updated = await tx.branchInventory.updateMany({ where: { shopId, productId, quantity: { gte: quantity } }, data: { quantity: { decrement: quantity } } });
        if (updated.count !== 1) throw new Error("A selected item does not have enough Mombasa stock. Refresh and check the quantities.");
        await tx.branchStockMovement.create({ data: { shopId, productId, quantityDelta: -quantity, type: "TRANSFER_OUT", reference, actorId, note: parsed.data.note || "Admin transfer from Mombasa to Nairobi" } });
      }
      return { alreadyProcessed: false };
    });
    return NextResponse.json({ ok: true, reference, ...result });
  } catch (error) {
    console.error("[stock-transfer] failed", randomUUID(), error);
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not record the stock transfer." }, { status: 400 });
  }
}
