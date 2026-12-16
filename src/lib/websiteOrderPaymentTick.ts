import {
  hasVerifiedPaybillSettlement,
  isMpesaExpressPaymentMethod,
  isMpesaPaybillPaymentMethod,
} from "@/lib/mpesaPaymentTick";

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
  if (isMpesaExpressPaymentMethod(order.paymentMethod)) return true;
  return isMpesaPaybillPaymentMethod(order.paymentMethod)
    && hasVerifiedPaybillSettlement(order.mpesaPayments, { websiteOrderId: order.id });
}
