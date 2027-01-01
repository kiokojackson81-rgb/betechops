jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/prisma", () => ({ prisma: {
  receipt: { findMany: jest.fn() }, supportReceipt: { findMany: jest.fn() }, supportSale: { findMany: jest.fn() }, productCost: { findMany: jest.fn() }, commissionEarning: { findMany: jest.fn() },
} }));
import { computeDirectProfitShareCommission } from "@/lib/onlineCommission";
import { prisma } from "@/lib/prisma";
import { getReceiptRecognitionDate, getReceiptProfitRecognitionDate } from "@/lib/receiptRecognition";
import { computeAdminReceiptSummary } from "@/lib/adminReceiptsSummary";
import { summarizePosReceiptsForPeriod } from "@/lib/posReceiptSummary";
import { getReleasedPosProductCommissionForStaffPeriod } from "@/lib/posProductCommission";
import { ledgerEntriesForRecognitionPeriod } from "@/lib/ledgerRecognition";
const yesterday = new Date("2026-09-21T10:00:00+03:00");
const today = new Date("2026-09-22T10:00:00+03:00");
const tomorrow = new Date("2026-09-23T10:00:00+03:00");
const range = (day: string) => ({ start: new Date(`${day}T00:00:00+03:00`), end: new Date(`${day}T23:59:59.999+03:00`) });
let receipt: any;
beforeEach(() => {
  jest.clearAllMocks();
  receipt = { id: "r", receiptNumber: "Betech-20260921-1", createdAt: yesterday, generatedAt: yesterday, totals: { total: 10000, buyingTotal: 6000, buyingPriceMode: "TOTAL" }, data: { paymentMethod: "MPESA", buyingPriceUpdatedAt: today.toISOString() }, order: { orderNumber: "Betech-20260921-1", attendantId: "staff", paymentStatus: "PAID", status: "COMPLETED", totalAmount: 10000, items: [{ quantity: 1, sellingPrice: 10000, orderCosts: [{ unitCost: 6000, createdAt: today }], product: {} }] } };
  (prisma.receipt.findMany as jest.Mock).mockImplementation(async () => [receipt]);
  (prisma.supportReceipt.findMany as jest.Mock).mockResolvedValue([]);
  (prisma.supportSale.findMany as jest.Mock).mockResolvedValue([]);
  (prisma.productCost.findMany as jest.Mock).mockResolvedValue([]);
});
test("ordinary sale stays in its completed period when pricing is entered later", async () => {
  for (const summarize of [computeAdminReceiptSummary, summarizePosReceiptsForPeriod]) {
    const old = await summarize({ ...range("2026-09-21"), onlyPos: true, scope: "global" } as any);
    expect(old.totalSales).toBe(10000); expect(old.totalProfit).toBe(summarize === computeAdminReceiptSummary ? 0 : 4000);
    const current = await summarize({ ...range("2026-09-22"), onlyPos: true, scope: "global" } as any);
    expect(current.totalSales).toBe(0); expect(current.totalProfit).toBe(summarize === computeAdminReceiptSummary ? 4000 : 0);
  }
});
test("POD sales stay on delivery day and admin sees profit when costs are entered", async () => {
  receipt.data = { buyingPriceUpdatedAt: tomorrow.toISOString(), podDelivery: { status: "delivered", deliveredAt: today.toISOString() } };
  for (const day of ["2026-09-21", "2026-09-22", "2026-09-23"]) {
    const summary = await computeAdminReceiptSummary({ ...range(day), onlyPos: true, scope: "global" });
    expect(summary.totalSales).toBe(day === "2026-09-22" ? 10000 : 0);
    expect(summary.totalProfit).toBe(day === "2026-09-23" ? 4000 : 0);
  }
});
test.each(["pending", "dispatched", "delivery_failed"])("POD %s never recognizes a financial sale", async status => {
  receipt.data.podDelivery = { status, deliveredAt: today.toISOString() };
  expect(getReceiptRecognitionDate(receipt)).toBeNull();
  for (const summarize of [computeAdminReceiptSummary, summarizePosReceiptsForPeriod]) {
    const summary = await summarize({ ...range("2026-09-22"), onlyPos: true, scope: "global" } as any);
    expect(summary.totalSales).toBe(0);
    expect(summary.totalProfit).toBe(0);
  }
});
test("completed ordinary sale earns sales credit while profit waits for pricing", () => {
  receipt.totals = { total: 10000 };
  receipt.order.items[0].orderCosts = [];
  expect(getReceiptRecognitionDate(receipt)).toEqual(yesterday);
  expect(getReceiptProfitRecognitionDate(receipt)).toBeNull();
});
test("pricing corrections do not move an already completed receipt to another day", () => {
  receipt.data.financialRecognitionAt = today.toISOString();
  receipt.data.buyingPriceUpdatedAt = tomorrow.toISOString();
  expect(getReceiptRecognitionDate(receipt)).toEqual(yesterday);
});
test("released product commission belongs to the receipt completion day, not later approval day", async () => {
  (prisma.commissionEarning.findMany as jest.Mock).mockResolvedValue([{ amount: 200, basis: "product_flat", createdAt: yesterday, calcDetail: { approvedAt: tomorrow.toISOString() }, orderItem: { order: { receipt } } }]);
  expect(await getReleasedPosProductCommissionForStaffPeriod("staff", range("2026-09-21").start, range("2026-09-21").end)).toBe(200);
  expect(await getReleasedPosProductCommissionForStaffPeriod("staff", range("2026-09-23").start, range("2026-09-23").end)).toBe(0);
});
test("historical daily ledger rows follow the linked POS date without rewriting source records", async () => {
  const entries = [{ id: "entry", date: yesterday, receipts: [{ receiptNumber: receipt.receiptNumber, sellingTotal: 10000, buyingTotal: 6000 }], sales: [] }];
  const recognized = await ledgerEntriesForRecognitionPeriod(entries, range("2026-09-21").start, range("2026-09-21").end, prisma);
  expect(recognized[0]).toMatchObject({ date: yesterday, totalSales: 10000, totalProfit: 4000 });
  expect(await ledgerEntriesForRecognitionPeriod(entries, range("2026-09-22").start, range("2026-09-22").end, prisma)).toEqual([]);
  expect(entries[0].date).toEqual(yesterday);
});
test("historical support pricing validates a completed receipt without moving its period", async () => {
  delete receipt.data.buyingPriceUpdatedAt;
  receipt.totals = { total: 10000 };
  receipt.order.items = [];
  (prisma.supportReceipt.findMany as jest.Mock).mockResolvedValue([{ receiptKey: "2026-09-22:BETECH202609211", buyingTotal: 6000, items: [{ buyingPrice: 6000, pricedAt: today }] }]);
  const summary = await computeAdminReceiptSummary({ ...range("2026-09-21"), onlyPos: true, scope: "global" });
  expect(summary.totalSales).toBe(10000); expect(summary.totalProfit).toBe(0);
  const priced = await computeAdminReceiptSummary({ ...range("2026-09-22"), onlyPos: true, scope: "global" });
  expect(priced.totalSales).toBe(0); expect(priced.totalProfit).toBe(4000);
});

