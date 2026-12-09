import { NextResponse } from "next/server";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

const testSkus = new Set(["MANUAL-MX6219I1", "MANUAL-MX6228TV", "MANUAL-MX620U57"]);

export async function DELETE(
  _: Request,
  { params }: { params: Promise<{ id: string; productId: string }> },
) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR"]);
  if (!auth.ok) return auth.res;
  const actorId = await getActorId();
  const { id: shopId, productId } = await params;

  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { id: true, name: true, sku: true, _count: { select: { orders: true, websiteOrderItems: true } } },
  });
  if (!product || !testSkus.has(product.sku)) {
    return NextResponse.json({ error: "Only the approved test products can be deleted here." }, { status: 404 });
  }
  if (product._count.orders || product._count.websiteOrderItems) {
    return NextResponse.json({ error: "This product is linked to an order and cannot be deleted." }, { status: 409 });
  }

  await prisma.$transaction(async (tx) => {
    // These are disposable catalogue test products. Remove their branch-only
    // test traces before deleting the catalogue item itself.
    await tx.branchStockMovement.deleteMany({ where: { productId } });
    await tx.branchInventory.deleteMany({ where: { productId } });
    await tx.product.delete({ where: { id: productId } });
    if (actorId) {
      await tx.actionLog.create({
        data: {
          actorId,
          entity: "Product",
          entityId: productId,
          action: "TEST_PRODUCT_DELETE",
          before: { name: product.name, sku: product.sku, shopId },
          after: { deleted: true },
        },
      });
    }
  });
  return NextResponse.json({ ok: true });
}
