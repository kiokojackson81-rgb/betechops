import { stockDeductionBlock } from "@/lib/receiptStockEligibility";
import { reviewStockReturn } from "@/app/admin/branches/[id]/CancelledStockReturns";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/auth", () => ({ auth: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ prisma: { $transaction: jest.fn() } }));
jest.mock("next/cache", () => ({ revalidatePath: jest.fn() }));

const speedaf = { customerType: "pod", podDelivery: { provider: "Speedaf", status: "dispatched" } };
const cases: [string, string, object, boolean][] = [
  ["SpeedAF dispatch", "PENDING", speedaf, false],
  ["SpeedAF delivered but order still open", "DELIVERED", { customerType: "pod", podDelivery: { status: "delivered" } }, false],
  ["SpeedAF complete", "COMPLETED", speedaf, true],
  ["failed SpeedAF", "COMPLETED", { customerType: "pod", podDelivery: { status: "delivery_failed" } }, false],
  ["project immediately", "PENDING", { projectFlow: { isProject: true, stage: "BOOKED" } }, true],
  ["cancelled project", "CANCELED", { customerType: "project" }, false],
  ["cancelled metadata", "COMPLETED", { cancellation: {} }, false],
  ["prepaid pending delivery", "COMPLETED", { customerType: "delivery", deliveryStatus: "pending" }, false],
  ["prepaid delivery", "COMPLETED", { customerType: "delivery", deliveryStatus: "delivered" }, true],
  ["rider pending", "PENDING", { customerType: "delivery", podDelivery: { directDelivery: true, status: "ready_for_outcome" } }, false],
  ["rider delivered", "PENDING", { customerType: "delivery", podDelivery: { directDelivery: true, status: "delivered" } }, true],
  ["website delivered", "DELIVERED", { customerType: "delivery", deliveryStatus: "pending" }, true],
  ["counter sale", "COMPLETED", {}, true],
  ["pending order", "PENDING", {}, false],
];
test.each(cases)("%s", (_, status, data, eligible) => {
  expect(stockDeductionBlock({ data, order: { status } }) === null).toBe(eligible);
});
test("only admin acknowledges a return, once, without a second stock change", async () => {
  const updateMany = jest.fn().mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
  const create = jest.fn();
  (prisma.$transaction as jest.Mock).mockImplementation(fn => fn({ branchStockMovement: { updateMany }, actionLog: { create } }));
  (auth as jest.Mock).mockResolvedValue({ user: { id: "staff", role: "SUPERVISOR" } });
  await expect(reviewStockReturn("n", "m")).rejects.toThrow("Admin");
  expect(updateMany).not.toHaveBeenCalled();
  (auth as jest.Mock).mockResolvedValue({ user: { id: "admin", role: "ADMIN" } });
  await reviewStockReturn("n", "m");
  await reviewStockReturn("n", "m");
  expect(updateMany).toHaveBeenCalledWith({
    where: expect.objectContaining({ id: "m", shopId: "n", returnReviewedAt: null, quantityDelta: { gt: 0 } }),
    data: { returnReviewedBy: "admin", returnReviewedAt: expect.any(Date) },
  });
  expect(create).toHaveBeenCalledTimes(1);
});
