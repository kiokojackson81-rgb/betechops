import {applyStockRules,perUnit,planKits,ruleKey} from "@/lib/branchSkuStock";

const sold = {id:"line",productId:"kit",quantity:2,product:{sku:"KIT100",name:"100W Full kit"}};
const parts = ["panel","inverter","controller","bulb"].map(productId=>({productId,quantity:productId==="bulb"?5:1}));
const rule = {productId:"kit",sku:"KIT100",name:"Kit",components:parts,approvedBy:"admin",receiptId:"first"};
const stock = new Map(parts.map(c=>[c.productId,c.quantity*2]));
const other = {...sold,id:"other",productId:"other"};

test("two kits deduct two panels, inverters and controllers and ten bulbs, excluding other SKUs",()=>{
  const lines = planKits([sold,other],[rule],stock);
  expect(lines.map(l=>l.quantity)).toEqual([2,2,2,10]);
  expect(perUnit(sold,lines)).toEqual(parts);
  expect(perUnit(sold,[{...lines[0],quantity:1}])).toEqual([]);
  expect(perUnit(sold,[{...lines[0],source:"EXTERNAL"}])).toEqual([]);
  expect(ruleKey("n","kit")).not.toEqual(ruleKey("m","kit"));
});
test("no partial kits or overselling shared components",()=>{
  expect(planKits([sold],[rule],new Map(stock).set("bulb",9))).toEqual([]);
  expect(planKits([sold,{...sold,id:"second"}],[rule],stock)).toHaveLength(4);
  expect(planKits([sold],[{...rule,sku:"OTHER"}],stock)).toEqual([]);
});
function setup(items=[sold]){
  const order={items,status:"COMPLETED",shopId:"n",shop:{platform:"POS",isActive:true},attendantId:"staff"};
  return {
    receipt:{findUnique:jest.fn().mockResolvedValue({order})},
    config:{findMany:jest.fn().mockResolvedValue([{json:rule}])},
    branchInventory:{update:jest.fn()},
    branchStockMovement:{findFirst:jest.fn(),create:jest.fn()},
    nairobiReceiptStockAllocation:{findUnique:jest.fn(),create:jest.fn().mockResolvedValue({id:"a"})},
    actionLog:{create:jest.fn()},$queryRaw:jest.fn().mockResolvedValue([...stock].map(([productId,quantity])=>({productId,quantity}))),
  };
}
test.each([["AUTOMATIC",[sold]],["PARTIAL",[sold,other]]] as const)("records %s once and reuses cancellation references",async(status,items)=>{
  const tx=setup([...items]);
  expect(await applyStockRules(tx as any,"r")).toBe(true);
  expect(tx.config.findMany).toHaveBeenCalledWith({where:{key:{in:items.map(i=>ruleKey("n",i.productId))}}});
  expect(tx.nairobiReceiptStockAllocation.create).toHaveBeenCalledWith({data:expect.objectContaining({reviewStatus:status,shopId:"n"})});
  expect(tx.branchStockMovement.create).toHaveBeenCalledWith({data:expect.objectContaining({reference:"NAIROBI-RECEIPT:r",quantityDelta:-10})});
  tx.nairobiReceiptStockAllocation.findUnique.mockResolvedValue({id:"a"});
  await applyStockRules(tx as any,"r");
  expect(tx.branchInventory.update).toHaveBeenCalledTimes(4);
});
test("SpeedAF waits for completion and a shortage never consumes the kit SKU itself",async()=>{
  const tx=setup();
  tx.receipt.findUnique.mockResolvedValueOnce({order:{status:"PENDING"},data:{customerType:"pod"}});
  await applyStockRules(tx as any,"r");
  expect(tx.config.findMany).not.toHaveBeenCalled();
  tx.$queryRaw.mockResolvedValue([]);
  expect(await applyStockRules(tx as any,"r")).toBe(true);
  expect(tx.branchInventory.update).not.toHaveBeenCalled();
});
