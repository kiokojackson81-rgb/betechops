import { PATCH as approveCount } from "@/app/api/branches/[id]/stock-takes/[takeId]/route";
import { PATCH as approveIncident } from "@/app/api/branches/[id]/stock-deduction-requests/[requestId]/route";
import { recordBranchStockMovement } from "@/lib/branchInventory";
jest.mock("@/lib/branchInventory",()=>({recordBranchStockMovement:jest.fn()}));
import { stockVariance } from "@/lib/stockVariance";
import { POST as count } from "@/app/api/branches/[id]/stock-takes/route";
import { POST as incident } from "@/app/api/branches/[id]/stock-deduction-requests/route";
import { prisma } from "@/lib/prisma";
jest.mock("@/lib/api",()=>({requireRole:jest.fn().mockResolvedValue({ok:true,role:"ADMIN"}),getActorId:jest.fn().mockResolvedValue("admin")}));
jest.mock("@/lib/prisma",()=>({prisma:{
  branchStockTake:{findFirst:jest.fn().mockResolvedValue({id:"t",status:"PENDING"})},
  branchStockTakeItem:{findMany:jest.fn().mockResolvedValue([{productId:"p",expectedQuantity:5,actualQuantity:3}])},
  branchStockDeductionRequest:{findFirst:jest.fn().mockResolvedValue({id:"r",status:"PENDING",productId:"p",quantity:1,reason:"LOSS",explanation:"Missing"})},
  userShop:{findUnique:jest.fn()},receipt:{findFirst:jest.fn()},
  branchInventory:{findUnique:jest.fn().mockResolvedValue({quantity:4})},$transaction:jest.fn(),
}}));
const tx={
  branchInventory:{findMany:jest.fn().mockResolvedValue([{productId:"p",quantity:5,product:{name:"Panel",sku:"P",lastBuyingPrice:250}}])},
  branchStockTake:{updateMany:jest.fn(),create:jest.fn().mockResolvedValue({id:"t"})},
  branchStockTakeItem:{createMany:jest.fn()},
  branchStockDeductionRequest:{findUnique:jest.fn(),updateMany:jest.fn(),create:jest.fn().mockResolvedValue({id:"r"})}, actionLog:{create:jest.fn()},
};
const context={params:Promise.resolve({id:"n"})};
const req=(data:unknown)=>new Request("http://localhost",{method:"POST",body:JSON.stringify(data)});
beforeEach(()=>{
  jest.clearAllMocks();
  (prisma.$transaction as jest.Mock).mockImplementation(fn=>fn(tx));
  (prisma.receipt.findFirst as jest.Mock).mockResolvedValue({id:"receipt",receiptNumber:"R1",order:{status:"COMPLETED",items:[{id:"i",product:{name:"Panel",sku:"P"},quantity:1}]}});
});
test("shortage, surplus and missing cost stay separate",()=>{
  const {totals}=stockVariance([
    {expectedQuantity:5,actualQuantity:2,lastBuyingPrice:250},
    {expectedQuantity:0,actualQuantity:3,lastBuyingPrice:100},
    {expectedQuantity:2,actualQuantity:1,lastBuyingPrice:null},
  ]);
  expect(totals).toEqual({expected:7,counted:6,short:4,extra:3,loss:750,gain:300,unpriced:1});
});
test("requires confirmed unique physical counts, allows zero and snapshots cost",async()=>{
  const item={productId:"p",actualQuantity:0,confirmed:true};
  for(const items of [[item,item],[{...item,confirmed:false}],[{...item,actualQuantity:""}],[{...item,productId:"other"}]])
    expect((await count(req({items}),context)).status).toBeGreaterThanOrEqual(400);
  const result=await count(req({items:[item]}),context);
  expect((await result.json()).differences).toBe(1);
  expect(tx.branchStockTakeItem.createMany.mock.calls[0][0].data[0]).toMatchObject({expectedQuantity:5,actualQuantity:0});
  expect(tx.actionLog.create.mock.calls[0][0].data.after.products[0].lastBuyingPrice).toBe(250);
});
const form={productId:"p",quantity:1,explanation:"Item was missing"};
test("requires a damage photo, allows loss with or without linked receipt",async()=>{
  expect((await incident(req({...form,reason:"DAMAGED"}),context)).status).toBe(400);
  expect((await incident(req({...form,reason:"DAMAGED",photoUrl:"https://x.public.blob.vercel-storage.com/branch-stock-deductions/n/item.jpg"}),context)).status).toBe(201);
  expect((await incident(req({...form,reason:"LOSS"}),context)).status).toBe(201);
  expect((await incident(req({...form,reason:"LOSS",receiptNumber:"R1",receiptLineId:"i"}),context)).status).toBe(201);
});
test("exchange requires a valid original branch item and stores the receipt link",async()=>{
  const exchange={...form,reason:"EXCHANGE",receiptNumber:"R1",receiptLineId:"i"};
  for(const invalid of [{receiptNumber:undefined},{receiptLineId:"bad"},{quantity:2}])
    expect((await incident(req({...exchange,...invalid}),context)).status).toBe(400);
  expect((await incident(req(exchange),context)).status).toBe(201);
  expect((prisma.receipt.findFirst as jest.Mock).mock.calls[0][0].where.order.shopId).toBe("n");
  expect(tx.actionLog.create.mock.calls[0][0].data.after.link.receiptId).toBe("receipt");
});

test("racing approvals post one variance and one incident deduction",async()=>{
  tx.branchStockTake.updateMany.mockResolvedValueOnce({count:1}).mockResolvedValueOnce({count:0});
  tx.branchStockDeductionRequest.updateMany.mockResolvedValueOnce({count:1}).mockResolvedValueOnce({count:0});
  const params=Promise.resolve({id:"n",takeId:"t",requestId:"r"});
  for(const review of [approveCount,approveIncident]){
    expect((await review(req({action:"APPROVE"}),{params})).status).toBe(200);
    expect((await review(req({action:"APPROVE"}),{params})).status).toBe(409);
  }
  expect(recordBranchStockMovement).toHaveBeenCalledTimes(2);
  expect(recordBranchStockMovement).toHaveBeenCalledWith(tx,expect.objectContaining({quantityDelta:-2}));
  expect(recordBranchStockMovement).toHaveBeenCalledWith(tx,expect.objectContaining({quantityDelta:-1}));
});
