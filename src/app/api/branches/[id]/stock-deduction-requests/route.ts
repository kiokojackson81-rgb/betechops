import { isReceiptCancelledForSales } from "@/lib/receiptSalesEligibility";
import { isDeliveryFeeLabel } from "@/lib/supportPricing";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

const schema = z.object({
  productId: z.string().min(1),
  quantity: z.coerce.number().int().min(1).max(100000),
  reason: z.enum(["DAMAGED", "FAULTY", "LOSS", "EXCHANGE", "EXPIRED", "OTHER"]),
  explanation: z.string().trim().min(8).max(1200),
  photoUrl: z.string().url().optional(),
  receiptNumber: z.string().trim().min(1).max(200).optional(),
  receiptLineId: z.string().min(1).max(200).optional(),
});

async function lookup(shopId:string, number:string) {
  if (!number || number.length>200) return null;
  const receipt = await prisma.receipt.findFirst({
    where:{order:{shopId},OR:[{receiptNumber:{equals:number,mode:"insensitive"}},{order:{orderNumber:{equals:number,mode:"insensitive"}}}]},
    select:{id:true,receiptNumber:true,data:true,order:{select:{status:true,orderNumber:true,items:{select:{
      id:true,quantity:true,product:{select:{name:true,sku:true}},
    }}}}},
  });
  if (!receipt || isReceiptCancelledForSales(receipt)) return null;
  return {id:receipt.id,number:receipt.receiptNumber || receipt.order.orderNumber,
    items:receipt.order.items.filter(i=>!isDeliveryFeeLabel(i.product.name))};
}

export async function GET(req: Request, {params}:{params:Promise<{id:string}>}) {
  const auth = await requireRole(["ADMIN","SUPERVISOR","ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const {id:shopId}=await params;
  const actorId=await getActorId();
  if (!actorId || (auth.role==="ATTENDANT" && !await prisma.userShop.findUnique({where:{userId_shopId:{userId:actorId,shopId}}})))
    return NextResponse.json({error:"Branch assignment required."},{status:403});
  const receipt=await lookup(shopId,new URL(req.url).searchParams.get("receipt")?.trim() || "");
  if (!receipt) return NextResponse.json({error:"No active receipt found for that number in this branch."},{status:404});
  return NextResponse.json(receipt,{headers:{"Cache-Control":"private, no-store"}});
}

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const { id: shopId } = await params;
  const payload = schema.safeParse(await req.json().catch(() => null));
  if (!payload.success) return NextResponse.json({ error: "Select a product, quantity and reason, and explain what happened." }, { status: 400 });
  const actorId = await getActorId();
  if (!actorId) return NextResponse.json({ error: "Unable to identify staff member" }, { status: 401 });
  const assigned = await prisma.userShop.findUnique({ where: { userId_shopId: { userId: actorId, shopId } }, select: { id: true } });
  if (!assigned && auth.role === "ATTENDANT") return NextResponse.json({ error: "You are not assigned to this branch" }, { status: 403 });
  const inventory = await prisma.branchInventory.findUnique({ where: { shopId_productId: { shopId, productId: payload.data.productId } }, select: { quantity: true } });
  if (!inventory || inventory.quantity < payload.data.quantity) return NextResponse.json({ error: "Requested deduction exceeds the stock currently available" }, { status: 400 });
  const {receiptNumber,receiptLineId,photoUrl,reason,quantity,productId,explanation}=payload.data;
  const invalid=(error:string)=>NextResponse.json({error},{status:400});
  if (!photoUrl && reason!=="LOSS" && reason!=="EXCHANGE") return invalid("Attach a photo of the affected item.");
  if (photoUrl) {
    const url=new URL(photoUrl);
    if(url.protocol!=="https:" || !url.hostname.endsWith(".public.blob.vercel-storage.com") ||
       !url.pathname.startsWith("/branch-stock-deductions/"+shopId+"/")) return invalid("Use a photo uploaded for this branch.");
  }
  const receipt=receiptNumber ? await lookup(shopId,receiptNumber) : null;
  const original=receipt?.items.find(i=>i.id===receiptLineId);
  if ((receiptNumber || receiptLineId || reason==="EXCHANGE") && (!receipt || !original))
    return invalid("Select a valid receipt and its original item.");
  if(reason==="EXCHANGE" && original && quantity>original.quantity) return invalid("Exchange quantity exceeds the original receipt quantity.");
  const link=receipt && original ? {receiptId:receipt.id,number:receipt.number,lineId:original.id,original:original.product.name,sku:original.product.sku} : null;
  const request=await prisma.$transaction(async tx=>{
    const created=await tx.branchStockDeductionRequest.create({data:{
      shopId,requestedById:actorId,reason,quantity,productId,photoUrl:photoUrl || "",
      explanation:link ? [link.number,link.original,link.sku,explanation].join(" · ") : explanation,
    }});
    await tx.actionLog.create({data:{actorId,entity:"BranchStockDeductionRequest",entityId:created.id,action:"REPORT",
      after:{shopId,reason,productId,quantity,link}}});
    return created;
  });
  return NextResponse.json({ok:true,request},{status:201});
}
