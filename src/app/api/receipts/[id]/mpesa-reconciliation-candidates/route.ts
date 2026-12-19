import { NextResponse } from "next/server";
import { formatInTimeZone, zonedTimeToUtc } from "date-fns-tz";
import { requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { reconcileUnmatchedMpesaPayment } from "@/lib/mpesa";

export const dynamic = "force-dynamic";
const RECEIPT_PAYMENT_TOLERANCE = 2_000;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["ADMIN", "SUPERVISOR"]);
  if (!guard.ok) return guard.res;
  const { id } = await params;
  const receipt = await prisma.receipt.findUnique({
    where: { id },
    select: { id: true, generatedAt: true, createdAt: true, order: { select: { id: true, totalAmount: true } } },
  });
  if (!receipt?.order) return NextResponse.json({ error: "Receipt order was not found" }, { status: 404 });
  const sourceDate = receipt.generatedAt || receipt.createdAt;
  const day = formatInTimeZone(sourceDate, "Africa/Nairobi", "yyyy-MM-dd");
  const start = zonedTimeToUtc(new Date(`${day}T00:00:00`), "Africa/Nairobi");
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000);
  const receiptAmount = Number(receipt.order.totalAmount || 0);
  const minimumAmount = Math.max(0, receiptAmount - RECEIPT_PAYMENT_TOLERANCE);
  const maximumAmount = receiptAmount + RECEIPT_PAYMENT_TOLERANCE;
  const payments = await prisma.mpesaPayment.findMany({
    where: {
      channel: "C2B",
      status: "UNMATCHED",
      // Only a real Safaricom code can produce a verified PayBill tick.
      transactionId: { not: null },
      amount: { gte: minimumAmount, lte: maximumAmount },
      OR: [{ transactionAt: { gte: start, lt: end } }, { transactionAt: null, createdAt: { gte: start, lt: end } }],
    },
    // Full callback payloads can be large. The code and account reference are
    // sufficient for an administrator to identify a payment in this picker.
    select: { id: true, transactionId: true, receiptNumber: true, amount: true, requestedAmount: true, accountReference: true, transactionAt: true, createdAt: true },
    orderBy: [{ transactionAt: "desc" }, { createdAt: "desc" }],
    take: 100,
  });
  return NextResponse.json({ day, receiptAmount, minimumAmount, maximumAmount, candidates: payments.map((payment) => ({ id: payment.id, code: payment.transactionId || payment.receiptNumber || "No Safaricom code", amount: Number(payment.amount ?? payment.requestedAmount ?? 0), payerName: null, accountReference: payment.accountReference || null, paidAt: (payment.transactionAt || payment.createdAt).toISOString() })) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["ADMIN", "SUPERVISOR"]);
  if (!guard.ok) return guard.res;
  const { id } = await params;
  const body = await request.json().catch(() => ({})) as Record<string, unknown>;
  const paymentId = String(body.paymentId || "").trim();
  if (!paymentId) return NextResponse.json({ error: "Select a payment before saving." }, { status: 400 });
  const [receipt, payment] = await Promise.all([
    prisma.receipt.findUnique({ where: { id }, select: { generatedAt: true, createdAt: true, order: { select: { id: true, totalAmount: true } } } }),
    prisma.mpesaPayment.findUnique({ where: { id: paymentId }, select: { id: true, channel: true, status: true, transactionId: true, amount: true, requestedAmount: true, transactionAt: true, createdAt: true } }),
  ]);
  if (!receipt?.order || !payment) return NextResponse.json({ error: "Receipt or M-Pesa payment was not found." }, { status: 404 });
  if (payment.channel !== "C2B" || payment.status !== "UNMATCHED" || !payment.transactionId) return NextResponse.json({ error: "This payment has already been claimed or is unavailable." }, { status: 409 });
  const receiptDay = formatInTimeZone(receipt.generatedAt || receipt.createdAt, "Africa/Nairobi", "yyyy-MM-dd");
  const paymentDay = formatInTimeZone(payment.transactionAt || payment.createdAt, "Africa/Nairobi", "yyyy-MM-dd");
  if (receiptDay !== paymentDay) return NextResponse.json({ error: "Only payments from the receipt's Nairobi calendar day can be assigned." }, { status: 400 });
  const receiptAmount = Number(receipt.order.totalAmount || 0);
  const paymentAmount = Number(payment.amount ?? payment.requestedAmount ?? 0);
  if (paymentAmount < Math.max(0, receiptAmount - RECEIPT_PAYMENT_TOLERANCE) || paymentAmount > receiptAmount + RECEIPT_PAYMENT_TOLERANCE) {
    return NextResponse.json({ error: `Choose a payment within KSh ${RECEIPT_PAYMENT_TOLERANCE.toLocaleString("en-KE")} of this receipt's total.` }, { status: 400 });
  }
  try {
    const actorId = String((guard.session?.user as { id?: string } | undefined)?.id || "").trim();
    const result = await reconcileUnmatchedMpesaPayment({ paymentId, target: { kind: "ORDER", id: receipt.order.id }, actorId });
    return NextResponse.json({ ok: true, result }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return NextResponse.json({ error: cause instanceof Error ? cause.message : "Unable to assign payment." }, { status: 400 });
  }
}
