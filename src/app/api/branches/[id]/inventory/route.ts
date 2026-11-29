import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { recordBranchStockMovement } from "@/lib/branchInventory";

const movementSchema = z.object({
  productId: z.string().min(1),
  quantity: z.coerce.number().int().min(1).max(100000),
  setQuantity: z.coerce.number().int().min(0).max(100000).optional(),
  type: z.enum(["RECEIVE", "ADJUSTMENT", "TRANSFER_IN", "TRANSFER_OUT"]),
  note: z.string().trim().max(500).optional(),
});

async function getBranch(id: string) {
  return prisma.shop.findFirst({ where: { id, platform: "POS", isActive: true }, select: { id: true } });
}

export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const { id } = await params;
  if (!await getBranch(id)) return NextResponse.json({ error: "Branch not found" }, { status: 404 });
  const rows = await prisma.branchInventory.findMany({
    where: { shopId: id },
    include: { product: { select: { id: true, name: true, sku: true, sellingPrice: true } } },
    orderBy: [{ quantity: "asc" }, { product: { name: "asc" } }],
  });
  return NextResponse.json({ items: rows });
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR"]);
  if (!auth.ok) return auth.res;
  const { id } = await params;
  if (!await getBranch(id)) return NextResponse.json({ error: "Branch not found" }, { status: 404 });
  const parsed = movementSchema.safeParse(await req.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.flatten() }, { status: 400 });
  const product = await prisma.product.findUnique({ where: { id: parsed.data.productId }, select: { id: true } });
  if (!product) return NextResponse.json({ error: "Product not found" }, { status: 404 });
  try {
    const actorId = await getActorId();
    const inventory = await prisma.$transaction(async (tx) => {
      const current = await tx.branchInventory.findUnique({ where: { shopId_productId: { shopId: id, productId: product.id } }, select: { quantity: true } });
      const signedQuantity = parsed.data.setQuantity !== undefined
        ? parsed.data.setQuantity - (current?.quantity ?? 0)
        : parsed.data.type === "TRANSFER_OUT" ? -parsed.data.quantity : parsed.data.quantity;
      if (!signedQuantity) return current ?? { shopId: id, productId: product.id, quantity: 0, minStockLevel: 0 };
      return recordBranchStockMovement(tx, {
        shopId: id, productId: product.id, quantityDelta: signedQuantity, type: parsed.data.type, note: parsed.data.note || null, actorId,
      });
    });
    return NextResponse.json({ ok: true, inventory });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Could not update branch stock" }, { status: 400 });
  }
}
