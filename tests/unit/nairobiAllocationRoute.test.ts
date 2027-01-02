import { requireRole } from "@/lib/api";
import { GET, POST } from "@/app/api/branches/[id]/nairobi-allocations/route";
import { prisma } from "@/lib/prisma";

jest.mock("@/lib/api", () => ({ requireRole: jest.fn().mockResolvedValue({ ok: true, role: "ATTENDANT" }) }));
jest.mock("@/lib/resolveTargetUser", () => ({ resolveTargetUserId: jest.fn().mockResolvedValue({ actorId: "staff", resolvedUserId: "staff" }) }));
jest.mock("@/lib/prisma", () => ({ prisma: {
  shop: { findFirst: jest.fn() }, userShop: { findFirst: jest.fn(), findUnique: jest.fn() }, receipt: { findFirst: jest.fn() }, branchInventory: { findMany: jest.fn() }, nairobiReceiptStockAllocation: { findUnique: jest.fn() }, branchStockMovement: { findFirst: jest.fn() }, $transaction: jest.fn(),
} }));

const tx = {
  $queryRaw: jest.fn(),
  receipt: { findFirst: jest.fn() },
  nairobiReceiptStockAllocation: { findUnique: jest.fn(), update: jest.fn(), create: jest.fn() },
  branchStockMovement: { findFirst: jest.fn(), create: jest.fn() },
  branchInventory: { updateMany: jest.fn() },
  actionLog: { create: jest.fn() },
};
const request = () => new Request("http://localhost/api/branches/nairobi/nairobi-allocations", {
  method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ receiptId: "r1", lines: [{ receiptLineId: "line1", source: "INTERNAL", productId: "p1", quantity: 1 }] }),
});
beforeEach(() => {
  jest.clearAllMocks();
  process.env.NAIROBI_STOCK_ALLOCATION_ENABLED = "true";
  delete process.env.NAIROBI_STOCK_PILOT_RECEIPT;
  (prisma.shop.findFirst as jest.Mock).mockResolvedValue({ name: "Nairobi", location: null });
  (prisma.userShop.findUnique as jest.Mock).mockResolvedValue({ id: "assignment" });
  (prisma.$transaction as jest.Mock).mockImplementation((fn) => fn(tx));
  tx.receipt.findFirst.mockResolvedValue({ id: "r1", receiptNumber: "R1", order: { status: "COMPLETED", orderNumber: "R1", items: [{ id: "line1", quantity: 1, product: { name: "Battery" } }] } });
  tx.nairobiReceiptStockAllocation.findUnique.mockResolvedValue(null);
  tx.branchStockMovement.findFirst.mockResolvedValue(null);
  tx.branchInventory.updateMany.mockResolvedValue({ count: 1 });
  tx.nairobiReceiptStockAllocation.create.mockResolvedValue({ id: "allocation", reviewStatus: "PENDING" });
});
afterAll(() => { delete process.env.NAIROBI_STOCK_ALLOCATION_ENABLED; delete process.env.NAIROBI_STOCK_PILOT_RECEIPT; });

test("saves the deduction and allocation under the same transaction", async () => {
  const response = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(201);
  expect(tx.branchInventory.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { shopId: "nairobi", productId: "p1", quantity: { gte: 1 } } }));
  expect(tx.branchStockMovement.create).toHaveBeenCalled();
  expect(tx.nairobiReceiptStockAllocation.create).toHaveBeenCalled();
});

test("does not deduct stock again when the receipt was already allocated", async () => {
  tx.branchStockMovement.findFirst.mockResolvedValue({ id: "existing" });
  const response = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(409);
  expect(tx.branchInventory.updateMany).not.toHaveBeenCalled();
  expect(tx.nairobiReceiptStockAllocation.create).not.toHaveBeenCalled();
});

test("does not create an allocation when stock is insufficient", async () => {
  tx.branchInventory.updateMany.mockResolvedValue({ count: 0 });
  const response = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(409);
  expect(tx.branchStockMovement.create).not.toHaveBeenCalled();
  expect(tx.nairobiReceiptStockAllocation.create).not.toHaveBeenCalled();
});

test("keeps the unfinished feature disabled unless explicitly enabled", async () => {
  delete process.env.NAIROBI_STOCK_ALLOCATION_ENABLED;
  const response = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(503);
  expect(prisma.$transaction).not.toHaveBeenCalled();
});

