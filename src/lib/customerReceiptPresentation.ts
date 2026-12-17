import { readReceiptProjectFlow } from "@/lib/receiptProjects";
import { deliveryPaymentLabel, deliveryStatus, isDeliveryReceipt } from "@/lib/deliveryReceipt";
import { getSpeedafPickupStation, speedafPickupStations } from "@/lib/speedafPickupStations";

export const receiptMoney = (value: number) => `KSh ${new Intl.NumberFormat("en-KE", { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)}`;

const record = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
const amount = (value: unknown) => Number.isFinite(Number(value)) ? Math.max(0, Number(value)) : 0;

function formatProjectStage(stage: string) {
  switch (stage) {
    case "RECEIPT_CREATED": return "Awaiting confirmation";
    case "PROJECT_SCHEDULED": return "Scheduled";
    case "PROJECT_IN_PROGRESS": return "In progress";
    case "PROJECT_INSTALLED": return "Installation complete";
    case "COMPLETED_POSTED": return "Completed";
    case "CANCELLED": return "Cancelled";
    default: return "Project being prepared";
  }
}

function formatProjectDate(value: string | null | undefined) {
  if (!value) return null;
  const date = new Date(value);
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat("en-KE", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Nairobi" }).format(date)
    : null;
}

/** The live order ledger is authoritative, including for commissioned projects. */
export function customerReceiptPresentation(receipt: {
  receiptNumber?: string | null; data?: unknown; discount?: unknown; showDiscount?: boolean | null;
  order: { customerName: string; customerPhone?: string | null; orderNumber: string; totalAmount: number; paidAmount: number; attendant?: { name?: string | null; oneVoiceCustomerNumber?: string | null } | null; items?: unknown[]; mpesaPayments?: Array<{ transactionAt: Date | null }>; layawayPlan?: { payments: Array<{ paidAt: Date }> } | null };
}) {
  const { order } = receipt;
  const data = record(receipt.data);
  const projectFlow = readReceiptProjectFlow(data.projectFlow ?? record(data.metadata).projectFlow);
  const total = amount(order.totalAmount);
  const podDelivery = record(data.podDelivery);
  const deliveredPod = String(podDelivery.status || "").trim().toLowerCase() === "delivered";
  // A completed POD handover confirms collection at the station. Keep legacy
  // receipts consistent even if they were created before `paidAt` was saved.
  const paid = deliveredPod ? total : amount(order.paidAmount);
  const balance = Math.round(Math.max(0, total - paid) * 100) / 100;
  // For deposit projects the full balance remains outstanding, but only the
  // unpaid part of the agreed deposit is due before installation. Keep these
  // values distinct so a customer is never asked for the whole project value
  // when the agreed first payment is smaller.
  const depositDueNow = projectFlow?.paymentTerm === "DEPOSIT_AND_BALANCE"
    ? Math.round(Math.min(balance, Math.max(0, amount(projectFlow.depositRequiredAmount) - amount(projectFlow.depositPaidAmount))) * 100) / 100
    : Math.min(balance, total);
  const dates = [data.paymentDate, podDelivery.paidAt, deliveredPod ? podDelivery.deliveredAt : null, record(data.externalPayment).confirmedAt,
    record(data.adminPaymentConfirmation).confirmedAt, record(data.commissioningPaymentConfirmation).confirmedAt,
    ...(order.mpesaPayments || []).map(p => p.transactionAt), ...(order.layawayPlan?.payments || []).map(p => p.paidAt)]
    .filter((value): value is Date | string | number => value instanceof Date || typeof value === "string" || typeof value === "number")
    .map(value => new Date(value)).filter(value => Number.isFinite(value.getTime()));
  // Older project records did not retain a dedicated payment timestamp. Their
  // fully-paid project-flow update is the best available final-payment marker;
  // it is only a fallback, never allowed to override an actual M-Pesa or
  // explicitly recorded payment time.
  const legacyProjectFinalPayment = paid > 0 && projectFlow?.paymentStatus === "FULLY_PAID" && projectFlow.updatedAt
    ? new Date(projectFlow.updatedAt)
    : null;
  const lastPayment = paid > 0 && dates.length
    ? new Date(Math.max(...dates.map(date => date.getTime())))
    : legacyProjectFinalPayment && Number.isFinite(legacyProjectFinalPayment.getTime())
      ? legacyProjectFinalPayment
      : null;
  const rawItems = order.items?.length ? order.items : Array.isArray(data.items) ? data.items : [];
  const items = rawItems.map((rawItem: unknown, index: number) => {
    const item = record(rawItem);
    const quantity = amount(item.quantity ?? 1);
    const unitPrice = amount(item.sellingPrice ?? item.unitPrice ?? item.price);
    return {
      id: String(item.id || index), name: String(record(item.product).name || item.title || item.productName || item.name || "Purchased item"),
      quantity, unitPrice,
      lineTotal: unitPrice * quantity,
    };
  });
  const subtotal = Math.round(items.reduce((sum, item) => sum + item.lineTotal, 0) * 100) / 100;
  // The order ledger is the final agreed amount. Older receipts occasionally
  // have a saved line-item price but no saved discount, so infer the visible
  // discount only when the item subtotal is higher than that ledger amount.
  const explicitDiscount = amount(receipt.discount ?? data.discount);
  const discount = Math.round(Math.max(explicitDiscount, subtotal > total ? subtotal - total : 0) * 100) / 100;
  const showDiscount = Boolean(receipt.showDiscount || data.showDiscount || discount > 0);
  const isDelivery = isDeliveryReceipt(receipt);
  const currentDeliveryStatus = isDelivery ? deliveryStatus(receipt) : null;
  // POD records created before the station picker was standardised used a few
  // different field names. Read them all so collection details are never lost
  // when the receipt is later dispatched or edited.
  const savedPickup = [
    podDelivery.pickup,
    podDelivery.collectionPoint,
    podDelivery.speedafStation,
    podDelivery.station,
    data.podPickup,
    data.pickup,
  ].map(record).find((value) => Object.keys(value).length > 0) || {};
  const pickupStationId = String(
    savedPickup.stationId ||
      podDelivery.pickupStationId ||
      podDelivery.stationId ||
      savedPickup.id ||
      data.podPickupStationId ||
      record(data.metadata).podPickupStationId ||
      "",
  ).trim();
  const legacyStationName = String(
    savedPickup.stationName || savedPickup.name || podDelivery.pickupStation || podDelivery.stationName || "",
  ).trim().toLowerCase();
  const configuredPickup = pickupStationId
    ? getSpeedafPickupStation(pickupStationId)
    : speedafPickupStations.find((station) => station.name.trim().toLowerCase() === legacyStationName) || null;
  const podPickup = savedPickup.stationName
    ? savedPickup
    : legacyStationName && savedPickup.name
      ? { ...savedPickup, stationName: savedPickup.name }
    : configuredPickup
      ? {
          stationId: configuredPickup.id,
          county: configuredPickup.county,
          area: configuredPickup.area,
          stationName: configuredPickup.name,
          address: configuredPickup.address,
          phone: configuredPickup.phone,
        }
      : {};
  const paymentPendingOnDelivery = isDelivery && !deliveredPod && deliveryPaymentLabel(receipt) === "Pay on delivery" && paid <= 0;
  return {
    customerName: order.customerName,
    customerPhone: order.customerPhone || null,
    receiptNumber: receipt.receiptNumber || order.orderNumber,
    paid, balance, total, subtotal, discount, showDiscount,
    status: paymentPendingOnDelivery ? "Payment pending" : balance === 0 ? "Paid in full" : paid > 0 ? "Partially paid" : "Awaiting payment",
    paymentDate: lastPayment ? new Intl.DateTimeFormat("en-KE", { day: "numeric", month: "long", year: "numeric", timeZone: "Africa/Nairobi" }).format(lastPayment) : paid > 0 ? "Not recorded" : "No payment yet",
    project: projectFlow
      ? {
          stage: projectFlow.stage,
          stageLabel: formatProjectStage(projectFlow.stage),
          scheduledDate: formatProjectDate(projectFlow.scheduledDate),
          paymentTerm: projectFlow.paymentTerm,
          depositRequired: amount(projectFlow.depositRequiredAmount),
          depositPaid: Math.min(paid, amount(projectFlow.depositRequiredAmount)),
          depositDueNow,
          balanceAfterDeposit: Math.max(0, balance - depositDueNow),
        }
      : null,
    delivery: isDelivery
      ? {
          isRiderDelivery: String(data.customerType || "").trim().toLowerCase() === "delivery",
          status: currentDeliveryStatus,
          paymentLabel: deliveryPaymentLabel(receipt),
          servingAgentName: String(podDelivery.dispatchedByName || order.attendant?.name || data.attendantName || data.servedByName || data.salespersonName || "our sales team").trim(),
          servingAgentPhone: String(
              podDelivery.dispatchedByPhoneSource === "ONE_VOICE"
                ? podDelivery.dispatchedByPhone
                : order.attendant?.oneVoiceCustomerNumber || "",
          ).trim() || null,
          deliveryFee: amount(podDelivery.deliveryFee),
          speedafReceipts: Array.isArray(podDelivery.speedafReceipts) ? podDelivery.speedafReceipts.map((item) => record(item)).filter((item) => typeof item.url === "string" && item.url).map((item) => ({ url: String(item.url), fileName: String(item.fileName || "Speedaf receipt"), trackingNumbers: Array.isArray(item.trackingNumbers) ? item.trackingNumbers.map(String) : [] })) : [],
          pickup: podPickup.stationName ? {
            county: String(podPickup.county || ""), area: String(podPickup.area || ""),
            stationName: String(podPickup.stationName), address: String(podPickup.address || ""), phone: String(podPickup.phone || ""),
          } : null,
        }
      : null,
    items,
  };
}

export type CustomerReceiptPresentation = ReturnType<typeof customerReceiptPresentation>;
