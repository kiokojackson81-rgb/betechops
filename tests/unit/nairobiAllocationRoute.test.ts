import { POST } from "@/app/api/branches/[id]/nairobi-allocations/route";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/api", () => ({ requireRole: jest.fn().mockResolvedValue({ ok: true, role: "ATTENDANT" }) }));
jest.mock("@/lib/resolveTargetUser", () => ({ resolveTargetUserId: jest.fn().mockResolvedValue({ actorId: "staff", resolvedUserId: "staff" }) }));
jest.mock("@/lib/prisma", () => ({ prisma: {
  shop: { findFirst: jest.fn() }, userShop: { findUnique: jest.fn() }, $transaction: jest.fn(),
} }));

const tx = {
  $queryRaw: jest.fn(),
  receipt: { findFirst: jest.fn() },
  nairobiReceiptStockAllocation: { findUnique: jest.fn(), create: jest.fn() },
  branchStockMovement: { findFirst: jest.fn(), create: jest.fn() },
  branchInventory: { updateMany: jest.fn() },
  actionLog: { create: jest.fn() },
};
const request = () => new Request("http://localhost/api/branches/nairobi/nairobi-allocations", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ receiptId: "r1", lines: [{ receiptLineId: "line1", source: "INTERNAL", productId: "p1", quantity: 1 }] }),
});
beforeEach(() => {
  jest.clearAllMocks();
  process.env.NAIROBI_STOCK_ALLOCATION_ENABLED = "true";
  (prisma.shop.findFirst as jest.Mock).mockResolvedValue({ name: "Nairobi", location: null });
  (prisma.userShop.findUnique as jest.Mock).mockResolvedValue({ id: "assignment" });
  (prisma.$transaction as jest.Mock).mockImplementation((fn) => fn(tx));
  tx.receipt.findFirst.mockResolvedValue({ id: "r1", receiptNumber: "R1", order: { orderNumber: "R1", items: [{ id: "line1", quantity: 1, product: { name: "Battery" } }] } });
  tx.nairobiReceiptStockAllocation.findUnique.mockResolvedValue(null);
  tx.branchStockMovement.findFirst.mockResolvedValue(null);
  tx.branchInventory.updateMany.mockResolvedValue({ count: 1 });
  tx.nairobiReceiptStockAllocation.create.mockResolvedValue({ id: "allocation", reviewStatus: "PENDING" });
});
afterAll(() => { delete process.env.NAIROBI_STOCK_ALLOCATION_ENABLED; });

test("saves the deduction and allocation under the same transaction", async () => {
  const response = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(201);
  expect(tx.branchInventory.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { shopId: "nairobi", productId: "p1", quantity: { gte: 1 } } }));
  expect(tx.branchStockMovement.create).toHaveBeenCalled();
  expect(tx.nairobiReceiptStockAllocation.create).toHaveBeenCalled();
});

test("does not deduct stock again when the receipt was already allocated", async () => {
  tx.branchStockMovement.findFirst.mockResolvedValue({ id: "existing" });
  const response = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(409);
  expect(tx.branchInventory.updateMany).not.toHaveBeenCalled();
  expect(tx.nairobiReceiptStockAllocation.create).not.toHaveBeenCalled();
});

test("does not create an allocation when stock is insufficient", async () => {
  tx.branchInventory.updateMany.mockResolvedValue({ count: 0 });
  const response = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(409);
  expect(tx.branchStockMovement.create).not.toHaveBeenCalled();
  expect(tx.nairobiReceiptStockAllocation.create).not.toHaveBeenCalled();
});

test("keeps the unfinished feature disabled unless explicitly enabled", async () => {
  delete process.env.NAIROBI_STOCK_ALLOCATION_ENABLED;
  const response = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(503);
  expect(prisma.$transaction).not.toHaveBeenCalled();
});