test("scopes the receipt lookup to the staff member and the Nairobi or main shop", async () => {
  (prisma.receipt.findFirst as jest.Mock).mockResolvedValue(null);
  const response = await GET(new Request("http://localhost/api/branches/nairobi/nairobi-allocations?receiptId=r1"), { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(404);
  expect(prisma.receipt.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
    id: "r1", OR: [{ issuedById: "staff" }, { order: { attendantId: "staff" } }],
    order: { status: { not: "CANCELED" }, OR: [{ shopId: "nairobi" }, { shop: { platform: { not: "POS" } } }] },
  }) }));
  expect(prisma.branchInventory.findMany).not.toHaveBeenCalled();
});

test("pilot allows only the configured receipt", async () => {
  delete process.env.NAIROBI_STOCK_ALLOCATION_ENABLED;
  process.env.NAIROBI_STOCK_PILOT_RECEIPT = "OTHER";
  const response = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(409);
  expect(tx.branchInventory.updateMany).not.toHaveBeenCalled();
  process.env.NAIROBI_STOCK_PILOT_RECEIPT = "R-1";
  const allowed = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(allowed.status).toBe(201);
});

test("records damage separately from sale stock so cancellation cannot return damaged units", async () => {
  const req = new Request("http://localhost/api/branches/nairobi/nairobi-allocations", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ receiptId: "r1", lines: [{ receiptLineId: "line1", source: "DAMAGED", productId: "p1", quantity: 1, note: "Cracked" }] }) });
  const response = await POST(req, { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(201);
  expect(tx.branchStockMovement.create).toHaveBeenCalledTimes(1);
  expect(tx.branchStockMovement.create).toHaveBeenCalledWith({ data: expect.objectContaining({ type: "ADJUSTMENT", reference: "NAIROBI-DAMAGE:r1", quantityDelta: -1 }) });
});

test("checks SpeedAF completion under the receipt lock before writing stock", async () => {
  tx.receipt.findFirst.mockResolvedValueOnce({ id: "r1", receiptNumber: "R1", data: { customerType: "pod", podDelivery: { provider: "Speedaf", status: "dispatched" } }, order: { status: "PENDING" } });
  const res = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(res.status).toBe(409);
  expect(tx.branchInventory.updateMany).not.toHaveBeenCalled();
  expect(tx.branchStockMovement.create).not.toHaveBeenCalled();
});

test("assigned Benjamin can deduct his eligible receipt outside the pilot", async () => {
  delete process.env.NAIROBI_STOCK_ALLOCATION_ENABLED;
  process.env.NAIROBI_STOCK_PILOT_RECEIPT = "OTHER";
  (prisma.userShop.findFirst as jest.Mock).mockResolvedValueOnce({ shop: { id: "nairobi" } });
  const response = await POST(request(), { params: Promise.resolve({ id: "nairobi" }) });
  expect(response.status).toBe(201);
  expect(tx.receipt.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({
    OR: [{ issuedById: "staff" }, { order: { attendantId: "staff" } }],
  }) }));
});

test("only a fresh rejection can be resubmitted and returns to pending", async () => {
  const version = new Date();
  const body = await request().json();
  const retry = () => POST(new Request(request().url + "?retry=1", {method:"POST", body: JSON.stringify({...body,retryVersion:version})}), {params:Promise.resolve({id:"nairobi"})});
  const rejected = {id:"a", shopId:"nairobi", reviewStatus:"REJECTED", updatedAt:version};
  tx.nairobiReceiptStockAllocation.findUnique.mockResolvedValueOnce({...rejected,updatedAt:new Date(0)}).mockResolvedValueOnce(rejected);
  tx.nairobiReceiptStockAllocation.update.mockResolvedValue({id:"a",reviewStatus:"PENDING"});
  expect((await retry()).status).toBe(409);
  expect((await retry()).status).toBe(201);
  expect(tx.branchInventory.updateMany).toHaveBeenCalledTimes(1);
  expect(tx.nairobiReceiptStockAllocation.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({reviewStatus:"PENDING",reviewedBy:null})}));
  expect(tx.actionLog.create).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({action:"RESUBMIT"})}));
});

