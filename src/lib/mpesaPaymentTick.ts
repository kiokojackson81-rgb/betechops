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

    // Some PayBill flows retain the linked STK confirmation before the C2B
    // settlement message is available. Once the account reference/prompt has
    // linked that successful confirmation to one exact order, that immutable
    // order link is sufficient for the receipt tick. Name/amount/time-only
    // fallback matches do not qualify because they are not trusted matches.
    return payment.channel === "STK"
      && payment.status === "SUCCESS"
      && !payment.transactionId
      && Boolean(payment.checkoutRequestId || payment.id)
      && isExactTarget
      && ["MATCHED_BY_REFERENCE", "MANUALLY_RECONCILED"].includes(mpesaPaymentMatchStatus(payment));
  });
}
