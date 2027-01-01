import { GET, PATCH, POST } from "@/app/api/branches/[id]/nairobi-allocation-review/route";
import { prisma } from "@/lib/prisma";
import { requireRoleOrBenjamin } from "@/lib/api";
jest.mock("@/lib/api", () => ({requireRoleOrBenjamin:jest.fn(),isBenjaminSupervisorEmail:jest.fn()}));
jest.mock("@/lib/prisma", () => ({prisma:{
  nairobiReceiptStockAllocation:{findMany:jest.fn()},receipt:{findMany:jest.fn()},actionLog:{findMany:jest.fn()},
  branchInventory:{findMany:jest.fn()},user:{findMany:jest.fn()},
  config:{findMany:jest.fn().mockResolvedValue([])}, shop:{findFirst:jest.fn().mockResolvedValue({name:"Nairobi"})},
  userShop:{findUnique:jest.fn()}, $transaction:jest.fn(),
}}));
const tx = {
  $queryRaw:jest.fn(), receipt:{findUnique:jest.fn()},user:{findMany:jest.fn()},
  nairobiReceiptStockAllocation:{findUnique:jest.fn(),updateMany:jest.fn()},
  branchStockMovement:{findMany:jest.fn(),create:jest.fn()},
  config:{create:jest.fn()}, branchInventory:{count:jest.fn(),updateMany:jest.fn()},actionLog:{create:jest.fn()},
};
const line = {receiptLineId:"i",productId:"p",source:"INTERNAL",quantity:2};
const row = {id:"a",receiptId:"r",shopId:"n",updatedAt:new Date(),reviewStatus:"PENDING",submittedBy:"seller",lines:[line]};
const receipt = {issuedById:"seller",order:{status:"COMPLETED",items:[{id:"i",quantity:2,product:{name:"Kit"}}]}};
function login(id:string,role="SUPERVISOR") {
  (requireRoleOrBenjamin as jest.Mock).mockResolvedValue({ok:true,role,session:{user:{id}}});
}
function review(action="ACCEPT",extra={}) {
  return PATCH(new Request("http://localhost",{method:"PATCH",body:JSON.stringify({id:"a",receiptId:"r",version:row.updatedAt,action,note:"Fix item",...extra})}),{params:Promise.resolve({id:"n"})});
}
beforeEach(()=>{
  jest.clearAllMocks();
  login("admin","ADMIN");
  (prisma.userShop.findUnique as jest.Mock).mockResolvedValue({id:"assignment"});
  (prisma.$transaction as jest.Mock).mockImplementation(fn=>fn(tx));
  tx.nairobiReceiptStockAllocation.findUnique.mockResolvedValue(row);
  tx.nairobiReceiptStockAllocation.updateMany.mockResolvedValue({count:1});
  tx.receipt.findUnique.mockResolvedValue(receipt);
  tx.user.findMany.mockResolvedValue([{id:"benjamin"}]);
  tx.branchInventory.updateMany.mockResolvedValue({count:1});
  tx.branchStockMovement.findMany.mockImplementation(({where})=>where.quantityDelta ? [{id:"m",reference:"NAIROBI-RECEIPT:r",productId:"p",quantityDelta:-2}] : []);
});
test("assigned Benjamin accepts other sales without deducting again",async()=>{
  login("benjamin","ATTENDANT");
  expect((await review()).status).toBe(200);
  expect(tx.branchInventory.updateMany).not.toHaveBeenCalled();
  expect(tx.actionLog.create).toHaveBeenCalledWith(expect.objectContaining({data:expect.objectContaining({actorId:"benjamin",action:"ACCEPT"})}));
});
test("only admin reviews Benjamin sales even when submitted by someone else",async()=>{
  tx.receipt.findUnique.mockResolvedValue({...receipt,issuedById:"benjamin"});
  for(const actor of ["benjamin","supervisor"]) {
    login(actor);
    expect((await review("REJECT")).status).toBe(403);
  }
  login("admin","ADMIN");
  expect((await review()).status).toBe(200);
});
test("unassigned, own sale, cancelled, stale and duplicate reviews are blocked", async()=>{
  login("seller");
  (prisma.userShop.findUnique as jest.Mock).mockResolvedValueOnce(null);
  expect((await review()).status).toBe(403);
  expect(prisma.$transaction).not.toHaveBeenCalled();
  expect((await review()).status).toBe(403);
  login("admin","ADMIN");
  tx.receipt.findUnique.mockResolvedValueOnce({order:{status:"CANCELED"}});
  expect((await review()).status).toBe(409);
  expect((await review("ACCEPT",{version:new Date(0)})).status).toBe(409);
  tx.nairobiReceiptStockAllocation.updateMany.mockResolvedValueOnce({count:0});
  expect((await review()).status).toBe(409);
  expect(tx.actionLog.create).not.toHaveBeenCalled();
});
test("reject requires a reason and compensates the active movement only",async()=>{
  expect((await review("REJECT",{note:" "})).status).toBe(400);
  expect((await review("REJECT")).status).toBe(200);
  expect(tx.branchInventory.updateMany).toHaveBeenCalledWith({where:{shopId:"n",productId:"p"},data:{quantity:{increment:2}}});
  expect(tx.branchStockMovement.create).toHaveBeenCalledWith({data:expect.objectContaining({reference:"NAIROBI-REVERSAL:m",quantityDelta:2})});
});
test("amend changes only the difference and ignores external lines",async()=>{
  const lines=[{...line,quantity:3},{...line,productId:null,source:"EXTERNAL",externalName:"wire"}];
  expect((await review("AMEND",{lines})).status).toBe(200);
  expect(tx.branchInventory.updateMany).toHaveBeenCalledTimes(1);
  expect(tx.branchInventory.updateMany).toHaveBeenCalledWith({where:{shopId:"n",productId:"p",quantity:{gte:1}},data:{quantity:{increment:-1}}});
  tx.branchInventory.updateMany.mockResolvedValueOnce({count:0});
  expect((await review("AMEND",{lines})).status).toBe(409);
});