test("staff submit only remaining items and cannot double deduct automatic components",async()=>{
  const version=new Date();
  const auto={receiptLineId:"kit",productId:"bulbs",quantity:5,source:"INTERNAL"};
  tx.nairobiReceiptStockAllocation.findUnique.mockResolvedValue({id:"a",shopId:"nairobi",reviewStatus:"PARTIAL",updatedAt:version,lines:[auto]});
  tx.nairobiReceiptStockAllocation.update.mockResolvedValue({id:"a",reviewStatus:"PENDING"});
  tx.receipt.findFirst.mockResolvedValue({id:"r1",order:{status:"COMPLETED",items:["kit","line1"].map(id=>({id,quantity:1,product:{name:id}}))}});
  const body=await request().json();
  const post=(lines:unknown[])=>POST(new Request(request().url,{method:"POST",body:JSON.stringify({...body,retryVersion:version,lines})}),{params:Promise.resolve({id:"nairobi"})});
  expect((await post([auto,...body.lines])).status).toBe(409);
  expect((await post(body.lines)).status).toBe(201);
  expect(tx.branchInventory.updateMany).toHaveBeenCalledTimes(1);
  expect(tx.nairobiReceiptStockAllocation.update).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({lines:[auto,...body.lines],reviewStatus:"PENDING"})}));
});
test("first kit accepts multiple component quantities only with explicit kit selection",async()=>{
  const body=await request().json();
  body.lines.push({...body.lines[0],productId:"bulbs",quantity:5});
  const post=()=>POST(new Request(request().url,{method:"POST",body:JSON.stringify(body)}),{params:Promise.resolve({id:"nairobi"})});
  expect((await post()).status).toBe(409);
  body.kitIds=["line1"];
  expect((await post()).status).toBe(201);
  expect(tx.branchInventory.updateMany).toHaveBeenCalledTimes(2);
});

test("direct admin allocates another seller's branch receipt without an assignment or pilot flag",async()=>{
  delete process.env.NAIROBI_STOCK_ALLOCATION_ENABLED;
  const params=Promise.resolve({id:"nairobi"});
  const url=request().url+"?branch=1&receiptId=r1";
  const order={status:"COMPLETED",attendantId:"seller",items:[{id:"line1",quantity:1,product:{name:"Panel"}}]};
  const receipt={id:"r1",receiptNumber:"R1",issuedById:"issuer",order};
  (requireRole as jest.Mock).mockResolvedValueOnce({ok:true,role:"ADMIN"}).mockResolvedValueOnce({ok:true,role:"ADMIN"});
  (prisma.receipt.findFirst as jest.Mock).mockResolvedValueOnce(receipt);
  (prisma.branchInventory.findMany as jest.Mock).mockResolvedValueOnce([]);
  (prisma.nairobiReceiptStockAllocation.findUnique as jest.Mock).mockResolvedValueOnce(null);
  (prisma.branchStockMovement.findFirst as jest.Mock).mockResolvedValueOnce(null);
  tx.receipt.findFirst.mockResolvedValueOnce(receipt);
  expect((await GET(new Request(url),{params})).status).toBe(200);
  expect((await POST(new Request(url,{method:"POST",body:await request().text()}),{params})).status).toBe(201);
  expect(prisma.userShop.findUnique).not.toHaveBeenCalled();
  for(const lookup of [prisma.receipt.findFirst,tx.receipt.findFirst]){
    expect((lookup as jest.Mock).mock.calls[0][0].where).toEqual({id:"r1",order:{shopId:"nairobi",status:{not:"CANCELED"}}});
  }
  expect(tx.actionLog.create.mock.calls[0][0].data).toMatchObject({actorId:"staff",after:{staffId:"seller",directAdmin:true}});
  expect(tx.branchStockMovement.create.mock.calls[0][0].data).toMatchObject({actorId:"staff",quantityDelta:-1});
});
test("the branch flag never grants attendants access to someone else's sale",async()=>{
  await POST(new Request(request().url+"?branch=1",{method:"POST",body:await request().text()}),{params:Promise.resolve({id:"nairobi"})});
  expect(tx.receipt.findFirst.mock.calls[0][0].where.OR).toEqual([{issuedById:"staff"},{order:{attendantId:"staff"}}]);
});
