import { Prisma } from "@prisma/client";
import { z } from "zod";
import { stockDeductionBlock } from "@/lib/receiptStockEligibility";
import { isDeliveryFeeLabel } from "@/lib/supportPricing";
import type { NairobiAllocationLine } from "@/lib/nairobiStockAllocation";

export const stockRule = z.object({
  productId: z.string(), sku: z.string(), name: z.string(), approvedBy: z.string(), receiptId: z.string(),
  components: z.array(z.object({productId: z.string(), quantity: z.number().int().positive().max(100000)})).min(1),
});
type Rule = z.infer<typeof stockRule>;
export const rulePrefix = (shopId: string) => "stock-kit:" + encodeURIComponent(shopId) + ":";
export const ruleKey = (shopId: string, productId: string) => rulePrefix(shopId) + encodeURIComponent(productId);
import type { Sold } from "@/lib/stockKitUnit";
export { perUnit } from "@/lib/stockKitUnit";
// Reserve a complete receipt line or leave the entire line for manual allocation.
export function planKits(items: Sold[], rules: Rule[], available: Map<string, number>) {
  const lines: NairobiAllocationLine[] = [];
  const remaining = new Map(available);
  for (const item of items) {
    const rule = rules.find(r => r.productId === item.productId && r.sku === item.product.sku);
    if (!rule) continue;
    const parts = rule.components.map(c => ({productId:c.productId,quantity:c.quantity * item.quantity}));
    if (lines.length + parts.length > 200 || parts.some(c => c.quantity > 100000 || (remaining.get(c.productId) || 0) < c.quantity)) continue;
    for (const part of parts) {
      remaining.set(part.productId, remaining.get(part.productId)! - part.quantity);
      lines.push({...part,receiptLineId:item.id,source:"INTERNAL"});
    }
  }
  return lines;
}

// Called inside the transaction that created or updated the receipt.
export async function applyStockRules(tx: Prisma.TransactionClient, receiptId: string) {
  const receipt = await tx.receipt.findUnique({where:{id:receiptId},select:{
    data:true, receiptNumber:true, issuedById:true,
    order:{select:{attendantId:true,status:true,orderNumber:true,shopId:true,shop:{select:{platform:true,isActive:true}},
      items:{select:{id:true,productId:true,quantity:true,product:{select:{name:true,sku:true}}},orderBy:{id:"asc"}}}},
  }});
  if (!receipt?.order || stockDeductionBlock(receipt)) return false;
  const {order} = receipt;
  const shopId = order.shopId;
  const actorId = order.attendantId || receipt.issuedById;
  if (!actorId || !shopId || order.shop?.platform !== "POS" || !order.shop.isActive) return false;
  const items = order.items.filter(i => !isDeliveryFeeLabel(i.product.name));
  const configs = await tx.config.findMany({where:{key:{in:items.map(i => ruleKey(shopId,i.productId))}}});
  if (!configs.length) return false;
  const rules = configs.map(c => stockRule.parse(c.json));
  if (await tx.nairobiReceiptStockAllocation.findUnique({where:{receiptId}})) return true;
  if (await tx.branchStockMovement.findFirst({where:{shopId,type:"SALE",reference:{in:[
    "KIT-RECEIPT:"+receiptId, "NAIROBI-RECEIPT:"+receiptId,"RECEIPT:"+(receipt.receiptNumber || order.orderNumber),
  ]}}})) return true;
  const ids = [...new Set(rules.flatMap(r => r.components.map(c => c.productId)))];
  const stock = await tx.$queryRaw<{productId:string;quantity:number}[]>
    `SELECT "productId",quantity FROM "BranchInventory" WHERE "shopId"=${shopId}
      AND "productId" IN (${Prisma.join(ids)}) ORDER BY "productId" FOR UPDATE`;
  const lines = planKits(items,rules,new Map(stock.map(s=>[s.productId,s.quantity])));
  if (!lines.length) return true;
  const totals = new Map<string,number>();
  for (const line of lines) totals.set(line.productId!, (totals.get(line.productId!) || 0)+line.quantity);
  for (const [productId,quantity] of totals) {
    await tx.branchInventory.update({where:{shopId_productId:{shopId,productId}},data:{quantity:{decrement:quantity}}});
    await tx.branchStockMovement.create({data:{shopId,productId,actorId,type:"SALE",quantityDelta:-quantity,
      reference:"NAIROBI-RECEIPT:"+receiptId,note:"Automatic SKU allocation"}});
  }
  const complete = items.every(item=>lines.some(l=>l.receiptLineId===item.id));
  const allocation = await tx.nairobiReceiptStockAllocation.create({data:{
    receiptId,shopId,submittedBy:actorId,lines:lines as Prisma.InputJsonValue,reviewStatus:complete?"AUTOMATIC":"PARTIAL",
  }});
  await tx.actionLog.create({data:{actorId,entity:"NairobiReceiptStockAllocation",entityId:allocation.id,
    action:"AUTO_ALLOCATE",after:{receiptId,shopId,lines,rules} as Prisma.InputJsonValue}});
  return true;
}
