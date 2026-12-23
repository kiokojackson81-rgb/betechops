"use client";

import Link from "next/link";
import {
  Fragment,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, ChevronDown, ChevronRight } from "lucide-react";
import ReceiptsSummary from "./list/ReceiptsSummary";
import MarkdownRendererClient, {
  RichFormattingToggle,
} from "@/components/MarkdownRendererClient";
import { showToast } from "@/lib/ui/toast";
import { getTradingPeriodFor } from "@/lib/tradingPeriod";
import { buildAdminCustomerProfileHref } from "@/lib/adminCustomerProfileLinks";
import CustomerSmsComposer from "@/components/CustomerSmsComposer";
import { computeRecognizedReceiptProfit } from "@/lib/recognizedReceiptProfit";
import { speedafPickupStations } from "@/lib/speedafPickupStations";
import {
  buildReceiptProjectFlow,
  readReceiptProjectFlow,
  type ReceiptProjectDepositType,
  type ReceiptProjectFlow,
  type ReceiptProjectPaymentTerm,
  type ReceiptProjectStage,
} from "@/lib/receiptProjects";

type ReceiptRow = {
  id: string;
  orderRef?: string;
  docType: string;
  createdAt: string;
  customerName?: string | null;
  customerPhone?: string | null;
  attendantId?: string | null;
  attendantName?: string | null;
  total?: number | string | null;
  buyingTotal?: number | string | null;
  profit?: number | string | null;
  status?: string | null;
  items?: Array<{ id: string }> | null;
  paymentMethod?: "MPESA" | "CASH" | null;
  paymentCollectionMethod?: string | null;
  paymentVerified?: boolean;
  manualPaymentReference?: string | null;
  mpesaRecipientPhone?: string | null;
  paymentStatus?: string | null;
  source?: "pos" | "marketing" | "support";
  detailUrl?: string | null;
  isPodDelivery?: boolean;
  podDirectDelivery?: boolean;
  podDeliveryStatus?: string | null;
  podDeliveryNote?: string | null;
  podPickupStation?: string | null;
  podPickupArea?: string | null;
  customerType?: string | null;
  isProjectReceipt?: boolean;
  projectStage?: string | null;
  projectPaymentTerm?: string | null;
  projectPaymentStatus?: string | null;
};

type MpesaReconciliationCandidate = { id: string; code: string; amount: number; payerName: string | null; accountReference: string | null; paidAt: string };
type MpesaReconciliationState = { receipt: ReceiptRow; candidates: MpesaReconciliationCandidate[]; day: string; minimumAmount: number; maximumAmount: number; selectedId: string | null; manualCode: string; loading: boolean; saving: boolean };

type ReceiptSummary = {
  totalCount: number;
  totalValue: number;
  averageValue: number;
  lastReceipt?: { id: string; createdAt: string; customerName?: string | null };
};

type FilterState = {
  q: string;
  docType: string;
  orderStatus?: string;
  start: string;
  end: string;
  attendantId: string;
  paymentMethod: "MPESA" | "CASH" | "";
  customerType?: string;
  podStatus?: string;
  shopId?: string;
};

type BranchOption = { id: string; name: string; location?: string | null };

type PaymentTotals = {
  mpesa: { totalSales: number; count: number };
  cash: { totalSales: number; count: number };
};

type AdminReceiptSummaryTotals = {
  totalSales: number;
  totalProfit: number;
  totalCost: number;
  totalProfitPriced?: number;
  totalProfitInclusive?: number;
  receiptsCount: number;
  itemsCount: number;
  hasCompleteCosts: boolean;
  awaitingPricingCount?: number;
  deliveredUnpaidPodProfit?: number;
  deliveredUnpaidPodCount?: number;
  paymentTotals: PaymentTotals;
};

type StaffOption = { id: string; name: string };

type AdminQuickRangeKey =
  "today" | "yesterday" | "this-week" | "custom" | "trading-period";
type PodPanelStatus = "all" | "pending" | "delivered" | "delivery_failed";
type SummaryViewMode = "all" | "profit";

type SupportItemDetail = {
  id: string;
  buyingPrice: number | null;
  productName?: string | null;
};

type CustomerNotificationDetail = {
  id: string;
  eventType: string;
  channel: string;
  recipientAddress: string | null;
  status: string;
  attemptCount: number;
  errorMessage: string | null;
  createdAt: string;
  sentAt: string | null;
  failedAt: string | null;
};

type ReceiptDetailPayload = {
  receipt: any;
  supportItems?: SupportItemDetail[];
  supportReceiptSummary?: { id: string; buyingTotal?: number | null } | null;
  posCommissionTotal?: number;
  earnedPosCommissionTotal?: number;
  manualPosCommissionAmount?: number;
  customerNotifications?: CustomerNotificationDetail[];
};

type ItemWithCost = {
  id: string;
  quantity: number;
  sellingPrice: number;
  serial?: string | null;
  warranty?: string | null;
  product?: {
    id?: string | null;
    name?: string | null;
    shopHref?: string | null;
    adminEditHref?: string | null;
  } | null;
  buyingPrice: number | null;
  displayName: string;
};

type CostSummary = {
  itemsWithCost: ItemWithCost[];
  supportBuyingTotal: number;
  recognizedSellingTotal: number;
  recognizedProfit: number;
  hasCompleteCosts: boolean;
  hasAuthoritativeBuyingTotal: boolean;
};

type PodOutcomeDraft = {
  receiptId: string;
  status: "delivered" | "delivery_failed";
  reason: string;
  evidenceFile: File | null;
  returnTrackingNumber: string;
  directDelivery: boolean;
};

type PodDispatchDraft = {
  receiptId: string;
  amount: string;
  trackingNumbers: string;
  evidenceFiles: File[];
  error: string | null;
};

const CANCELLATION_REASONS = [
  { code: "CUSTOMER_CHANGED_MIND", label: "Customer changed mind" },
  { code: "DUPLICATE_ORDER", label: "Duplicate order or receipt" },
  { code: "ORDER_DETAILS_ERROR", label: "Wrong item, quantity, or customer details" },
  { code: "PRICING_ERROR", label: "Price, discount, or tax entry error" },
  { code: "OUT_OF_STOCK", label: "Item out of stock" },
  { code: "SUPPLIER_UNAVAILABLE", label: "Supplier cannot fulfil the item" },
  { code: "PAYMENT_FAILED", label: "Payment failed or was declined" },
  { code: "PAYMENT_NOT_COMPLETED", label: "Customer did not complete payment" },
  { code: "DELIVERY_NOT_AVAILABLE", label: "Delivery address is outside coverage" },
  { code: "CUSTOMER_UNREACHABLE", label: "Customer unreachable" },
  { code: "ORDER_REPLACED", label: "Order replaced or merged with another order" },
  { code: "SUSPECTED_FRAUD", label: "Suspected fraudulent order" },
  { code: "TEST_OR_TRAINING", label: "Test or training entry" },
  { code: "OTHER", label: "Other — enter a reason" },
] as const;

type CancellationReasonCode = (typeof CANCELLATION_REASONS)[number]["code"];

type CancellationDraft = {
  receiptId: string;
  reference: string;
  customerName: string;
  isPaid: boolean;
  reasonCode: CancellationReasonCode;
  customReason: string;
  refundRequired: boolean;
};

type EditItem = {
  id: string;
  title: string;
  quantity: number;
  unitPrice: number;
  serial?: string | null;
  warranty?: string | null;
  buyingPrice: number;
};

type EditDraft = {
  docType: string;
  attendantId: string | null;
  customerName: string;
  customerPhone?: string | null;
  taxRate: number;
  showTax: boolean;
  discount: number;
  showDiscount: boolean;
  paymentDetailsShown: boolean;
  notes?: string | null;
  warrantyText?: string | null;
  items: EditItem[];
};

type Props = {
  initial?: ReceiptRow[];
  allowEdit?: boolean;
  onSummaryChange?: (summary: ReceiptSummary) => void;
  refreshSignal?: number;
  scope?: "mine" | "global";
  onlyPos?: boolean;
  includeLedger?: boolean;
  /** Locks the desk to a branch when opened from the branch workspace. */
  initialShopId?: string;
};

const DOC_TYPES = ["RECEIPT", "INVOICE", "QUOTATION", "LAYAWAY"];
const WARRANTY_OPTIONS = [
  "",
  "3 Months",
  "6 Months",
  "1 Year",
  "2 Years",
  "3 Years",
  "5 Years",
];
const PAGE_SIZE = 50;

const randomId = () => Math.random().toString(36).slice(2, 9);

const isCancelledReceiptRow = (row: ReceiptRow) =>
  ["CANCELED", "CANCELLED"].includes(String(row.status ?? "").trim().toUpperCase()) ||
  ["CANCELED", "CANCELLED"].includes(String(row.podDeliveryStatus ?? "").trim().toUpperCase()) ||
  ["CANCELED", "CANCELLED"].includes(String(row.projectStage ?? "").trim().toUpperCase());

const computeSummary = (rows: ReceiptRow[]): ReceiptSummary => {
  const activeRows = rows.filter((row) => !isCancelledReceiptRow(row));
  const totalValue = activeRows.reduce((sum, row) => sum + Number(row.total ?? 0), 0);
  const totalCount = activeRows.length;
  const averageValue = totalCount ? totalValue / totalCount : 0;
  const head = activeRows[0];
  const lastReceipt = head
    ? {
        id: head.id,
        createdAt: head.createdAt,
        customerName: head.customerName,
      }
    : undefined;
  return { totalCount, totalValue, averageValue, lastReceipt };
};

const formatCurrency = (value: number | string | null | undefined) => {
  const amount = Number(value ?? 0);
  if (!Number.isFinite(amount)) return "KES 0";
  return `KES ${amount.toLocaleString("en-KE", { maximumFractionDigits: 0 })}`;
};

const formatDateTime = (value?: string | null) => {
  if (!value) return "-";
  return new Date(value).toLocaleString("en-KE", {
    timeZone: "Africa/Nairobi",
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const formatDateInput = (date: Date) =>
  date.toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });

const formatRangeLabel = (value?: string) => {
  if (!value) return "";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleDateString("en-KE", { day: "numeric", month: "short" });
};

const formatProjectStageLabel = (value?: string | null) => {
  switch (value) {
    case "RECEIPT_CREATED":
      return "Project pending";
    case "PROJECT_SCHEDULED":
      return "Confirmed / scheduled";
    case "PROJECT_IN_PROGRESS":
      return "Project in progress";
    case "PROJECT_INSTALLED":
      return "Installed";
    case "COMPLETED_POSTED":
      return "Completed";
    case "CANCELLED":
      return "Cancelled";
    default:
      return value ? value.replace(/_/g, " ") : "Project";
  }
};

const formatProjectPaymentTermLabel = (value?: string | null) => {
  switch (value) {
    case "FULL_BEFORE_INSTALLATION":
      return "Full before installation";
    case "DEPOSIT_AND_BALANCE":
      return "Deposit and balance";
    case "FULL_AFTER_INSTALLATION":
      return "Full after installation";
    default:
      return value ? value.replace(/_/g, " ") : "-";
  }
};

const makeDefaultFilters = (shopId?: string): FilterState => {
  const today = new Date();
  const start = new Date(today);
  start.setHours(0, 0, 0, 0);
  const end = new Date(today);
  end.setHours(23, 59, 59, 999);
  return {
    q: "",
    docType: "",
    start: formatDateInput(start),
    end: formatDateInput(end),
    attendantId: "",
    paymentMethod: "",
    orderStatus: undefined,
    customerType: undefined,
    podStatus: undefined,
    shopId: shopId || undefined,
  };
};

const startOfDayForRange = (value = new Date()) => {
  const clone = new Date(value);
  clone.setHours(0, 0, 0, 0);
  return clone;
};

const getWeekBounds = (reference = new Date()) => {
  const day = reference.getDay();
  const diff = (day + 6) % 7;
  const start = new Date(reference);
  start.setDate(reference.getDate() - diff);
  start.setHours(0, 0, 0, 0);
  const end = new Date(start);
  end.setDate(start.getDate() + 6);
  end.setHours(23, 59, 59, 999);
  return { start, end };
};

const buildDateParam = (value: string, endOfDay: boolean) => {
  // Expect `value` in `YYYY-MM-DD` format (produced by `formatDateInput`).
  // Send an explicit Nairobi-local ISO timestamp so server-side parsing
  // is consistent regardless of the browser's timezone. The admin
  // summary endpoint also supports raw YYYY-MM-DD, but sending an
  // explicit `+03:00` offset keeps listing and summary behavior in sync.
  if (!value) return undefined;
  const match = /^\d{4}-\d{2}-\d{2}$/.test(value);
  if (!match) return undefined;
  return endOfDay ? `${value}T23:59:59.999+03:00` : `${value}T00:00:00+03:00`;
};

const getPreviousEqualLengthRange = (start: string, end: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(start) || !/^\d{4}-\d{2}-\d{2}$/.test(end)) {
    return null;
  }
  const startDate = new Date(`${start}T00:00:00.000Z`);
  const endDate = new Date(`${end}T00:00:00.000Z`);
  if (Number.isNaN(startDate.getTime()) || Number.isNaN(endDate.getTime()) || endDate < startDate) {
    return null;
  }
  const durationDays = Math.round((endDate.getTime() - startDate.getTime()) / 86_400_000) + 1;
  const previousEnd = new Date(startDate);
  previousEnd.setUTCDate(previousEnd.getUTCDate() - 1);
  const previousStart = new Date(previousEnd);
  previousStart.setUTCDate(previousStart.getUTCDate() - durationDays + 1);
  return {
    start: previousStart.toISOString().slice(0, 10),
    end: previousEnd.toISOString().slice(0, 10),
  };
};

const csvEscape = (value: string | number | null | undefined) => {
  if (value === null || value === undefined) return "";
  const str = String(value);
  if (str.includes(",") || str.includes('"') || str.includes("\n")) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
};

const badgeBaseClass =
  "inline-flex items-center justify-center rounded-full px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.3em]";

// Payment labels can be long (for example, M-Pesa Paybill). Keep them more
// compact than the general status badges so the Order and Status columns stay
// visible without horizontal scrolling.
const paymentBadgeBaseClass =
  "inline-flex items-center justify-center rounded-full px-2.5 py-0.5 text-[10px] font-semibold uppercase tracking-[0.22em]";

const DOC_BADGE_VARIANTS: Record<string, string> = {
  RECEIPT: "border border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
  INVOICE: "border border-amber-500/30 bg-amber-500/10 text-amber-200",
  QUOTATION: "border border-sky-500/30 bg-sky-500/10 text-sky-200",
  LAYAWAY: "border border-violet-500/30 bg-violet-500/10 text-violet-200",
};

const STATUS_BADGE_VARIANTS: Record<string, string> = {
  COMPLETED: "border border-emerald-500/30 bg-emerald-500/10 text-emerald-200",
  PENDING: "border border-amber-500/40 bg-amber-500/10 text-amber-200",
  PROCESSING: "border border-sky-500/30 bg-sky-500/10 text-sky-200",
  FAILED: "border border-rose-500/30 bg-rose-500/10 text-rose-200",
  CANCELED: "border border-rose-500/30 bg-rose-500/10 text-rose-200",
  REVERSED: "border border-rose-500/30 bg-rose-500/10 text-rose-200",
};

const PAYMENT_BADGE_VARIANTS: Record<string, string> = {
  MPESA: "border border-emerald-500/20 bg-emerald-500/10 text-emerald-200",
  CASH: "border border-white/15 bg-white/5 text-slate-100",
};

const formatBadgeLabel = (value?: string | null) =>
  value
    ? value
        .trim()
        .replace(/_/g, " ")
        .toLowerCase()
        .replace(/\b\w/g, (match) => match.toUpperCase())
    : "-";

const paymentCollectionLabel = (paymentCollectionMethod?: string | null, paymentMethod?: string | null) => {
  switch (paymentCollectionMethod) {
    case "MPESA_EXPRESS": return "M-Pesa Express";
    case "MPESA_PAYBILL": return "M-Pesa Paybill";
    case "EQUITY_PAYBILL": return "Equity Paybill";
    case "MPESA_TO_PHONE": return "M-Pesa to Phone";
    case "SPEEDAF_PAYBILL": return "Speedaf Paybill";
    case "PESAPAL_PDQ": return "Pesapal PDQ";
    case "DTB_PAYBILL": return "DTB Paybill";
    case "ABSA_PAYBILL": return "Absa Paybill";
    case "PESAPAL": return "Pesapal";
    default: return paymentMethod;
  }
};

const getDocBadgeClass = (docType?: string | null) => {
  if (!docType) return "border border-white/10 bg-white/5 text-white";
  return (
    DOC_BADGE_VARIANTS[docType.toUpperCase()] ??
    "border border-white/10 bg-white/5 text-white"
  );
};

const getStatusBadgeClass = (status?: string | null) => {
  if (!status) return "border border-white/10 bg-white/5 text-white";
  return (
    STATUS_BADGE_VARIANTS[status.toUpperCase().trim()] ??
    "border border-white/10 bg-white/5 text-white"
  );
};

const getPaymentBadgeClass = (method?: string | null) => {
  if (!method) return "border border-white/10 bg-white/5 text-white";
  return (
    PAYMENT_BADGE_VARIANTS[method.toUpperCase()] ??
    "border border-white/10 bg-white/5 text-white"
  );
};

const isSalesReceiptSource = (source?: string) => {
  const normalized = (source ?? "pos").toLowerCase();
  return normalized === "pos" || normalized === "support";
};

const isPodDeliveredReceipt = (row?: ReceiptRow | null) =>
  Boolean(
    row?.isPodDelivery &&
    `${row.podDeliveryStatus ?? ""}`.toLowerCase() === "delivered",
  );

const canTreatAsSalesReceipt = (row?: ReceiptRow | null) =>
  Boolean(
    row && (isSalesReceiptSource(row.source) || isPodDeliveredReceipt(row)),
  );

