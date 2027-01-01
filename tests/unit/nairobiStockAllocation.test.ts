import { nairobiStockCommissionPending, validateNairobiAllocation } from "@/lib/nairobiStockAllocation";

describe("Nairobi receipt stock allocation", () => {
  it("accepts mixed internal and external sources and deducts only internal items", () => {
    const result = validateNairobiAllocation([{ id: "line", quantity: 3 }], [
      { receiptLineId: "line", source: "INTERNAL", productId: "battery", quantity: 2 },
      { receiptLineId: "line", source: "EXTERNAL", externalName: "Supplier battery", quantity: 1 },
    ]);
    expect(result).toEqual({ complete: true, deductions: [{ productId: "battery", quantity: 2 }] });
  });
  it("deducts exchanges and damaged items while requiring an explanation", () => {
    const lines = [{ id: "line", quantity: 2 }];
    expect(validateNairobiAllocation(lines, [
      { receiptLineId: "line", source: "EXCHANGE", productId: "p", quantity: 1, note: "Exchange" },
      { receiptLineId: "line", source: "DAMAGED", productId: "p", quantity: 1, note: "Damaged" },
    ]).deductions).toEqual([{ productId: "p", quantity: 2 }]);
    expect(() => validateNairobiAllocation(lines, [{ receiptLineId: "line", source: "DAMAGED", productId: "p", quantity: 1 }])).toThrow();
  });
  it("keeps partial allocations pending and rejects quantities above the receipt", () => {
    const lines = [{ id: "line", quantity: 2 }];
    expect(validateNairobiAllocation(lines, [{ receiptLineId: "line", source: "EXTERNAL", externalName: "Item", quantity: 1 }]).complete).toBe(false);
    expect(() => validateNairobiAllocation(lines, [{ receiptLineId: "line", source: "INTERNAL", productId: "p", quantity: 3 }])).toThrow();
  });
  it("rejects items from a different receipt", () => {
    expect(() => validateNairobiAllocation([{ id: "line", quantity: 1 }], [{ receiptLineId: "other", source: "EXTERNAL", externalName: "Item", quantity: 1 }])).toThrow();
  });
});

test("only Nairobi receipts created after activation need a complete stock allocation", () => {
  const activatedAt = new Date("2027-01-01T00:00:00Z");
  const input = { isNairobi: true, activatedAt, createdAt: new Date("2027-01-02T00:00:00Z"), allocationComplete: false, automaticDeductionComplete: false };
  expect(nairobiStockCommissionPending(input)).toBe(true);
  expect(nairobiStockCommissionPending({ ...input, allocationComplete: true })).toBe(false);
  expect(nairobiStockCommissionPending({ ...input, automaticDeductionComplete: true })).toBe(false);
  expect(nairobiStockCommissionPending({ ...input, createdAt: new Date("2026-12-31T23:59:59Z") })).toBe(false);
  expect(nairobiStockCommissionPending({ ...input, isNairobi: false })).toBe(false);
  expect(nairobiStockCommissionPending({ ...input, activatedAt: null })).toBe(false);
});
