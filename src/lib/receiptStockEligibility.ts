import { isReceiptCancelledForSales } from "@/lib/receiptSalesEligibility";

type Receipt = { data?: unknown; order?: { status?: string | null } | null };
const fields = (value: unknown): Record<string, unknown> =>
  value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const lower = (value: unknown) => String(value ?? "").trim().toLowerCase();

export function stockDeductionBlock(receipt: Receipt): string | null {
  if (isReceiptCancelledForSales(receipt)) return "Cancelled receipts cannot deduct stock.";
  const data = fields(receipt.data);
  const type = lower(data.customerType);
  const pod = fields(data.podDelivery);
  const status = lower(receipt.order?.status);
  const result = lower(pod.status || data.deliveryStatus);
  if ([status, result].some(s => ["failed", "delivery_failed", "cancelled", "canceled", "returned"].includes(s))) {
    return "Unsuccessful deliveries cannot deduct stock.";
  }
  if (type === "project" || fields(data.projectFlow).isProject === true) return null;
  const speedaf = lower(pod.provider) === "speedaf" ||
    (pod.directDelivery !== true && lower(pod.provider) !== "direct delivery" &&
      (type === "pod" || Boolean(pod.pickupStationId || pod.pickup) || (Boolean(data.podDelivery) && type !== "delivery")));
  if (speedaf) return status === "completed" ? null : "Complete the SpeedAF order before deducting stock.";
  if (type === "delivery" || data.podDelivery || result) {
    return status === "delivered" || result === "delivered" ? null : "Confirm delivery before deducting stock.";
  }
  return ["completed", "delivered"].includes(status) ? null : "Complete the order before deducting stock.";
}
