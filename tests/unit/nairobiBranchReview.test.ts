import { PATCH } from "@/app/api/branches/[id]/receipt-stock-reviews/[receiptId]/route";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/api", () => ({ requireRole: jest.fn().mockResolvedValue({ ok: true, role: "ADMIN" }), getActorId: jest.fn().mockResolvedValue("admin") }));
jest.mock("@/lib/prisma", () => ({ prisma: { shop: { findUnique: jest.fn() }, receipt: { findFirst: jest.fn() }, $transaction: jest.fn() } }));

test("cannot mark Nairobi stock as allocated from Nairobi without a deduction", async () => {
  (prisma.shop.findUnique as jest.Mock).mockResolvedValue({ name: "Betech Solar", location: "Nairobi" });
  const req = new Request("http://localhost", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "ALLOCATED_FROM_NAIROBI" }) });
  const response = await PATCH(req, { params: Promise.resolve({ id: "nairobi", receiptId: "receipt" }) });
  expect(response.status).toBe(400);
  expect(prisma.receipt.findFirst).not.toHaveBeenCalled();
  expect(prisma.$transaction).not.toHaveBeenCalled();
});
