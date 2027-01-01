import { isReceiptCancelledForSales } from "@/lib/receiptSalesEligibility";
import { readReceiptProjectFlow, isReceiptProjectRecognizedForSales } from "@/lib/receiptProjects";
import { isDeliveryCompleted, isDeliveryReceipt } from "@/lib/deliveryReceipt";

/**
 * Sales belong to the recorded seller. A project handler is paid the separate
 * completion fee, but assignment must never transfer the underlying sale.
 */
export function receiptSalesOwner(receipt: any): string | null {
  return receipt?.order?.attendantId || receipt?.data?.attendantId || receipt?.issuedById || null;
}

export function receiptIsFullyPaid(receipt: any): boolean {
  // POD is collected at the Speedaf station. Recording delivery is the
  // operational confirmation that collection succeeded, so it is also the
  // payment confirmation. This also keeps older delivered PODs consistent
  // with the current workflow without requiring a second admin action.
  if (receipt?.data?.podDelivery && isDeliveryReceipt(receipt) && isDeliveryCompleted(receipt)) {
    // A stale paid marker cannot override a later reduction in recorded payment.
    const order = receipt.order;
    if (receipt.data.podDelivery.paidAt && order?.paidAmount != null && order?.totalAmount != null) {
      return Number(order.paidAmount) >= Number(order.totalAmount);
    }
    return true;
  }
  const order = receipt?.order;
  if (order?.paidAmount != null && order?.totalAmount != null) {
    return Number.isFinite(Number(order.paidAmount)) && Number(order.paidAmount) >= Number(order.totalAmount);
  }
  return String(order?.paymentStatus).toUpperCase() === "PAID";
}

export function receiptFinancialExclusion(receipt: any): string | null {
  if (isReceiptCancelledForSales(receipt)) return "Cancelled";
  // A phone/call order, delivery booking, or other work-in-progress can have
  // a receipt draft attached, but it is not a sale until the order has been
  // completed. This keeps operational orders out of employee sales and
  // commission totals.
  if (String(receipt?.order?.status ?? "").toUpperCase() !== "COMPLETED") {
    return "Order not completed";
  }
  const flow = readReceiptProjectFlow(receipt?.data?.projectFlow);
  // Projects completed before the balance-verification rule was introduced
  // were already confirmed as paid when they entered COMPLETED_POSTED. Keep
  // that historical confirmation authoritative instead of reclassifying them
  // as unpaid because older orders lack the newer payment fields.
  const historicallyCompleted = Boolean(flow?.isProject && flow.stage === "COMPLETED_POSTED");
  if (!historicallyCompleted && !receiptIsFullyPaid(receipt)) return "Payment outstanding or refunded";
  if (flow?.isProject && !historicallyCompleted && !isReceiptProjectRecognizedForSales(receipt.data.projectFlow)) return "Project not financially completed";
  if (isDeliveryReceipt(receipt) && !isDeliveryCompleted(receipt)) return "Delivery not completed";
  return null;
}
