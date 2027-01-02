import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

const takeSchema = z.object({
  note: z.string().trim().max(500).optional(),
  items: z
    .array(
      z.object({
        productId: z.string().min(1),
        confirmed: z.literal(true),
        actualQuantity: z.number().int().min(0).max(100000),
        varianceReason: z.string().trim().max(100).optional(),
        note: z.string().trim().max(500).optional(),
      }),
    )
    .min(1)
    .max(1000),
});

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const { id: shopId } = await params;
  const data = takeSchema.safeParse(await req.json().catch(() => null));
  if (!data.success)
    return NextResponse.json(
      { error: "Enter a valid physical count for every product" },
      { status: 400 },
    );
  const actorId = await getActorId();
  if (!actorId)
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const privileged = auth.role === "ADMIN" || auth.role === "SUPERVISOR";
  const assigned = await prisma.userShop.findUnique({
    where: { userId_shopId: { userId: actorId, shopId } },
    select: { id: true },
  });
  if (!privileged && !assigned)
    return NextResponse.json(
      { error: "You are not assigned to this branch" },
      { status: 403 },
    );
  const items = data.data.items;
  const ids = new Set(items.map(i=>i.productId));
  if (ids.size !== items.length) return NextResponse.json({error:"Submit each product once."},{status:400});
  return prisma.$transaction(async tx=>{
    const stock = await tx.branchInventory.findMany({
      where:{shopId},select:{productId:true,quantity:true,product:{select:{lastBuyingPrice:true,name:true,sku:true}}},
    });
    if (stock.length !== ids.size || stock.some(row=>!ids.has(row.productId))) {
      return NextResponse.json({error:"The product list changed. Refresh and check every product."},{status:409});
    }
    const quantityByProduct = new Map(stock.map(row=>[row.productId,row.quantity]));
    const created = await tx.branchStockTake.create({
      data: { shopId, submittedById: actorId, note: data.data.note },
    });
    await tx.branchStockTakeItem.createMany({
      data: data.data.items.map((item) => ({
        stockTakeId: created.id,
        productId: item.productId,
        expectedQuantity: quantityByProduct.get(item.productId)!,
        actualQuantity: item.actualQuantity,
        varianceReason: item.varianceReason || null,
        note: item.note || null,
      })),
    });
    await tx.actionLog.create({data:{
      actorId,entity:"BranchStockTake",entityId:created.id,action:"COUNT",
      after:{shopId,products:stock.map(row=>({id:row.productId,...row.product}))},
    }});
    return NextResponse.json({ok:true,stockTake:created,differences:items.filter(i=>i.actualQuantity!==quantityByProduct.get(i.productId)).length},{status:201});
  });
}
