jest.mock("server-only", () => ({}), { virtual: true });

jest.mock("@/lib/prisma", () => ({
  prisma: {
    receipt: { findMany: jest.fn() },
    supportReceipt: { findMany: jest.fn() },
    productCost: { findMany: jest.fn() },
    supportSale: { findMany: jest.fn() },
  },
}));

const { summarizePosReceiptsForPeriod } = require("@/lib/posReceiptSummary");
const { prisma } = require("@/lib/prisma");

describe("summarizePosReceiptsForPeriod", () => {
  beforeEach(() => {
    jest.clearAllMocks();
    prisma.supportReceipt.findMany.mockResolvedValue([]);
    prisma.productCost.findMany.mockResolvedValue([]);
    prisma.supportSale.findMany.mockResolvedValue([]);
  });

  test("shows older pending POD and project receipts as carried forward without counting them as sales", async () => {
    const old = new Date("2026-12-20T09:00:00Z");
    const base = { createdAt: old, generatedAt: old, totals: { total: 10000, buyingTotal: 6000 }, order: { totalAmount: 10000, paidAmount: 0, paymentStatus: "UNPAID", status: "PENDING", attendantId: "staff", items: [] } };
    prisma.receipt.findMany.mockResolvedValueOnce([
      { ...base, id: "pod", receiptNumber: "POD-1", data: { customerType: "pod", podDelivery: { status: "pending" } } },
      { ...base, id: "project", receiptNumber: "PROJECT-1", data: { customerType: "project", projectFlow: { isProject: true, stage: "PROJECT_SCHEDULED", projectValue: 10000 } } },
    ]);
    const summary = await summarizePosReceiptsForPeriod({ start: new Date("2026-12-24T21:00:00Z"), end: new Date("2027-01-24T20:59:59Z"), userId: "staff", ownershipMode: "staffOnly", includePendingCarryForward: true });
    expect(summary.receiptBreakdown).toHaveLength(2);
    expect(summary.receiptBreakdown.every((row: { carriedForward: boolean; eligibleSales: number }) => row.carriedForward && row.eligibleSales === 0)).toBe(true);
    expect(summary.totalSales).toBe(0);
  });

  test("counts a carried-forward POD in the period when it is delivered", async () => {
    const createdAt = new Date("2026-12-20T09:00:00Z");
    const deliveredAt = "2026-12-26T09:00:00Z";
    prisma.receipt.findMany.mockResolvedValueOnce([{ id: "pod", createdAt, generatedAt: createdAt, receiptNumber: "POD-2", totals: { total: 10000, buyingTotal: 6000, buyingPriceMode: "TOTAL" }, data: { customerType: "pod", podDelivery: { status: "delivered", deliveredAt } }, order: { orderNumber: "POD-2", totalAmount: 10000, paidAmount: 10000, paymentStatus: "PAID", status: "COMPLETED", attendantId: "staff", items: [{ quantity: 1, sellingPrice: 10000, orderCosts: [{ unitCost: 6000 }], product: {} }] } }]);
    const summary = await summarizePosReceiptsForPeriod({ start: new Date("2026-12-24T21:00:00Z"), end: new Date("2027-01-24T20:59:59Z"), userId: "staff", ownershipMode: "staffOnly", includePendingCarryForward: true });
    expect(summary.totalSales).toBe(10000);
    expect(summary.receiptBreakdown[0]).toMatchObject({ carriedForward: true, eligible: true, eligibleSales: 10000 });
  });

  test("attributes a completed project to its assigned handler", async () => {
    prisma.receipt.findMany
      .mockResolvedValueOnce([
        {
          id: "receipt-1",
          createdAt: new Date("2026-07-25T09:00:00.000Z"),
          generatedAt: new Date("2026-07-25T09:00:00.000Z"),
          receiptNumber: "R-001",
          totals: { total: 250000, buyingTotal: 150000, buyingPriceMode: "TOTAL", paymentMethod: "MPESA" },
          issuedById: "other-user",
          data: {
            customerType: "project",
            projectFlow: {
              isProject: true,
              stage: "COMPLETED_POSTED",
              paymentStatus: "FULLY_PAID",
              projectValue: 250000,
              totalPaidAmount: 250000,
              remainingAmount: 0,
              balanceAmount: 0,
              depositPendingAmount: 0,
              balancePendingAmount: 0,
              handlerStaffId: "jeniffer-id",
              updatedAt: "2026-07-25T13:36:00.000Z",
            },
          },
          order: {
            orderNumber: "R-001",
            totalAmount: 250000,
            attendantId: "different-attendant",
            paymentStatus: "PAID",
            items: [{ quantity: 1, orderCosts: [], profitSnapshots: [], product: null }],
          },
        },
      ])
      .mockResolvedValueOnce([]);

    const summary = await summarizePosReceiptsForPeriod({
      start: new Date("2026-07-25T00:00:00.000Z"),
      end: new Date("2026-08-24T23:59:59.999Z"),
      userId: "jeniffer-id",
      ownershipMode: "staffOnly",
    });

    expect(summary.totalSales).toBe(250000);
    expect(summary.totalReceipts).toBe(1);
    expect(summary.totalItems).toBe(1);
  });

  test("does not count a cancelled receipt even when it was previously paid", async () => {
    prisma.receipt.findMany
      .mockResolvedValueOnce([
        {
          id: "cancelled-receipt",
          createdAt: new Date("2026-09-12T09:00:00.000Z"),
          generatedAt: new Date("2026-09-12T09:00:00.000Z"),
          receiptNumber: "R-CANCELLED",
          totals: { total: 730000 },
          data: { paymentMethod: "MPESA", cancellation: { cancelledAt: "2026-09-12T10:00:00.000Z" } },
          order: {
            orderNumber: "R-CANCELLED",
            totalAmount: 730000,
            paymentStatus: "PAID",
            status: "CANCELED",
            items: [{ quantity: 210 }],
          },
        },
      ])
      .mockResolvedValueOnce([]);

    const summary = await summarizePosReceiptsForPeriod({
      start: new Date("2026-09-12T00:00:00.000Z"),
      end: new Date("2026-09-12T23:59:59.999Z"),
    });

    expect(summary.totalSales).toBe(0);
    expect(summary.totalReceipts).toBe(0);
    expect(summary.totalItems).toBe(0);
    expect(summary.paymentStats).toEqual({
      totalSalesMpesa: 0,
      totalSalesCash: 0,
      countMpesaReceipts: 0,
      countCashReceipts: 0,
    });
  });
});
