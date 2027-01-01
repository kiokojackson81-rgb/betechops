import { GET } from "@/app/api/attendant/sales-breakdown/route";
import { getAttendantCommissionSummary } from "@/lib/attendantCommission";
import { prisma } from "@/lib/prisma";
jest.mock("@/lib/resolveTargetUser", () => ({ resolveTargetUserId: jest.fn().mockResolvedValue({ resolvedUserId: "staff" }) }));
jest.mock("@/lib/attendantCommission", () => ({ getAttendantCommissionSummary: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ prisma: { nairobiReceiptStockAllocation: { findUnique: jest.fn() } } }));
beforeEach(() => { jest.clearAllMocks(); process.env.NAIROBI_STOCK_PILOT_RECEIPT = "BETECH2027010152688"; delete process.env.NAIROBI_STOCK_ALLOCATION_ENABLED; });
afterAll(() => { delete process.env.NAIROBI_STOCK_PILOT_RECEIPT; });
test("marks only the pilot receipt as allocated without changing its commission", async () => {
  (getAttendantCommissionSummary as jest.Mock).mockResolvedValue({ commissionEligibleSales: 0, receiptBreakdown: [{ receiptId: "test", receiptKey: "Betech-20270101-52688", eligibleSales: 0 }, { receiptId: "other", receiptKey: "OTHER", eligibleSales: 100 }] });
  (prisma.nairobiReceiptStockAllocation.findUnique as jest.Mock).mockResolvedValue({ id: "allocation" });
  const response = await GET(new Request("http://localhost/api/attendant/sales-breakdown"));
  const body = await response.json();
  expect(body.nairobiStockEnabled).toBe(false);
  expect(body.receiptBreakdown[0]).toMatchObject({ nairobiStockAllocated: true, eligibleSales: 0 });
  expect(body.receiptBreakdown[1]).not.toHaveProperty("nairobiStockAllocated");
  expect(prisma.nairobiReceiptStockAllocation.findUnique).toHaveBeenCalledWith({ where: { receiptId: "test" }, select: { id: true } });
});