const buildDraftFromDetail = (detail: ReceiptDetailPayload): EditDraft => {
  const receipt = detail.receipt;
  const order = receipt?.order ?? {};
  const dataItems = Array.isArray(receipt?.data?.items)
    ? receipt.data.items
    : [];
  const orderItems = Array.isArray(order?.items) ? order.items : [];
  const sourceItems = dataItems.length ? dataItems : orderItems;
  const supportCostMap = new Map<string, number>();
  (detail.supportItems ?? []).forEach((item) => {
    const key = String(item.productName ?? "")
      .trim()
      .toLowerCase();
    if (key) {
      supportCostMap.set(key, Number(item.buyingPrice ?? 0));
    }
  });
  const items: EditItem[] =
    sourceItems.length > 0
      ? sourceItems.map((it: any) => ({
          id: it.id || randomId(),
          title: it.title || it.productName || it.name || "",
          quantity: Number(it.quantity || 1),
          unitPrice: Number(it.unitPrice ?? it.sellingPrice ?? it.price ?? 0),
          serial: it.serial ?? null,
          warranty: it.warranty ?? null,
          buyingPrice: (() => {
            const explicit = Number(it.buyingPrice ?? 0);
            if (Number.isFinite(explicit) && explicit > 0) return explicit;
            const key = (it.title || it.productName || it.name || "")
              .trim()
              .toLowerCase();
            const support = supportCostMap.get(key) ?? 0;
            if (Number.isFinite(support) && support > 0) return support;
            // orderItems can include persisted OrderCost overrides (admin edits)
            const costs = Array.isArray(it.orderCosts) ? it.orderCosts : [];
            const latest = costs[0];
            const unit = Number(latest?.unitCost ?? 0);
            return Number.isFinite(unit) && unit > 0 ? unit : 0;
          })(),
        }))
      : [
          {
            id: randomId(),
            title: "",
            quantity: 1,
            unitPrice: 0,
            serial: null,
            warranty: null,
            buyingPrice: 0,
          },
        ];

  return {
    docType: String(receipt?.docType || "RECEIPT").toUpperCase(),
    attendantId: order?.attendant?.id ?? order?.attendantId ?? null,
    customerName: order?.customerName || receipt?.data?.customerName || "",
    customerPhone: order?.customerPhone || receipt?.data?.customerPhone || "",
    taxRate: Number(receipt?.taxRate ?? 0),
    showTax: Boolean(receipt?.showTax),
    discount: Number(receipt?.discount ?? 0),
    showDiscount: Boolean(receipt?.showDiscount),
    paymentDetailsShown: Boolean(receipt?.paymentDetailsShown),
    notes: receipt?.notes ?? null,
    warrantyText: receipt?.warrantyText ?? null,
    items,
  };
};
export default function ReceiptsAdminClient({
  initial = [],
  allowEdit = false,
  onSummaryChange,
  refreshSignal = 0,
  scope,
  onlyPos = false,
  includeLedger = true,
  initialShopId,
}: Props) {
  const ledgerEnabled = onlyPos ? false : includeLedger;
  const [rows, setRows] = useState<ReceiptRow[]>(initial);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [summaryTotals, setSummaryTotals] = useState<AdminReceiptSummaryTotals | null>(null);
  const [previousPeriodTotals, setPreviousPeriodTotals] = useState<AdminReceiptSummaryTotals | null>(null);
  const [previousPeriodRange, setPreviousPeriodRange] = useState<{ start: string; end: string } | null>(null);
  const [summaryLoading, setSummaryLoading] = useState(false);
  const [summaryView, setSummaryView] = useState<SummaryViewMode>("all");
  const [profitReceipts, setProfitReceipts] = useState<ReceiptRow[]>([]);
  const filtersBeforeProfitRef = useRef<FilterState | null>(null);
  const [quickRange, setQuickRange] = useState<AdminQuickRangeKey>("today");
  const [filters, setFilters] = useState<FilterState>(() =>
    makeDefaultFilters(initialShopId),
  );
  const [appliedFilters, setAppliedFilters] = useState<FilterState>(() =>
    makeDefaultFilters(initialShopId),
  );
  const [staffList, setStaffList] = useState<StaffOption[]>([]);
  const [branchList, setBranchList] = useState<BranchOption[]>([]);
  const [ownerEditReceiptId, setOwnerEditReceiptId] = useState<string | null>(null);
  const [ownerSavingReceiptId, setOwnerSavingReceiptId] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const [selected, setSelected] = useState<ReceiptRow | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [inlineDetailHost, setInlineDetailHost] =
    useState<HTMLDivElement | null>(null);
  const detailCacheRef = useRef(new Map<string, ReceiptDetailPayload>());
  const detailRequestIdRef = useRef<string | null>(null);
  const [triggerSummaryLoading, setTriggerSummaryLoading] = useState(false);
  const [triggerSummaryResult, setTriggerSummaryResult] = useState<
    string | null
  >(null);
  const [detail, setDetail] = useState<ReceiptDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [recalculatingReceiptId, setRecalculatingReceiptId] = useState<
    string | null
  >(null);
  const [buyingPriceEditorOpen, setBuyingPriceEditorOpen] = useState(false);
  const [buyingPriceDraft, setBuyingPriceDraft] = useState<
    Record<string, string>
  >({});
  const [buyingPriceMode, setBuyingPriceMode] = useState<"ITEMS" | "TOTAL">(
    "ITEMS",
  );
  const [buyingTotalDraft, setBuyingTotalDraft] = useState("");
  const [buyingPriceSaving, setBuyingPriceSaving] = useState(false);
  const [commissionEditorOpen, setCommissionEditorOpen] = useState(false);
  const [commissionInput, setCommissionInput] = useState("");
  const [commissionSaving, setCommissionSaving] = useState(false);
  const [sendingChannel, setSendingChannel] = useState<
    "email" | "whatsapp" | null
  >(null);
  const [editState, setEditState] = useState<{
    open: boolean;
    draft: EditDraft | null;
    saving: boolean;
  }>({
    open: false,
    draft: null,
    saving: false,
  });
  const [deleting, setDeleting] = useState(false);
  const [cancellation, setCancellation] = useState<CancellationDraft | null>(null);
  const [exporting, setExporting] = useState(false);
  const [podActionId, setPodActionId] = useState<string | null>(null);
  const [podOutcome, setPodOutcome] = useState<PodOutcomeDraft | null>(null);
  const [podDispatch, setPodDispatch] = useState<PodDispatchDraft | null>(null);
  const [mpesaReconciliation, setMpesaReconciliation] = useState<MpesaReconciliationState | null>(null);
  const [adminPaymentVerification, setAdminPaymentVerification] = useState<ReceiptRow | null>(null);
  const [adminPaymentVerificationSaving, setAdminPaymentVerificationSaving] = useState(false);
  const [projectActionId, setProjectActionId] = useState<string | null>(null);
  const [projectEditor, setProjectEditor] = useState<{
    stage: ReceiptProjectStage;
    paymentTerm: ReceiptProjectPaymentTerm;
    depositType: ReceiptProjectDepositType;
    depositValue: string;
    depositPaidAmount: string;
    depositPaymentMethod: "MPESA" | "CASH" | "BANK" | "MIXED" | "UNSPECIFIED";
    depositReference: string;
    balancePaidAmount: string;
    balancePaymentMethod: "MPESA" | "CASH" | "BANK" | "MIXED" | "UNSPECIFIED";
    balanceReference: string;
    scheduledDate: string;
    internalNotes: string;
    paymentNotes: string;
  } | null>(null);
  const [podPanelStatus, setPodPanelStatus] =
    useState<PodPanelStatus>("delivered");
  const firstLoadRef = useRef(true);
  const STORAGE_KEYS = {
    attendantId: "receipts.attendantId.v1",
    quickRange: "receipts.quickRange.v1",
    rangeStart: "receipts.rangeStart.v1",
    rangeEnd: "receipts.rangeEnd.v1",
    paymentMethod: "receipts.paymentMethod.v1",
  } as const;
  const scopeMode = scope ?? "mine";

  // load persisted filters (attendant + quick range) on mount
  useEffect(() => {
    try {
      const savedAttendant = window.localStorage.getItem(
        STORAGE_KEYS.attendantId,
      );
      const savedQuick = window.localStorage.getItem(
        STORAGE_KEYS.quickRange,
      ) as AdminQuickRangeKey | null;
      const savedStart = window.localStorage.getItem(STORAGE_KEYS.rangeStart);
      const savedEnd = window.localStorage.getItem(STORAGE_KEYS.rangeEnd);
      const savedPaymentMethod = window.localStorage.getItem(
        STORAGE_KEYS.paymentMethod,
      ) as "MPESA" | "CASH" | "" | null;
      setFilters((prev) => {
        let next = { ...prev };
        if (savedAttendant) next.attendantId = savedAttendant;
        if (savedStart) next.start = savedStart;
        if (savedEnd) next.end = savedEnd;
        if (savedPaymentMethod) next.paymentMethod = savedPaymentMethod;
        return next;
      });
      setAppliedFilters((prev) => {
        let next = { ...prev };
        if (savedAttendant) next.attendantId = savedAttendant;
        if (savedStart) next.start = savedStart;
        if (savedEnd) next.end = savedEnd;
        if (savedPaymentMethod) next.paymentMethod = savedPaymentMethod;
        return next;
      });
      if (
        savedQuick === "today" ||
        savedQuick === "yesterday" ||
        savedQuick === "this-week" ||
        savedQuick === "custom" ||
        savedQuick === "trading-period"
      ) {
        setQuickRange(savedQuick);
      }
    } catch (err) {
      // ignore storage errors
    }
  }, []);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/shops", { cache: "no-store" });
        const shops = await res.json().catch(() => []);
        if (!res.ok || cancelled) return;
        setBranchList((Array.isArray(shops) ? shops : [])
          .filter((shop: any) => shop?.id && shop?.platform === "POS" && shop?.isActive !== false)
          .map((shop: any) => ({ id: shop.id, name: shop.name, location: shop.location ?? null })));
      } catch {
        // The desk remains usable if the branch directory is temporarily unavailable.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    setRows(initial);
    setHasMore(initial.length === PAGE_SIZE);
    setPage(1);
  }, [initial]);

  useEffect(() => {
    onSummaryChange?.(computeSummary(rows));
  }, [rows, onSummaryChange]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/receipts/staff", { cache: "no-store" });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || "Failed to load staff");
        if (cancelled) return;
        const options: StaffOption[] = (
          Array.isArray(data?.users)
            ? data.users
            : Array.isArray(data)
              ? data
              : []
        )
          .filter((u: any) => u?.id)
          .map((u: any) => ({ id: u.id, name: u.name || u.email || u.id }));
        setStaffList(options);
      } catch (err) {
        console.warn("[receipts] failed to load staff", err);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);
  const loadRows = useCallback(
    async (
      targetPage: number,
      opts?: {
        silent?: boolean;
        summaryViewOverride?: SummaryViewMode;
        filtersOverride?: FilterState;
        forceOnlyPos?: boolean;
        includeLedgerOverride?: boolean;
        captureProfitReceipts?: boolean;
      },
    ) => {
      setError(null);
      if (!opts?.silent) setLoading(true);
      try {
        const activeFilters = opts?.filtersOverride ?? appliedFilters;
        const activeSummaryView = opts?.summaryViewOverride ?? summaryView;
        const activeOnlyPos = opts?.forceOnlyPos ?? onlyPos;
        const activeLedgerEnabled =
          opts?.includeLedgerOverride ?? ledgerEnabled;
        const params = new URLSearchParams();
        params.set("page", String(targetPage));
        params.set("size", String(PAGE_SIZE));
        params.set("includeItems", "false");
        if (activeFilters.q.trim()) params.set("q", activeFilters.q.trim());
        if (activeFilters.docType) params.set("docType", activeFilters.docType);
        if (activeFilters.orderStatus) params.set("orderStatus", activeFilters.orderStatus);
        if (activeFilters.attendantId)
          params.set("attendantId", activeFilters.attendantId);
        if (activeFilters.paymentMethod)
          params.set("paymentMethod", activeFilters.paymentMethod);
        if (activeFilters.customerType)
          params.set("customerType", activeFilters.customerType);
        if (activeFilters.podStatus)
          params.set("status", activeFilters.podStatus);
        if (activeFilters.shopId) params.set("shopId", activeFilters.shopId);
        const isAllPeriodPodQueue = activeFilters.customerType === "pod";
        const startParam = buildDateParam(activeFilters.start, false);
        const endParam = buildDateParam(activeFilters.end, true);
        if (startParam && !isAllPeriodPodQueue) params.set("start", startParam);
        if (endParam && !isAllPeriodPodQueue) params.set("end", endParam);
        if (isAllPeriodPodQueue) params.set("carryForwardPending", "1");
        const isProfitDrilldown = activeSummaryView === "profit";
        params.set("scope", scopeMode);
        if (activeOnlyPos) params.set("onlyPos", "1");
        if (isProfitDrilldown) {
          params.set("summaryView", "profit");
        }
        if (!activeLedgerEnabled) params.set("includeLedger", "false");

        const res = await fetch(`/api/receipts?${params.toString()}`, {
          cache: "no-store",
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || "Failed to load receipts");
        const nextRows = Array.isArray(data?.receipts) ? data.receipts : [];
        setRows(nextRows);
        if (activeSummaryView === "profit" || opts?.captureProfitReceipts) {
          setProfitReceipts(nextRows);
        }
        setHasMore(nextRows.length === PAGE_SIZE);
        setPage(targetPage);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to load receipts";
        setError(message);
        showToast(message, "error");
      } finally {
        if (!opts?.silent) setLoading(false);
      }
    },
    [appliedFilters, scopeMode, onlyPos, ledgerEnabled, summaryView],
  );

  useEffect(() => {
    const silent = firstLoadRef.current;
    firstLoadRef.current = false;
    void loadRows(1, { silent });
  }, [appliedFilters, loadRows]);

  useEffect(() => {
    if (!firstLoadRef.current) {
      void loadRows(1);
    }
  }, [refreshSignal, loadRows]);

  // Fetch summary (extracted so it can be polled)
  const fetchSummary = useCallback(
    async (opts?: { signal?: AbortSignal }) => {
      setSummaryLoading(true);
      try {
        const params = new URLSearchParams();
        const isAllPeriodPodQueue = appliedFilters.customerType === "pod";
        const startParam = buildDateParam(appliedFilters.start, false);
        const endParam = buildDateParam(appliedFilters.end, true);
        if (startParam && !isAllPeriodPodQueue) params.set("start", startParam);
        if (endParam && !isAllPeriodPodQueue) params.set("end", endParam);
        if (appliedFilters.paymentMethod)
          params.set("paymentMethod", appliedFilters.paymentMethod);
        if (appliedFilters.attendantId) {
          params.set("attendantId", appliedFilters.attendantId);
        }
        if (appliedFilters.docType) {
          params.set("docType", appliedFilters.docType);
        }
        if (appliedFilters.q.trim()) {
          params.set("q", appliedFilters.q.trim());
        }
        if (appliedFilters.customerType) {
          params.set("customerType", appliedFilters.customerType);
        }
        if (appliedFilters.podStatus) {
          params.set("status", appliedFilters.podStatus);
        }
        if (appliedFilters.customerType === "pod") {
          // The POD desk is an operational delivery queue. Include unpaid and
          // pending entries instead of applying the sales-only calculation.
          params.set("salesOnly", "false");
        }
        if (isAllPeriodPodQueue) params.set("carryForwardPending", "1");
        params.set("scope", scopeMode);
        if (onlyPos) params.set("onlyPos", "1");
        if (!ledgerEnabled) params.set("includeLedger", "false");
        const res = await fetch(
          `/api/admin/receipts/summary?${params.toString()}`,
          {
            cache: "no-store",
            signal: opts?.signal,
          },
        );
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data?.error || "Failed to load summary");
        setSummaryTotals({
          totalSales: Number(data.totalSales ?? 0),
          // Prefer the inclusive per-receipt sum if provided, fall back to legacy
          totalProfit: Number(
            data.totalProfitInclusive ?? data.totalProfit ?? 0,
          ),
          totalCost: Number(data.totalCost ?? 0),
          // expose both variants on data for potential UI use
          totalProfitPriced: Number(data.totalProfitPriced ?? 0),
          totalProfitInclusive: Number(
            data.totalProfitInclusive ?? data.totalProfit ?? 0,
          ),
          receiptsCount: Number(data.receiptsCount ?? 0),
          itemsCount: Number(data.itemsCount ?? 0),
          hasCompleteCosts: Boolean(data.hasCompleteCosts ?? false),
          awaitingPricingCount: Number(data.awaitingPricingCount ?? 0),
          deliveredUnpaidPodProfit: Number(data.deliveredUnpaidPodProfit ?? 0),
          deliveredUnpaidPodCount: Number(data.deliveredUnpaidPodCount ?? 0),
          paymentTotals: data?.paymentTotals ?? {
            mpesa: { totalSales: 0, count: 0 },
            cash: { totalSales: 0, count: 0 },
          },
        });
      } catch (err) {
        console.warn("[receipts] summary error", err);
        setSummaryTotals(null);
      } finally {
        setSummaryLoading(false);
      }
    },
    [appliedFilters, scopeMode, onlyPos, ledgerEnabled],
  );

  useEffect(() => {
    const previousRange = getPreviousEqualLengthRange(appliedFilters.start, appliedFilters.end);
    const isAllPeriodPodQueue = appliedFilters.customerType === "pod";
    if (!previousRange || isAllPeriodPodQueue) {
      setPreviousPeriodTotals(null);
      setPreviousPeriodRange(null);
      return;
    }

    const controller = new AbortController();
    const loadPreviousPeriod = async () => {
      try {
        const params = new URLSearchParams();
        params.set("start", buildDateParam(previousRange.start, false)!);
        params.set("end", buildDateParam(previousRange.end, true)!);
        if (appliedFilters.paymentMethod) params.set("paymentMethod", appliedFilters.paymentMethod);
        if (appliedFilters.attendantId) params.set("attendantId", appliedFilters.attendantId);
        if (appliedFilters.docType) params.set("docType", appliedFilters.docType);
        if (appliedFilters.q.trim()) params.set("q", appliedFilters.q.trim());
        if (appliedFilters.customerType) params.set("customerType", appliedFilters.customerType);
        if (appliedFilters.podStatus) params.set("status", appliedFilters.podStatus);
        params.set("scope", scopeMode);
        if (onlyPos) params.set("onlyPos", "1");
        if (!ledgerEnabled) params.set("includeLedger", "false");

        const response = await fetch(`/api/admin/receipts/summary?${params.toString()}`, {
          cache: "no-store",
          signal: controller.signal,
        });
        const data = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(data?.error || "Failed to load prior period summary");
        setPreviousPeriodTotals({
          totalSales: Number(data.totalSales ?? 0),
          totalProfit: Number(data.totalProfitInclusive ?? data.totalProfit ?? 0),
          totalCost: Number(data.totalCost ?? 0),
          totalProfitPriced: Number(data.totalProfitPriced ?? 0),
          totalProfitInclusive: Number(data.totalProfitInclusive ?? data.totalProfit ?? 0),
          receiptsCount: Number(data.receiptsCount ?? 0),
          itemsCount: Number(data.itemsCount ?? 0),
          hasCompleteCosts: Boolean(data.hasCompleteCosts ?? false),
          awaitingPricingCount: Number(data.awaitingPricingCount ?? 0),
          deliveredUnpaidPodProfit: Number(data.deliveredUnpaidPodProfit ?? 0),
          deliveredUnpaidPodCount: Number(data.deliveredUnpaidPodCount ?? 0),
          paymentTotals: data?.paymentTotals ?? { mpesa: { totalSales: 0, count: 0 }, cash: { totalSales: 0, count: 0 } },
        });
        setPreviousPeriodRange(previousRange);
      } catch (error) {
        if ((error as Error)?.name !== "AbortError") {
          console.warn("[receipts] prior period summary error", error);
          setPreviousPeriodTotals(null);
          setPreviousPeriodRange(null);
        }
      }
    };
    void loadPreviousPeriod();
    return () => controller.abort();
  }, [appliedFilters, scopeMode, onlyPos, ledgerEnabled]);

  const handleTriggerSummary = useCallback(async () => {
    if (triggerSummaryLoading) return;
    setTriggerSummaryLoading(true);
    setTriggerSummaryResult(null);
    try {
      const res = await fetch("/api/admin/daily-summary/trigger", {
        cache: "no-store",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Failed to trigger summary");
      const previewParts = [
        data?.payload?.slot2 ?? data?.slot2,
        data?.payload?.slot3 ?? data?.slot3,
        data?.payload?.slot4 ?? data?.slot4,
      ].filter((value): value is string => Boolean(value));
      setTriggerSummaryResult(
        previewParts.length > 0
          ? previewParts.join(" · ")
          : data?.chatrace?.ok
            ? "Summary triggered"
            : "Trigger sent",
      );
      showToast("Admin summary triggered", "success");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to trigger summary";
      setTriggerSummaryResult(message);
      showToast(message, "error");
    } finally {
      setTriggerSummaryLoading(false);
    }
  }, [triggerSummaryLoading]);

  // initial fetch and when filters change
  useEffect(() => {
    const controller = new AbortController();
    void fetchSummary({ signal: controller.signal });
    return () => controller.abort();
  }, [fetchSummary]);

  useEffect(() => {
    const interval = setInterval(() => void fetchSummary(), 30_000);
    return () => clearInterval(interval);
  }, [fetchSummary]);

  const persistFilterValues = (nextFilters: FilterState) => {
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.attendantId,
        nextFilters.attendantId || "",
      );
      window.localStorage.setItem(
        STORAGE_KEYS.rangeStart,
        nextFilters.start || "",
      );
      window.localStorage.setItem(STORAGE_KEYS.rangeEnd, nextFilters.end || "");
      window.localStorage.setItem(
        STORAGE_KEYS.paymentMethod,
        nextFilters.paymentMethod || "",
      );
      window.localStorage.setItem(STORAGE_KEYS.quickRange, quickRange);
    } catch (err) {
      // ignore storage errors
    }
  };

  const applyFilters = (patch?: Partial<FilterState>) => {
    setFilters((prev) => {
      const next = { ...prev, ...patch };
      setAppliedFilters(next);
      persistFilterValues(next);
      return next;
    });
  };

  const resetFilters = () => {
    const defaults = makeDefaultFilters(initialShopId);
    setFilters(defaults);
    setAppliedFilters(defaults);
    setQuickRange("today");
    try {
      window.localStorage.removeItem(STORAGE_KEYS.attendantId);
      window.localStorage.removeItem(STORAGE_KEYS.rangeStart);
      window.localStorage.removeItem(STORAGE_KEYS.rangeEnd);
      window.localStorage.removeItem(STORAGE_KEYS.paymentMethod);
      window.localStorage.setItem(STORAGE_KEYS.quickRange, "today");
    } catch (err) {
      // ignore
    }
  };

  const applyQuickRange = (key: AdminQuickRangeKey) => {
    const now = new Date();
    let bounds: { start: string; end: string } | null = null;
    if (key === "today") {
      const dayStart = startOfDayForRange(now);
      bounds = {
        start: formatDateInput(dayStart),
        end: formatDateInput(dayStart),
      };
    } else if (key === "yesterday") {
      const yesterday = new Date(now);
      yesterday.setDate(now.getDate() - 1);
      const dayStart = startOfDayForRange(yesterday);
      bounds = {
        start: formatDateInput(dayStart),
        end: formatDateInput(dayStart),
      };
    } else if (key === "this-week") {
      const { start, end } = getWeekBounds(now);
      bounds = { start: formatDateInput(start), end: formatDateInput(end) };
    } else if (key === "trading-period") {
      const period = getTradingPeriodFor(now);
      bounds = {
        start: formatDateInput(period.start),
        end: formatDateInput(period.end),
      };
    } else {
      setQuickRange("custom");
      return;
    }
    const nextFilters = { ...filters, ...bounds };
    setFilters(nextFilters);
    setAppliedFilters(nextFilters);
    setQuickRange(key);
    try {
      window.localStorage.setItem(
        STORAGE_KEYS.attendantId,
        nextFilters.attendantId || "",
      );
      window.localStorage.setItem(
        STORAGE_KEYS.rangeStart,
        nextFilters.start || "",
      );
      window.localStorage.setItem(STORAGE_KEYS.rangeEnd, nextFilters.end || "");
      window.localStorage.setItem(STORAGE_KEYS.quickRange, key);
    } catch (err) {
      // ignore
    }
  };

  const gotoPage = (next: number) => {
    if (next < 1) return;
    void loadRows(next);
  };

  const handleManualRefresh = () => {
    void loadRows(page);
  };
  const handleProfitSummaryClick = () => {
    if (summaryView === "profit") {
      const restoredFilters = filtersBeforeProfitRef.current ?? appliedFilters;
      filtersBeforeProfitRef.current = null;
      setSummaryView("all");
      setProfitReceipts([]);
      setFilters(restoredFilters);
      setAppliedFilters(restoredFilters);
      void loadRows(1, {
        summaryViewOverride: "all",
        filtersOverride: restoredFilters,
      });
      return;
    }

    filtersBeforeProfitRef.current = appliedFilters;
    const profitFilters = {
      ...appliedFilters,
      q: "",
      docType: "",
      customerType: undefined,
      podStatus: undefined,
    };
    setSummaryView("profit");
    setFilters(profitFilters);
    setAppliedFilters(profitFilters);
    setProfitReceipts([]);
    void loadRows(1, {
      summaryViewOverride: "profit",
      filtersOverride: profitFilters,
      includeLedgerOverride: true,
      captureProfitReceipts: true,
    });
  };
  const applyReceiptDetailPayload = useCallback(
    (payload: ReceiptDetailPayload) => {
      setDetail(payload);
      const nextProjectFlow = readReceiptProjectFlow(
        payload?.receipt?.data?.projectFlow,
      );
      setProjectEditor(
        nextProjectFlow
          ? {
              stage: nextProjectFlow.stage,
              paymentTerm: nextProjectFlow.paymentTerm,
              depositType: nextProjectFlow.depositType || "PERCENT",
              depositValue: String(
                nextProjectFlow.depositType === "AMOUNT"
                  ? nextProjectFlow.depositRequiredAmount || 0
                  : nextProjectFlow.depositValue ||
                      nextProjectFlow.depositPercent ||
                      30,
              ),
              depositPaidAmount: String(nextProjectFlow.depositPaidAmount || 0),
              depositPaymentMethod:
                nextProjectFlow.depositPaymentMethod || "UNSPECIFIED",
              depositReference: nextProjectFlow.depositReference || "",
              balancePaidAmount: String(nextProjectFlow.balancePaidAmount || 0),
              balancePaymentMethod:
                nextProjectFlow.balancePaymentMethod || "UNSPECIFIED",
              balanceReference: nextProjectFlow.balanceReference || "",
              scheduledDate: nextProjectFlow.scheduledDate
                ? nextProjectFlow.scheduledDate.slice(0, 10)
                : "",
              internalNotes: nextProjectFlow.internalNotes || "",
              paymentNotes: nextProjectFlow.paymentNotes || "",
            }
          : null,
      );
    },
    [],
  );

  const fetchReceiptDetail = useCallback(
    async (id: string) => {
      detailRequestIdRef.current = id;
      setDetailLoading(true);
      try {
        const res = await fetch(`/api/receipts/${id}`, { cache: "no-store" });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok)
          throw new Error(payload?.error || "Failed to load receipt");
        detailCacheRef.current.set(id, payload as ReceiptDetailPayload);
        if (detailRequestIdRef.current !== id) return;
        applyReceiptDetailPayload(payload as ReceiptDetailPayload);
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to load receipt";
        showToast(message, "error");
      } finally {
        if (detailRequestIdRef.current === id) setDetailLoading(false);
      }
    },
    [applyReceiptDetailPayload, showToast],
  );
  const finalizePodOutcome = useCallback(
    async (outcome: PodOutcomeDraft) => {
      const { receiptId } = outcome;
      setPodActionId(receiptId);
      try {
        let evidenceUrl: string | undefined;
        let evidenceFileName: string | undefined;
        if (!outcome.evidenceFile) {
          throw new Error("Attach evidence before recording a POD outcome.");
        }
        if (outcome.status === "delivery_failed" && !outcome.directDelivery && !outcome.returnTrackingNumber.trim()) {
          throw new Error("Enter the return tracking or ticket number before marking delivery failed.");
        }
        if (outcome.evidenceFile) {
          const form = new FormData();
          form.set("file", outcome.evidenceFile);
          const upload = await fetch("/api/receipts/pod-evidence-upload", {
            method: "POST",
            credentials: "same-origin",
            body: form,
          });
          const uploaded = await upload.json().catch(() => ({}));
          if (!upload.ok)
            throw new Error(
              uploaded.error || "Failed to upload delivery evidence",
            );
          evidenceUrl = uploaded.url;
          evidenceFileName = uploaded.fileName;
        }
        const res = await fetch(`/api/receipts/${receiptId}/pod-delivered`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({
            status: outcome.status,
            reason: outcome.reason.trim() || undefined,
            evidenceUrl,
            evidenceFileName,
            returnTrackingNumber: outcome.returnTrackingNumber.trim() || undefined,
          }),
        });
        let payload: any = {};
        try {
          payload = await res.json();
        } catch (e) {
          console.warn(
            "[receipts][client] pod-delivered: failed to parse JSON",
            e,
          );
        }
        console.info("[receipts][client] pod-delivered response", {
          status: res.status,
          body: payload,
        });
        if (!res.ok) {
          const errMsg =
            payload?.error ||
            payload?.message ||
            `Failed to mark POD delivered (status ${res.status})`;
          throw new Error(errMsg);
        }
        showToast(
          outcome.status === "delivered"
            ? "POD delivery recorded"
            : "Delivery failure recorded and customer SMS sent",
          "success",
        );
        setPodOutcome(null);
        await loadRows(page, { silent: true });
        await fetchSummary();
        if (selected?.id === receiptId) {
          await fetchReceiptDetail(receiptId);
        }
      } catch (err) {
        const message =
          err instanceof Error ? err.message : "Failed to record POD outcome";
        console.error("[receipts][client] pod-delivered error", message);
        showToast(message, "error");
      } finally {
        setPodActionId(null);
      }
    },
    [fetchReceiptDetail, fetchSummary, loadRows, page, selected, showToast],
  );
  const openPodOutcome = (receiptId: string, directDelivery = false) =>
    setPodOutcome({
      receiptId,
      status: "delivered",
      reason: "",
      evidenceFile: null,
      returnTrackingNumber: "",
      directDelivery,
    });

  const addPodDeliveryFeeAndDispatch = (receiptId: string, currentFee?: unknown) => {
    setPodDispatch({ receiptId, amount: currentFee == null ? "" : String(currentFee), trackingNumbers: "", evidenceFiles: [], error: null });
  };

  const submitPodDeliveryFee = async () => {
    if (!podDispatch) return;
    const amount = Number(podDispatch.amount);
    const trackingNumbers = podDispatch.trackingNumbers.split(/[\s,]+/).map((value) => value.trim()).filter(Boolean);
    if (!Number.isFinite(amount) || amount < 0) return setPodDispatch((current) => current ? { ...current, error: "Enter a valid delivery fee." } : current);
    if (!trackingNumbers.length) return setPodDispatch((current) => current ? { ...current, error: "Enter at least one Speedaf tracking number." } : current);
    setPodActionId(podDispatch.receiptId);
    setPodDispatch((current) => current ? { ...current, error: null } : current);
    try {
      const speedafReceipts: Array<{ url: string; fileName: string }> = [];
      for (const file of podDispatch.evidenceFiles) {
        const form = new FormData(); form.append("file", file);
        const uploadResponse = await fetch("/api/receipts/pod-evidence-upload", { method: "POST", body: form, credentials: "same-origin" });
        const upload = await uploadResponse.json().catch(() => ({}));
        if (!uploadResponse.ok || !upload?.url) throw new Error(upload?.error || `Could not upload ${file.name}`);
        speedafReceipts.push({ url: String(upload.url), fileName: file.name });
      }
      const response = await fetch(`/api/receipts/${podDispatch.receiptId}/pod-delivery-fee`, {
        method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ amount, trackingNumbers, speedafReceipts }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Failed to save delivery fee");
      if (payload?.notification?.sms === "SENT") {
        showToast("POD dispatched and dispatch SMS sent to the customer", "success");
      } else if (payload?.dispatched && payload?.notification) {
        showToast(`POD dispatched, but SMS was not sent: ${payload.notification.detail || payload.notification.sms}. Check the notification history and resend after correcting the issue.`, "error");
      } else {
        showToast("Delivery fee saved", "success");
      }
      setPodDispatch(null);
      await loadRows(page, { silent: true });
      await fetchSummary();
      if (selected?.id === podDispatch.receiptId) await fetchReceiptDetail(podDispatch.receiptId);
    } catch (error) {
      setPodDispatch((current) => current ? { ...current, error: error instanceof Error ? error.message : "Failed to save delivery fee" } : current);
    } finally {
      setPodActionId(null);
    }
  };

  const correctPodPickupStation = async (receiptId: string) => {
    const stationList = speedafPickupStations.map((station) => station.name).join(", ");
    const stationName = window.prompt(`Enter the Speedaf station name exactly as shown below.\n\n${stationList}`, "");
    if (!stationName?.trim()) return;
    setPodActionId(receiptId);
    try {
      const response = await fetch(`/api/receipts/${receiptId}/pod-pickup-station`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ stationName: stationName.trim() }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload?.error || "Unable to update pickup station");
      showToast("Speedaf pickup station saved. The customer receipt now shows its address and contact.", "success");
      await loadRows(page, { silent: true });
      if (selected?.id === receiptId) await fetchReceiptDetail(receiptId);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to update pickup station", "error");
    } finally {
      setPodActionId(null);
    }
  };

  const handleAdminMarkPaid = useCallback(
    async (row: ReceiptRow) => {
      const reference = row.orderRef || row.id;
      if (!window.confirm(`Mark ${reference} as paid in full? This records an admin payment confirmation and recalculates its financial totals.`)) return;
      setPodActionId(row.id);
      try {
        const response = await fetch(`/api/receipts/${row.id}/manual-paid`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: "{}",
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.error || "Unable to mark receipt paid.");
        showToast("Receipt marked paid and financial totals recalculated.", "success");
        await loadRows(page, { silent: true });
        await fetchSummary();
        if (selected?.id === row.id) await fetchReceiptDetail(row.id);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Unable to mark receipt paid.", "error");
      } finally {
        setPodActionId(null);
      }
    },
    [fetchReceiptDetail, fetchSummary, loadRows, page, selected, showToast],
  );

  const reassignReceiptOwner = useCallback(
    async (row: ReceiptRow, attendantId: string) => {
      if (!attendantId || attendantId === row.attendantId) {
        setOwnerEditReceiptId(null);
        return;
      }
      const owner = staffList.find((staff) => staff.id === attendantId);
      if (!window.confirm(`Reassign ${row.orderRef || "this receipt"} to ${owner?.name || "this staff member"}? Existing sales and commission credit will move away from the current owner.`)) return;
      setOwnerSavingReceiptId(row.id);
      try {
        const response = await fetch(`/api/receipts/${row.id}/owner`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ attendantId }),
        });
        const payload = await response.json().catch(() => ({}));
        if (!response.ok) throw new Error(payload?.error || "Unable to reassign receipt owner.");
        showToast("Receipt owner and commission credit reassigned.", "success");
        setOwnerEditReceiptId(null);
        await loadRows(page, { silent: true });
        await fetchSummary();
        if (selected?.id === row.id) await fetchReceiptDetail(row.id);
      } catch (error) {
        showToast(error instanceof Error ? error.message : "Unable to reassign receipt owner.", "error");
      } finally {
        setOwnerSavingReceiptId(null);
      }
    },
    [fetchReceiptDetail, fetchSummary, loadRows, page, selected, showToast, staffList],
  );

  const handleRowClick = (row: ReceiptRow, forceOpen = false) => {
    if (!canTreatAsSalesReceipt(row)) {
      showToast(
        "Receipt detail view is only available for sales or delivered POD receipts",
        "info",
      );
      return;
    }
    if (!forceOpen && drawerOpen && selected?.id === row.id) {
      closeDrawer();
      return;
    }
    setSelected(row);
    setDrawerOpen(true);
    const cached = detailCacheRef.current.get(row.id);
    if (cached) {
      detailRequestIdRef.current = row.id;
      applyReceiptDetailPayload(cached);
      setDetailLoading(false);
    } else {
      setDetail(null);
      void fetchReceiptDetail(row.id);
    }
  };

  const closeDrawer = () => {
    detailRequestIdRef.current = null;
    setDrawerOpen(false);
    setInlineDetailHost(null);
    setSelected(null);
    setDetail(null);
    setProjectEditor(null);
    setBuyingPriceEditorOpen(false);
    setBuyingPriceDraft({});
    setBuyingPriceSaving(false);
    setDetailLoading(false);
  };

  const saveProjectFlow = useCallback(
    async (
      receiptId: string,
      body: {
        stage?: ReceiptProjectStage;
        paymentTerm?: ReceiptProjectPaymentTerm;
        depositType?: ReceiptProjectDepositType;
        depositValue?: number;
        depositPercent?: number;
        depositPaidAmount?: number;
        depositPaymentMethod?:
          "MPESA" | "CASH" | "BANK" | "MIXED" | "UNSPECIFIED";
        depositReference?: string | null;
        balancePaidAmount?: number;
        balancePaymentMethod?:
          "MPESA" | "CASH" | "BANK" | "MIXED" | "UNSPECIFIED";
        balanceReference?: string | null;
        scheduledDate?: string | null;
        internalNotes?: string | null;
        paymentNotes?: string | null;
      },
    ) => {
      const confirmBalanceCleared = body.stage === "COMPLETED_POSTED";
      if (confirmBalanceCleared && !window.confirm("Confirm the customer has paid the full receipt amount. This will record any outstanding balance as received and mark the project completed.")) return;
      setProjectActionId(receiptId);
      try {
        const res = await fetch(`/api/receipts/${receiptId}/project`, {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify({ ...body, confirmBalanceCleared }),
        });
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(payload?.error || "Failed to update project receipt");
        }
        showToast("Project receipt updated", "success");
        await loadRows(page, { silent: true });
        await fetchSummary();
        if (selected?.id === receiptId) {
          await fetchReceiptDetail(receiptId);
        }
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Failed to update project receipt";
        showToast(message, "error");
      } finally {
        setProjectActionId(null);
      }
    },
    [fetchReceiptDetail, fetchSummary, loadRows, page, selected],
  );

  const advanceProjectStage = useCallback(
    async (row: ReceiptRow) => {
      const currentStage = row.projectStage;
      const nextStage: ReceiptProjectStage | null =
        currentStage === "RECEIPT_CREATED"
          ? "PROJECT_SCHEDULED"
          : currentStage === "PROJECT_SCHEDULED"
            ? "PROJECT_IN_PROGRESS"
            : currentStage === "PROJECT_IN_PROGRESS"
              ? "PROJECT_INSTALLED"
              : currentStage === "PROJECT_INSTALLED"
                ? "COMPLETED_POSTED"
                : null;
      if (!nextStage) return;
      await saveProjectFlow(row.id, { stage: nextStage });
    },
    [saveProjectFlow],
  );

  const handleRecalculateReceiptCosts = useCallback(
    async (receiptId: string) => {
      setRecalculatingReceiptId(receiptId);
      try {
        const res = await fetch(
          `/api/receipts/${receiptId}/recalculate-costs`,
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            credentials: "same-origin",
          },
        );
        const payload = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(
            payload?.error || "Failed to recalculate receipt costs",
          );
        }
        const updatedItems = Number(payload?.updatedItems ?? 0);
        const buyingTotal = formatCurrency(payload?.buyingTotal ?? 0);
        showToast(
          updatedItems > 0
            ? `Recalculated ${updatedItems} item cost${updatedItems === 1 ? "" : "s"}. Buying total ${buyingTotal}.`
            : `No newer buying prices were found. Current buying total ${buyingTotal}.`,
          "success",
        );
        await loadRows(page, { silent: true });
        await fetchSummary();
        if (selected?.id === receiptId) {
          await fetchReceiptDetail(receiptId);
        }
      } catch (err) {
        const message =
          err instanceof Error
            ? err.message
            : "Failed to recalculate receipt costs";
        showToast(message, "error");
      } finally {
        setRecalculatingReceiptId(null);
      }
    },
    [fetchReceiptDetail, fetchSummary, loadRows, page, selected, showToast],
  );

  const openCommissionEditor = useCallback(() => {
    const current = Number(detail?.manualPosCommissionAmount ?? 0);
    setCommissionInput(current > 0 ? String(current) : "");
    setCommissionEditorOpen(true);
  }, [detail?.manualPosCommissionAmount]);

  const saveManualCommission = useCallback(async () => {
    if (!selected?.id) return;
    const amount = Math.max(0, Number(commissionInput || 0));
    if (!Number.isFinite(amount)) {
      showToast("Invalid commission amount", "warn");
      return;
    }
    setCommissionSaving(true);
    try {
      const res = await fetch(`/api/receipts/${selected.id}/commission`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ amount }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Failed to save commission");
      showToast("POS commission updated", "success");
      setCommissionEditorOpen(false);
      await loadRows(page, { silent: true });
      await fetchSummary();
      await fetchReceiptDetail(selected.id);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to save commission";
      showToast(message, "error");
    } finally {
      setCommissionSaving(false);
    }
  }, [
    commissionInput,
    fetchReceiptDetail,
    fetchSummary,
    loadRows,
    page,
    selected,
    showToast,
  ]);

  const deleteManualCommission = useCallback(async () => {
    if (!selected?.id) return;
    setCommissionSaving(true);
    try {
      const res = await fetch(`/api/receipts/${selected.id}/commission`, {
        method: "DELETE",
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok)
        throw new Error(data?.error || "Failed to delete commission");
      showToast("POS commission removed", "success");
      setCommissionEditorOpen(false);
      await loadRows(page, { silent: true });
      await fetchSummary();
      await fetchReceiptDetail(selected.id);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to delete commission";
      showToast(message, "error");
    } finally {
      setCommissionSaving(false);
    }
  }, [fetchReceiptDetail, fetchSummary, loadRows, page, selected, showToast]);

  const handleSend = async (channel: "email" | "whatsapp") => {
    if (!selected) return;
    if (!canTreatAsSalesReceipt(selected)) {
      showToast(
        "Sending is only supported for sales or delivered POD receipts",
        "info",
      );
      return;
    }
    setSendingChannel(channel);
    try {
      console.log("[receipts][client] sending", { id: selected.id, channel });
      const res = await fetch(`/api/receipts/${selected.id}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channels: [channel] }),
      });
      let data: any = {};
      try {
        data = await res.json();
      } catch (e) {
        console.error("[receipts][client] failed to parse response JSON", e);
      }
      console.log("[receipts][client] send response", {
        status: res.status,
        body: data,
      });
      if (!res.ok) throw new Error(data?.error || "Failed to queue send");
      showToast(
        `Queued ${channel === "email" ? "email" : "WhatsApp"} send`,
        "success",
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to queue send";
      showToast(message, "error");
    } finally {
      setSendingChannel(null);
    }
  };

  const sendReceiptById = async (
    receiptId: string,
    channel: "email" | "whatsapp",
  ) => {
    if (receiptId.startsWith("marketing-")) {
      showToast("Sending is only supported for sales receipts", "info");
      return;
    }
    setSendingChannel(channel);
    try {
      const res = await fetch(`/api/receipts/${receiptId}/send`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ channels: [channel] }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Failed to queue send");
      showToast(
        `Queued ${channel === "email" ? "email" : "WhatsApp"} send`,
        "success",
      );
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to queue send";
      showToast(message, "error");
    } finally {
      setSendingChannel(null);
    }
  };

  const downloadReceiptById = useCallback(async (row: ReceiptRow) => {
    if (!row?.id) return;
    try {
      const res = await fetch(
        `/api/receipts/${encodeURIComponent(row.id)}/pdf?download=1&fresh=1`,
        { cache: "no-store" },
      );
      if (!res.ok) {
        const data = await res.json().catch(() => ({}));
        throw new Error(data?.error || "Failed to download receipt PDF");
      }

      const blob = await res.blob();
      if (!blob || blob.size === 0) {
        throw new Error("Downloaded file is empty");
      }

      const objectUrl = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const safeRef = String(row.orderRef || row.id || "receipt").replace(
        /[^a-zA-Z0-9_-]+/g,
        "-",
      );
      a.href = objectUrl;
      a.download = `${safeRef}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(objectUrl);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to download receipt PDF";
      showToast(message, "error");
    }
  }, []);

  const openCancellation = (row: ReceiptRow) => {
    if (!allowEdit) return;
    if (row.id.startsWith("marketing-")) {
      showToast("Deletion is only supported for sales receipts", "info");
      return;
    }
    const isPaid = String(row.paymentStatus ?? "").toUpperCase() === "PAID";
    setCancellation({
      receiptId: row.id,
      reference: row.orderRef || row.id,
      customerName: row.customerName || "Walk-in customer",
      isPaid,
      reasonCode: "CUSTOMER_CHANGED_MIND",
      customReason: "",
      refundRequired: isPaid,
    });
  };

  const submitCancellation = async () => {
    if (!cancellation || !allowEdit) return;
    const reasonOption = CANCELLATION_REASONS.find((item) => item.code === cancellation.reasonCode);
    const customReason = cancellation.customReason.trim();
    if (cancellation.reasonCode === "OTHER" && !customReason) {
      showToast("Enter the cancellation reason", "error");
      return;
    }
    const reason = cancellation.reasonCode === "OTHER" ? customReason : reasonOption?.label || customReason;
    setDeleting(true);
    try {
      const res = await fetch(`/api/receipts/${cancellation.receiptId}/cancel`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          reasonCode: cancellation.reasonCode,
          reason,
          refundRequired: cancellation.refundRequired,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        const errMsg = data?.error || "Failed to cancel receipt";
        const lower = String(errMsg).toLowerCase();
        if (res.status === 404 || lower.includes("not found")) {
          showToast("Receipt not found; refreshing list", "info");
          if (selected?.id === cancellation.receiptId) closeDrawer();
          setCancellation(null);
          await loadRows(page);
          return;
        }
        throw new Error(errMsg);
      }
      showToast(
        cancellation.refundRequired
          ? "Receipt cancelled. Refund follow-up has been recorded."
          : "Receipt cancelled and calculations reversed",
        "success",
      );
      if (selected?.id === cancellation.receiptId) closeDrawer();
      setCancellation(null);
      await loadRows(page);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to cancel receipt";
      showToast(message, "error");
    } finally {
      setDeleting(false);
    }
  };

  const handleDeleteReceipt = () => {
    if (selected) openCancellation(selected);
  };

  const openEditModal = () => {
    if (!allowEdit) return;
    if (!detail?.receipt) {
      showToast("Load receipt details first", "warn");
      return;
    }
    const draft = buildDraftFromDetail(detail);
    setEditState({ open: true, draft, saving: false });
  };

  const updateDraft = (next: EditDraft) => {
    setEditState((prev) => ({ ...prev, draft: next }));
  };

  const handleSaveEdit = async () => {
    if (!detail?.receipt || !editState.draft) return;
    if (!editState.draft.items.length) {
      showToast("Add at least one item before saving", "warn");
      return;
    }
    setEditState((prev) => ({ ...prev, saving: true }));
    try {
      const payload = {
        ...editState.draft,
        items: editState.draft.items.map((it) => ({
          title: it.title,
          quantity: it.quantity,
          unitPrice: it.unitPrice,
          buyingPrice: Math.max(0, Number(it.buyingPrice)),
          serial: it.serial,
          warranty: it.warranty,
        })),
      };
      const res = await fetch(`/api/receipts/${detail.receipt.id}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data?.error || "Failed to update receipt");
      showToast("Receipt updated", "success");
      setEditState({ open: false, draft: null, saving: false });
      setDetail((prev) =>
        prev ? { ...prev, receipt: data.receipt ?? prev.receipt } : prev,
      );
      setSelected((prev) =>
        prev && prev.id === detail.receipt.id
          ? {
              ...prev,
              total: data?.receipt?.totals?.total ?? prev.total,
              customerName:
                data?.receipt?.order?.customerName ?? prev.customerName,
            }
          : prev,
      );
      await loadRows(page, { silent: true });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to update receipt";
      showToast(message, "error");
      setEditState((prev) => ({ ...prev, saving: false }));
    }
  };

  const costSummary = useMemo<CostSummary>(() => {
    const orderItems = detail?.receipt?.order?.items ?? [];
    if (!orderItems.length) {
      return {
        itemsWithCost: [],
        supportBuyingTotal: 0,
        recognizedSellingTotal: 0,
        recognizedProfit: 0,
        hasCompleteCosts: false,
        hasAuthoritativeBuyingTotal: false,
      };
    }
    // If the server provided a supportReceiptSummary with a stored buyingTotal,
    // prefer that authoritative DB value for the admin UI to match the DB.
    const receiptBuyingTotalRaw = Number(
      (detail?.receipt as any)?.totals?.buyingTotal ??
        (detail?.receipt as any)?.data?.totals?.buyingTotal ??
        0,
    );
    const receiptBuyingTotal =
      Number.isFinite(receiptBuyingTotalRaw) && receiptBuyingTotalRaw > 0
        ? receiptBuyingTotalRaw
        : null;
    const supportReceiptBuyingTotal =
      detail?.supportReceiptSummary &&
      Number(detail.supportReceiptSummary.buyingTotal ?? 0) > 0
        ? Number(detail.supportReceiptSummary.buyingTotal ?? 0)
        : null;
    const supportQueue = (detail?.supportItems ?? []).map((item) => ({
      ...item,
    }));
    let allItemCostsKnown = true;
    const itemsWithCost: ItemWithCost[] = orderItems.map((item: any) => {
      const normalizedName = (item.product?.name ?? "").trim();
      const matchIndex =
        normalizedName.length > 0
          ? supportQueue.findIndex(
              (support) =>
                support.productName &&
                support.productName.trim().toLowerCase() ===
                  normalizedName.toLowerCase(),
            )
          : -1;
      const matched =
        matchIndex >= 0 ? supportQueue.splice(matchIndex, 1)[0] : null;
      const displayName = item.product?.name ?? matched?.productName ?? "Item";
      const matchedPriceRaw = matched?.buyingPrice ?? null;
      const matchedCost =
        matchedPriceRaw !== null && Number(matchedPriceRaw ?? 0) > 0
          ? Number(matchedPriceRaw)
          : 0;
      // fallback to persisted OrderCost override (admin-edited POS costs)
      const costs = Array.isArray(item?.orderCosts) ? item.orderCosts : [];
      const latest = costs[0];
      const overrideUnit = Number(latest?.unitCost ?? 0);
      const overrideCost =
        Number.isFinite(overrideUnit) && overrideUnit > 0 ? overrideUnit : 0;
      const resolvedCost =
        matchedCost > 0 ? matchedCost : overrideCost > 0 ? overrideCost : null;
      const hasCost = resolvedCost !== null && Number(resolvedCost ?? 0) > 0;
      if (!hasCost) allItemCostsKnown = false;
      return {
        ...item,
        buyingPrice: resolvedCost,
        displayName,
      };
    });

    // Sum support costs by support-item (do not multiply by order.quantity).
    // The support receipt `buyingPrice` is treated as the per-support-item cost
    // and the admin summary/receipt UI uses a per-support-item aggregation.
    const matchedCost = itemsWithCost.reduce((sum, item) => {
      // treat missing or non-positive buyingPrice as unknown (do not count)
      if (item.buyingPrice === null || Number(item.buyingPrice ?? 0) <= 0)
        return sum;
      const qty = Math.max(1, Math.trunc(Number((item as any)?.quantity ?? 1)));
      return sum + Number(item.buyingPrice ?? 0) * qty;
    }, 0);
    let supportCostSum = 0;
    let supportHasUnknown = false;
    for (const entry of supportQueue) {
      if (entry.buyingPrice === null || Number(entry.buyingPrice ?? 0) <= 0) {
        supportHasUnknown = true;
        continue;
      }
      supportCostSum += Math.max(0, Number(entry.buyingPrice));
    }
    const hasCompleteCosts = allItemCostsKnown && !supportHasUnknown;
    const hasAuthoritativeBuyingTotal =
      receiptBuyingTotal !== null || supportReceiptBuyingTotal !== null;
    const authoritativeBuyingTotal =
      receiptBuyingTotal ?? supportReceiptBuyingTotal;
    const aggregateSellingTotal = Number(
      detail?.receipt?.totals?.total ??
        detail?.receipt?.order?.totalAmount ??
        0,
    );
    const commissionTotal = Number(detail?.posCommissionTotal ?? 0);
    const recognized =
      authoritativeBuyingTotal !== null
        ? {
            recognizedSellingTotal: aggregateSellingTotal,
            recognizedProfit:
              aggregateSellingTotal -
              authoritativeBuyingTotal -
              commissionTotal,
          }
        : computeRecognizedReceiptProfit({
            items: itemsWithCost.map((item) => ({
              quantity: item.quantity,
              sellingPrice: item.sellingPrice,
              buyingPrice: item.buyingPrice,
            })),
            aggregateSellingTotal,
            aggregateBuyingTotal: matchedCost + supportCostSum,
            commissionTotal,
          });

    return {
      itemsWithCost,
      supportBuyingTotal:
        receiptBuyingTotal !== null
          ? receiptBuyingTotal
          : supportReceiptBuyingTotal !== null
            ? supportReceiptBuyingTotal
            : matchedCost + supportCostSum,
      recognizedSellingTotal: recognized.recognizedSellingTotal,
      recognizedProfit: recognized.recognizedProfit,
      hasCompleteCosts,
      hasAuthoritativeBuyingTotal,
    };
  }, [detail]);

  const handleExport = () => {
    if (!rows.length) {
      showToast("No rows to export", "warn");
      return;
    }
    setExporting(true);
    try {
      const header = [
        "Receipt ID",
        "Order Ref",
        "Doc Type",
        "Customer",
        "Staff",
        "Total",
        "Status",
        "Created At",
      ];
      const csv = [header.join(",")];
      for (const row of rows) {
        csv.push(
          [
            csvEscape(row.id),
            csvEscape(row.orderRef || ""),
            csvEscape(row.docType),
            csvEscape(row.customerName || ""),
            csvEscape(row.attendantName || ""),
            csvEscape(Number(row.total ?? 0).toFixed(2)),
            csvEscape(row.status || ""),
            csvEscape(new Date(row.createdAt).toISOString()),
          ].join(","),
        );
      }
      const blob = new Blob([csv.join("\n")], {
        type: "text/csv;charset=utf-8",
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `receipts-${appliedFilters.start || "start"}-${appliedFilters.end || "end"}.csv`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
      showToast("Export ready", "success");
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to export CSV";
      showToast(message, "error");
    } finally {
      setExporting(false);
    }
  };

  const handleDownloadPosPdf = () => {
    const attendantId = appliedFilters.attendantId?.trim();
    if (!attendantId) {
      showToast("Select staff first to download a POS report.", "warn");
      return;
    }

    const startParam = buildDateParam(appliedFilters.start, false);
    const endParam = buildDateParam(appliedFilters.end, true);
    if (!startParam || !endParam) {
      showToast("Select a valid date range first.", "warn");
      return;
    }

    const qs = new URLSearchParams();
    qs.set("attendantId", attendantId);
    qs.set("start", startParam);
    qs.set("end", endParam);
    if (appliedFilters.docType) qs.set("docType", appliedFilters.docType);

    const url = `/api/admin/receipts/pos-direct-sales-pdf?${qs.toString()}`;
    window.open(url, "_blank", "noopener,noreferrer");
  };
  const [podPanelSummary, setPodPanelSummary] = useState<{
    all: { count: number; value: number };
    delivered: { count: number; value: number };
    pending: { count: number; value: number };
    failed: { count: number; value: number };
  } | null>(null);
  const [podPanelLoading, setPodPanelLoading] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      setPodPanelLoading(true);
      try {
        const base = new URLSearchParams();
        if (appliedFilters.paymentMethod)
          base.set("paymentMethod", appliedFilters.paymentMethod);
        if (appliedFilters.attendantId)
          base.set("attendantId", appliedFilters.attendantId);
        if (appliedFilters.docType) base.set("docType", appliedFilters.docType);
        if (appliedFilters.q.trim()) base.set("q", appliedFilters.q.trim());
        base.set("scope", scopeMode);
        if (onlyPos) base.set("onlyPos", "1");
        base.set("customerType", "pod");
        // POD counts are workflow counts, not paid-sales totals.
        base.set("salesOnly", "false");
        if (!ledgerEnabled) base.set("includeLedger", "false");

        const fetchOne = async (status?: string) => {
          const params = new URLSearchParams(base);
          if (status) params.set("status", status);
          params.set("carryForwardPending", "1");
          const res = await fetch(
            `/api/admin/receipts/summary?${params.toString()}`,
            {
              cache: "no-store",
              signal: controller.signal,
            },
          );
          const data = await res.json().catch(() => ({}));
          if (!res.ok)
            throw new Error(data?.error || "Failed to load POD summary");
          return {
            count: Number(data.receiptsCount ?? 0),
            value: Number(data.totalSales ?? 0),
          };
        };

        const [all, delivered, pending, failed] = await Promise.all([
          fetchOne(),
          fetchOne("delivered"),
          fetchOne("pending"),
          fetchOne("delivery_failed"),
        ]);
        setPodPanelSummary({ all, delivered, pending, failed });
      } catch (e) {
        console.warn("[receipts] POD panel summary error", e);
        setPodPanelSummary(null);
      } finally {
        setPodPanelLoading(false);
      }
    })();

    return () => controller.abort();
  }, [
    appliedFilters.start,
    appliedFilters.end,
    appliedFilters.paymentMethod,
    appliedFilters.attendantId,
    appliedFilters.docType,
    appliedFilters.q,
    scopeMode,
    onlyPos,
    ledgerEnabled,
  ]);

  const podStats = useMemo(() => {
    if (podPanelSummary) {
      return {
        total: podPanelSummary.all.count,
        totalValue: podPanelSummary.all.value,
        delivered: podPanelSummary.delivered.count,
        pending: podPanelSummary.pending.count,
        failed: podPanelSummary.failed.count,
      };
    }
    return { total: 0, totalValue: 0, delivered: 0, pending: 0, failed: 0 };
  }, [podPanelSummary]);

  const applyPodFilters = (status: PodPanelStatus = podPanelStatus) => {
    setPodPanelStatus(status);
    applyFilters({
      customerType: "pod",
      podStatus: status === "all" ? undefined : status,
    });
  };

  const clearPodFilters = () => {
    setPodPanelStatus("all");
    applyFilters({
      customerType: undefined,
      podStatus: undefined,
    });
  };
  const {
    itemsWithCost,
    supportBuyingTotal,
    recognizedSellingTotal,
    recognizedProfit,
    hasCompleteCosts,
    hasAuthoritativeBuyingTotal,
  } = costSummary;
  const receiptGrandTotal = Number(
    detail?.receipt?.totals?.total ?? detail?.receipt?.order?.totalAmount ?? 0,
  );
  const posCommissionTotal = Number(detail?.posCommissionTotal ?? 0);
  const manualPosCommissionAmount = Number(
    detail?.manualPosCommissionAmount ?? 0,
  );
  const earnedPosCommissionTotal = Number(
    detail?.earnedPosCommissionTotal ??
      Math.max(0, posCommissionTotal - manualPosCommissionAmount),
  );
  const canShowReceiptProfit =
    hasCompleteCosts ||
    hasAuthoritativeBuyingTotal ||
    recognizedSellingTotal > 0;
  const profitAmount = canShowReceiptProfit ? recognizedProfit : 0;
  const profitColor =
    canShowReceiptProfit && profitAmount >= 0
      ? "text-emerald-300"
      : canShowReceiptProfit
        ? "text-rose-400"
        : "text-slate-400";
  const hasSupportItems = Boolean(detail?.supportItems?.length);
  const buyingPricePreview =
    buyingPriceMode === "TOTAL"
      ? Math.max(0, Number(buyingTotalDraft) || 0)
      : itemsWithCost.reduce((sum, item) => {
          const draftValue = buyingPriceDraft[item.id];
          const unitCost =
            draftValue === undefined
              ? Number(item.buyingPrice ?? 0)
              : Number(draftValue);
          return (
            sum +
            (Number.isFinite(unitCost) ? Math.max(0, unitCost) : 0) *
              Math.max(1, Number(item.quantity ?? 1))
          );
        }, 0);
  const profitPreview =
    receiptGrandTotal - buyingPricePreview - posCommissionTotal;
  const openBuyingPriceEditor = () => {
    setBuyingPriceDraft(
      Object.fromEntries(
        itemsWithCost.map((item) => [
          item.id,
          item.buyingPrice === null ? "" : String(item.buyingPrice),
        ]),
      ),
    );
    const savedMode = String(
      (detail?.receipt as any)?.totals?.buyingPriceMode ??
        (detail?.receipt as any)?.data?.buyingPriceMode ??
        "ITEMS",
    ).toUpperCase();
    setBuyingPriceMode(savedMode === "TOTAL" ? "TOTAL" : "ITEMS");
    setBuyingTotalDraft(
      supportBuyingTotal > 0 ? String(supportBuyingTotal) : "",
    );
    setBuyingPriceEditorOpen(true);
  };
  const saveBuyingPrices = async () => {
    if (!selected?.id || !itemsWithCost.length) return;
    const aggregateBuyingTotal = Number(buyingTotalDraft);
    if (
      buyingPriceMode === "TOTAL" &&
      (buyingTotalDraft.trim() === "" ||
        !Number.isFinite(aggregateBuyingTotal) ||
        aggregateBuyingTotal <= 0)
    ) {
      showToast("Enter a valid total buying price greater than zero", "warn");
      return;
    }
    const items = itemsWithCost.map((item) => ({
      orderItemId: item.id,
      buyingPrice: Number(buyingPriceDraft[item.id]),
    }));
    const hasInvalidPrice = items.some(
      (item) =>
        buyingPriceDraft[item.orderItemId]?.trim() === "" ||
        !Number.isFinite(item.buyingPrice) ||
        item.buyingPrice < 0,
    );
    if (buyingPriceMode === "ITEMS" && hasInvalidPrice) {
      showToast("Enter a valid buying price for every item", "warn");
      return;
    }

    setBuyingPriceSaving(true);
    try {
      const response = await fetch(
        `/api/receipts/${selected.id}/buying-prices`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          credentials: "same-origin",
          body: JSON.stringify(
            buyingPriceMode === "TOTAL"
              ? { mode: "TOTAL", buyingTotal: aggregateBuyingTotal }
              : { mode: "ITEMS", items },
          ),
        },
      );
      const payload = await response.json().catch(() => ({}));
      if (!response.ok)
        throw new Error(payload?.error || "Failed to update buying prices");

      showToast(
        `Buying prices saved. Profit recalculated to ${formatCurrency(payload?.profit ?? profitPreview)}.`,
        "success",
      );
      setBuyingPriceEditorOpen(false);
      setBuyingPriceDraft({});
      setBuyingTotalDraft("");
      await loadRows(page, { silent: true });
      await fetchSummary();
      await fetchReceiptDetail(selected.id);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Failed to update buying prices";
      showToast(message, "error");
    } finally {
      setBuyingPriceSaving(false);
    }
  };
  const tradingPeriod = getTradingPeriodFor(new Date());
  const rangeLabelText =
    quickRange === "today"
      ? "Today"
      : quickRange === "yesterday"
        ? "Yesterday"
        : quickRange === "this-week"
          ? "This week"
          : quickRange === "trading-period"
            ? tradingPeriod.label
            : "Custom range";
  const partialTotals = useMemo(() => {
    const totals: Record<"MPESA" | "CASH", number> = { MPESA: 0, CASH: 0 };
    rows.forEach((row) => {
      if ((row.status ?? "").toUpperCase() !== "PARTIAL") return;
      const method = (row.paymentMethod ?? "").toUpperCase();
      if (method === "MPESA" || method === "CASH") {
        totals[method] += Number(row.total ?? 0);
      }
    });
    return totals;
  }, [rows]);
  const derivedSummary = useMemo(() => {
    const filtered = rows.filter(
      (row) =>
        !["pending", "ready_for_outcome"].includes((row.podDeliveryStatus ?? "").toLowerCase()) &&
        !isCancelledReceiptRow(row),
    );
    const paymentTotals = filtered.reduce(
      (acc, row) => {
        const method = row.paymentMethod ?? "";
        const amount = Number(row.total ?? 0);
        if (method === "MPESA") {
          acc.mpesa.totalSales += amount;
          acc.mpesa.count += 1;
        } else if (method === "CASH") {
          acc.cash.totalSales += amount;
          acc.cash.count += 1;
        }
        return acc;
      },
      {
        mpesa: { totalSales: 0, count: 0 },
        cash: { totalSales: 0, count: 0 },
      } as PaymentTotals,
    );

    const itemsCount = filtered.reduce((sum, row) => {
      const itemList =
        Array.isArray(row.items) && row.items.length > 0 ? row.items.length : 1;
      return sum + itemList;
    }, 0);

    const totalSales = filtered.reduce(
      (sum, row) => sum + Number(row.total ?? 0),
      0,
    );
    return {
      totalSales,
      totalCost: 0,
      totalProfit: 0,
      totalProfitPriced: 0,
      totalProfitInclusive: 0,
      receiptsCount: filtered.length,
      itemsCount,
      hasCompleteCosts: filtered.length === 0,
      awaitingPricingCount: 0,
      deliveredUnpaidPodProfit: 0,
      deliveredUnpaidPodCount: 0,
      paymentTotals,
    };
  }, [rows]);
  const shouldUseDerivedSummary = rows.length > 0 && !summaryTotals;
  const summaryForDisplay = shouldUseDerivedSummary
    ? derivedSummary
    : (summaryTotals ?? derivedSummary);
  const profitViewActive = summaryView === "profit";
  const displayRows = profitViewActive ? profitReceipts : rows;
  const profitReceiptTotal = profitReceipts.reduce((sum, row) => {
    const explicit =
      typeof (row as any).profit === "number" ? (row as any).profit : undefined;
    const buying = Number((row as any).buyingTotal ?? 0);
    const selling = Number(row.total ?? 0);
    const computed =
      explicit !== undefined ? explicit : buying > 0 ? selling - buying : 0;
    return sum + computed;
  }, 0);
  const summarySalesLabel = summaryLoading
    ? "Loading..."
    : formatCurrency(summaryForDisplay?.totalSales ?? 0);
  const summaryProfitLabel = summaryLoading
    ? "Loading..."
    : formatCurrency(summaryForDisplay?.totalProfit ?? 0);
  const profitColorClass =
    (summaryForDisplay?.totalProfit ?? 0) >= 0
      ? "text-emerald-300"
      : "text-rose-300";
  const formattedRangeStart = formatRangeLabel(appliedFilters.start);
  const formattedRangeEnd = formatRangeLabel(appliedFilters.end);
  const rangeDisplay =
    formattedRangeStart && formattedRangeEnd
      ? formattedRangeStart === formattedRangeEnd
        ? formattedRangeStart
        : `${formattedRangeStart} - ${formattedRangeEnd}`
      : rangeLabelText;
  const handlePaymentMethodSelect = (method: "" | "MPESA" | "CASH") => {
    const next = appliedFilters.paymentMethod === method ? "" : method;
    applyFilters({ paymentMethod: next });
  };
  const openMpesaReconciliation = async (receipt: ReceiptRow) => {
    setMpesaReconciliation({ receipt, candidates: [], day: "", minimumAmount: 0, maximumAmount: 0, selectedId: null, manualCode: "", loading: true, saving: false });
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 15_000);
    try {
      const response = await fetch(`/api/receipts/${encodeURIComponent(receipt.id)}/mpesa-reconciliation-candidates`, { cache: "no-store", credentials: "same-origin", signal: controller.signal });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Unable to load same-day M-Pesa payments.");
      setMpesaReconciliation({ receipt, candidates: payload.candidates || [], day: String(payload.day || ""), minimumAmount: Number(payload.minimumAmount || 0), maximumAmount: Number(payload.maximumAmount || 0), selectedId: null, manualCode: "", loading: false, saving: false });
    } catch (cause) {
      setMpesaReconciliation(null);
      showToast(cause instanceof DOMException && cause.name === "AbortError" ? "Payment search took too long. Please try again." : cause instanceof Error ? cause.message : "Unable to load same-day M-Pesa payments.", "error");
    } finally {
      window.clearTimeout(timeout);
    }
  };
  const saveMpesaReconciliation = async () => {
    if (!mpesaReconciliation?.selectedId) return;
    const candidate = mpesaReconciliation.candidates.find((item) => item.id === mpesaReconciliation.selectedId);
    if (!candidate) return;
    setMpesaReconciliation({ ...mpesaReconciliation, saving: true });
    try {
      const response = await fetch(`/api/receipts/${encodeURIComponent(mpesaReconciliation.receipt.id)}/mpesa-reconciliation-candidates`, { method: "POST", headers: { "Content-Type": "application/json" }, credentials: "same-origin", body: JSON.stringify({ paymentId: candidate.id }) });
      if (!response.ok) {
        const payload = await response.json().catch(() => ({}));
        throw new Error(payload.error || "Unable to assign payment.");
      }
      showToast("Payment assigned and claimed. The receipt is now verified.", "success");
      setMpesaReconciliation(null);
      await loadRows(page, { silent: true });
    } catch (cause) {
      setMpesaReconciliation({ ...mpesaReconciliation, saving: false });
      showToast(cause instanceof Error ? cause.message : "Unable to assign payment.", "error");
    }
  };
  const saveManualMpesaCode = async () => {
    if (!mpesaReconciliation?.manualCode.trim()) return;
    setMpesaReconciliation({ ...mpesaReconciliation, saving: true });
    try {
      const response = await fetch(`/api/receipts/${encodeURIComponent(mpesaReconciliation.receipt.id)}/mpesa-reconciliation-candidates`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ manualTransactionCode: mpesaReconciliation.manualCode }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Unable to save the Safaricom code.");
      showToast("Safaricom code saved and claimed. The receipt is now verified.", "success");
      setMpesaReconciliation(null);
      await loadRows(page, { silent: true });
    } catch (cause) {
      setMpesaReconciliation({ ...mpesaReconciliation, saving: false });
      showToast(cause instanceof Error ? cause.message : "Unable to save the Safaricom code.", "error");
    }
  };
  const confirmAdminPaymentVerification = async () => {
    if (!adminPaymentVerification) return;
    setAdminPaymentVerificationSaving(true);
    try {
      const response = await fetch(`/api/receipts/${encodeURIComponent(adminPaymentVerification.id)}/payment-verification`, {
        method: "POST",
        credentials: "same-origin",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(payload.error || "Unable to verify this payment.");
      showToast("Payment verified. The receipt now shows a green tick.", "success");
      setAdminPaymentVerification(null);
      await loadRows(page, { silent: true });
    } catch (cause) {
      showToast(cause instanceof Error ? cause.message : "Unable to verify this payment.", "error");
    } finally {
      setAdminPaymentVerificationSaving(false);
    }
  };
  return (
    <main className="w-full space-y-8">
      <section className="rounded-[32px] border border-white/10 bg-gradient-to-br from-slate-900/90 to-slate-950/70 p-6 shadow-[0_30px_70px_rgba(2,6,23,0.85)]">
        <div className="flex flex-wrap items-start justify-between gap-6">
          <div className="max-w-3xl space-y-1">
            <p className="text-xs uppercase tracking-[0.4em] text-emerald-300">
              Receipts overview
            </p>
            <h2 className="text-2xl font-semibold text-white">
              Receipt operations at a glance
            </h2>
            <p className="text-sm text-slate-300">
              The summaries in this panel stay arranged in balanced blocks so
              the page feels structured and fills the width without extra side
              margins.
            </p>
          </div>
          <div className="flex flex-col items-end gap-2 text-right">
            <button
              type="button"
              onClick={handleTriggerSummary}
              disabled={triggerSummaryLoading}
              className={`rounded-full border px-4 py-1 text-xs font-semibold uppercase tracking-wide transition ${
                triggerSummaryLoading
                  ? "border-white/20 bg-slate-900 text-slate-400 cursor-wait"
                  : "border-emerald-500 text-emerald-200 hover:border-emerald-300 hover:bg-emerald-500/10"
              }`}
            >
              {triggerSummaryLoading
                ? "Sending summary…"
                : "Send 8PM summary now"}
            </button>
            {triggerSummaryResult && (
              <p className="text-xs text-emerald-200">{triggerSummaryResult}</p>
            )}
          </div>
        </div>
        <div className="mt-6 grid gap-6 lg:grid-cols-[minmax(0,3.5fr)_360px]">
          <div className="space-y-6">
            <ReceiptsSummary
              summary={summaryForDisplay ?? null}
              loading={summaryLoading}
              quickRange={quickRange}
              onApplyQuickRange={applyQuickRange}
              rangeLabel={rangeDisplay}
              profitViewActive={profitViewActive}
              onProfitClick={handleProfitSummaryClick}
              comparison={previousPeriodTotals && previousPeriodRange ? {
                previous: previousPeriodTotals,
                previousRangeLabel: `${formatRangeLabel(previousPeriodRange.start)} - ${formatRangeLabel(previousPeriodRange.end)}`,
              } : null}
            />
            <PaymentMethodFilterCard
              totals={summaryForDisplay?.paymentTotals ?? null}
              partialTotals={partialTotals}
              activeMethod={appliedFilters.paymentMethod}
              loading={summaryLoading}
              onSelect={handlePaymentMethodSelect}
            />
          </div>
          <div className="rounded-[28px] border border-white/10 bg-slate-950/75 p-5 shadow-inner shadow-black/40">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-400">
                  Delivery outcome queue
                </p>
                <p className="text-sm text-slate-300">
                  All delivery pay-on-delivery and POD work, including pending and failed deliveries.
                </p>
              </div>
              <span className="text-xs text-emerald-300">
                {podPanelLoading
                  ? "Loading..."
                  : podPanelStatus === "all"
                    ? "All"
                    : "Filtered"}
              </span>
            </div>
            <div className="mt-4 grid gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={() => applyPodFilters("all")}
                aria-pressed={podPanelStatus === "all"}
                className={`rounded-xl border px-3 py-4 text-left text-sm transition ${
                  podPanelStatus === "all"
                    ? "border-emerald-500 bg-emerald-500/10 text-white shadow-[0_0_20px_rgba(16,185,129,0.25)]"
                    : "border-white/10 bg-slate-950/60 text-slate-100 hover:border-emerald-500 hover:bg-slate-900/70"
                }`}
              >
                <p className="text-xs uppercase tracking-wide text-slate-500">
                  Total PODs
                </p>
                <p className="text-2xl font-semibold text-white">
                  {podStats.total}
                </p>
              </button>
              <div className="rounded-xl border border-white/5 bg-slate-950/60 p-3 text-center">
                <p className="text-xs uppercase tracking-wide text-slate-500">
                  POD value
                </p>
                <p className="text-2xl font-semibold text-white">
                  {formatCurrency(podStats.totalValue)}
                </p>
              </div>
              <button
                type="button"
                onClick={() => applyPodFilters("delivered")}
                aria-pressed={podPanelStatus === "delivered"}
                className={`rounded-xl border px-3 py-4 text-left text-sm transition ${
                  podPanelStatus === "delivered"
                    ? "border-emerald-500 bg-emerald-500/10 text-white shadow-[0_0_20px_rgba(16,185,129,0.25)]"
                    : "border-white/10 bg-slate-950/60 text-slate-100 hover:border-emerald-500 hover:bg-slate-900/70"
                }`}
              >
                <p className="text-xs uppercase tracking-wide text-slate-500">
                  Delivered
                </p>
                <p className="text-lg font-semibold text-emerald-300">
                  {podStats.delivered}
                </p>
              </button>
              <button
                type="button"
                onClick={() => applyPodFilters("pending")}
                aria-pressed={podPanelStatus === "pending"}
                className={`rounded-xl border px-3 py-4 text-left text-sm transition ${
                  podPanelStatus === "pending"
                    ? "border-rose-500 text-white bg-rose-500/10 shadow-[0_0_20px_rgba(239,68,68,0.25)]"
                    : "border-white/10 bg-slate-950/60 text-slate-100 hover:border-rose-500 hover:bg-slate-900/70"
                }`}
              >
                <p className="text-xs uppercase tracking-wide text-slate-500">
                  Pending / Failed
                </p>
                <p className="text-lg font-semibold text-rose-300">
                  {podStats.pending} / {podStats.failed}
                </p>
              </button>
            </div>
            <div className="mt-4">
              <p className="text-xs uppercase tracking-wide text-slate-400">
                Status filter
              </p>
              <select
                value={podPanelStatus}
                onChange={(e) =>
                  setPodPanelStatus(e.target.value as PodPanelStatus)
                }
                className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100"
              >
                <option value="all">All PODs</option>
                <option value="delivered">Delivered</option>
                <option value="pending">Pending</option>
                <option value="delivery_failed">Delivery Failed</option>
              </select>
            </div>
            <div className="mt-4 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => applyPodFilters()}
                className="flex-1 rounded-xl border border-white/10 px-3 py-2 text-sm text-slate-100 hover:bg-white/5"
              >
                Apply POD filter
              </button>
              <button
                type="button"
                onClick={clearPodFilters}
                className="flex-1 rounded-xl border border-white/10 px-3 py-2 text-sm text-slate-100 hover:bg-white/5"
              >
                Clear filters
              </button>
              <button
                type="button"
                onClick={handleManualRefresh}
                className="flex-1 rounded-xl border border-white/10 px-3 py-2 text-sm text-slate-100 hover:bg-white/5"
              >
                Refresh
              </button>
              <button
                type="button"
                onClick={handleExport}
                className="flex-1 rounded-xl border border-white/10 px-3 py-2 text-sm text-slate-100 hover:bg-white/5"
              >
                Export CSV
              </button>
            </div>
          </div>
        </div>
      </section>
      <section className="rounded-[32px] border border-white/10 bg-slate-950/80 p-6 shadow-[0_25px_50px_rgba(0,0,0,0.65)]">
        <div className="grid gap-4 lg:grid-cols-[1.5fr_1fr_1fr_1fr]">
          <label className="text-xs uppercase tracking-wide text-slate-400">
            Search customer / order / staff
            <input
              value={filters.q}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, q: e.target.value }))
              }
              className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 placeholder-slate-500"
              placeholder="eg. Jane, OR-123..."
            />
          </label>
          <label className="text-xs uppercase tracking-wide text-slate-400">
            Document type
            <select
              value={filters.docType}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, docType: e.target.value }))
              }
              className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100"
            >
              <option value="">All</option>
              {DOC_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs uppercase tracking-wide text-slate-400">
            From
            <input
              type="date"
              value={filters.start}
              onChange={(e) => {
                setQuickRange("custom");
                setFilters((prev) => {
                  const next = { ...prev, start: e.target.value };
                  if (next.end && next.start && next.start > next.end)
                    next.end = next.start;
                  return next;
                });
              }}
              className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100"
            />
          </label>
          <label className="text-xs uppercase tracking-wide text-slate-400">
            To
            <input
              type="date"
              value={filters.end}
              onChange={(e) => {
                setQuickRange("custom");
                setFilters((prev) => {
                  const next = { ...prev, end: e.target.value };
                  if (next.start && next.end && next.end < next.start)
                    next.start = next.end;
                  return next;
                });
              }}
              className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100"
            />
          </label>
        </div>
        <div className="mt-4 grid gap-4 lg:grid-cols-[1.5fr_1fr_1fr_1fr]">
          <label className="text-xs uppercase tracking-wide text-slate-400">
            Staff
            <select
              value={filters.attendantId}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, attendantId: e.target.value }))
              }
              className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100"
            >
              <option value="">All staff</option>
              {staffList.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs uppercase tracking-wide text-slate-400">
            Branch
            <select
              value={filters.shopId ?? ""}
              onChange={(e) => setFilters((prev) => ({ ...prev, shopId: e.target.value || undefined }))}
              className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100"
            >
              <option value="">All branches</option>
              {branchList.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}{branch.location ? ` — ${branch.location}` : ""}</option>)}
            </select>
          </label>
          <label className="text-xs uppercase tracking-wide text-slate-400">
            Order status
            <select
              value={filters.orderStatus ?? ""}
              onChange={(e) =>
                setFilters((prev) => ({ ...prev, orderStatus: e.target.value || undefined }))
              }
              className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100"
            >
              <option value="">All statuses</option>
              <option value="PENDING">Pending</option>
              <option value="PARTIAL">Partially paid</option>
              <option value="PAID">Paid</option>
              <option value="PROCESSING">Processing</option>
              <option value="DISPATCHED">Dispatched</option>
              <option value="DELIVERED">Delivered</option>
              <option value="COMPLETED">Completed</option>
              <option value="POD_DELIVERY_FAILED">POD delivery failed</option>
              <option value="FAILED">Failed</option>
              <option value="CANCELLED">Cancelled</option>
            </select>
          </label>
          <div className="flex flex-wrap items-end gap-2">
            <button
              type="button"
              onClick={() => applyFilters()}
              className="flex-1 rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-black hover:brightness-95"
            >
              Apply filters
            </button>
            <button
              type="button"
              onClick={resetFilters}
              className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-200 hover:bg-white/5"
            >
              Reset
            </button>
          </div>
        </div>
        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="button"
            onClick={handleManualRefresh}
            className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-100 hover:bg-white/5"
            disabled={loading}
          >
            {loading ? "Refreshing..." : "Refresh"}
          </button>
          <button
            type="button"
            onClick={handleExport}
            className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-100 hover:bg-white/5 disabled:opacity-50"
            disabled={exporting}
          >
            {exporting ? "Preparing CSV..." : "Export CSV"}
          </button>
          <button
            type="button"
            onClick={handleDownloadPosPdf}
            className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-100 hover:bg-white/5 disabled:opacity-50"
            disabled={!appliedFilters.attendantId}
            title={
              !appliedFilters.attendantId
                ? "Select a staff member first"
                : "Download POS direct sales report (PDF)"
            }
          >
            Download POS PDF
          </button>
        </div>
      </section>
      <section className="rounded-[32px] border border-white/10 bg-slate-950/70 p-4 shadow-[0_25px_55px_rgba(0,0,0,0.65)]">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <p className="text-xs uppercase tracking-[0.4em] text-slate-400">
            Receipt list
          </p>
          <div className="flex items-center gap-3">
            {profitViewActive ? (
              <button
                type="button"
                onClick={handleProfitSummaryClick}
                className="rounded-full border border-emerald-500/50 bg-emerald-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-wide text-emerald-200"
                title="Return to the normal receipt list and restore the previous filters."
              >
                Back to all receipts
              </button>
            ) : null}
            <span className="text-xs text-slate-400">
              Showing {displayRows.length} receipts · page {page}
            </span>
          </div>
        </div>
        {profitViewActive ? (
          <div className="mb-4 rounded-2xl border border-emerald-500/20 bg-emerald-500/10 px-4 py-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-emerald-100">
                  Contributing receipts ({profitReceipts.length})
                </h3>
                <p className="text-xs text-emerald-100/80">
                  These are priced receipts included in the profit total.
                  Pending variable-cost receipts appear here after admin
                  pricing.
                </p>
              </div>
              <div className="text-right text-xs text-emerald-100/80">
                <div>Listed profit</div>
                <div className="text-sm font-semibold text-white">
                  {formatCurrency(profitReceiptTotal)}
                </div>
              </div>
            </div>
          </div>
        ) : null}
        <div className="overflow-x-auto rounded-[28px] border border-white/5 bg-slate-950/60">
          <table className="w-full min-w-[760px] table-fixed text-xs sm:text-sm">
            <colgroup>
              <col className="w-10" />
              <col className="w-36" />
              <col className="w-32" />
              <col className="w-32" />
              <col className="w-24" />
              <col className="w-24" />
              <col className="w-44" />
              <col className="w-36" />
              <col className="w-28" />
              <col className="w-28" />
            </colgroup>
            <thead className="text-xs uppercase tracking-wide text-slate-400 whitespace-nowrap">
              <tr>
                <th
                  className="w-10 px-2 py-2 text-center whitespace-nowrap"
                  aria-label="Expand receipt"
                />
                <th className="px-2 py-2 text-left whitespace-nowrap">Order</th>
                <th className="px-2 py-2 text-left whitespace-nowrap">Doc</th>
                <th className="px-2 py-2 text-left whitespace-nowrap">
                  Customer
                </th>
                <th className="px-2 py-2 text-left whitespace-nowrap">Staff</th>
                <th className="px-2 py-2 text-left whitespace-nowrap">Total</th>
                <th className="px-2 py-2 text-left whitespace-nowrap">
                  Payment
                </th>
                <th className="px-2 py-2 text-left whitespace-nowrap">
                  Status
                </th>
                <th className="px-2 py-2 text-left whitespace-nowrap">
                  Created
                </th>
                <th className="px-2 py-2 text-right whitespace-nowrap">
                  Operations
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-white/5 whitespace-nowrap">
              {displayRows.length === 0 && (
                <tr>
                  <td
                    colSpan={10}
                    className="px-3 py-6 text-center text-slate-400"
                  >
                    {loading
                      ? "Loading receipts..."
                      : profitViewActive
                        ? "No priced receipts contribute to this profit total."
                        : "No receipts match this filter."}
                  </td>
                </tr>
              )}
              {displayRows.map((row) => {
                const isPodPending = row.isPodDelivery && String(row.podDeliveryStatus ?? "").toLowerCase() === "pending";
                const isPodDispatched = row.isPodDelivery && ["dispatched", "ready_for_outcome"].includes(String(row.podDeliveryStatus ?? "").toLowerCase());
                const hasPendingPayment = ["PENDING", "UNPAID", "PARTIAL"].includes(String(row.paymentStatus ?? "").toUpperCase());
                const isSelected = row.id === selected?.id && drawerOpen;
                const customerProfileHref = buildAdminCustomerProfileHref({
                  phone: row.customerPhone,
                  displayName: row.customerName,
                });
                const collectionMethod = String(row.paymentCollectionMethod || "").trim().toUpperCase();
                const isMpesaPaybill = ["MPESA_PAYBILL", "M_PESA_PAYBILL"].includes(collectionMethod);
                const isMpesaExpress = ["MPESA_EXPRESS", "M_PESA_EXPRESS"].includes(collectionMethod);
                const canAdminVerifyPayment = Boolean(collectionMethod || row.paymentMethod) && !row.paymentVerified && !isMpesaPaybill && !isMpesaExpress;
                return (
                  <Fragment key={row.id}>
                    <tr
                      className={`cursor-pointer transition hover:bg-white/5 ${isSelected ? "bg-white/5" : ""}`}
                      onClick={() => handleRowClick(row)}
                      aria-expanded={isSelected}
                    >
                      <td className="px-2 py-2 text-center">
                        <button
                          type="button"
                          onClick={(event) => {
                            event.stopPropagation();
                            handleRowClick(row);
                          }}
                          className="inline-flex rounded-lg border border-white/10 p-1.5 text-slate-200 transition hover:border-cyan-400/30 hover:bg-cyan-400/10 hover:text-cyan-100"
                          aria-label={
                            isSelected
                              ? "Collapse receipt details"
                              : "Expand receipt details"
                          }
                        >
                          {isSelected ? (
                            <ChevronDown className="h-4 w-4" />
                          ) : (
                            <ChevronRight className="h-4 w-4" />
                          )}
                        </button>
                      </td>
                      <td className="px-2 py-2 whitespace-nowrap">
                        <div className="truncate font-semibold text-white" title={row.orderRef || "-"}>
                          {row.orderRef || "-"}
                        </div>
                        <div className="text-xs text-slate-400">
                          #{row.id.slice(0, 6)}
                        </div>
                      </td>
                      <td className="px-2 py-2">
                        <span
                          className={`${badgeBaseClass} ${getDocBadgeClass(row.docType)}`}
                        >
                          {formatBadgeLabel(row.docType)}
                        </span>
                      </td>
                      <td className="px-2 py-2">
                        <Link
                          href={customerProfileHref}
                          onClick={(event) => event.stopPropagation()}
                          className="block truncate text-white transition hover:text-cyan-200"
                          title={row.customerName || "Walk-in"}
                        >
                          {row.customerName || "Walk-in"}
                        </Link>
                      </td>
                      <td className="px-2 py-2 text-slate-300">
                        {ownerEditReceiptId === row.id ? (
                          <select
                            autoFocus
                            value={row.attendantId || ""}
                            disabled={ownerSavingReceiptId === row.id}
                            onClick={(event) => event.stopPropagation()}
                            onChange={(event) => void reassignReceiptOwner(row, event.target.value)}
                            onBlur={() => ownerSavingReceiptId !== row.id && setOwnerEditReceiptId(null)}
                            className="max-w-44 rounded-lg border border-cyan-400/40 bg-slate-950 px-2 py-1 text-sm text-white"
                            aria-label="Reassign receipt owner"
                          >
                            <option value="">Choose staff</option>
                            {staffList.map((staff) => <option key={staff.id} value={staff.id}>{staff.name}</option>)}
                          </select>
                        ) : (
                          <button
                            type="button"
                            onClick={(event) => { event.stopPropagation(); setOwnerEditReceiptId(row.id); }}
                            className="max-w-full truncate text-left transition hover:text-cyan-200 hover:underline"
                            title="Change receipt owner"
                          >
                            {ownerSavingReceiptId === row.id ? "Saving..." : row.attendantName || "Unassigned"}
                          </button>
                        )}
                      </td>
                      <td className="px-2 py-2 font-semibold text-emerald-300">
                        {formatCurrency(row.total)}
                      </td>
                      <td className="px-2 py-2">
                        {isMpesaPaybill && !row.paymentVerified && row.source === "pos" ? (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              void openMpesaReconciliation(row);
                            }}
                            className={`${paymentBadgeBaseClass} ${getPaymentBadgeClass(row.paymentMethod)} transition hover:border-cyan-200 hover:bg-cyan-400/10`}
                            title="Assign an unclaimed same-day M-Pesa payment"
                          >
                            {formatBadgeLabel(paymentCollectionLabel(row.paymentCollectionMethod, row.paymentMethod))}
                          </button>
                        ) : canAdminVerifyPayment ? (
                          <button
                            type="button"
                            onClick={(event) => {
                              event.stopPropagation();
                              setAdminPaymentVerification(row);
                            }}
                            className={`${paymentBadgeBaseClass} ${getPaymentBadgeClass(row.paymentMethod)} transition hover:border-cyan-200 hover:bg-cyan-400/10`}
                            title="Confirm that you have verified this payment"
                          >
                            {formatBadgeLabel(paymentCollectionLabel(row.paymentCollectionMethod, row.paymentMethod))}
                          </button>
                        ) : (
                          <span className={`${paymentBadgeBaseClass} ${getPaymentBadgeClass(row.paymentMethod)}`}>
                            {formatBadgeLabel(paymentCollectionLabel(row.paymentCollectionMethod, row.paymentMethod))}
                          </span>
                        )}
                        {row.paymentVerified ? (
                          <span
                            className="ml-2 inline-flex items-center text-emerald-300"
                            title="Verified M-Pesa payment"
                            aria-label="Verified M-Pesa payment"
                          >
                            <CheckCircle2 size={15} aria-hidden="true" />
                          </span>
                        ) : null}
                        {row.manualPaymentReference ? <p className="mt-1 max-w-40 truncate text-[10px] text-slate-400" title={row.manualPaymentReference}>Ref: {row.manualPaymentReference}</p> : null}
                        {row.mpesaRecipientPhone ? <p className="mt-1 text-[10px] text-slate-400">To: {row.mpesaRecipientPhone}</p> : null}
                      </td>
                      <td className="px-2 py-2">
                        <span
                          className={`${badgeBaseClass} ${getStatusBadgeClass(row.status)}`}
                        >
                          {formatBadgeLabel(row.status)}
                        </span>
                        {row.isPodDelivery && (
                          <div className="mt-1 rounded-full border border-yellow-400/30 bg-yellow-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.3em] text-yellow-200">
                            POD {formatBadgeLabel(row.podDeliveryStatus)}
                          </div>
                        )}
                        {row.isProjectReceipt && (
                          <div className="mt-1 rounded-full border border-cyan-400/30 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.3em] text-cyan-100">
                            Project {formatProjectStageLabel(row.projectStage)}
                          </div>
                        )}
                        {row.podDeliveryNote && (
                          <p className="mt-1 text-xs text-yellow-200">
                            {row.podDeliveryNote}
                          </p>
                        )}
                        {row.podPickupStation && (
                          <p className="mt-1 text-xs text-sky-300">Speedaf: {row.podPickupArea ? `${row.podPickupArea} · ` : ""}{row.podPickupStation}</p>
                        )}
                      </td>
                      <td className="px-2 py-2 text-slate-300">
                        {formatDateTime(row.createdAt)}
                      </td>
                      <td className="px-2 py-2 text-right">
                        <div className="flex flex-wrap justify-end gap-2">
                          {isPodPending || isPodDispatched ? (
                            <button
                              type="button"
                              onClick={(event) => { event.stopPropagation(); if (isPodPending) void addPodDeliveryFeeAndDispatch(row.id); else openPodOutcome(row.id, Boolean(row.podDirectDelivery)); }}
                              disabled={loading || podActionId === row.id}
                              className="rounded bg-yellow-500/60 px-2 py-1 text-xs font-semibold text-black hover:bg-yellow-500 disabled:opacity-50"
                            >
                              {podActionId === row.id ? "Processing..." : isPodPending ? "Add fee & dispatch" : "Record POD outcome"}
                            </button>
                          ) : null}
                          {!row.isPodDelivery && hasPendingPayment ? (
                            <button
                              type="button"
                              onClick={(event) => { event.stopPropagation(); void handleAdminMarkPaid(row); }}
                              disabled={loading || podActionId === row.id}
                              className="rounded bg-emerald-600/80 px-2 py-1 text-xs font-semibold text-black hover:bg-emerald-600 disabled:opacity-50"
                            >
                              {podActionId === row.id ? "Saving..." : "Mark paid"}
                            </button>
                          ) : null}
                          {row.isProjectReceipt && !["COMPLETED_POSTED", "CANCELLED"].includes(String(row.projectStage ?? "")) ? (
                            <button
                              type="button"
                              onClick={(event) => { event.stopPropagation(); void advanceProjectStage(row); }}
                              disabled={loading || projectActionId === row.id}
                              className="rounded bg-cyan-500/70 px-2 py-1 text-xs font-semibold text-black hover:bg-cyan-500 disabled:opacity-50"
                            >
                              {projectActionId === row.id ? "Processing..." : row.projectStage === "RECEIPT_CREATED" ? "Confirm & schedule" : row.projectStage === "PROJECT_SCHEDULED" ? "Start progress" : row.projectStage === "PROJECT_IN_PROGRESS" ? "Mark installed" : "Complete project"}
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                    {isSelected ? (
                      <tr className="bg-slate-950/80">
                        <td
                          colSpan={10}
                          className="border-t border-cyan-400/15 p-0 whitespace-normal"
                        >
                          <div className="sticky left-0 w-[calc(100vw-2rem)] max-w-[calc(100vw-2rem)] p-3 sm:p-4 lg:static lg:w-auto lg:max-w-none lg:p-5">
                            <div ref={setInlineDetailHost} />
                          </div>
                        </td>
                      </tr>
                    ) : null}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
          {error && <p className="px-3 py-2 text-sm text-rose-300">{error}</p>}
          {displayRows.length > 0 && (
            <div className="flex items-center justify-between border-t border-white/5 px-3 py-3 text-sm text-slate-300">
              <span>
                Page {page}, showing {displayRows.length} receipts
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  onClick={() => gotoPage(page - 1)}
                  disabled={page === 1 || loading}
                  className="rounded-xl border border-white/10 px-3 py-1 text-xs uppercase tracking-wide text-slate-200 disabled:opacity-40"
                >
                  Prev
                </button>
                <button
                  type="button"
                  onClick={() => gotoPage(page + 1)}
                  disabled={!hasMore || loading}
                  className="rounded-xl border border-white/10 px-3 py-1 text-xs uppercase tracking-wide text-slate-200 disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          )}
        </div>
      </section>
      {adminPaymentVerification ? (
        <div className="fixed inset-0 z-[91] flex items-center justify-center bg-slate-950/80 p-4">
          <div className="w-full max-w-md rounded-3xl border border-emerald-400/30 bg-slate-950 p-6 shadow-2xl">
            <p className="text-xs uppercase tracking-[0.25em] text-emerald-200">Payment verification</p>
            <h3 className="mt-2 text-xl font-semibold text-white">Confirm payment checked</h3>
            <p className="mt-3 text-sm leading-6 text-slate-300">
              Have you verified the {paymentCollectionLabel(adminPaymentVerification.paymentCollectionMethod, adminPaymentVerification.paymentMethod)} payment for {adminPaymentVerification.orderRef || "this receipt"} ({formatCurrency(adminPaymentVerification.total)})?
            </p>
            <p className="mt-3 text-xs leading-5 text-amber-100">This adds an admin verification tick and audit record. It does not create or alter an M-Pesa transaction.</p>
            <div className="mt-6 flex justify-end gap-3">
              <button type="button" onClick={() => setAdminPaymentVerification(null)} disabled={adminPaymentVerificationSaving} className="rounded-xl border border-white/15 px-4 py-2 text-sm text-slate-200 disabled:opacity-50">Cancel</button>
              <button type="button" onClick={() => void confirmAdminPaymentVerification()} disabled={adminPaymentVerificationSaving} className="rounded-xl bg-emerald-400 px-4 py-2 text-sm font-semibold text-slate-950 disabled:opacity-50">{adminPaymentVerificationSaving ? "Verifying…" : "Yes, payment verified"}</button>
            </div>
          </div>
        </div>
      ) : null}
      {mpesaReconciliation ? (
        <div className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/80 p-4">
          <div className="max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-3xl border border-cyan-400/30 bg-slate-950 p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.25em] text-cyan-200">M-Pesa PayBill</p>
                <h3 className="mt-1 text-xl font-semibold text-white">Assign same-day payment</h3>
                <p className="mt-2 text-sm text-slate-300">
                  {mpesaReconciliation.receipt.orderRef || "This receipt"} · Nairobi day {mpesaReconciliation.day || "…"}
                </p>
              </div>
              <button type="button" onClick={() => !mpesaReconciliation.saving && setMpesaReconciliation(null)} className="text-sm text-slate-300 hover:text-white" disabled={mpesaReconciliation.saving}>Close</button>
            </div>
            <p className="mt-4 rounded-xl border border-amber-300/20 bg-amber-300/5 p-3 text-sm text-amber-100">
              {mpesaReconciliation.loading
                ? "Searching unclaimed same-day C2B payments in the receipt’s allowed amount range…"
                : `Choose one unclaimed C2B payment from this receipt’s Nairobi calendar day between ${formatCurrency(mpesaReconciliation.minimumAmount)} and ${formatCurrency(mpesaReconciliation.maximumAmount)}. Saving claims its Safaricom code permanently, so it cannot be assigned to another receipt.`}
            </p>
            <div className="mt-4 space-y-2">
              {mpesaReconciliation.loading ? <p className="py-8 text-center text-slate-400">Loading same-day payments…</p> : null}
              {!mpesaReconciliation.loading && mpesaReconciliation.candidates.length === 0 ? <p className="py-8 text-center text-slate-400">No unclaimed coded M-Pesa payments were received on this day.</p> : null}
              {!mpesaReconciliation.loading && mpesaReconciliation.candidates.map((candidate) => {
                const selected = mpesaReconciliation.selectedId === candidate.id;
                return <button key={candidate.id} type="button" onClick={() => setMpesaReconciliation({ ...mpesaReconciliation, selectedId: candidate.id })} className={`w-full rounded-2xl border p-4 text-left transition ${selected ? "border-emerald-300 bg-emerald-400/10" : "border-white/10 bg-slate-900 hover:border-cyan-300/50"}`}>
                  <div className="flex flex-wrap items-center justify-between gap-2"><span className="font-semibold text-white">{candidate.code}</span><span className="font-semibold text-emerald-300">{formatCurrency(candidate.amount)}</span></div>
                  <p className="mt-1 text-sm text-slate-300">{candidate.payerName || "Payer not supplied"}{candidate.accountReference ? ` · Account: ${candidate.accountReference}` : ""}</p>
                  <p className="mt-1 text-xs text-slate-500">Received {formatDateTime(candidate.paidAt)}</p>
                </button>;
              })}
            </div>
            {!mpesaReconciliation.loading ? (
              <div className="mt-4 rounded-2xl border border-cyan-300/25 bg-cyan-300/5 p-4">
                <p className="text-sm font-semibold text-cyan-100">M-Pesa code missing from the list?</p>
                <p className="mt-1 text-xs leading-5 text-slate-300">After checking the payment, enter its Safaricom transaction code. It will be linked to this receipt once only and will show the green tick.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <input
                    value={mpesaReconciliation.manualCode}
                    onChange={(event) => setMpesaReconciliation({ ...mpesaReconciliation, manualCode: event.target.value.toUpperCase().replace(/[^A-Z0-9]/g, "") })}
                    placeholder="e.g. ULH3K7C9HI"
                    maxLength={20}
                    disabled={mpesaReconciliation.saving}
                    className="min-w-0 flex-1 rounded-xl border border-white/15 bg-slate-950 px-3 py-2 font-mono text-sm uppercase text-white placeholder:text-slate-500"
                    aria-label="Safaricom transaction code"
                  />
                  <button type="button" onClick={() => void saveManualMpesaCode()} disabled={!mpesaReconciliation.manualCode.trim() || mpesaReconciliation.saving} className="rounded-xl border border-cyan-300/50 px-4 py-2 text-sm font-semibold text-cyan-100 hover:bg-cyan-300/10 disabled:cursor-not-allowed disabled:opacity-50">Save code</button>
                </div>
              </div>
            ) : null}
            <div className="mt-5 flex justify-end gap-3">
              <button type="button" onClick={() => setMpesaReconciliation(null)} disabled={mpesaReconciliation.saving} className="rounded-xl border border-white/15 px-4 py-2 text-sm text-slate-200 disabled:opacity-50">Cancel</button>
              <button type="button" onClick={() => void saveMpesaReconciliation()} disabled={!mpesaReconciliation.selectedId || mpesaReconciliation.loading || mpesaReconciliation.saving} className="rounded-xl bg-emerald-400 px-4 py-2 text-sm font-semibold text-slate-950 disabled:cursor-not-allowed disabled:opacity-50">{mpesaReconciliation.saving ? "Saving…" : "Save payment assignment"}</button>
            </div>
          </div>
        </div>
      ) : null}
      {drawerOpen && inlineDetailHost
        ? createPortal(
            <div className="rounded-[24px] border border-white/10 bg-[linear-gradient(180deg,rgba(15,23,42,.98),rgba(2,6,23,.98))] p-4 text-slate-100 shadow-[0_24px_80px_rgba(0,0,0,.35)] sm:p-5">
              <div className="flex items-center justify-between">
                <div>
                  <p className="text-xs uppercase tracking-[0.2em] text-slate-500">
                    Receipt detail
                  </p>
                  <div className="mt-1 flex flex-wrap items-center gap-2">
                    <h2 className="text-xl font-semibold text-white">
                      {selected?.orderRef || selected?.id}
                    </h2>
                    {allowEdit && selected?.id ? (
                      <>
                        <button
                          type="button"
                          onClick={openBuyingPriceEditor}
                          disabled={detailLoading || itemsWithCost.length === 0}
                          className="rounded-full border border-cyan-500/40 bg-cyan-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-cyan-100 hover:bg-cyan-500/20 disabled:opacity-50"
                        >
                          Edit buying prices
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            void handleRecalculateReceiptCosts(selected.id)
                          }
                          disabled={recalculatingReceiptId === selected.id}
                          className="rounded-full border border-emerald-500/40 bg-emerald-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-[0.18em] text-emerald-200 hover:bg-emerald-500/20 disabled:opacity-50"
                        >
                          {recalculatingReceiptId === selected.id
                            ? "Recalculating..."
                            : "Use catalogue cost"}
                        </button>
                      </>
                    ) : null}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={closeDrawer}
                  className="rounded-full border border-white/10 px-3 py-1 text-sm text-slate-300 hover:bg-white/10"
                >
                  Close
                </button>
              </div>
              {detailLoading && (
                <p className="mt-6 text-sm text-slate-400">
                  Loading details...
                </p>
              )}
              {!detailLoading && detail?.receipt && (
                <div className="mt-6 space-y-4">
                  <div className="rounded-2xl border border-white/5 bg-slate-900/60 p-4 text-sm">
                    {(() => {
                      const customerProfileHref = buildAdminCustomerProfileHref(
                        {
                          phone:
                            detail.receipt.order?.customerPhone ||
                            detail.receipt.data?.customerPhone ||
                            null,
                          displayName:
                            detail.receipt.order?.customerName ||
                            detail.receipt.data?.customerName ||
                            null,
                        },
                      );
                      return (
                        <>
                          <div className="flex flex-wrap gap-4 text-slate-300">
                            <div>
                              <p className="text-xs text-slate-500">Customer</p>
                              <p className="text-base text-white">
                                <Link
                                  href={customerProfileHref}
                                  className="transition hover:text-cyan-200"
                                >
                                  {detail.receipt.order?.customerName ||
                                    detail.receipt.data?.customerName ||
                                    "Walk-in"}
                                </Link>
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-slate-500">
                                Served by
                              </p>
                              <p>
                                {detail.receipt.order?.attendant?.name ||
                                  selected?.attendantName ||
                                  "-"}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-slate-500">Created</p>
                              <p>
                                {formatDateTime(detail.receipt.generatedAt)}
                              </p>
                            </div>
                            <div>
                              <p className="text-xs text-slate-500">Doc type</p>
                              <p>{detail.receipt.docType}</p>
                            </div>
                          </div>
                          <div className="mt-3">
                            <Link
                              href={customerProfileHref}
                              className="inline-flex rounded-full border border-cyan-400/20 bg-cyan-400/10 px-3 py-1.5 text-xs font-semibold text-cyan-100 transition hover:border-cyan-300/30 hover:bg-cyan-400/15"
                            >
                              Open customer profile
                            </Link>
                          </div>
                        </>
                      );
                    })()}
                    <div className="mt-4 rounded-xl border border-white/5 bg-slate-950/40 p-3 text-sm">
                      <div className="flex flex-wrap gap-4">
                        <div>
                          <p className="text-xs text-slate-500">Subtotal</p>
                          <p className="font-semibold text-white">
                            {formatCurrency(detail.receipt.totals?.subtotal)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Tax</p>
                          <p className="font-semibold text-white">
                            {formatCurrency(detail.receipt.totals?.tax)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Discount</p>
                          <p className="font-semibold text-white">
                            {formatCurrency(detail.receipt.discount)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Total</p>
                          <p className="text-lg font-semibold text-emerald-300">
                            {formatCurrency(detail.receipt.totals?.total)}
                          </p>
                        </div>
                      </div>
                      <div className="mt-3 flex flex-wrap gap-4 text-sm text-slate-300">
                        <div>
                          <p className="text-xs text-slate-500">Buying total</p>
                          <p className="font-semibold text-white">
                            {formatCurrency(supportBuyingTotal)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">
                            POS commission
                          </p>
                          <p className="font-semibold text-white">
                            {formatCurrency(posCommissionTotal)}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            Earned {formatCurrency(earnedPosCommissionTotal)}{" "}
                            {manualPosCommissionAmount > 0
                              ? `+ Manual ${formatCurrency(manualPosCommissionAmount)}`
                              : ""}
                          </p>
                          {allowEdit && (
                            <div className="mt-1 flex flex-wrap gap-2">
                              <button
                                type="button"
                                onClick={openCommissionEditor}
                                className="rounded-lg border border-white/15 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-slate-100 hover:bg-white/10"
                              >
                                {manualPosCommissionAmount > 0 ? "Edit" : "Add"}
                              </button>
                              {manualPosCommissionAmount > 0 && (
                                <button
                                  type="button"
                                  onClick={() => void deleteManualCommission()}
                                  disabled={commissionSaving}
                                  className="rounded-lg border border-rose-500/40 px-2 py-1 text-[11px] font-semibold uppercase tracking-wide text-rose-200 hover:bg-rose-500/20 disabled:opacity-50"
                                >
                                  Delete
                                </button>
                              )}
                            </div>
                          )}
                          {allowEdit && commissionEditorOpen && (
                            <div className="mt-2 rounded-lg border border-emerald-500/30 bg-emerald-500/5 p-2">
                              <p className="text-[10px] uppercase tracking-wide text-emerald-200">
                                Manual POS commission
                              </p>
                              <div className="mt-2 flex flex-wrap items-center gap-2">
                                <input
                                  type="number"
                                  min="0"
                                  step="1"
                                  value={commissionInput}
                                  onChange={(e) =>
                                    setCommissionInput(e.target.value)
                                  }
                                  className="w-32 rounded-lg border border-white/15 bg-slate-950/60 px-2 py-1 text-xs text-white"
                                  placeholder="Amount"
                                />
                                <button
                                  type="button"
                                  onClick={() => void saveManualCommission()}
                                  disabled={commissionSaving}
                                  className="rounded-lg bg-emerald-500 px-2 py-1 text-xs font-semibold text-black disabled:opacity-50"
                                >
                                  {commissionSaving ? "Saving..." : "Save"}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setCommissionEditorOpen(false);
                                    setCommissionInput("");
                                  }}
                                  disabled={commissionSaving}
                                  className="rounded-lg border border-white/15 px-2 py-1 text-xs text-slate-100 disabled:opacity-50"
                                >
                                  Cancel
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">Profit</p>
                          <p className={`text-lg font-semibold ${profitColor}`}>
                            {canShowReceiptProfit
                              ? formatCurrency(profitAmount)
                              : "Awaiting cost data"}
                          </p>
                        </div>
                      </div>
                    </div>
                    {detail.receipt.docType === "LAYAWAY" && (
                      <p className="mt-2 text-xs text-amber-300">
                        Balance:{" "}
                        {formatCurrency(
                          detail.receipt.totals?.balance ??
                            detail.receipt.order?.layawayPlan?.balance,
                        )}
                      </p>
                    )}
                  </div>

                  {allowEdit && buyingPriceEditorOpen && (
                    <section className="rounded-2xl border border-cyan-400/30 bg-cyan-400/5 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="text-xs font-semibold uppercase tracking-[0.2em] text-cyan-200">
                            Edit buying prices
                          </p>
                          <p className="mt-1 text-xs leading-5 text-slate-400">
                            Choose one total cost for the complete receipt or
                            enter unit costs per item. Selling prices will not
                            change.
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => setBuyingPriceEditorOpen(false)}
                          disabled={buyingPriceSaving}
                          className="rounded-lg border border-white/10 px-2 py-1 text-xs text-slate-300 disabled:opacity-50"
                        >
                          Cancel
                        </button>
                      </div>
                      <div className="mt-4 grid grid-cols-2 gap-2 rounded-xl border border-white/10 bg-slate-950/40 p-1.5">
                        <button
                          type="button"
                          onClick={() => setBuyingPriceMode("TOTAL")}
                          className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${buyingPriceMode === "TOTAL" ? "bg-cyan-300 text-slate-950" : "text-slate-300 hover:bg-white/5"}`}
                        >
                          Price all at once
                        </button>
                        <button
                          type="button"
                          onClick={() => setBuyingPriceMode("ITEMS")}
                          className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${buyingPriceMode === "ITEMS" ? "bg-cyan-300 text-slate-950" : "text-slate-300 hover:bg-white/5"}`}
                        >
                          Price item by item
                        </button>
                      </div>
                      {buyingPriceMode === "TOTAL" ? (
                        <label className="mt-4 block rounded-xl border border-cyan-400/20 bg-slate-950/50 p-4">
                          <span className="block text-sm font-semibold text-white">
                            Total buying price for the complete receipt
                          </span>
                          <span className="mt-1 block text-xs leading-5 text-slate-400">
                            Enter one combined cost covering every product,
                            service, transport, and installation line.
                          </span>
                          <span className="relative mt-3 block">
                            <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">
                              KES
                            </span>
                            <input
                              type="number"
                              min="0.01"
                              step="0.01"
                              inputMode="decimal"
                              value={buyingTotalDraft}
                              onChange={(event) =>
                                setBuyingTotalDraft(event.target.value)
                              }
                              className="w-full rounded-lg border border-white/15 bg-slate-950 py-3 pl-11 pr-3 text-right text-base font-semibold text-white outline-none focus:border-cyan-400"
                              aria-label="Total buying price for the complete receipt"
                              autoFocus
                            />
                          </span>
                        </label>
                      ) : (
                        <div className="mt-4 space-y-3">
                          {itemsWithCost.map((item) => (
                            <label
                              key={item.id}
                              className="grid gap-2 rounded-xl border border-white/10 bg-slate-950/50 p-3 sm:grid-cols-[1fr_150px] sm:items-center"
                            >
                              <span>
                                <span className="block text-sm font-semibold text-white">
                                  {item.displayName || "Item"}
                                </span>
                                <span className="text-xs text-slate-500">
                                  Qty {Math.max(1, Number(item.quantity ?? 1))}{" "}
                                  · Selling {formatCurrency(item.sellingPrice)}
                                </span>
                              </span>
                              <span className="relative block">
                                <span className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-xs text-slate-500">
                                  KES
                                </span>
                                <input
                                  type="number"
                                  min="0"
                                  step="0.01"
                                  inputMode="decimal"
                                  value={buyingPriceDraft[item.id] ?? ""}
                                  onChange={(event) =>
                                    setBuyingPriceDraft((current) => ({
                                      ...current,
                                      [item.id]: event.target.value,
                                    }))
                                  }
                                  className="w-full rounded-lg border border-white/15 bg-slate-950 py-2 pl-11 pr-3 text-right text-sm font-semibold text-white outline-none focus:border-cyan-400"
                                  aria-label={`Buying price for ${item.displayName || "item"}`}
                                />
                              </span>
                            </label>
                          ))}
                        </div>
                      )}
                      <div className="mt-4 grid grid-cols-2 gap-3 rounded-xl border border-white/10 bg-slate-950/40 p-3 text-sm">
                        <div>
                          <p className="text-xs text-slate-500">
                            New buying total
                          </p>
                          <p className="font-semibold text-white">
                            {formatCurrency(buyingPricePreview)}
                          </p>
                        </div>
                        <div>
                          <p className="text-xs text-slate-500">
                            Estimated profit
                          </p>
                          <p
                            className={`font-semibold ${profitPreview >= 0 ? "text-emerald-300" : "text-rose-300"}`}
                          >
                            {formatCurrency(profitPreview)}
                          </p>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void saveBuyingPrices()}
                        disabled={buyingPriceSaving}
                        className="mt-4 w-full rounded-xl bg-cyan-300 px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-cyan-200 disabled:opacity-50"
                      >
                        {buyingPriceSaving
                          ? "Saving and recalculating..."
                          : buyingPriceMode === "TOTAL"
                            ? "Save total cost and recalculate profit"
                            : "Save item prices and recalculate profit"}
                      </button>
                    </section>
                  )}

                  {detail.receipt.data?.podDelivery && (
                    <div className="rounded-2xl border border-yellow-500/40 bg-yellow-500/5 p-4 text-sm text-yellow-100">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-xs uppercase tracking-[0.3em] text-yellow-300">
                          POD{" "}
                          {formatBadgeLabel(
                            detail.receipt.data.podDelivery.status,
                          )}
                        </p>
                        <span className="text-[11px] text-yellow-200">
                          SMS & customer notification history
                        </span>
                      </div>
                      {detail.receipt.data.podDelivery.note && (
                        <p className="mt-2 text-sm text-white">
                          {detail.receipt.data.podDelivery.note}
                        </p>
                      )}
                      {detail.receipt.data.podDelivery.createdAt && (
                        <p className="mt-2 text-[11px] text-yellow-200">
                          Created{" "}
                          {formatDateTime(
                            detail.receipt.data.podDelivery.createdAt,
                          )}
                        </p>
                      )}
                      {detail.receipt.data.podDelivery.evidenceUrl && (
                        <a
                          href={detail.receipt.data.podDelivery.evidenceUrl}
                          target="_blank"
                          rel="noreferrer"
                          className="mt-3 inline-block font-semibold text-cyan-200 underline"
                        >
                          View delivery / return evidence
                        </a>
                      )}
                      <div className="mt-4 border-t border-yellow-500/20 pt-3">
                        <p className="text-xs font-semibold uppercase tracking-[0.2em] text-yellow-200">
                          Customer messages sent
                        </p>
                        {(detail.customerNotifications ?? []).length ? (
                          <div className="mt-2 space-y-2">
                            {(detail.customerNotifications ?? []).map((notification) => (
                              <div
                                key={notification.id}
                                className="rounded-xl border border-white/10 bg-slate-950/40 px-3 py-2 text-xs text-slate-200"
                              >
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-semibold text-white">
                                    {formatBadgeLabel(notification.channel)} · {formatBadgeLabel(notification.eventType)}
                                  </span>
                                  <span className={getStatusBadgeClass(notification.status)}>
                                    {formatBadgeLabel(notification.status)}
                                  </span>
                                </div>
                                <p className="mt-1 text-slate-300">
                                  To {notification.recipientAddress} · {notification.sentAt ? `Sent ${formatDateTime(notification.sentAt)}` : `Created ${formatDateTime(notification.createdAt)}`}
                                </p>
                                {notification.status === "FAILED" && notification.errorMessage ? (
                                  <p className="mt-1 text-rose-300">Failed: {notification.errorMessage}</p>
                                ) : null}
                              </div>
                            ))}
                          </div>
                        ) : (
                          <p className="mt-2 text-xs text-slate-400">
                            No POD customer messages have been sent yet.
                          </p>
                        )}
                      </div>
                    </div>
                  )}

                  {(() => {
                    const projectFlow = readReceiptProjectFlow(
                      detail.receipt.data?.projectFlow,
                    );
                    if (!projectFlow || !projectEditor) return null;
                    return (
                      <div className="rounded-2xl border border-cyan-500/30 bg-cyan-500/5 p-4 text-sm text-cyan-100">
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div>
                            <p className="text-xs uppercase tracking-[0.3em] text-cyan-200">
                              Project receipt
                            </p>
                            <p className="mt-1 text-sm text-white">
                              {formatProjectStageLabel(projectFlow.stage)} ·{" "}
                              {formatProjectPaymentTermLabel(
                                projectFlow.paymentTerm,
                              )}
                            </p>
                          </div>
                          <div className="rounded-full border border-cyan-400/30 bg-cyan-500/10 px-3 py-1 text-[11px] font-semibold uppercase tracking-[0.2em] text-cyan-100">
                            {projectFlow.paymentStatus.replace(/_/g, " ")}
                          </div>
                        </div>
                        <div className="mt-4 grid gap-3 sm:grid-cols-2">
                          <label className="text-xs uppercase tracking-wide text-cyan-200/80">
                            Stage
                            <select
                              value={projectEditor.stage}
                              onChange={(e) =>
                                setProjectEditor((current) =>
                                  current
                                    ? {
                                        ...current,
                                        stage: e.target
                                          .value as ReceiptProjectStage,
                                      }
                                    : current,
                                )
                              }
                              className="mt-1 w-full rounded-xl border border-cyan-400/20 bg-slate-950/70 px-3 py-2 text-sm text-white"
                            >
                              {(
                                [
                                  "RECEIPT_CREATED",
                                  "PROJECT_SCHEDULED",
                                  "PROJECT_IN_PROGRESS",
                                  "PROJECT_INSTALLED",
                                  "COMPLETED_POSTED",
                                ] as const
                              ).map((option) => (
                                <option key={option} value={option}>
                                  {formatProjectStageLabel(option)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="text-xs uppercase tracking-wide text-cyan-200/80">
                            Payment position
                            <select
                              value={projectEditor.paymentTerm}
                              onChange={(e) =>
                                setProjectEditor((current) =>
                                  current
                                    ? {
                                        ...current,
                                        paymentTerm: e.target
                                          .value as ReceiptProjectPaymentTerm,
                                      }
                                    : current,
                                )
                              }
                              className="mt-1 w-full rounded-xl border border-cyan-400/20 bg-slate-950/70 px-3 py-2 text-sm text-white"
                            >
                              {(
                                [
                                  "FULL_BEFORE_INSTALLATION",
                                  "DEPOSIT_AND_BALANCE",
                                  "FULL_AFTER_INSTALLATION",
                                ] as const
                              ).map((option) => (
                                <option key={option} value={option}>
                                  {formatProjectPaymentTermLabel(option)}
                                </option>
                              ))}
                            </select>
                          </label>
                          <label className="text-xs uppercase tracking-wide text-cyan-200/80">
                            Installation date
                            <input
                              type="date"
                              value={projectEditor.scheduledDate}
                              onChange={(e) =>
                                setProjectEditor((current) =>
                                  current
                                    ? {
                                        ...current,
                                        scheduledDate: e.target.value,
                                      }
                                    : current,
                                )
                              }
                              className="mt-1 w-full rounded-xl border border-cyan-400/20 bg-slate-950/70 px-3 py-2 text-sm text-white"
                            />
                          </label>
                          {projectEditor.paymentTerm ===
                          "DEPOSIT_AND_BALANCE" ? (
                            <>
                              <label className="text-xs uppercase tracking-wide text-cyan-200/80">
                                Deposit type
                                <select
                                  value={projectEditor.depositType}
                                  onChange={(e) =>
                                    setProjectEditor((current) =>
                                      current
                                        ? {
                                            ...current,
                                            depositType: e.target
                                              .value as ReceiptProjectDepositType,
                                            depositValue:
                                              e.target.value === "AMOUNT"
                                                ? current.depositType ===
                                                  "AMOUNT"
                                                  ? current.depositValue
                                                  : "5000"
                                                : current.depositType ===
                                                    "PERCENT"
                                                  ? current.depositValue
                                                  : "30",
                                          }
                                        : current,
                                    )
                                  }
                                  className="mt-1 w-full rounded-xl border border-cyan-400/20 bg-slate-950/70 px-3 py-2 text-sm text-white"
                                >
                                  <option value="PERCENT">Percentage</option>
                                  <option value="AMOUNT">Fixed amount</option>
                                </select>
                              </label>
                              <label className="text-xs uppercase tracking-wide text-cyan-200/80">
                                {projectEditor.depositType === "AMOUNT"
                                  ? "Deposit amount (Ksh)"
                                  : "Deposit percentage"}
                                <input
                                  type="number"
                                  min={0}
                                  max={
                                    projectEditor.depositType === "AMOUNT"
                                      ? undefined
                                      : 100
                                  }
                                  value={projectEditor.depositValue}
                                  onChange={(e) =>
                                    setProjectEditor((current) =>
                                      current
                                        ? {
                                            ...current,
                                            depositValue: e.target.value,
                                          }
                                        : current,
                                    )
                                  }
                                  className="mt-1 w-full rounded-xl border border-cyan-400/20 bg-slate-950/70 px-3 py-2 text-sm text-white"
                                />
                              </label>
                            </>
                          ) : null}
                        </div>
                        <div className="mt-4 grid gap-2 rounded-2xl border border-white/10 bg-slate-950/50 px-4 py-3 text-xs text-slate-200 sm:grid-cols-2">
                          <div>
                            Project value:{" "}
                            {formatCurrency(projectFlow.projectValue)}
                          </div>
                          <div>
                            Total paid:{" "}
                            {formatCurrency(projectFlow.totalPaidAmount)}
                          </div>
                          <div>
                            Required deposit:{" "}
                            {formatCurrency(projectFlow.depositRequiredAmount)}
                          </div>
                          <div>
                            Deposit pending:{" "}
                            {formatCurrency(projectFlow.depositPendingAmount)}
                          </div>
                          <div>
                            Balance expected:{" "}
                            {formatCurrency(projectFlow.balanceExpectedAmount)}
                          </div>
                          <div>
                            Balance pending:{" "}
                            {formatCurrency(projectFlow.balancePendingAmount)}
                          </div>
                          <div>
                            Remaining unpaid:{" "}
                            {formatCurrency(projectFlow.remainingAmount)}
                          </div>
                        </div>
                        <div className="mt-4 flex flex-wrap gap-2">
                          <button
                            type="button"
                            onClick={() =>
                              saveProjectFlow(detail.receipt.id, {
                                stage: projectEditor.stage,
                                paymentTerm: projectEditor.paymentTerm,
                                depositType: projectEditor.depositType,
                                depositValue: Number(
                                  projectEditor.depositValue || 0,
                                ),
                                depositPaidAmount: Number(
                                  projectEditor.depositPaidAmount || 0,
                                ),
                                depositPaymentMethod:
                                  projectEditor.depositPaymentMethod,
                                depositReference:
                                  projectEditor.depositReference || null,
                                balancePaidAmount: Number(
                                  projectEditor.balancePaidAmount || 0,
                                ),
                                balancePaymentMethod:
                                  projectEditor.balancePaymentMethod,
                                balanceReference:
                                  projectEditor.balanceReference || null,
                                scheduledDate:
                                  projectEditor.scheduledDate || null,
                                internalNotes:
                                  projectEditor.internalNotes || null,
                                paymentNotes:
                                  projectEditor.paymentNotes || null,
                              })
                            }
                            disabled={projectActionId === detail.receipt.id}
                            className="rounded-xl border border-cyan-400/40 bg-cyan-500/15 px-4 py-2 text-sm font-semibold text-cyan-100 hover:bg-cyan-500/25 disabled:opacity-50"
                          >
                            {projectActionId === detail.receipt.id
                              ? "Saving..."
                              : "Save project details"}
                          </button>
                          {projectFlow.stage !== "COMPLETED_POSTED" &&
                            projectFlow.stage !== "CANCELLED" && (
                            <button
                              type="button"
                              onClick={() =>
                                saveProjectFlow(detail.receipt.id, {
                                  stage:
                                    projectFlow.stage === "RECEIPT_CREATED"
                                      ? "PROJECT_SCHEDULED"
                                      : projectFlow.stage ===
                                          "PROJECT_SCHEDULED"
                                        ? "PROJECT_IN_PROGRESS"
                                        : projectFlow.stage ===
                                            "PROJECT_IN_PROGRESS"
                                          ? "PROJECT_INSTALLED"
                                          : "COMPLETED_POSTED",
                                })
                              }
                              disabled={projectActionId === detail.receipt.id}
                              className="rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-4 py-2 text-sm font-semibold text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50"
                            >
                              {projectActionId === detail.receipt.id
                                ? "Saving..."
                                : projectFlow.stage === "RECEIPT_CREATED"
                                  ? "Confirm and schedule"
                                  : projectFlow.stage === "PROJECT_SCHEDULED"
                                    ? "Start project progress"
                                    : projectFlow.stage ===
                                        "PROJECT_IN_PROGRESS"
                                      ? "Mark project installed"
                                      : "Mark project completed"}
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })()}

                  <div className="rounded-2xl border border-white/5 bg-slate-900/40 p-4">
                    <p className="text-xs uppercase tracking-wide text-slate-400">
                      Items
                    </p>
                    <div className="mt-3 space-y-2">
                      {itemsWithCost.map((item) => {
                        const quantity = Math.max(
                          1,
                          Number(item.quantity ?? 1),
                        );
                        const sellingPrice = Number(item.sellingPrice ?? 0);
                        const lineTotal = sellingPrice * quantity;
                        const unitCost = item.buyingPrice;
                        const totalCost =
                          unitCost !== null ? unitCost * quantity : null;
                        const lineProfit =
                          totalCost !== null ? lineTotal - totalCost : null;
                        const profitLabelClass =
                          lineProfit === null
                            ? "text-slate-400"
                            : lineProfit >= 0
                              ? "text-emerald-300"
                              : "text-rose-300";

                        return (
                          <div
                            key={item.id}
                            className="flex items-center justify-between rounded-xl border border-white/5 px-3 py-2 text-sm"
                          >
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                {item.product?.shopHref ? (
                                  <Link
                                    href={item.product.shopHref}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="font-semibold text-white underline-offset-4 hover:text-emerald-200 hover:underline"
                                  >
                                    {item.displayName || "Item"}
                                  </Link>
                                ) : (
                                  <p className="font-semibold text-white">
                                    {item.displayName || "Item"}
                                  </p>
                                )}
                                {item.product?.adminEditHref && (
                                  <Link
                                    href={item.product.adminEditHref}
                                    target="_blank"
                                    rel="noreferrer"
                                    className="rounded-lg border border-cyan-400/30 px-2 py-0.5 text-[11px] font-semibold uppercase tracking-wide text-cyan-200 hover:bg-cyan-400/10"
                                  >
                                    Edit
                                  </Link>
                                )}
                              </div>
                              <p className="text-xs text-slate-400 flex flex-wrap gap-2">
                                <span>Qty {quantity.toLocaleString()}</span>
                                <span>
                                  Selling {formatCurrency(sellingPrice)}
                                </span>
                                <span>
                                  Cost{" "}
                                  {unitCost !== null
                                    ? formatCurrency(unitCost)
                                    : "N/A"}
                                </span>
                                {lineProfit !== null ? (
                                  <span className={profitLabelClass}>
                                    Profit {formatCurrency(lineProfit)}
                                  </span>
                                ) : (
                                  <span className="text-slate-400">
                                    Profit N/A
                                  </span>
                                )}
                                {item.serial && <span>SN {item.serial}</span>}
                              </p>
                            </div>
                            <p className="font-semibold text-emerald-300">
                              {formatCurrency(lineTotal)}
                            </p>
                          </div>
                        );
                      })}
                      {itemsWithCost.length === 0 && (
                        <p className="text-sm text-slate-400">
                          No items recorded.
                        </p>
                      )}
                    </div>
                  </div>

                  {hasSupportItems && (
                    <div className="rounded-2xl border border-white/5 bg-slate-900/60 p-4 text-sm">
                      <p className="text-xs uppercase tracking-wide text-slate-400">
                        Support buying costs
                      </p>
                      <div className="mt-3 space-y-2">
                        {detail.supportItems?.map((support) => (
                          <div
                            key={support.id}
                            className="flex items-center justify-between rounded-xl border border-white/5 bg-slate-950/40 px-3 py-2"
                          >
                            <div>
                              <p className="font-semibold text-white">
                                {support.productName || "Support entry"}
                              </p>
                              <p className="text-xs text-slate-500">
                                Captured via support ledger
                              </p>
                            </div>
                            <p className="text-sm font-semibold text-emerald-300">
                              {support.buyingPrice !== null
                                ? formatCurrency(support.buyingPrice)
                                : "-"}
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <Link
                      href={`/receipts/${detail.receipt.id}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-100 hover:bg-white/10"
                    >
                      Open printable
                    </Link>
                    {selected && (
                      <button
                        type="button"
                        onClick={() => void downloadReceiptById(selected)}
                        className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-100 hover:bg-white/10"
                      >
                        Download receipt
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleSend("email")}
                      disabled={sendingChannel === "email"}
                      className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-100 hover:bg-white/10 disabled:opacity-50"
                    >
                      {sendingChannel === "email" ? "Sending..." : "Send email"}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSend("whatsapp")}
                      disabled={sendingChannel === "whatsapp"}
                      className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-100 hover:bg-white/10 disabled:opacity-50"
                    >
                      {sendingChannel === "whatsapp"
                        ? "Sending..."
                        : "Send WhatsApp"}
                    </button>
                    <CustomerSmsComposer
                      customerName={selected?.customerName}
                      customerPhone={selected?.customerPhone}
                      entityType="RECEIPT"
                      entityId={detail.receipt.id}
                      reference={selected?.orderRef}
                      className="rounded-xl border border-cyan-400/40 bg-cyan-400/10 px-4 py-2 text-sm font-semibold text-cyan-100 hover:bg-cyan-400/20"
                    />
                    {detail.receipt.data?.podDelivery && (
                      <button
                        type="button"
                        onClick={() =>
                          sendReceiptById(detail.receipt.id, "whatsapp")
                        }
                        disabled={sendingChannel === "whatsapp"}
                        className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-100 hover:bg-white/10 disabled:opacity-50"
                      >
                        Resend POD
                      </button>
                    )}
                    {detail.receipt.data?.podDelivery && ["pending", "dispatched"].includes(String(detail.receipt.data.podDelivery.status ?? "").toLowerCase()) && (
                      <button type="button" onClick={() => void correctPodPickupStation(detail.receipt.id)} disabled={podActionId === detail.receipt.id} className="rounded-xl border border-sky-500/70 bg-sky-500/15 px-4 py-2 text-sm font-semibold text-sky-100 hover:bg-sky-500/30 disabled:opacity-50">
                        {podActionId === detail.receipt.id ? "Saving..." : "Set Speedaf pickup station"}
                      </button>
                    )}
                    {detail.receipt.data?.podDelivery && ["pending", "dispatched"].includes(String(detail.receipt.data.podDelivery.status ?? "").toLowerCase()) && (
                      <button type="button" onClick={() => void addPodDeliveryFeeAndDispatch(detail.receipt.id, detail.receipt.data.podDelivery.deliveryFee)} disabled={podActionId === detail.receipt.id} className="rounded-xl border border-emerald-500/70 bg-emerald-500/15 px-4 py-2 text-sm font-semibold text-emerald-100 hover:bg-emerald-500/30 disabled:opacity-50">
                        {podActionId === detail.receipt.id ? "Saving..." : detail.receipt.data.podDelivery.deliveryFee == null ? "Add delivery fee & dispatch" : "Edit delivery fee"}
                      </button>
                    )}
                    {["dispatched", "ready_for_outcome"].includes(String(detail.receipt.data?.podDelivery?.status ?? "").toLowerCase()) && (
                      <button
                        type="button"
                        onClick={() => openPodOutcome(detail.receipt.id, Boolean(detail.receipt.data?.podDelivery?.directDelivery))}
                        disabled={podActionId === detail.receipt.id}
                        className="rounded-xl border border-yellow-500/70 bg-yellow-500/20 px-4 py-2 text-sm font-semibold text-yellow-100 hover:bg-yellow-500/40 disabled:opacity-50"
                      >
                        {podActionId === detail.receipt.id
                          ? "Processing..."
                          : "Record POD outcome"}
                      </button>
                    )}
                    {allowEdit && (
                      <button
                        type="button"
                        onClick={() =>
                          selected?.id &&
                          void handleRecalculateReceiptCosts(selected.id)
                        }
                        disabled={
                          !selected?.id ||
                          recalculatingReceiptId === selected?.id
                        }
                        className="rounded-xl border border-emerald-500/70 bg-emerald-500/15 px-4 py-2 text-sm font-semibold text-emerald-100 hover:bg-emerald-500/25 disabled:opacity-50"
                      >
                        {recalculatingReceiptId === selected?.id
                          ? "Recalculating..."
                          : "Recalculate buying price"}
                      </button>
                    )}
                    {allowEdit && (
                      <button
                        type="button"
                        onClick={openEditModal}
                        className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-black hover:brightness-95"
                      >
                        Edit receipt
                      </button>
                    )}
                    {allowEdit && (
                      <button
                        type="button"
                        onClick={handleDeleteReceipt}
                        disabled={deleting}
                        className="rounded-xl bg-rose-500 px-4 py-2 text-sm font-semibold text-white hover:brightness-95 disabled:opacity-60"
                      >
                        {deleting
                          ? "Cancelling..."
                          : "Cancel & reverse calculations"}
                      </button>
                    )}
                  </div>

                  {detail.receipt.notes && (
                    <div className="rounded-2xl border border-white/5 bg-slate-900/60 p-3 text-sm">
                      <div className="flex items-center justify-between">
                        <p className="text-xs uppercase tracking-wide text-slate-400">
                          Notes
                        </p>
                        {/* Toggle lives here to let admins preview formatting */}
                        <div className="no-print">
                          {/* dynamic import not necessary; component is client side */}
                          {/* eslint-disable-next-line @typescript-eslint/ban-ts-comment */}
                          {/* @ts-ignore-next-line */}
                          <RichFormattingToggle />
                        </div>
                      </div>
                      {/* eslint-disable-next-line @typescript-eslint/ban-ts-comment */}
                      {/* @ts-ignore-next-line */}
                      <MarkdownRendererClient mdText={detail.receipt.notes} />
                    </div>
                  )}
                </div>
              )}
            </div>,
            inlineDetailHost,
          )
        : null}
      <PodOutcomeModal
        draft={podOutcome}
        processing={podActionId === podOutcome?.receiptId}
        onChange={(patch) =>
          setPodOutcome((current) =>
            current ? { ...current, ...patch } : current,
          )
        }
        onClose={() => setPodOutcome(null)}
        onSubmit={() => {
          if (podOutcome) void finalizePodOutcome(podOutcome);
        }}
      />
      <PodDispatchModal
        draft={podDispatch}
        processing={podActionId === podDispatch?.receiptId}
        onChange={(patch) => setPodDispatch((current) => current ? { ...current, ...patch } : current)}
        onClose={() => { if (!podActionId) setPodDispatch(null); }}
        onSubmit={() => void submitPodDeliveryFee()}
      />
      <EditModal
        open={editState.open}
        draft={editState.draft}
        staffList={staffList}
        saving={editState.saving}
        onClose={() =>
          setEditState({ open: false, draft: null, saving: false })
        }
        onDraftChange={updateDraft}
        onSave={handleSaveEdit}
      />
      <CancellationModal
        draft={cancellation}
        processing={deleting}
        onChange={(patch) =>
          setCancellation((current) => current ? { ...current, ...patch } : current)
        }
        onClose={() => setCancellation(null)}
        onSubmit={() => void submitCancellation()}
      />
    </main>
  );
}