test("projects use completion rather than later pricing for trading-period recognition", () => {
  receipt.data.projectFlow = { isProject: true, stage: "COMPLETED_POSTED", projectValue: 10000, totalPaidAmount: 10000, completedAt: yesterday.toISOString() };
  expect(getReceiptRecognitionDate(receipt)).toEqual(yesterday);
  receipt.data.projectFlow.completedAt = tomorrow.toISOString();
  expect(getReceiptRecognitionDate(receipt)).toEqual(tomorrow);
  receipt.data.projectFlow.stage = "PROJECT_INSTALLED";
  expect(getReceiptRecognitionDate(receipt)).toBeNull();
});

 test("refunds override stale paid project and POD markers", async () => {
  receipt.order.paidAmount = 5000;
  receipt.data.podDelivery = { status: "delivered", deliveredAt: today.toISOString(), paidAt: today.toISOString() };
  expect(getReceiptRecognitionDate(receipt)).toBeNull();
  for (const summarize of [computeAdminReceiptSummary, summarizePosReceiptsForPeriod]) {
    const result = await summarize({ ...range("2026-09-22"), onlyPos: true } as any);
    expect(result.totalSales).toBe(0); expect(result.totalProfit).toBe(0);
  }
  (prisma.commissionEarning.findMany as jest.Mock).mockResolvedValue([{ amount: 200, basis: "product_flat", orderItem: { order: { receipt } } }]);
  expect(await getReleasedPosProductCommissionForStaffPeriod("staff", range("2026-09-22").start, range("2026-09-22").end)).toBe(0);
});
 test("a mixed receipt counts towards sales but earns no profit until every line is priced", async () => {
  receipt.totals = { total: 25000, buyingTotal: 15550, needsPricing: false };
  receipt.order.totalAmount = receipt.order.paidAmount = 25000;
  receipt.order.items = [{ quantity: 2, sellingPrice: 1500, orderCosts: [], product: {} }, { quantity: 1, sellingPrice: 22000, orderCosts: [{ unitCost: 15550, createdAt: today }] }];
  (prisma.supportReceipt.findMany as jest.Mock).mockResolvedValue([{ receiptNumber: receipt.receiptNumber, buyingTotal: 15550, items: [{ buyingPrice: 0 }, { buyingPrice: 15550 }] }]);
  const result = await summarizePosReceiptsForPeriod(range("2026-09-22"));
  expect(result.totalSales).toBe(0);
  // Created yesterday: visible in the full trading period audit, not falsely recognized today.
  const period = await summarizePosReceiptsForPeriod({ start: yesterday, end: tomorrow });
  expect(period.totalProfit).toBe(0);
  expect(period.totalSales).toBe(25000);
  expect(period.receiptBreakdown[0]).toMatchObject({ sales: 25000, eligibleSales: 25000, eligible: true, pricingPending: true, profit: 0, reason: "Eligible" });
});
test("profit is recomputed from costs rather than stale persisted profit", async () => {
  receipt.totals = { total: 10000, profit: 9999 };
  const result = await summarizePosReceiptsForPeriod(range("2026-09-21"));
  expect(result.totalProfit).toBe(4000);
  receipt.order.items[0].orderCosts[0].unitCost = 11000;
  expect((await summarizePosReceiptsForPeriod(range("2026-09-21"))).totalProfit).toBe(-1000);
});
 test("POD support pricing deducts delivery costs once and canonical aliases do not duplicate profit", async () => {
  receipt.totals = { total: 10000 };
  receipt.data.podDelivery = { status: "delivered", deliveredAt: today.toISOString(), deliveryFee: 500 };
  (prisma.supportReceipt.findMany as jest.Mock).mockResolvedValue([{ receiptNumber: receipt.receiptNumber, receiptKey: "2026-09-22:BETECH202609211", sellingTotal: 10000, buyingTotal: 6000, items: [{ buyingPrice: 6000, pricedAt: today }] }]);
  for (const summarize of [computeAdminReceiptSummary, summarizePosReceiptsForPeriod]) {
    const result = await summarize({ ...range("2026-09-22"), onlyPos: true } as any);
    expect(result.totalProfit).toBe(3500); expect(result.totalSales).toBe(10000);
  }
});

