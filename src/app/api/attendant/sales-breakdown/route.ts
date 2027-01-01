import { benjaminNairobiBranch } from "@/lib/nairobiReceiptAccess";
import { NextResponse } from "next/server";
import { resolveTargetUserId } from "@/lib/resolveTargetUser";
import { getAttendantCommissionSummary } from "@/lib/attendantCommission";
import { getTradingPeriodFor, parseTradingPeriodKey } from "@/lib/tradingPeriod";
import { prisma } from "@/lib/prisma";
import { isNairobiStockPilotReceipt } from "@/lib/nairobiStockAllocation";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const identity = await resolveTargetUserId(req, { allowedImpersonationRoles: ["ADMIN"] });
  if (!identity.resolvedUserId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = new URL(req.url).searchParams.get("periodKey");
  const period = parseTradingPeriodKey(key ?? undefined) ?? getTradingPeriodFor(new Date());
  const summary = await getAttendantCommissionSummary({ attendantId: identity.resolvedUserId, start: period.start, end: period.end });
  const nairobiStockEnabled = process.env.NAIROBI_STOCK_ALLOCATION_ENABLED === "true";
  const assigned = await benjaminNairobiBranch(identity.resolvedUserId);
  const receiptBreakdown = summary.receiptBreakdown.map(({ orderNumber, ...row }) => ({
    ...row,
    stockBlockReason: assigned ? row.stockBlockReason : undefined,
    canAllocateNairobiStock: Boolean(row.canAllocateNairobiStock &&
      (nairobiStockEnabled || assigned || isNairobiStockPilotReceipt(row.receiptKey, orderNumber))),
  }));
  const receiptIds = summary.receiptBreakdown.filter(row => row.canAllocateNairobiStock).map(row => row.receiptId);
  if (receiptIds.length) {
    const allocations = await prisma.nairobiReceiptStockAllocation.findMany({
      where: { receiptId: { in: receiptIds } },
      select: { receiptId: true, reviewStatus: true, reviewNote: true, shopId: true },
    });
    const rejected = new Map(allocations.filter(a => a.reviewStatus === "REJECTED").map(a => [a.receiptId, a]));
    const allocated = new Set(allocations.map(entry => entry.receiptId));
    const references = new Map<string, string>();
    for (const row of summary.receiptBreakdown) {
      references.set("KIT-RECEIPT:" + row.receiptId, row.receiptId);
      references.set("NAIROBI-RECEIPT:" + row.receiptId, row.receiptId);
      references.set("RECEIPT:" + row.receiptKey, row.receiptId);
      if (row.orderNumber) references.set("RECEIPT:" + row.orderNumber, row.receiptId);
    }
    const movements = await prisma.branchStockMovement.findMany({
      where: {
        ...(assigned ? { shopId: assigned.id } : { shop: { platform: "POS", OR: [
          { name: { contains: "Nairobi", mode: "insensitive" } },
          { location: { contains: "Nairobi", mode: "insensitive" } },
        ] } }),
        type: "SALE", quantityDelta: { lt: 0 }, reference: { in: [...references.keys()] },
      },
      select: { reference: true },
    });
    for (const movement of movements) {
      const receiptId = movement.reference && references.get(movement.reference);
      if (receiptId) allocated.add(receiptId);
    }
    for (const row of receiptBreakdown) {
      const retry = rejected.get(row.receiptId);
      if (retry) {
        row.nairobiRejection = { note: retry.reviewNote || "Allocate stock again", branchId: retry.shopId };
        row.canAllocateNairobiStock = true;
        row.nairobiStockAllocated = false;
      } else if (row.canAllocateNairobiStock) row.nairobiStockAllocated = allocated.has(row.receiptId);
    }
  }
  return NextResponse.json({ ...summary, receiptBreakdown, nairobiStockEnabled }, { headers: { "Cache-Control": "private, no-store" } });
}