function PodDispatchModal({ draft, processing, onChange, onClose, onSubmit }: {
  draft: PodDispatchDraft | null;
  processing: boolean;
  onChange: (patch: Partial<PodDispatchDraft>) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  if (!draft) return null;
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-4" role="dialog" aria-modal="true" aria-label="Dispatch POD order">
      <section className="max-h-[90vh] w-full max-w-xl overflow-y-auto rounded-2xl border border-slate-700 bg-slate-950 p-6 text-slate-100 shadow-2xl">
        <div className="flex items-start justify-between gap-4"><div><p className="text-xs font-bold uppercase tracking-[.2em] text-emerald-300">POD dispatch</p><h2 className="mt-1 text-xl font-semibold">Record delivery fee and Speedaf evidence</h2><p className="mt-2 text-sm text-slate-400">Enter the tracking number manually from the printed label. Uploading receipts is optional evidence and never changes that number.</p></div><button type="button" onClick={onClose} disabled={processing} className="rounded-lg border border-white/15 px-3 py-1 text-sm disabled:opacity-50">Close</button></div>
        <div className="mt-5 space-y-4">
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-300">Delivery fee (KES)<input type="number" min="0" step="1" value={draft.amount} onChange={(event) => onChange({ amount: event.target.value })} className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-base" placeholder="0" /></label>
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-300">Speedaf tracking number <span className="text-rose-300">(required)</span><input value={draft.trackingNumbers} onChange={(event) => onChange({ trackingNumbers: event.target.value })} className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-base" placeholder="Enter from the Speedaf label; separate multiple numbers with commas" /></label>
          <label className="block text-xs font-semibold uppercase tracking-wide text-slate-300">Speedaf receipt evidence <span className="normal-case text-slate-400">(optional; image or PDF, one or more)</span><input type="file" accept="image/*,.pdf" multiple onChange={(event) => onChange({ evidenceFiles: Array.from(event.target.files || []) })} className="mt-1 block w-full rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-sm" /></label>
          {draft.evidenceFiles.length ? <p className="text-sm text-emerald-300">Attached: {draft.evidenceFiles.map((file) => file.name).join(", ")}</p> : null}
          {draft.error ? <p className="rounded-xl border border-rose-500/50 bg-rose-950/40 p-3 text-sm text-rose-200">{draft.error}</p> : null}
        </div>
        <div className="mt-6 flex justify-end gap-3"><button type="button" onClick={onClose} disabled={processing} className="rounded-xl border border-white/15 px-4 py-2 text-sm disabled:opacity-50">Cancel</button><button type="button" onClick={onSubmit} disabled={processing} className="rounded-xl bg-emerald-500 px-4 py-2 font-semibold text-slate-950 disabled:opacity-50">{processing ? "Saving dispatch…" : "Save fee & dispatch POD"}</button></div>
      </section>
    </div>,
    document.body,
  );
}

