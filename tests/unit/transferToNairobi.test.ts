jest.mock("@/lib/api", () => ({ requireRole: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ prisma: { shop: { findFirst: jest.fn() }, $transaction: jest.fn() } }));
import { requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { POST } from "@/app/api/branches/[id]/transfer-to-nairobi/route";

const db = prisma as any;
const referenceId = "e47f738c-e7ca-4b5d-b158-1cb4fb02c6f0";
const params = { params: Promise.resolve({ id: "mombasa" }) };
const request = () => new Request("http://localhost/api/branches/mombasa/transfer-to-nairobi", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: referenceId, items: [{ productId: "panel", quantity: 2 }] }) });

beforeEach(() => {
  jest.clearAllMocks();
  (requireRole as jest.Mock).mockResolvedValue({ ok: true, role: "ADMIN", session: { user: { id: "admin" } } });
  db.shop.findFirst.mockResolvedValue({ id: "mombasa", name: "Mombasa", location: null });
});

test("deducts available stock and records an outgoing transfer", async () => {
  const tx = { $queryRaw: jest.fn(), branchStockMovement: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn() }, branchInventory: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) } };
  db.$transaction.mockImplementation((callback: (tx: unknown) => unknown) => callback(tx));
  const response = await POST(request(), params);
  expect(response.status).toBe(200);
  expect(tx.branchInventory.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ quantity: { gte: 2 } }), data: { quantity: { decrement: 2 } } }));
  expect(tx.branchStockMovement.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ type: "TRANSFER_OUT", quantityDelta: -2, actorId: "admin" }) }));
});

test("a retry of the same transfer does not deduct stock twice", async () => {
  const tx = { $queryRaw: jest.fn(), branchStockMovement: { findMany: jest.fn().mockResolvedValue([{ productId: "panel", quantityDelta: -2 }]), create: jest.fn() }, branchInventory: { updateMany: jest.fn() } };
  db.$transaction.mockImplementation((callback: (tx: unknown) => unknown) => callback(tx));
  const response = await POST(request(), params);
  expect((await response.json()).alreadyProcessed).toBe(true);
  expect(tx.branchInventory.updateMany).not.toHaveBeenCalled();
});

test("insufficient stock rejects the transfer", async () => {
  const tx = { $queryRaw: jest.fn(), branchStockMovement: { findMany: jest.fn().mockResolvedValue([]), create: jest.fn() }, branchInventory: { updateMany: jest.fn().mockResolvedValue({ count: 0 }) } };
  db.$transaction.mockImplementation((callback: (tx: unknown) => unknown) => callback(tx));
  const response = await POST(request(), params);
  expect(response.status).toBe(400);
  expect(tx.branchStockMovement.create).not.toHaveBeenCalled();
});
