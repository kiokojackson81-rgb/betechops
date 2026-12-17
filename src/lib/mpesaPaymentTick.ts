import { mpesaPaymentMatchStatus } from "@/lib/mpesaPaymentMatch";

type LinkedMpesaPayment = {
  id?: string;
  channel: string;
  status: string;
  transactionId: string | null;
  checkoutRequestId?: string | null;
  amount?: number | null;
  requestedAmount?: number | null;
  transactionAt?: Date | string | null;
  resultDescription: string | null;
  orderId?: string | null;
  websiteOrderId?: string | null;
};

export function normalizeMpesaPaymentMethod(value: string | null | undefined) {
  return String(value || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_");
}

export function isMpesaExpressPaymentMethod(value: string | null | undefined) {
  const method = normalizeMpesaPaymentMethod(value);
  return method === "MPESA_EXPRESS" || method === "M_PESA_EXPRESS";
}

export function isMpesaPaybillPaymentMethod(value: string | null | undefined) {
  const method = normalizeMpesaPaymentMethod(value);
  return method === "MPESA_PAYBILL" || method === "M_PESA_PAYBILL" || method.includes("PAYBILL");
}

/**
 * One authoritative C2B settlement is enough. Its source code, link and
 * reference/prompt classification must all be present on that same row.
 */
export function hasVerifiedPaybillSettlement(
  payments: LinkedMpesaPayment[],
  target: { orderId?: string; websiteOrderId?: string; expectedAmount?: number; receiptCreatedAt?: Date | string },
) {
  return payments.some((payment) => {
    const isExactTarget = target.orderId
      ? payment.orderId === target.orderId
      : target.websiteOrderId
        ? payment.websiteOrderId === target.websiteOrderId
        : false;
    const trustedMatch = ["MATCHED_BY_REFERENCE", "MATCHED_BY_UNIQUE_AMOUNT", "MANUALLY_RECONCILED"].includes(mpesaPaymentMatchStatus(payment));
    const codedC2b = payment.channel === "C2B"
      && payment.status === "SUCCESS"
      && Boolean(payment.transactionId)
      && isExactTarget
      && trustedMatch;
    if (codedC2b) return true;

    // A few Daraja STK confirmation records contain no Safaricom code. The
    // checkout ID is unique, but is accepted only as tightly bounded evidence
    // for the exact linked Paybill receipt; a later C2B settlement remains
    // the canonical code-bearing record.
    const paymentAmount = Number(payment.amount ?? payment.requestedAmount);
    const receiptCreatedAt = target.receiptCreatedAt ? new Date(target.receiptCreatedAt).getTime() : NaN;
    const paymentAt = payment.transactionAt ? new Date(payment.transactionAt).getTime() : NaN;
    return payment.channel === "STK"
      && payment.status === "SUCCESS"
      && !payment.transactionId
      && Boolean(payment.checkoutRequestId || payment.id)
      && isExactTarget
      && trustedMatch
      && typeof target.expectedAmount === "number"
      && Number.isFinite(paymentAmount)
      && Math.abs(paymentAmount - target.expectedAmount) <= 1
      && Number.isFinite(receiptCreatedAt)
      && Number.isFinite(paymentAt)
      && Math.abs(paymentAt - receiptCreatedAt) <= 20 * 60 * 1000;
  });
}