function CancellationModal({
  draft,
  processing,
  onChange,
  onClose,
  onSubmit,
}: {
  draft: CancellationDraft | null;
  processing: boolean;
  onChange: (patch: Partial<CancellationDraft>) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  if (!draft) return null;
  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm" role="dialog" aria-modal="true" aria-labelledby="cancellation-title">
      <form
        className="w-full max-w-xl rounded-3xl border border-rose-400/25 bg-[#0b1424] p-5 text-slate-100 shadow-2xl sm:p-6"
        onSubmit={(event) => {
          event.preventDefault();
          onSubmit();
        }}
      >
        <p className="text-xs font-black uppercase tracking-[.25em] text-rose-300">Cancel receipt</p>
        <h2 id="cancellation-title" className="mt-2 text-2xl font-bold text-white">Choose a cancellation reason</h2>
        <p className="mt-2 text-sm text-slate-300">
          {draft.reference} · {draft.customerName}
        </p>
        <p className="mt-4 rounded-xl border border-rose-400/20 bg-rose-500/10 p-3 text-sm leading-6 text-rose-100">
          This cancels the receipt and reverses its sales, profit, and commission calculations. It does not send money back to the customer automatically.
        </p>

        <label className="mt-5 block text-sm font-semibold text-white">
          Cancellation reason
          <select
            value={draft.reasonCode}
            onChange={(event) => onChange({ reasonCode: event.target.value as CancellationReasonCode, customReason: "" })}
            disabled={processing}
            className="mt-2 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-3 text-sm text-white outline-none focus:border-rose-300 disabled:opacity-50"
          >
            {CANCELLATION_REASONS.map((reason) => (
              <option key={reason.code} value={reason.code}>{reason.label}</option>
            ))}
          </select>
        </label>

        {draft.reasonCode === "OTHER" ? (
          <label className="mt-4 block text-sm font-semibold text-white">
            Explain the reason
            <textarea
              value={draft.customReason}
              onChange={(event) => onChange({ customReason: event.target.value })}
              disabled={processing}
              required
              maxLength={500}
              rows={3}
              placeholder="Enter the cancellation reason"
              className="mt-2 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-3 text-sm text-white outline-none placeholder:text-slate-500 focus:border-rose-300 disabled:opacity-50"
            />
          </label>
        ) : null}

        {draft.isPaid ? (
          <label className="mt-5 flex cursor-pointer items-start gap-3 rounded-xl border border-amber-400/25 bg-amber-500/10 p-4 text-sm text-amber-50">
            <input
              type="checkbox"
              checked={draft.refundRequired}
              onChange={(event) => onChange({ refundRequired: event.target.checked })}
              disabled={processing}
              className="mt-1 h-4 w-4 accent-amber-400"
            />
            <span>
              <span className="block font-semibold">Refund required</span>
              <span className="mt-1 block leading-5 text-amber-100/85">Record a refund follow-up for this paid receipt. This marks the refund as required; it does not issue a refund automatically.</span>
            </span>
          </label>
        ) : null}

        <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
          <button type="button" onClick={onClose} disabled={processing} className="rounded-xl border border-white/15 px-4 py-2.5 text-sm font-semibold text-slate-200 hover:bg-white/5 disabled:opacity-50">Keep receipt</button>
          <button type="submit" disabled={processing} className="rounded-xl bg-rose-500 px-4 py-2.5 text-sm font-semibold text-white hover:bg-rose-400 disabled:opacity-50">
            {processing ? "Cancelling..." : "Cancel receipt"}
          </button>
        </div>
      </form>
    </div>
  );
}

