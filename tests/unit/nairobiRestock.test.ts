import { POST, GET } from "@/app/api/branches/[id]/stock-requests/route";
import { PATCH } from "@/app/api/branches/[id]/stock-requests/[requestId]/route";
import { prisma } from "@/lib/prisma";
import { requireRole, getActorId } from "@/lib/api";

jest.mock("@/lib/api", () => ({ requireRole: jest.fn(), getActorId: jest.fn() }));
jest.mock("@/lib/branchInventory", () => ({}));
jest.mock("@/lib/resolveTargetUser", () => ({ resolveTargetUserId: async () => ({ resolvedUserId: "admin" }) }));
jest.mock("@/lib/branchDelivery", () => ({ deliveryReceiver: async () => ({ userId: "ben" }) }));
jest.mock("@/lib/prisma", () => ({ prisma: {
  userShop: { findUnique: async () => ({ id: "assigned" }) },
  product: { findFirst: jest.fn(), findMany: jest.fn(), create: jest.fn() },
  branchStockRequest: { findFirst: jest.fn(), create: jest.fn(), update: jest.fn() },
  $transaction: jest.fn(),
} }));
const context = { params: Promise.resolve({ id: "n", requestId: "r" }) };
const req = (body: unknown) => new Request("http://localhost/", { method: "POST", body: JSON.stringify(body) });
const items = [{ productId: "existing", quantity: 3 }, { requestedName: "New torch", quantity: 2 }];
beforeEach(() => {
  jest.resetAllMocks();
  (getActorId as jest.Mock).mockResolvedValue("ben");
  (requireRole as jest.Mock).mockResolvedValue({ ok: true, role: "ATTENDANT" });
  (prisma.product.findMany as jest.Mock).mockResolvedValue([{ id: "existing" }]);
  (prisma.product.create as jest.Mock).mockResolvedValue({ id: "new" });
  (prisma.branchStockRequest.findFirst as jest.Mock).mockResolvedValue({ id: "r", status: "PENDING", requestedName: "New torch", productId: null });
  (prisma.$transaction as jest.Mock).mockImplementation(arg => typeof arg === "function" ? arg(prisma) : Promise.all(arg));
});
test("catalogue search works independently of branch quantities", async () => {
  const response = await GET(new Request("http://localhost/?search=torch"), context);
  expect(await response.json()).toEqual({ products: [{ id: "existing" }] });
  expect(prisma.product.findMany).toHaveBeenCalledWith(expect.objectContaining({ select: { id: true, sku: true, name: true } }));
});
test("mixed requests save pending rows without creating products", async () => {
  expect((await POST(req({ items }), context)).status).toBe(201);
  expect(prisma.branchStockRequest.create).toHaveBeenCalledTimes(2);
  expect(prisma.branchStockRequest.create).toHaveBeenCalledWith({ data: expect.objectContaining({ status: "PENDING", requestedName: "New torch", requestedById: "ben" }) });
  expect(prisma.product.create).not.toHaveBeenCalled();
});
test("only the receiver can suggest new items", async () => {
  (getActorId as jest.Mock).mockResolvedValue("other");
  expect((await POST(req({ items }), context)).status).toBe(403);
});
test("duplicate names and ambiguous lines are rejected", async () => {
  (prisma.product.findFirst as jest.Mock).mockResolvedValue({ sku: "SKU" });
  expect((await POST(req({ items }), context)).status).toBe(409);
  expect((await POST(req({ items: [{ ...items[0], requestedName: "bad" }] }), context)).status).toBe(400);
});
test("admin must supply a price or link to a product", async () => {
  expect((await PATCH(req({ action: "APPROVE" }), context)).status).toBe(403);
  (requireRole as jest.Mock).mockResolvedValue({ ok: true, role: "ADMIN" });
  expect((await PATCH(req({ action: "APPROVE" }), context)).status).toBe(400);
  expect((await PATCH(req({ action: "APPROVE", sellingPrice: 250 }), context)).status).toBe(200);
  expect(prisma.branchStockRequest.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ productId: "new", status: "APPROVED" }) }));
});
test("matching by SKU avoids duplicate creation", async () => {
  (requireRole as jest.Mock).mockResolvedValue({ ok: true, role: "ADMIN" });
  (prisma.product.findFirst as jest.Mock).mockResolvedValue({ id: "existing" });
  expect((await PATCH(req({ action: "APPROVE", existingSku: "SKU" }), context)).status).toBe(200);
  expect(prisma.product.create).not.toHaveBeenCalled();
});
