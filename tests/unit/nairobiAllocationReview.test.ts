import { PATCH } from "@/app/api/branches/[id]/nairobi-allocation-review/route";
import { prisma } from "@/lib/prisma";
import { requireRoleOrBenjamin } from "@/lib/api";

jest.mock("@/lib/api", () => ({ requireRoleOrBenjamin: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ prisma: { shop: { findFirst: jest.fn() }, userShop: { findUnique: jest.fn() }, $transaction: jest.fn() } }));
const tx = { nairobiReceiptStockAllocation: { updateMany: jest.fn() }, actionLog: { create: jest.fn() } };
const request = () => new Request("http://localhost/api/branches/nairobi/nairobi-allocation-review", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ id: "a1", note: "Checked" }) });
beforeEach(() => {
  jest.clearAllMocks(); process.env.NAIROBI_STOCK_ALLOCATION_ENABLED = "true";
  (requireRoleOrBenjamin as jest.Mock).mockResolvedValue({ ok: true, role: "ADMIN", isBenjamin: false, session: { user: { id: "admin" } } });
  (prisma.shop.findFirst as jest.Mock).mockResolvedValue({ name: "Nairobi", location: null });
  (prisma.$transaction as jest.Mock).mockImplementation((fn) => fn(tx));
  tx.nairobiReceiptStockAllocation.updateMany.mockResolvedValue({ count: 1 });
});
afterAll(() => { delete process.env.NAIROBI_STOCK_ALLOCATION_ENABLED; });
test("records a review and its audit entry in one transaction", async () => {
  expect((await PATCH(request(), { params: Promise.resolve({ id: "nairobi" }) })).status).toBe(200);
  expect(tx.nairobiReceiptStockAllocation.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "a1", shopId: "nairobi", reviewStatus: "PENDING" } }));
  expect(tx.actionLog.create).toHaveBeenCalled();
});
test("does not record an audit event when already reviewed", async () => {
  tx.nairobiReceiptStockAllocation.updateMany.mockResolvedValue({ count: 0 });
  expect((await PATCH(request(), { params: Promise.resolve({ id: "nairobi" }) })).status).toBe(409);
  expect(tx.actionLog.create).not.toHaveBeenCalled();
});
test("does not allow an unassigned Benjamin to review a branch", async () => {
  (requireRoleOrBenjamin as jest.Mock).mockResolvedValue({ ok: true, role: "ATTENDANT", isBenjamin: true, session: { user: { id: "benjamin" } } });
  (prisma.userShop.findUnique as jest.Mock).mockResolvedValue(null);
  expect((await PATCH(request(), { params: Promise.resolve({ id: "nairobi" }) })).status).toBe(403);
  expect(prisma.$transaction).not.toHaveBeenCalled();
});