function PodOutcomeModal({
  draft,
  processing,
  onChange,
  onClose,
  onSubmit,
}: {
  draft: PodOutcomeDraft | null;
  processing: boolean;
  onChange: (patch: Partial<PodOutcomeDraft>) => void;
  onClose: () => void;
  onSubmit: () => void;
}) {
  if (!draft) return null;
  const needsEvidence = !draft.evidenceFile;
  const needsReturnTracking = draft.status === "delivery_failed" && !draft.directDelivery && !draft.returnTrackingNumber.trim();
  return (
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-slate-950/85 p-4 backdrop-blur-sm">
      <section className="w-full max-w-lg rounded-3xl border border-white/10 bg-[#0b1424] p-6 shadow-2xl">
        <p className="text-xs font-black uppercase tracking-[.25em] text-cyan-300">
          POD outcome
        </p>
        <h2 className="mt-2 text-2xl font-bold text-white">
          Record delivery or returned item
        </h2>
        <p className="mt-2 text-sm text-slate-400">
          Evidence is required for every outcome. A failed delivery also needs
          the courier return tracking or ticket number.
        </p>
        <div className="mt-5 grid grid-cols-2 gap-3">
          <button
            type="button"
            onClick={() => onChange({ status: "delivered" })}
            className={`rounded-2xl border px-4 py-3 text-sm font-bold ${draft.status === "delivered" ? "border-emerald-400 bg-emerald-400 text-slate-950" : "border-white/10 text-slate-200"}`}
          >
            DELIVERED
          </button>
          <button
            type="button"
            onClick={() => onChange({ status: "delivery_failed" })}
            className={`rounded-2xl border px-4 py-3 text-sm font-bold ${draft.status === "delivery_failed" ? "border-rose-400 bg-rose-400 text-slate-950" : "border-white/10 text-slate-200"}`}
          >
            DELIVERY FAILED
          </button>
        </div>
        <label className="mt-5 block text-sm text-slate-200">
          {draft.status === "delivery_failed"
            ? "Reason for return (optional)"
            : "Delivery note (optional)"}
          <textarea
            value={draft.reason}
            onChange={(event) => onChange({ reason: event.target.value })}
            rows={3}
            className="mt-2 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
            placeholder={
              draft.status === "delivery_failed"
                ? "Example: customer unavailable; item returned."
                : "Optional delivery note"
            }
          />
        </label>
        {draft.status === "delivery_failed" && !draft.directDelivery ? (
          <label className="mt-4 block text-sm text-slate-200">
            Return tracking / ticket number <span className="text-rose-300">(required)</span>
            <input
              value={draft.returnTrackingNumber}
              onChange={(event) => onChange({ returnTrackingNumber: event.target.value })}
              className="mt-2 w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-white"
              placeholder="Courier return tracking or ticket number"
            />
          </label>
        ) : null}
        <label className="mt-4 block cursor-pointer rounded-2xl border border-cyan-400/35 bg-cyan-400/10 px-4 py-5 text-center text-sm font-bold text-cyan-100">
          <input
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={(event) =>
              onChange({ evidenceFile: event.target.files?.[0] || null })
            }
          />
          {draft.evidenceFile
            ? `✓ ${draft.evidenceFile.name}`
            : draft.status === "delivery_failed"
              ? "TAKE / CHOOSE RETURNED-ITEM PHOTO"
              : "TAKE / CHOOSE DELIVERY PHOTO"}
        </label>
        <div className="mt-6 flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            disabled={processing}
            className="rounded-xl border border-white/10 px-4 py-3 text-sm font-semibold text-slate-200"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={onSubmit}
            disabled={processing || needsEvidence || needsReturnTracking}
            className="rounded-xl bg-cyan-400 px-4 py-3 text-sm font-black text-slate-950 disabled:opacity-40"
          >
            {processing
              ? "SAVING..."
              : draft.status === "delivery_failed"
                ? "MARK FAILED & SEND SMS"
                : "MARK DELIVERED"}
          </button>
        </div>
      </section>
    </div>
  );
}

