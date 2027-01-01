import { NextRequest } from "next/server";
import { POST } from "@/app/api/receipts/[id]/cancel/route";
import { prisma } from "@/lib/prisma";
import { recordBranchStockMovement } from "@/lib/branchInventory";

jest.mock("@/lib/api", () => ({ requireRole: jest.fn().mockResolvedValue({ ok: true, session: { user: { id: "admin" } } }) }));
jest.mock("@/lib/prisma", () => ({ prisma: { receipt: { findUnique: jest.fn() }, $transaction: jest.fn() } }));
jest.mock("@/lib/marketingReceiptCleanup", () => ({ cleanupMarketingReceipts: jest.fn(), cleanupSupportReceipts: jest.fn() }));
jest.mock("@/lib/branchInventory", () => ({ recordBranchStockMovement: jest.fn() }));
jest.mock("@/lib/supportCommission", () => ({ recomputeSupportCommissionLedger: jest.fn() }));
jest.mock("@/lib/posCustomerAccountSync", () => ({ syncPosReceiptToCustomerAccount: jest.fn().mockResolvedValue(undefined) }));
jest.mock("@/lib/receiptSseBroker", () => ({ publishSummaryUpdate: jest.fn() }));
const tx = {
  $queryRaw: jest.fn(), order: { findUnique: jest.fn(), update: jest.fn() },
  receipt: { update: jest.fn() }, commissionEarning: { deleteMany: jest.fn() }, commissionRecord: { deleteMany: jest.fn() },
  branchStockMovement: { findMany: jest.fn(), findFirst: jest.fn() }, actionLog: { create: jest.fn() },
};
beforeEach(() => {
  jest.clearAllMocks();
  (prisma.receipt.findUnique as jest.Mock).mockResolvedValue({ id: "r1", receiptNumber: "R1", data: {}, order: { id: "o1", orderNumber: "R1", status: "COMPLETED", paymentStatus: "PAID", paidAmount: 10, totalAmount: 10, attendantId: null, items: [] } });
  (prisma.$transaction as jest.Mock).mockImplementation((fn) => fn(tx));
  tx.order.findUnique.mockResolvedValue({ status: "COMPLETED" });
  tx.branchStockMovement.findMany.mockResolvedValue([{ id: "m1", shopId: "nairobi", productId: "p1", quantityDelta: -2, reference: "NAIROBI-RECEIPT:r1" }]);
  tx.branchStockMovement.findFirst.mockResolvedValue(null);
});
test("cancelling a Nairobi allocation restores its stock once", async () => {
  const request = new NextRequest("http://localhost/api/receipts/r1/cancel", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  const response = await POST(request, { params: Promise.resolve({ id: "r1" }) });
  expect(response.status).toBe(200);
  expect(tx.$queryRaw).toHaveBeenCalled();
  expect(recordBranchStockMovement).toHaveBeenCalledWith(tx, expect.objectContaining({ shopId: "nairobi", productId: "p1", quantityDelta: 2, reference: "NAIROBI-RECEIPT-CANCEL:r1:m1" }));
});

test("a corrected sale is returned only if it has no existing reversal", async () => {
  tx.branchStockMovement.findMany.mockResolvedValueOnce([
    { id: "m1", shopId: "n", productId: "p1", quantityDelta: -3, reference: "KIT-RECEIPT:r1:CORRECTION:c1" },
    { id: "m2", shopId: "n", productId: "p2", quantityDelta: -1, reference: "KIT-RECEIPT:r1" },
  ]);
  tx.branchStockMovement.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: "returned" });
  const request = new NextRequest("http://localhost/api/receipts/r1/cancel", { method: "POST", headers: { "content-type": "application/json" }, body: "{}" });
  expect((await POST(request, { params: Promise.resolve({ id: "r1" }) })).status).toBe(200);
  expect(tx.branchStockMovement.findMany.mock.calls[0][0].where.OR).toContainEqual({ reference: { startsWith: "KIT-RECEIPT:r1:CORRECTION:" } });
  expect(recordBranchStockMovement).toHaveBeenCalledTimes(1);
  expect(recordBranchStockMovement).toHaveBeenCalledWith(tx, expect.objectContaining({ reference: "KIT-RECEIPT-CANCEL:r1:m1", quantityDelta: 3 }));
});

test("cancellation skips stock already restored by a Nairobi rejection or amendment", async () => {
  tx.branchStockMovement.findFirst.mockResolvedValueOnce({id:"reversal"});
  const request = new NextRequest("http://localhost/api/receipts/r1/cancel", { method: "POST", body: "{}" });
  expect((await POST(request, {params: Promise.resolve({id:"r1"})})).status).toBe(200);
  expect(tx.branchStockMovement.findFirst.mock.calls[0][0].where.reference.in).toContain("NAIROBI-REVERSAL:m1");
  expect(recordBranchStockMovement).not.toHaveBeenCalled();
});