test("includes cancellation details and prior decisions in the correct receipt timeline",async()=>{
  (prisma.nairobiReceiptStockAllocation.findMany as jest.Mock).mockResolvedValue([row]);
  (prisma.receipt.findMany as jest.Mock).mockResolvedValue([{...receipt,id:"r",data:{cancellation:{}}}]);
  (prisma.branchInventory.findMany as jest.Mock).mockResolvedValue([]);
  (prisma.user.findMany as jest.Mock).mockResolvedValue([]);
  const event = {createdAt:new Date(),actor:{name:"Mary"}};
  (prisma.actionLog.findMany as jest.Mock).mockResolvedValue([
    {...event,entity:"Receipt",entityId:"r",action:"CANCELLED_AND_CALCULATIONS_REVERSED",after:{reason:"Duplicate"}},
    {...event,entity:"NairobiReceiptStockAllocation",entityId:"a",action:"RESUBMIT",after:{lines:[line]}},
    {...event,entity:"NairobiReceiptStockAllocation",entityId:"a",action:"REJECT",after:{note:"Wrong item"}},
  ]);
  const result = await GET(new Request("http://localhost"),{params:Promise.resolve({id:"n"})});
  const {allocations} = await result.json();
  expect(allocations[0]).toMatchObject({cancelled:true,history:[
    {action:"CANCELLED",by:"Mary",note:"Duplicate"},
    {action:"RESUBMIT",items:["p × 2 · internal"]},
    {action:"REJECT",note:"Wrong item"},
  ]});
});

test("only admin approves per-unit rules from accepted internal stock without touching inventory",async()=>{
  const post=()=>POST(new Request("http://localhost",{method:"POST",body:JSON.stringify({action:"APPROVE",receiptId:"r",lineId:"i",version:row.updatedAt})}),{params:Promise.resolve({id:"n"})});
  login("supervisor");
  expect((await post()).status).toBe(403);
  login("admin","ADMIN");
  expect((await post()).status).toBe(409);
  tx.nairobiReceiptStockAllocation.findUnique.mockResolvedValue({...row,reviewStatus:"ACCEPTED"});
  tx.receipt.findUnique.mockResolvedValue({...receipt,order:{status:"COMPLETED",items:[{id:"i",productId:"kit",quantity:2,product:{name:"Kit",sku:"KIT"}}]}});
  tx.branchInventory.count.mockResolvedValue(1);
  expect((await post()).status).toBe(200);
  expect(tx.config.create).toHaveBeenCalledWith({data:{key:"stock-kit:n:kit",json:expect.objectContaining({components:[{productId:"p",quantity:1}],sku:"KIT"})}});
  expect(tx.branchInventory.updateMany).not.toHaveBeenCalled();
});
