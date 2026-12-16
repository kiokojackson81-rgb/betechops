export const AUTO_PAYBILL_MATCH = "Auto-matched PayBill payment:";
export const MANUAL_RECONCILIATION = "Manually reconciled by finance operations.";

export type MpesaPaymentMatchStatus =
  | "MATCHED_BY_REFERENCE"
  | "AUTO_MATCHED"
  | "MANUALLY_RECONCILED"
  | "UNMATCHED"
  | "AWAITING_CONFIRMATION";

/**
 * The canonical match classification used by Finance Operations. Keep this
 * independent from Prisma so list views can apply the exact same rule.
 */
export function mpesaPaymentMatchStatus(payment: {
  status: string;
  resultDescription: string | null;
  orderId?: string | null;
  websiteOrderId?: string | null;
  resourceId?: string | null;
}): MpesaPaymentMatchStatus {
  if (payment.status === "UNMATCHED") return "UNMATCHED";
  if (payment.resultDescription?.startsWith(MANUAL_RECONCILIATION)) return "MANUALLY_RECONCILED";
  if (payment.resultDescription?.startsWith(AUTO_PAYBILL_MATCH)) return "AUTO_MATCHED";
  if (payment.orderId || payment.websiteOrderId || payment.resourceId) return "MATCHED_BY_REFERENCE";
  return "AWAITING_CONFIRMATION";
}
