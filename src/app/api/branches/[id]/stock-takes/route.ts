import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

const takeSchema = z.object({
  note: z.string().trim().max(500).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        actualQuantity: z.coerce.number().int().min(0).max(100000),
        varianceReason: z.string().trim().max(100).optional(),
        note: z.string().trim().max(500).optional(),
      }),
    )
    .min(1)
    .max(1000),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const { id: shopId } = await params;
  const data = takeSchema.safeParse(await req.json().catch(() => null));
  if (!data.success)
    return NextResponse.json(
      { error: "Enter a valid physical count for every product" },
      { status: 400 },
    );
  const actorId = await getActorId();
  if (!actorId)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const privileged = auth.role === "ADMIN" || auth.role === "SUPERVISOR";
  const assigned = await prisma.userShop.findUnique({
    where: { userId_shopId: { userId: actorId, shopId } },
    select: { id: true },
  });
  if (!privileged && !assigned)
    return NextResponse.json(
      { error: "You are not assigned to this branch" },
      { status: 403 },
    );
  const productIds = [
    ...new Set(data.data.items.map((item) => item.productId)),
  ];
  const balances = await prisma.branchInventory.findMany({
    where: { shopId, productId: { in: productIds } },
    select: { productId: true, quantity: true },
  });
  if (balances.length !== productIds.length)
    return NextResponse.json(
      { error: "Stock take must use branch inventory products" },
      { status: 400 },
    );
  const quantityByProduct = new Map(
    balances.map((row) => [row.productId, row.quantity]),
  );
  const invalidVariance = data.data.items.find(
    (item) =>
      item.actualQuantity !== quantityByProduct.get(item.productId) &&
      !item.varianceReason,
  );
  if (invalidVariance)
    return NextResponse.json(
      { error: "Choose a variance reason for every difference" },
      { status: 400 },
    );
  const stockTake = await prisma.$transaction(async (tx) => {
    const created = await tx.branchStockTake.create({
      data: { shopId, submittedById: actorId, note: data.data.note },
    });
    await tx.branchStockTakeItem.createMany({
      data: data.data.items.map((item) => ({
        stockTakeId: created.id,
        productId: item.productId,
        expectedQuantity: quantityByProduct.get(item.productId)!,
        actualQuantity: item.actualQuantity,
        varianceReason: item.varianceReason || null,
        note: item.note || null,
      })),
    });
    return created;
  });
  return NextResponse.json({ ok: true, stockTake }, { status: 201 });
}
