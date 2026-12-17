import { NextRequest, NextResponse } from "next/server";
import { formatInTimeZone, zonedTimeToUtc } from "date-fns-tz";
import { prisma } from "@/lib/prisma";
import { requireWebsiteOrdersAdmin } from "@/lib/websiteOrders";

export const dynamic = "force-dynamic";

function number(value: unknown) {
  const result = Number(value ?? 0);
  return Number.isFinite(result) ? result : 0;
}

function metadata(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireWebsiteOrdersAdmin();
  if (!guard.ok) return NextResponse.json({ ok: false, error: guard.error }, { status: guard.status });
  const { id } = await params;
  const payment = await prisma.mpesaPayment.findUnique({ where: { id }, select: { id: true, channel: true, status: true, transactionAt: true, createdAt: true } });
  if (!payment) return NextResponse.json({ ok: false, error: "M-Pesa payment was not found" }, { status: 404 });
  if (payment.channel !== "C2B" || payment.status !== "UNMATCHED") {
    return NextResponse.json({ ok: false, error: "Only unmatched C2B payments can be reconciled" }, { status: 409 });
  }

  const query = request.nextUrl.searchParams.get("q")?.trim() || "";
  const paymentDate = payment.transactionAt || payment.createdAt;
  const nairobiDay = formatInTimeZone(paymentDate, "Africa/Nairobi", "yyyy-MM-dd");
  const dayStart = zonedTimeToUtc(new Date(`${nairobiDay}T00:00:00`), "Africa/Nairobi");
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
  const samePaymentDay = { gte: dayStart, lt: dayEnd };
  const orderWhere = {
    status: { not: "CANCELED" as const },
    createdAt: samePaymentDay,
    ...(query ? {
      OR: [
        { orderNumber: { contains: query, mode: "insensitive" as const } },
        { customerName: { contains: query, mode: "insensitive" as const } },
        { customerPhone: { contains: query } },
        { receipt: { receiptNumber: { contains: query, mode: "insensitive" as const } } },
      ],
    } : {}),
  };
  const websiteWhere = {
    status: { not: "CANCELLED" as const },
    createdAt: samePaymentDay,
    ...(query ? {
      OR: [
        { orderRef: { contains: query, mode: "insensitive" as const } },
        { customerName: { contains: query, mode: "insensitive" as const } },
        { customerPhone: { contains: query } },
      ],
    } : {}),
  };
  const [orders, websiteOrders] = await Promise.all([
    prisma.order.findMany({ where: orderWhere, select: { id: true, orderNumber: true, customerName: true, customerPhone: true, totalAmount: true, paidAmount: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.websiteOrder.findMany({ where: websiteWhere, select: { id: true, orderRef: true, customerName: true, customerPhone: true, total: true, metadata: true, createdAt: true }, orderBy: { createdAt: "desc" }, take: 100 }),
  ]);
  return NextResponse.json({
    ok: true,
    paymentDay: nairobiDay,
    candidates: [
      ...orders.map((order) => ({ kind: "ORDER" as const, id: order.id, reference: order.orderNumber, customerName: order.customerName, customerPhone: order.customerPhone, total: number(order.totalAmount), paid: number(order.paidAmount), createdAt: order.createdAt.toISOString() })),
      ...websiteOrders.map((order) => ({ kind: "WEBSITE_ORDER" as const, id: order.id, reference: order.orderRef, customerName: order.customerName, customerPhone: order.customerPhone, total: number(order.total), paid: number(metadata(order.metadata).amountPaid), createdAt: order.createdAt.toISOString() })),
    ],
  }, { headers: { "Cache-Control": "no-store" } });
}
