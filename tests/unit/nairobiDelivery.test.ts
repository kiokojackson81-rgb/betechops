import { PATCH } from "@/app/api/branches/[id]/stock-requests/[requestId]/route";
import { POST } from "@/app/api/branches/[id]/stock-requests/confirm-all/route";
import { visibleStockRequests } from "@/lib/branchDelivery";
import { prisma } from "@/lib/prisma";
import { resolveTargetUserId } from "@/lib/resolveTargetUser";
import { recordBranchStockMovement } from "@/lib/branchInventory";

jest.mock("@/lib/api", () => ({ requireRole: async () => ({ ok: true, role: "ATTENDANT" }) }));
jest.mock("@/lib/resolveTargetUser", () => ({ resolveTargetUserId: jest.fn() }));
jest.mock("@/lib/branchInventory", () => ({ recordBranchStockMovement: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ prisma: {
  shop: { findFirst: jest.fn() }, userShop: { findFirst: jest.fn() },
  branchStockRequest: { findFirst: jest.fn(), findMany: jest.fn(), update: jest.fn() },
  $transaction: jest.fn(),
} }));
const delivery = { id: "old", status: "APPROVED", quantity: 3, productId: "p", requestedById: "other" };
const context = { params: Promise.resolve({ id: "shop", requestId: "old" }) };
const req = (action = "CONFIRM_RECEIVED") => new Request("http://localhost/", { method: "PATCH", body: JSON.stringify({ action }) });
function login(actorId: string, resolvedUserId = actorId) {
  (resolveTargetUserId as jest.Mock).mockResolvedValue({ actorId, resolvedUserId });
}
beforeEach(() => {
  jest.clearAllMocks();
  login("ben");
  (prisma.shop.findFirst as jest.Mock).mockResolvedValue({ name: "Betech Solar Nairobi" });
  (prisma.userShop.findFirst as jest.Mock).mockResolvedValue({ userId: "ben" });
  (prisma.branchStockRequest.findFirst as jest.Mock).mockResolvedValue(delivery);
  (prisma.branchStockRequest.findMany as jest.Mock).mockResolvedValue([delivery]);
  (prisma.$transaction as jest.Mock).mockImplementation(fn => fn(prisma));
});
test("Benjamin sees all approved Nairobi deliveries including older deliveries assigned to others", async () => {
  await visibleStockRequests("shop", "ben", false, true);
  expect(prisma.branchStockRequest.findMany).toHaveBeenCalledWith({
    where: { shopId: "shop", status: "APPROVED" }, orderBy: { createdAt: "desc" },
  });
  expect((await PATCH(req(), context)).status).toBe(200);
  expect(prisma.userShop.findFirst).toHaveBeenCalledWith(expect.objectContaining({
    where: { shopId: "shop", user: { isActive: true, email: { equals: "benjamin@betech.co.ke", mode: "insensitive" } } },
  }));
  expect(recordBranchStockMovement).toHaveBeenCalledWith(prisma, expect.objectContaining({ actorId: "ben", quantityDelta: 3 }));
});
test("bulk receipt by Benjamin covers the whole branch", async () => {
  expect((await POST(req(), context)).status).toBe(200);
  expect(prisma.branchStockRequest.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { shopId: "shop", status: "APPROVED" } }));
});
test.each([["other", "other"], ["admin", "ben"]])("blocks receipt and disputes for %s", async (actor, target) => {
  login(actor, target);
  expect((await PATCH(req(), context)).status).toBe(403);
  expect((await PATCH(req("DISPUTE"), context)).status).toBe(403);
  expect((await POST(req(), context)).status).toBe(403);
  expect(recordBranchStockMovement).not.toHaveBeenCalled();
});
test("missing assignment blocks Nairobi receipt", async () => {
  (prisma.userShop.findFirst as jest.Mock).mockResolvedValue(null);
  expect((await POST(req(), context)).status).toBe(403);
});
test("Mombasa keeps requester confirmation", async () => {
  (prisma.shop.findFirst as jest.Mock).mockResolvedValue({ name: "Mombasa" });
  login("other");
  expect((await PATCH(req(), context)).status).toBe(200);
});
