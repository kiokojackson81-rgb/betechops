import { GET } from "@/app/api/attendant/sales-breakdown/route";
import { getAttendantCommissionSummary } from "@/lib/attendantCommission";
import { prisma } from "@/lib/prisma";
jest.mock("@/lib/resolveTargetUser", () => ({ resolveTargetUserId: jest.fn().mockResolvedValue({ resolvedUserId: "staff" }) }));
jest.mock("@/lib/attendantCommission", () => ({ getAttendantCommissionSummary: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ prisma: { userShop: { findFirst: jest.fn() }, branchStockMovement: { findMany: jest.fn().mockResolvedValue([]) }, nairobiReceiptStockAllocation: { findMany: jest.fn() } } }));
beforeEach(() => { jest.clearAllMocks(); process.env.NAIROBI_STOCK_PILOT_RECEIPT = "BETECH2027010152688"; delete process.env.NAIROBI_STOCK_ALLOCATION_ENABLED; });
afterAll(() => { delete process.env.NAIROBI_STOCK_PILOT_RECEIPT; });
test("marks only the pilot receipt as allocated without changing its commission", async () => {
  (getAttendantCommissionSummary as jest.Mock).mockResolvedValue({ commissionEligibleSales: 0, receiptBreakdown: [{ receiptId: "test", canAllocateNairobiStock: true, receiptKey: "Betech-20270101-52688", eligibleSales: 0 }, { receiptId: "other", canAllocateNairobiStock: true, receiptKey: "OTHER", eligibleSales: 100 }] });
  (prisma.nairobiReceiptStockAllocation.findMany as jest.Mock).mockResolvedValue([{ receiptId: "test" }]);
  const response = await GET(new Request("http://localhost/api/attendant/sales-breakdown"));
  const body = await response.json();
  expect(body.nairobiStockEnabled).toBe(false);
  expect(body.receiptBreakdown[0]).toMatchObject({ nairobiStockAllocated: true, eligibleSales: 0 });
  expect(body.receiptBreakdown[1]).not.toHaveProperty("nairobiStockAllocated");
  expect(prisma.nairobiReceiptStockAllocation.findMany).toHaveBeenCalledWith({ where: { receiptId: { in: ["test", "other"] } }, select: { receiptId: true, reviewStatus: true, reviewNote: true, shopId: true } });
});

test("allows an order number match only for eligible rows and keeps the pilot reference private", async () => {
  const orderNumber = "BETECH2027010152688";
  (getAttendantCommissionSummary as jest.Mock).mockResolvedValue({ receiptBreakdown: [
    { receiptId: "a", receiptKey: "R1", orderNumber, canAllocateNairobiStock: true },
    { receiptId: "b", receiptKey: "R2", orderNumber, canAllocateNairobiStock: false },
    { receiptId: "c", receiptKey: "R3", canAllocateNairobiStock: true },
  ] });
  (prisma.nairobiReceiptStockAllocation.findMany as jest.Mock).mockResolvedValue([]);
  const body = await (await GET(new Request("http://localhost/api/attendant/sales-breakdown"))).json();
  expect(body.receiptBreakdown.map((row: any) => row.canAllocateNairobiStock)).toEqual([true, false, false]);
  expect(body.receiptBreakdown[0].nairobiStockAllocated).toBe(false);
  expect(JSON.stringify(body)).not.toContain(orderNumber);
});

test("shows Benjamin's stock action despite missing buying price and separates automatic deductions", async () => {
  (prisma.userShop.findFirst as jest.Mock).mockResolvedValueOnce({ shop: { id: "nairobi" } });
  (getAttendantCommissionSummary as jest.Mock).mockResolvedValue({ receiptBreakdown: [
    { receiptId: "b", receiptKey: "BETECH2027010121694", reason: "Awaiting complete buying price", eligibleSales: 0, canAllocateNairobiStock: true },
    { receiptId: "a", receiptKey: "AUTO", canAllocateNairobiStock: true },
    { receiptId: "c", receiptKey: "POD", canAllocateNairobiStock: false, stockBlockReason: "Complete the SpeedAF order before deducting stock." },
  ] });
  (prisma.nairobiReceiptStockAllocation.findMany as jest.Mock).mockResolvedValue([]);
  (prisma.branchStockMovement.findMany as jest.Mock).mockResolvedValueOnce([{ reference: "KIT-RECEIPT:a" }]);
  const body = await (await GET(new Request("http://localhost/api/attendant/sales-breakdown"))).json();
  expect(body.receiptBreakdown[0]).toMatchObject({ canAllocateNairobiStock: true, nairobiStockAllocated: false, eligibleSales: 0 });
  expect(body.receiptBreakdown[1].nairobiStockAllocated).toBe(true);
  expect(body.receiptBreakdown[2].stockBlockReason).toContain("SpeedAF");
});

test("rejected stock requires reallocation despite an old sale movement", async () => {
  (getAttendantCommissionSummary as jest.Mock).mockResolvedValue({receiptBreakdown:[{receiptId:"r",receiptKey:"R",canAllocateNairobiStock:true}]});
  (prisma.nairobiReceiptStockAllocation.findMany as jest.Mock).mockResolvedValue([{receiptId:"r",reviewStatus:"REJECTED",reviewNote:"Wrong SKU",shopId:"n"}]);
  (prisma.branchStockMovement.findMany as jest.Mock).mockResolvedValueOnce([{reference:"NAIROBI-RECEIPT:r"}]);
  const body = await (await GET(new Request("http://localhost/api/attendant/sales-breakdown"))).json();
  expect(body.receiptBreakdown[0]).toMatchObject({canAllocateNairobiStock:true,nairobiStockAllocated:false,nairobiRejection:{note:"Wrong SKU",branchId:"n"}});
});
