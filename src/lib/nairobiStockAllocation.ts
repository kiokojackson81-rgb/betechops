/** Pure validation for receipt stock allocations. Database writes must still
 * lock the receipt and check current stock in the same transaction. */
export type NairobiStockSource = "INTERNAL" | "EXTERNAL" | "EXCHANGE" | "DAMAGED";

export type NairobiReceiptLine = { id: string; quantity: number };
export type NairobiAllocationLine = {
  receiptLineId: string;
  source: NairobiStockSource;
  quantity: number;
  productId?: string | null;
  externalName?: string | null;
  note?: string | null;
};

export function normalizeReceiptReference(value: unknown): string {
  return String(value || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function isNairobiStockPilotReceipt(receiptNumber: unknown, orderNumber?: unknown): boolean {
  const pilot = normalizeReceiptReference(process.env.NAIROBI_STOCK_PILOT_RECEIPT);
  return Boolean(pilot && (pilot === normalizeReceiptReference(receiptNumber) || pilot === normalizeReceiptReference(orderNumber)));
}

export function validateNairobiAllocation(receiptLines: NairobiReceiptLine[], allocations: NairobiAllocationLine[]) {
  const receiptQuantities = new Map<string, number>();
  for (const line of receiptLines) {
    if (!line.id || receiptQuantities.has(line.id) || !Number.isSafeInteger(line.quantity) || line.quantity < 1) {
      throw new Error("The receipt contains an invalid item quantity.");
    }
    receiptQuantities.set(line.id, line.quantity);
  }
  if (!receiptQuantities.size || !allocations.length) throw new Error("Add the receipt items before saving the allocation.");
  const allocated = new Map<string, number>();
  const deductions = new Map<string, number>();
  for (const line of allocations) {
    if (!receiptQuantities.has(line.receiptLineId)) throw new Error("An allocation does not belong to this receipt.");
    if (!Number.isSafeInteger(line.quantity) || line.quantity < 1) throw new Error("Enter a positive whole quantity for each item.");
    if (!["INTERNAL", "EXTERNAL", "EXCHANGE", "DAMAGED"].includes(line.source)) throw new Error("Choose a valid stock source.");
    if (line.source === "EXTERNAL") {
      if (!line.productId?.trim() && !line.externalName?.trim()) throw new Error("Choose or name the externally sourced item.");
    } else {
      const productId = line.productId?.trim();
      if (!productId) throw new Error("Choose an internal stock item for each deduction.");
      if ((line.source === "EXCHANGE" || line.source === "DAMAGED") && !line.note?.trim()) throw new Error("Explain the exchange or damaged item.");
      deductions.set(productId, (deductions.get(productId) ?? 0) + line.quantity);
    }
    allocated.set(line.receiptLineId, (allocated.get(line.receiptLineId) ?? 0) + line.quantity);
  }
  for (const [id, quantity] of allocated) {
    if (quantity > receiptQuantities.get(id)!) throw new Error("Allocated quantities exceed the receipt quantity.");
  }
  return {
    complete: [...receiptQuantities].every(([id, quantity]) => allocated.get(id) === quantity),
    deductions: [...deductions].map(([productId, quantity]) => ({ productId, quantity })),
  };
}

/** Decide whether the new stock requirement applies without changing profit.
 * The caller supplies the activation time and any persisted allocation. */
export function nairobiStockCommissionPending(input: {
  createdAt: Date;
  activatedAt: Date | null;
  isNairobi: boolean;
  allocationComplete: boolean;
  automaticDeductionComplete: boolean;
}): boolean {
  if (!input.isNairobi || !input.activatedAt) return false;
  if (!Number.isFinite(input.createdAt.getTime()) || !Number.isFinite(input.activatedAt.getTime())) {
    throw new Error("A valid receipt and activation date are required.");
  }
  if (input.createdAt < input.activatedAt) return false;
  return !input.allocationComplete && !input.automaticDeductionComplete;
}
