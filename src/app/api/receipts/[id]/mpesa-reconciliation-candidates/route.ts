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
  const manualTransactionCode = String(body.manualTransactionCode || "").trim().toUpperCase();
  const actorId = String((guard.session?.user as { id?: string } | undefined)?.id || "").trim();
  if (manualTransactionCode) {
    if (!/^[A-Z0-9]{8,20}$/.test(manualTransactionCode)) {
      return NextResponse.json({ error: "Enter the Safaricom transaction code using 8–20 letters or numbers." }, { status: 400 });
    }
    const receipt = await prisma.receipt.findUnique({
      where: { id },
      select: { id: true, generatedAt: true, createdAt: true, order: { select: { id: true, orderNumber: true, totalAmount: true } } },
    });
    if (!receipt?.order) return NextResponse.json({ error: "Receipt order was not found." }, { status: 404 });
    try {
      await prisma.$transaction(async (tx) => {
        const existing = await tx.mpesaPayment.findUnique({ where: { transactionId: manualTransactionCode }, select: { id: true } });
        if (existing) throw new Error("This Safaricom code has already been claimed by another payment.");
        const payment = await tx.mpesaPayment.create({
          data: {
            channel: "C2B",
            status: "SUCCESS",
            purpose: "ORDER_PAYMENT",
            orderId: receipt.order!.id,
            accountReference: receipt.order!.orderNumber,
            amount: Number(receipt.order!.totalAmount || 0),
            transactionId: manualTransactionCode,
            transactionAt: receipt.generatedAt || receipt.createdAt,
            resultDescription: "Manually reconciled by finance operations. Admin entered a Safaricom code that was missing from the import ledger.",
            callbackPayload: { source: "ADMIN_MANUAL_SAFARICOM_CODE", receiptId: receipt.id },
          },
        });
        if (actorId) {
          await tx.actionLog.create({
            data: {
              actorId,
              entity: "MpesaPayment",
              entityId: payment.id,
              action: "MANUAL_PAYBILL_CODE",
              after: { transactionId: manualTransactionCode, receiptId: receipt.id, orderId: receipt.order!.id },
            },
          });
        }
      });
      return NextResponse.json({ ok: true, manualCode: manualTransactionCode }, { headers: { "Cache-Control": "no-store" } });
    } catch (cause) {
      return NextResponse.json({ error: cause instanceof Error ? cause.message : "Unable to save the Safaricom code." }, { status: 400 });
    }
  }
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
    const result = await reconcileUnmatchedMpesaPayment({ paymentId, target: { kind: "ORDER", id: receipt.order.id }, actorId });
    return NextResponse.json({ ok: true, result }, { headers: { "Cache-Control": "no-store" } });
  } catch (cause) {
    return NextResponse.json({ error: cause instanceof Error ? cause.message : "Unable to assign payment." }, { status: 400 });
  }
}
