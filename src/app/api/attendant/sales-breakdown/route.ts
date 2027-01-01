import { NextResponse } from "next/server";
import { resolveTargetUserId } from "@/lib/resolveTargetUser";
import { getAttendantCommissionSummary } from "@/lib/attendantCommission";
import { getTradingPeriodFor, parseTradingPeriodKey } from "@/lib/tradingPeriod";
import { prisma } from "@/lib/prisma";
import { normalizeReceiptReference } from "@/lib/nairobiStockAllocation";
export const dynamic = "force-dynamic";
export async function GET(req: Request) {
  const identity = await resolveTargetUserId(req, { allowedImpersonationRoles: ["ADMIN"] });
  if (!identity.resolvedUserId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const key = new URL(req.url).searchParams.get("periodKey");
  const period = parseTradingPeriodKey(key ?? undefined) ?? getTradingPeriodFor(new Date());
  const summary = await getAttendantCommissionSummary({ attendantId: identity.resolvedUserId, start: period.start, end: period.end });
  const pilot = normalizeReceiptReference(process.env.NAIROBI_STOCK_PILOT_RECEIPT);
  if (pilot) {
    const pilotRow = summary.receiptBreakdown.find((row) => normalizeReceiptReference(row.receiptKey) === pilot);
    if (pilotRow) {
      const allocation = await prisma.nairobiReceiptStockAllocation.findUnique({ where: { receiptId: pilotRow.receiptId }, select: { id: true } });
      pilotRow.nairobiStockAllocated = Boolean(allocation);
    }
  }
  return NextResponse.json({ ...summary, nairobiStockEnabled: process.env.NAIROBI_STOCK_ALLOCATION_ENABLED === "true", nairobiStockPilot: process.env.NAIROBI_STOCK_PILOT_RECEIPT || null }, { headers: { "Cache-Control": "private, no-store" } });
}
