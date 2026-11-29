import type { Prisma, BranchStockMovementType } from "@prisma/client";

type Db = Prisma.TransactionClient;

export async function recordBranchStockMovement(tx: Db, input: { shopId: string; productId: string; quantityDelta: number; type: BranchStockMovementType; actorId?: string | null; note?: string | null; reference?: string | null }) {
  if (!Number.isInteger(input.quantityDelta) || input.quantityDelta === 0) throw new Error("Stock quantity must be a non-zero whole number.");
  const existing = await tx.branchInventory.upsert({ where: { shopId_productId: { shopId: input.shopId, productId: input.productId } }, create: { shopId: input.shopId, productId: input.productId, quantity: 0 }, update: {} });
  if (existing.quantity + input.quantityDelta < 0) throw new Error("Insufficient branch stock for this movement.");
  const inventory = await tx.branchInventory.update({ where: { id: existing.id }, data: { quantity: { increment: input.quantityDelta } } });
  await tx.branchStockMovement.create({ data: input });
  return inventory;
}

/** Keeps a sale movement idempotent when a receipt is edited or retried. */
export async function syncBranchSaleStock(tx: Db, input: { shopId: string; productId: string; quantity: number; reference: string; actorId?: string | null }) {
  const existing = await tx.branchStockMovement.findFirst({ where: { shopId: input.shopId, productId: input.productId, reference: input.reference } });
  const desiredDelta = -Math.max(0, Math.trunc(input.quantity));
  const currentDelta = existing?.quantityDelta ?? 0;
  const difference = desiredDelta - currentDelta;
  if (!difference) return;
  const inventory = await tx.branchInventory.upsert({ where: { shopId_productId: { shopId: input.shopId, productId: input.productId } }, create: { shopId: input.shopId, productId: input.productId, quantity: 0 }, update: {} });
  if (inventory.quantity + difference < 0) throw new Error("Insufficient branch stock to complete this sale.");
  await tx.branchInventory.update({ where: { id: inventory.id }, data: { quantity: { increment: difference } } });
  if (existing) await tx.branchStockMovement.update({ where: { id: existing.id }, data: { quantityDelta: desiredDelta, actorId: input.actorId ?? null } });
  else await tx.branchStockMovement.create({ data: { shopId: input.shopId, productId: input.productId, quantityDelta: desiredDelta, type: "SALE", reference: input.reference, actorId: input.actorId ?? null } });
}
