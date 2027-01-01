import type { NairobiAllocationLine } from "@/lib/nairobiStockAllocation";
export type Sold = {id: string; productId: string; quantity: number; product: {sku: string; name: string}};

export function perUnit(item: Sold, lines: NairobiAllocationLine[]) {
  const selected = lines.filter(line => line.receiptLineId === item.id);
  const totals = new Map<string,number>();
  for (const line of selected) {
    if (line.source !== "INTERNAL" || !line.productId) return [];
    totals.set(line.productId, (totals.get(line.productId) || 0) + line.quantity);
  }
  const components = [...totals].map(([productId,total]) => ({productId,quantity:total/item.quantity}));
  return components.every(c => Number.isSafeInteger(c.quantity) && c.quantity > 0) ? components : [];
}
