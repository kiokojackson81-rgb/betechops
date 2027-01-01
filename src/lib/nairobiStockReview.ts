import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { validateNairobiAllocation, type NairobiAllocationLine } from "@/lib/nairobiStockAllocation";

export const allocationLines = z.array(z.object({
  receiptLineId: z.string().min(1).max(200),
  source: z.enum(["INTERNAL", "EXTERNAL", "EXCHANGE", "DAMAGED"]),
  quantity: z.number().int().positive().max(100000),
  productId: z.string().trim().min(1).max(200).nullable().optional(),
  externalName: z.string().trim().max(255).nullable().optional(),
  note: z.string().trim().max(1000).nullable().optional(),
})).min(1).max(200);

export function reviewOwners(receipt: { issuedById: string | null; order: { attendantId: string | null } | null; data: unknown }, submittedBy: string) {
  const owner = (receipt.data as { attendantId?: unknown } | null)?.attendantId;
  return [...new Set([submittedBy, receipt.issuedById, receipt.order?.attendantId, typeof owner === "string" ? owner : null]
    .filter((id): id is string => Boolean(id)))];
}

export function reviewRestriction(actorId: string, admin: boolean, owners: string[], benjaminIds: Set<string>) {
  if (owners.some(id => benjaminIds.has(id)) && (!admin || benjaminIds.has(actorId))) return "Benjamin’s sales require admin review.";
  if (!admin && owners.includes(actorId)) return "Another reviewer must review your own sale.";
  return null;
}

export function validateAmendment(ids: string[], lines: NairobiAllocationLine[]) {
  // One sold kit can use multiple components. Reviewers may change the component
  // count without changing the sale or leaving a receipt item unaccounted for.
  const totals = new Map<string, number>();
  for (const line of lines) totals.set(line.receiptLineId, (totals.get(line.receiptLineId) ?? 0) + line.quantity);
  if (ids.some(id => !totals.has(id))) throw new Error("Keep at least one allocation for each receipt item.");
  validateNairobiAllocation(ids.map(id => ({ id, quantity: totals.get(id)! })), lines);
}

function totals(lines: NairobiAllocationLine[]) {
  const grouped = new Map<string, { sale: number; damaged: number }>();
  for (const line of lines) {
    if (line.source === "EXTERNAL") continue;
    const id = line.productId?.trim();
    if (!id) throw new Error("Missing stock product.");
    const entry = grouped.get(id) ?? { sale: 0, damaged: 0 };
    entry[line.source === "DAMAGED" ? "damaged" : "sale"] += line.quantity;
    grouped.set(id, entry);
  }
  return grouped;
}

// Caller holds the receipt lock. Preserve the original movements, linking each
// compensating entry to the exact movement it reversed, including after retries.
export async function reviseStock(tx: Prisma.TransactionClient, shopId: string, receiptId: string, actorId: string,
  previous: NairobiAllocationLine[], next: NairobiAllocationLine[]) {
  const before = totals(previous);
  const after = totals(next);
  const saleRef = "NAIROBI-RECEIPT:" + receiptId;
  const damageRef = "NAIROBI-DAMAGE:" + receiptId;
  const movements = await tx.branchStockMovement.findMany({
    where: { shopId, reference: { in: [saleRef, damageRef] }, quantityDelta: { lt: 0 } },
    select: { id: true, productId: true, quantityDelta: true, reference: true },
  });
  const reversed = new Set((await tx.branchStockMovement.findMany({
    where: { shopId, reference: { in: movements.map(m => "NAIROBI-REVERSAL:" + m.id) } },
    select: { reference: true },
  })).map(m => m.reference));
  const active = movements.filter(m => !reversed.has("NAIROBI-REVERSAL:" + m.id));
  const ids = [...new Set([...before.keys(), ...after.keys(), ...active.map(m => m.productId)])].sort();
  for (const productId of ids) {
    const original = before.get(productId) ?? { sale: 0, damaged: 0 };
    const replacement = after.get(productId) ?? { sale: 0, damaged: 0 };
    const delta = original.sale + original.damaged - replacement.sale - replacement.damaged;
    if (delta) {
      const changed = await tx.branchInventory.updateMany({
        where: { shopId, productId, ...(delta < 0 ? { quantity: { gte: -delta } } : {}) },
        data: { quantity: { increment: delta } },
      });
      if (changed.count !== 1) throw new Error("Stock is unavailable or insufficient. Refresh and check the quantities.");
    }
    for (const kind of ["sale", "damaged"] as const) {
      const reference = kind === "sale" ? saleRef : damageRef;
      const current = active.filter(m => m.productId === productId && m.reference === reference);
      if (current.reduce((sum, m) => sum - m.quantityDelta, 0) !== original[kind]) {
        throw new Error("Stock history does not match this allocation. Reconcile the receipt before reviewing.");
      }
      if (original[kind] === replacement[kind]) continue;
      for (const movement of current) {
        await tx.branchStockMovement.create({ data: {
          shopId, productId, actorId, quantityDelta: -movement.quantityDelta, type: "ADJUSTMENT",
          reference: "NAIROBI-REVERSAL:" + movement.id, note: "Reversed by stock review for receipt " + receiptId,
        } });
      }
      if (replacement[kind]) await tx.branchStockMovement.create({ data: {
        shopId, productId, actorId, quantityDelta: -replacement[kind], type: kind === "sale" ? "SALE" : "ADJUSTMENT",
        reference, note: "Amended receipt allocation",
      } });
    }
  }
}
