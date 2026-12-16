import { mpesaPaymentMatchStatus } from "@/lib/mpesaPaymentMatch";

type LinkedMpesaPayment = {
  channel: string;
  status: string;
  transactionId: string | null;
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
  target: { orderId?: string; websiteOrderId?: string },
) {
  return payments.some((payment) => {
    const isExactTarget = target.orderId
      ? payment.orderId === target.orderId
      : target.websiteOrderId
        ? payment.websiteOrderId === target.websiteOrderId
        : false;
    return payment.channel === "C2B"
      && payment.status === "SUCCESS"
      && Boolean(payment.transactionId)
      && isExactTarget
      && ["MATCHED_BY_REFERENCE", "MATCHED_BY_UNIQUE_AMOUNT"].includes(mpesaPaymentMatchStatus(payment));
  });
}
