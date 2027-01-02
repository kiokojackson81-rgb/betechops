import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { recordBranchStockMovement } from "@/lib/branchInventory";

const schema = z.object({
  action: z.enum(["APPROVE", "REJECT"]),
  note: z.string().trim().max(500).optional(),
});
export async function PATCH(
  req: Request,
  { params }: { params: Promise<{ id: string; takeId: string }> },
) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR"]);
  if (!auth.ok) return auth.res;
  const { id: shopId, takeId } = await params;
  const data = schema.safeParse(await req.json().catch(() => null));
  if (!data.success)
    return NextResponse.json(
      { error: "Choose an approval action" },
      { status: 400 },
    );
  const actorId = await getActorId();
  const take = await prisma.branchStockTake.findFirst({
    where: { id: takeId, shopId },
  });
  if (!take || take.status !== "PENDING" || !actorId)
    return NextResponse.json(
      { error: "Weekly stock take is not awaiting review" },
      { status: 400 },
    );
  const items = await prisma.branchStockTakeItem.findMany({
    where: { stockTakeId: take.id },
  });
  const status = data.data.action === "APPROVE" ? "APPROVED" : "REJECTED";
  return prisma.$transaction(async (tx) => {
    const result = await tx.branchStockTake.updateMany({
      where:{id:take.id,shopId,status:"PENDING"},
      data:{status,reviewedById:actorId,reviewedAt:new Date(),reviewNote:data.data.note || null},
    });
    if (!result.count) return NextResponse.json({error:"This count was already reviewed."},{status:409});
    if (status === "APPROVED")
      for (const item of items) {
        const delta = item.actualQuantity - item.expectedQuantity;
        if (delta)
          await recordBranchStockMovement(tx, {
            shopId,
            productId: item.productId,
            quantityDelta: delta,
            type: "ADJUSTMENT",
            actorId,
            reference: `WEEKLY-STOCK-TAKE:${take.id}`,
            note: `[${item.varianceReason || "COUNT CORRECTION"}] ${item.note || "Approved weekly stock take"}`,
          });
      }
    return NextResponse.json({ok:true});
  });
}