test("completed KSh 100 receipt counts once and releases only profit after admin enters cost", async () => {
  receipt.receiptNumber = receipt.order.orderNumber = "BETECH2027010121694";
  receipt.order.totalAmount = receipt.order.paidAmount = 100;
  receipt.totals = { total: 100, needsPricing: true };
  receipt.order.items = [{ quantity: 1, sellingPrice: 100, orderCosts: [], product: {} }];
  const period = { ...range("2026-09-21"), profitRecognitionMode: "recognizedDate" as const, includeProfitCarryForward: true };
  const before = await summarizePosReceiptsForPeriod(period);
  expect(before.totalSales).toBe(100);
  expect(before.totalProfit).toBe(0);
  expect(before.receiptBreakdown[0]).toMatchObject({ eligible: true, reason: "Eligible", eligibleSales: 100, pricingPending: true, salesDate: yesterday });
  const admin = await computeAdminReceiptSummary({ ...period, onlyPos: true, scope: "global" });
  expect(admin.awaitingPricingCount).toBe(1);
  receipt.totals = { total: 100, needsPricing: false, buyingTotal: 60, buyingPriceMode: "TOTAL" };
  const original = await summarizePosReceiptsForPeriod(period);
  expect(original.totalSales).toBe(100);
  expect(original.totalProfit).toBe(0);
  const priced = await summarizePosReceiptsForPeriod({ ...period, ...range("2026-09-22") });
  expect(priced.totalSales).toBe(0);
  expect(priced.recordedSales).toBe(0);
  expect(priced.totalProfit).toBe(40);
  expect(computeDirectProfitShareCommission(priced.totalSales, priced.totalProfit, 0.1).amount).toBe(4);
  const pricingDay = await computeAdminReceiptSummary({ ...range("2026-09-22"), onlyPos: true, scope: "global" });
  expect(pricingDay.totalProfit).toBe(40);
  expect(pricingDay.totalSales).toBe(0);
  expect(priced.receiptBreakdown[0]).toMatchObject({ eligibleSales: 0, profitOnly: true, profit: 40 });
});