type PaymentMethodCardProps = {
  totals: PaymentTotals | null;
  partialTotals: Record<"MPESA" | "CASH", number>;
  activeMethod: "" | "MPESA" | "CASH";
  loading: boolean;
  onSelect: (method: "" | "MPESA" | "CASH") => void;
};

function PaymentMethodFilterCard({
  totals,
  partialTotals,
  activeMethod,
  loading,
  onSelect,
}: PaymentMethodCardProps) {
  const methods: Array<{ key: "MPESA" | "CASH"; label: string }> = [
    { key: "MPESA", label: "MPESA" },
    { key: "CASH", label: "Cash" },
  ];
  return (
    <section className="isolate rounded-2xl border border-white/10 bg-slate-900/60 p-4 shadow-inner shadow-black/30">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-[0.2em] text-slate-400">
            Payments
          </p>
          <h2 className="text-lg font-semibold text-white">Filter by method</h2>
          <p className="text-sm text-slate-400">
            Tap a method to lock the list to MPESA or cash receipts.
          </p>
        </div>
        <button
          type="button"
          onClick={() => onSelect("")}
          className="rounded-full border border-white/15 px-3 py-1 text-xs uppercase tracking-wide text-slate-200 hover:border-emerald-500 hover:text-white"
        >
          Show all
        </button>
      </div>
      <div className="mt-4 grid gap-3 sm:grid-cols-2">
        {methods.map((method) => {
          const isActive = activeMethod === method.key;
          const pool = method.key === "MPESA" ? totals?.mpesa : totals?.cash;
          const amountLabel = loading
            ? "Loading..."
            : formatCurrency(pool?.totalSales ?? 0);
          const countLabel = loading ? "" : `${pool?.count ?? 0} receipts`;
          const partialLabel = formatCurrency(partialTotals[method.key]);
          return (
            <button
              key={method.key}
              type="button"
              onClick={() => onSelect(method.key)}
              className={`flex flex-col items-start justify-between gap-2 rounded-2xl border px-4 py-3 text-left transition ${
                isActive
                  ? "border-emerald-500 bg-emerald-500/10 text-white shadow-[0_0_25px_rgba(16,185,129,0.25)]"
                  : "border-white/10 bg-slate-950/70 text-slate-100 hover:border-emerald-500 hover:bg-slate-900/70"
              }`}
              aria-pressed={isActive}
            >
              <div className="flex items-center justify-between w-full">
                <span className="text-xs uppercase tracking-[0.3em] text-slate-400">
                  {method.label}
                </span>
                <span className="text-[11px] text-slate-400">{countLabel}</span>
              </div>
              <p className="text-2xl font-semibold">{amountLabel}</p>
              <p className="text-xs text-slate-400">
                Partial sum:{" "}
                <span className="font-semibold text-slate-100">
                  {partialLabel}
                </span>
              </p>
            </button>
          );
        })}
      </div>
    </section>
  );
}
type EditModalProps = {
  open: boolean;
  draft: EditDraft | null;
  staffList: StaffOption[];
  saving: boolean;
  onClose: () => void;
  onDraftChange: (draft: EditDraft) => void;
  onSave: () => void;
};

