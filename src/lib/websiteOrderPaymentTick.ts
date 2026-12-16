import { mpesaPaymentMatchStatus } from "@/lib/mpesaPaymentMatch";

type WebsiteOrderPaymentTickInput = {
  id: string;
  paymentMethod: string;
  mpesaPayments: Array<{
    channel: string;
    status: string;
    transactionId: string | null;
    resultDescription: string | null;
    websiteOrderId: string | null;
  }>;
};

/** Shared query-to-view rule for payment ticks on Website Orders. */
export function isWebsiteOrderPaymentVerified(order: WebsiteOrderPaymentTickInput) {
  const normalizedPaymentMethod = String(order.paymentMethod || "").trim().toUpperCase().replace(/[^A-Z0-9]+/g, "_");
  const isMpesaExpress = normalizedPaymentMethod === "MPESA_EXPRESS" || normalizedPaymentMethod === "M_PESA_EXPRESS";
  if (isMpesaExpress) return true;

  const isMpesaPaybill = normalizedPaymentMethod === "MPESA_PAYBILL" || normalizedPaymentMethod === "M_PESA_PAYBILL" || normalizedPaymentMethod.includes("PAYBILL");
  return isMpesaPaybill && order.mpesaPayments.some((payment) =>
    payment.channel === "C2B" &&
    payment.status === "SUCCESS" &&
    Boolean(payment.transactionId) &&
    payment.websiteOrderId === order.id &&
    mpesaPaymentMatchStatus({
      status: payment.status,
      resultDescription: payment.resultDescription,
      websiteOrderId: payment.websiteOrderId,
    }) === "MATCHED_BY_REFERENCE",
  );
}