function EditModal({
  open,
  draft,
  staffList,
  saving,
  onClose,
  onDraftChange,
  onSave,
}: EditModalProps) {
  const totals = useMemo(() => {
    if (!draft) return { subtotal: 0, tax: 0, total: 0 };
    const subtotal = draft.items.reduce(
      (sum, item) => sum + item.quantity * item.unitPrice,
      0,
    );
    const tax = draft.showTax ? subtotal * (draft.taxRate / 100) : 0;
    const total = subtotal + tax - draft.discount;
    return { subtotal, tax, total };
  }, [draft]);

  if (!open || !draft) return null;

  const updateItem = (id: string, patch: Partial<EditItem>) => {
    const nextItems = draft.items.map((item) =>
      item.id === id ? { ...item, ...patch } : item,
    );
    onDraftChange({ ...draft, items: nextItems });
  };

  const addItem = () => {
    onDraftChange({
      ...draft,
      items: [
        ...draft.items,
        {
          id: randomId(),
          title: "",
          quantity: 1,
          unitPrice: 0,
          serial: null,
          warranty: null,
          buyingPrice: 0,
        },
      ],
    });
  };

  const removeItem = (id: string) => {
    const remaining = draft.items.filter((item) => item.id !== id);
    onDraftChange({
      ...draft,
      items: remaining.length
        ? remaining
        : [
            {
              id: randomId(),
              title: "",
              quantity: 1,
              unitPrice: 0,
              serial: null,
              warranty: null,
              buyingPrice: 0,
            },
          ],
    });
  };

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/70 p-4">
      <div className="max-h-[90vh] w-full max-w-4xl overflow-y-auto rounded-2xl border border-white/10 bg-slate-950 p-6 text-slate-100 shadow-2xl shadow-black/70">
        <div className="flex items-center justify-between">
          <h3 className="text-lg font-semibold text-white">Edit receipt</h3>
          <button
            type="button"
            onClick={onClose}
            className="rounded-full border border-white/10 px-3 py-1 text-sm text-slate-200 hover:bg-white/10"
          >
            Close
          </button>
        </div>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="text-xs uppercase tracking-wide text-slate-400">
            Staff
            <select
              value={draft.attendantId ?? ""}
              onChange={(e) =>
                onDraftChange({ ...draft, attendantId: e.target.value || null })
              }
              className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm text-white"
            >
              <option value="">Keep existing</option>
              {staffList.map((att) => (
                <option key={att.id} value={att.id}>
                  {att.name}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs uppercase tracking-wide text-slate-400">
            Document type
            <select
              value={draft.docType}
              onChange={(e) =>
                onDraftChange({ ...draft, docType: e.target.value })
              }
              className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm text-white"
            >
              {DOC_TYPES.map((type) => (
                <option key={type} value={type}>
                  {type}
                </option>
              ))}
            </select>
          </label>
          <label className="text-xs uppercase tracking-wide text-slate-400">
            Customer name
            <input
              value={draft.customerName}
              onChange={(e) =>
                onDraftChange({ ...draft, customerName: e.target.value })
              }
              className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm text-white"
            />
          </label>
          <label className="text-xs uppercase tracking-wide text-slate-400">
            Customer phone
            <input
              value={draft.customerPhone || ""}
              onChange={(e) =>
                onDraftChange({ ...draft, customerPhone: e.target.value })
              }
              className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm text-white"
            />
          </label>
        </div>

        <section className="mt-4 space-y-3 rounded-2xl border border-white/5 bg-slate-900/40 p-4">
          <div className="flex flex-wrap gap-4 text-xs text-slate-300">
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.showTax}
                onChange={(e) =>
                  onDraftChange({ ...draft, showTax: e.target.checked })
                }
                className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
              />
              Show tax (rate {draft.taxRate}%)
            </label>
            {draft.showTax && (
              <input
                type="number"
                min={0}
                value={draft.taxRate}
                onChange={(e) =>
                  onDraftChange({
                    ...draft,
                    taxRate: Number(e.target.value || 0),
                  })
                }
                className="w-24 rounded-xl border border-slate-800 bg-slate-950/70 px-2 py-1 text-sm text-white"
              />
            )}
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.showDiscount}
                onChange={(e) =>
                  onDraftChange({ ...draft, showDiscount: e.target.checked })
                }
                className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
              />
              Show discount
            </label>
            <input
              type="number"
              min={0}
              value={draft.discount}
              onChange={(e) =>
                onDraftChange({
                  ...draft,
                  discount: Number(e.target.value || 0),
                })
              }
              className="w-32 rounded-xl border border-slate-800 bg-slate-950/70 px-2 py-1 text-sm text-white"
              placeholder="Discount"
            />
            <label className="inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.paymentDetailsShown}
                onChange={(e) =>
                  onDraftChange({
                    ...draft,
                    paymentDetailsShown: e.target.checked,
                  })
                }
                className="h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
              />
              Show payment instructions
            </label>
          </div>
        </section>

        <section className="mt-4 space-y-3 rounded-2xl border border-white/5 bg-slate-900/40 p-4">
          <div className="flex items-center justify-between">
            <h4 className="text-sm font-semibold text-white">Items</h4>
            <button
              type="button"
              onClick={addItem}
              className="rounded-xl border border-white/10 px-3 py-1 text-xs text-slate-200 hover:bg-white/10"
            >
              + Add item
            </button>
          </div>
          <div className="space-y-3">
            {draft.items.map((item) => (
              <div
                key={item.id}
                className="grid gap-2 rounded-2xl border border-white/5 bg-slate-950/60 p-3 md:grid-cols-12"
              >
                <input
                  value={item.title}
                  onChange={(e) =>
                    updateItem(item.id, { title: e.target.value })
                  }
                  placeholder="Item description"
                  className="md:col-span-4 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm text-white"
                />
                <input
                  type="number"
                  min={1}
                  value={item.quantity}
                  onChange={(e) =>
                    updateItem(item.id, {
                      quantity: Math.max(1, Number(e.target.value || 1)),
                    })
                  }
                  className="md:col-span-1 rounded-xl border border-slate-800 bg-slate-900/70 px-2 py-2 text-sm text-white"
                />
                <input
                  type="number"
                  min={0}
                  value={item.unitPrice}
                  onChange={(e) =>
                    updateItem(item.id, {
                      unitPrice: Math.max(0, Number(e.target.value || 0)),
                    })
                  }
                  className="md:col-span-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm text-white"
                  placeholder="Unit price"
                />
                <input
                  type="number"
                  min={0}
                  value={item.buyingPrice}
                  onChange={(e) =>
                    updateItem(item.id, {
                      buyingPrice: Math.max(0, Number(e.target.value || 0)),
                    })
                  }
                  className="md:col-span-2 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm text-white"
                  placeholder="Cost price"
                />
                <input
                  value={item.serial || ""}
                  onChange={(e) =>
                    updateItem(item.id, { serial: e.target.value })
                  }
                  placeholder="Serial"
                  className="md:col-span-1 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm text-white"
                />
                <select
                  value={item.warranty || ""}
                  onChange={(e) =>
                    updateItem(item.id, { warranty: e.target.value || null })
                  }
                  className="md:col-span-1 rounded-xl border border-slate-800 bg-slate-900/70 px-3 py-2 text-sm text-white"
                >
                  {WARRANTY_OPTIONS.map((option) => (
                    <option key={option || "none"} value={option}>
                      {option || "No warranty"}
                    </option>
                  ))}
                </select>
                <div className="md:col-span-1 flex flex-col items-end justify-between gap-2">
                  <p className="text-xs text-slate-500">Line total</p>
                  <p className="text-sm font-semibold text-emerald-300">
                    {formatCurrency(item.quantity * item.unitPrice)}
                  </p>
                  <button
                    type="button"
                    onClick={() => removeItem(item.id)}
                    className="text-xs text-rose-300 hover:underline"
                  >
                    Remove
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        <div className="mt-4 grid gap-4 md:grid-cols-2">
          <label className="text-xs uppercase tracking-wide text-slate-400">
            Notes
            <textarea
              value={draft.notes || ""}
              onChange={(e) =>
                onDraftChange({ ...draft, notes: e.target.value })
              }
              className="mt-1 min-h-[60px] w-full rounded-xl border border-slate-800 bg-slate-900/70 p-2 text-sm text-white"
            />
          </label>
          <label className="text-xs uppercase tracking-wide text-slate-400">
            Warranty text
            <textarea
              value={draft.warrantyText || ""}
              onChange={(e) =>
                onDraftChange({ ...draft, warrantyText: e.target.value })
              }
              className="mt-1 min-h-[60px] w-full rounded-xl border border-slate-800 bg-slate-900/70 p-2 text-sm text-white"
            />
          </label>
        </div>

        <div className="mt-6 flex flex-col gap-2 rounded-2xl border border-white/5 bg-slate-900/60 p-4 text-sm text-slate-200 md:flex-row md:items-center md:justify-between">
          <div>
            <p>Subtotal: {formatCurrency(totals.subtotal)}</p>
            <p>Tax: {formatCurrency(totals.tax)}</p>
            <p>Discount: {formatCurrency(draft.discount)}</p>
            <p className="text-lg font-semibold text-white">
              Total: {formatCurrency(totals.total)}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-200 hover:bg-white/10"
            >
              Cancel
            </button>
            <button
              type="button"
              onClick={onSave}
              disabled={saving}
              className="rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-black hover:brightness-95 disabled:opacity-60"
            >
              {saving ? "Saving..." : "Save changes"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
