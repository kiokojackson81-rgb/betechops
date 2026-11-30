"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import MarkdownRendererClient, { RichFormattingToggle } from "@/components/MarkdownRendererClient";
import { findSimilarProducts } from "@/lib/posProductSimilarity";
import {
  buildReceiptProjectFlow,
  readReceiptProjectFlow,
  type ReceiptProjectDepositType,
  type ReceiptProjectPaymentMethod,
  type ReceiptProjectPaymentTerm,
} from "@/lib/receiptProjects";
import { showToast } from "@/lib/ui/toast";
import { generateReceiptSerial } from "@/lib/receipts/serial";
import PosProductSelectorModal, { type PosCatalogProduct } from "@/components/receipts/PosProductSelectorModal";
import ReceiptDuplicateModal from "./_components/ReceiptDuplicateModal";
import { getSpeedafPickupStation, speedafAreasForCounty, speedafCounties, speedafStationsForArea } from "@/lib/speedafPickupStations";

type ItemRow = {
  id: string;
  title: string;
  quantity: number;
  unitPrice: number | "";
  serial?: string;
  warranty?: string;
  isDeliveryFee?: boolean;
  productId?: string;
  sku?: string;
  buyingPrice?: number | "";
  variableCost?: boolean;
  commissionEnabled?: boolean;
  commissionAmount?: number;
  commissionRequiresApproval?: boolean;
};

const warrantyOptions = ["1 Year", "2 Years", "3 Years", "5 Years", "6 Years", "10 Years"];
const LAST_SAVED_PRINTABLE_RECEIPT_KEY = "betechops:last-saved-printable-receipt";
const newItem = (): ItemRow => ({
  id: Math.random().toString(36).slice(2),
  title: "",
  quantity: 1,
  unitPrice: "",
  serial: "",
  warranty: "",
  buyingPrice: "",
});

const sanitizeNumericInput = (value: string): number | "" => {
  const cleaned = value.replace(/[^0-9.]/g, "");
  if (!cleaned || cleaned === ".") return "";
  const parsed = Number(cleaned);
  return Number.isFinite(parsed) ? parsed : "";
};

const parseOptionalProjectAmount = (value: string): number | undefined => {
  const trimmed = value.trim();
  if (!trimmed) return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
};

const isBlankReceiptRow = (row: ItemRow) =>
  !row.isDeliveryFee &&
  !row.productId &&
  !row.title.trim() &&
  Number(row.quantity || 1) === 1 &&
  (row.unitPrice === "" || Number(row.unitPrice || 0) === 0) &&
  (!row.serial || !row.serial.trim()) &&
  (!row.warranty || !row.warranty.trim()) &&
  (row.buyingPrice === "" || Number(row.buyingPrice || 0) === 0);


type ReceiptFormProps = {
  onCreated?: (receipt: any, context?: { staffId: string | null; serial: string; receiptId: string | null }) => void;
  showHero?: boolean;
};

type PaymentChoice = "MPESA" | "CASH" | "MPESA_EXPRESS" | "PESAPAL";
type PaybillCollectionMethod = "MPESA_PAYBILL" | "EQUITY_PAYBILL" | "DTB_PAYBILL" | "ABSA_PAYBILL";
type ManualMpesaCollectionMethod = "MPESA_PAYBILL" | "EQUITY_PAYBILL" | "MPESA_TO_PHONE" | "SPEEDAF_PAYBILL" | "PESAPAL_PDQ";
type ExpressPayment = {
  receiptId: string;
  reference: string;
  checkoutRequestId: string | null;
  status: "STARTING" | "AWAITING_PIN" | "FAILED" | "PAYBILL";
  message: string;
  mpesaAmount: number;
  paymentCollectionMethod?: PaybillCollectionMethod;
};

const PAYBILL_OPTIONS: Array<{ value: PaybillCollectionMethod; label: string; detail: string; external: boolean }> = [
  { value: "MPESA_PAYBILL", label: "Betech Paybill", detail: "Paybill 1231008 · Account number is the receipt reference", external: false },
  { value: "EQUITY_PAYBILL", label: "Equity Paybill", detail: "External Equity payment channel", external: true },
  { value: "DTB_PAYBILL", label: "DTB Paybill", detail: "External DTB payment channel", external: true },
  { value: "ABSA_PAYBILL", label: "ABSA Paybill", detail: "External ABSA payment channel", external: true },
];

const MANUAL_MPESA_COLLECTION_OPTIONS: Array<{ value: ManualMpesaCollectionMethod; label: string; detail: string }> = [
  { value: "MPESA_PAYBILL", label: "M-Pesa Paybill", detail: "Customer paid through the Betech M-Pesa Paybill." },
  { value: "EQUITY_PAYBILL", label: "Equity Paybill", detail: "Customer paid through the Equity Paybill channel." },
  { value: "MPESA_TO_PHONE", label: "M-Pesa to Phone", detail: "Customer sent M-Pesa directly to a Betech phone number." },
  { value: "PESAPAL_PDQ", label: "Pesapal PDQ", detail: "Customer paid at the physical Pesapal card/POS terminal." },
];

const SPEEDAF_PAYBILL_OPTION: { value: ManualMpesaCollectionMethod; label: string; detail: string } = {
  value: "SPEEDAF_PAYBILL",
  label: "Speedaf Paybill",
  detail: "Default collection source for Speedaf POD orders.",
};

type ProjectDraft = {
  paymentTerm: ReceiptProjectPaymentTerm;
  depositType: ReceiptProjectDepositType;
  depositValue: string;
  depositPaidAmount: string;
  depositPaymentMethod: ReceiptProjectPaymentMethod;
  depositReference: string;
  balancePaidAmount: string;
  balancePaymentMethod: ReceiptProjectPaymentMethod;
  balanceReference: string;
  scheduledDate: string;
  internalNotes: string;
  paymentNotes: string;
};

const PROJECT_PAYMENT_TERM_OPTIONS: ReceiptProjectPaymentTerm[] = [
  "FULL_BEFORE_INSTALLATION",
  "DEPOSIT_AND_BALANCE",
  "FULL_AFTER_INSTALLATION",
];

const createDefaultProjectDraft = (): ProjectDraft => ({
  paymentTerm: "DEPOSIT_AND_BALANCE",
  depositType: "PERCENT",
  depositValue: "30",
  depositPaidAmount: "",
  depositPaymentMethod: "UNSPECIFIED",
  depositReference: "",
  balancePaidAmount: "",
  balancePaymentMethod: "UNSPECIFIED",
  balanceReference: "",
  scheduledDate: "",
  internalNotes: "",
  paymentNotes: "",
});

const formatProjectPaymentTermLabel = (value: ReceiptProjectPaymentTerm) => {
  switch (value) {
    case "FULL_BEFORE_INSTALLATION":
      return "Pay fully before installation";
    case "DEPOSIT_AND_BALANCE":
      return "Deposit and balance";
    case "FULL_AFTER_INSTALLATION":
      return "Pay fully after installation";
  }
};

const PROJECT_PAYMENT_METHOD_OPTIONS: ReceiptProjectPaymentMethod[] = [
  "UNSPECIFIED",
  "MPESA",
  "CASH",
  "BANK",
  "MIXED",
];

export default function ReceiptFormClient({ onCreated, showHero = true }: ReceiptFormProps) {  
  const [branchList, setBranchList] = useState<Array<{ id: string; name: string; location?: string | null }>>([]);
  const [shopId, setShopId] = useState("");
  const [staffMembers, setStaffMembers] = useState<Array<{ id: string; name: string; email?: string | null }>>([]);
  const [defaultStaffId, setDefaultStaffId] = useState<string | null>(null);
  const [staffId, setStaffId] = useState<string | null>(null);
  const [canCreateUnassigned, setCanCreateUnassigned] = useState(false);
  const [docType, setDocType] = useState<string>("RECEIPT");
  const [serial, setSerial] = useState<string>(() => generateReceiptSerial());
  const [customerName, setCustomerName] = useState<string>("");
  const [customerPhone, setCustomerPhone] = useState<string>("");
  const [customerEmail, setCustomerEmail] = useState<string>("");
  const [normalizingName, setNormalizingName] = useState<boolean>(false);
  const [items, setItems] = useState<ItemRow[]>([newItem()]);
  const [taxRate, setTaxRate] = useState<number>(16);
  const [showTax, setShowTax] = useState<boolean>(false);
  const [discount, setDiscount] = useState<number>(0);
  const [showDiscount, setShowDiscount] = useState<boolean>(false);
  const [selectedPaymentMethods, setSelectedPaymentMethods] = useState({ MPESA: true, CASH: false });
  const [isMpesaExpress, setIsMpesaExpress] = useState(false);
  const [isPesapal, setIsPesapal] = useState(false);
  const [manualMpesaCollectionMethod, setManualMpesaCollectionMethod] = useState<ManualMpesaCollectionMethod | "">("");
  const [cashWithMpesaExpress, setCashWithMpesaExpress] = useState(false);
  const [mpesaPayerPhone, setMpesaPayerPhone] = useState("");
  const [editingMpesaPayerPhone, setEditingMpesaPayerPhone] = useState(false);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [externalPaymentReference, setExternalPaymentReference] = useState("");
  const [expressPayment, setExpressPayment] = useState<ExpressPayment | null>(null);
  const completedExpressCheckoutIds = useRef(new Set<string>());
  const hasPaymentMethodSelection = isMpesaExpress || isPesapal || selectedPaymentMethods.MPESA || selectedPaymentMethods.CASH;
  const primaryPaymentMethod: PaymentChoice = isMpesaExpress ? "MPESA_EXPRESS" : isPesapal ? "PESAPAL" : selectedPaymentMethods.MPESA ? "MPESA" : "CASH";
  const isManualMpesaSelected = !isMpesaExpress && !isPesapal && selectedPaymentMethods.MPESA;
  const paymentDetailsShown = true;
  // Paper size is fixed to A5 by default; remove runtime selector
  const [notes, setNotes] = useState<string>("");
  const [deliveryAddress, setDeliveryAddress] = useState<string | undefined>(undefined);
  const [addressLoading, setAddressLoading] = useState(false);
  const [showAddressInput, setShowAddressInput] = useState<boolean>(false);
  const [customerType, setCustomerType] = useState<"walk-in" | "online" | "delivery" | "pod" | "project" | "">("");
  const manualMpesaCollectionOptions = customerType === "pod" ? [SPEEDAF_PAYBILL_OPTION] : MANUAL_MPESA_COLLECTION_OPTIONS;
  const [deliveryStatus, setDeliveryStatus] = useState<"pending" | "delivered" | "failed">("pending");
  const [deliveryPaymentTerm, setDeliveryPaymentTerm] = useState<"PAY_BEFORE_DELIVERY" | "PAY_ON_DELIVERY">("PAY_ON_DELIVERY");
  const [podNote, setPodNote] = useState<string>("");
  const [podCounty, setPodCounty] = useState("");
  const [podArea, setPodArea] = useState("");
  const [podStationId, setPodStationId] = useState("");
  const [projectDraft, setProjectDraft] = useState<ProjectDraft>(createDefaultProjectDraft());
  const [deposit, setDeposit] = useState<number>(0);
  const [showSerials, setShowSerials] = useState<boolean>(false);
  const [showWarranty, setShowWarranty] = useState<boolean>(false);
  const [globalWarranty, setGlobalWarranty] = useState<string>("");
  const [saving, setSaving] = useState(false);
  const [duplicateOwner, setDuplicateOwner] = useState<any>(null);
  const [notesLoading, setNotesLoading] = useState(false);
  const [descLoadingId, setDescLoadingId] = useState<string | null>(null);
  const [cashPaid, setCashPaid] = useState<number | "">(0);
  const [mpesaPaid, setMpesaPaid] = useState<number | "">(0);
  const [catalogOpen, setCatalogOpen] = useState(false);
    const [duplicateCatalogPool, setDuplicateCatalogPool] = useState<PosCatalogProduct[]>([]);
    const [websiteOrderId, setWebsiteOrderId] = useState<string | null>(null);
    const [websiteOrderRef, setWebsiteOrderRef] = useState<string | null>(null);
    const [prefillMetadata, setPrefillMetadata] = useState<Record<string, unknown> | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/auth/session", {
          cache: "no-store",
          credentials: "same-origin",
        });
        const json = await res.json().catch(() => null);
        const sessionUserId =
          typeof json?.user?.id === "string" && json.user.id.trim()
            ? json.user.id.trim()
            : null;
        if (!cancelled) {
          const role = typeof json?.user?.role === "string" ? json.user.role.toUpperCase() : "";
          const managementUser = role === "ADMIN" || role === "SUPERVISOR";
          setCanCreateUnassigned(managementUser);
          setDefaultStaffId(managementUser ? null : sessionUserId);
        }
      } catch {
        if (!cancelled) {
          setDefaultStaffId(null);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/shops", { cache: "no-store" });
        const shops = await res.json().catch(() => []);
        const branches = (Array.isArray(shops) ? shops : [])
          .filter((shop: any) => shop?.id && shop?.platform === "POS" && shop?.isActive !== false)
          .map((shop: any) => ({ id: String(shop.id), name: String(shop.name), location: shop.location ?? null }));
        if (cancelled) return;
        setBranchList(branches);
        if (branches.length === 1) setShopId(branches[0].id);
      } catch {
        // Existing receipt flow remains available when the directory is unavailable.
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/receipts/staff");
        const json = await res.json().catch(() => null);
        const rows = Array.isArray(json)
          ? json
          : Array.isArray(json?.users)
            ? json.users
            : [];
        if (cancelled) return;
        const mapped = rows
          .filter((u: any) => u && u.id)
          .map((u: any) => ({ id: u.id, name: u.name || u.email || u.id, email: u.email ?? null }));
        setStaffMembers(mapped);
      } catch (e) {
        // ignore
      }
    })();
    return () => { cancelled = true; };
  }, []);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({
          activeOnly: "1",
          limit: "2000",
        });
        const response = await fetch(`/api/products?${params.toString()}`, { cache: "no-store" });
        if (!response.ok) throw new Error("Failed to load product duplicate checks");
        const data = await response.json().catch(() => []);
        if (cancelled) return;
        setDuplicateCatalogPool(Array.isArray(data) ? data : []);
      } catch {
        if (!cancelled) setDuplicateCatalogPool([]);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!defaultStaffId || staffId || staffMembers.length === 0) return;
    const matched = staffMembers.find((member) => member.id === defaultStaffId);
    if (matched) {
      setStaffId(matched.id);
    }
  }, [defaultStaffId, staffId, staffMembers]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const encoded = params.get("prefill");
    if (!encoded) return;

    try {
      const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
      const padded = normalized + "=".repeat((4 - (normalized.length % 4)) % 4);
      const decoded = atob(padded);
      const bytes = Uint8Array.from(decoded, (char) => char.charCodeAt(0));
      const parsed = JSON.parse(new TextDecoder().decode(bytes)) as any;

      if (typeof parsed.serial === "string" && parsed.serial.trim()) {
        setSerial(parsed.serial.trim());
      }
      if (
        typeof parsed.docType === "string" &&
        ["RECEIPT", "INVOICE", "QUOTATION", "LAYAWAY"].includes(parsed.docType.trim().toUpperCase())
      ) {
        setDocType(parsed.docType.trim().toUpperCase());
      }
        if (parsed.websiteOrderId) setWebsiteOrderId(String(parsed.websiteOrderId));
        if (parsed.websiteOrderRef) setWebsiteOrderRef(String(parsed.websiteOrderRef));
        if (parsed.metadata && typeof parsed.metadata === "object" && !Array.isArray(parsed.metadata)) {
          setPrefillMetadata(parsed.metadata as Record<string, unknown>);
        }
        if (parsed.customerName) setCustomerName(String(parsed.customerName));
      if (parsed.customerPhone) setCustomerPhone(String(parsed.customerPhone));
      if (parsed.customerEmail) setCustomerEmail(String(parsed.customerEmail));
      if (parsed.deliveryAddress) {
        setDeliveryAddress(String(parsed.deliveryAddress));
        setShowAddressInput(true);
      }
      if (parsed.customerType && ["walk-in", "online", "delivery", "pod", "project"].includes(parsed.customerType)) {
        setCustomerType(parsed.customerType);
      }
      if (parsed.deliveryStatus && ["pending", "delivered", "failed"].includes(parsed.deliveryStatus)) {
        setDeliveryStatus(parsed.deliveryStatus);
      }
      if (parsed.deliveryPaymentTerm === "PAY_ON_DELIVERY" || parsed.deliveryPaymentTerm === "PAY_BEFORE_DELIVERY") {
        setDeliveryPaymentTerm(parsed.deliveryPaymentTerm);
      }
      if (parsed.notes) {
        setNotes(String(parsed.notes));
      }
      if (parsed.podDelivery?.note) {
        setPodNote(String(parsed.podDelivery.note));
      }
      if (parsed.podDelivery?.pickup?.stationId) {
        const station = getSpeedafPickupStation(String(parsed.podDelivery.pickup.stationId));
        if (station) { setPodCounty(station.county); setPodArea(station.area); setPodStationId(station.id); }
      }
      if (parsed.paymentMethod === "PESAPAL" || parsed.metadata?.paymentCollectionMethod === "PESAPAL") {
        setIsMpesaExpress(false);
        setIsPesapal(true);
        setSelectedPaymentMethods({ MPESA: false, CASH: false });
      } else if (parsed.paymentMethod === "MPESA_EXPRESS") {
        setIsMpesaExpress(true);
        setIsPesapal(false);
        setSelectedPaymentMethods({ MPESA: false, CASH: false });
      } else if (parsed.paymentMethod === "CASH") {
        setIsMpesaExpress(false);
        setIsPesapal(false);
        setSelectedPaymentMethods({ MPESA: false, CASH: true });
      } else if (parsed.paymentMethod === "MPESA") {
        setIsMpesaExpress(false);
        setIsPesapal(false);
        setSelectedPaymentMethods({ MPESA: true, CASH: false });
      }
      const prefilledCollectionMethod = String(parsed.metadata?.paymentCollectionMethod || "").trim().toUpperCase();
      if (["MPESA_PAYBILL", "EQUITY_PAYBILL", "MPESA_TO_PHONE", "SPEEDAF_PAYBILL", "PESAPAL_PDQ"].includes(prefilledCollectionMethod)) {
        setManualMpesaCollectionMethod(prefilledCollectionMethod as ManualMpesaCollectionMethod);
      }
      if (Array.isArray(parsed.items) && parsed.items.length) {
        const prefilledItems = parsed.items.map((item: any) => ({
            ...newItem(),
            title: String(item.title || item.productName || "Item"),
            quantity: Math.max(1, Number(item.quantity || 1)),
            unitPrice: Number(item.unitPrice || 0),
            productId: item.productId ? String(item.productId) : undefined,
            sku: item.sku ? String(item.sku) : undefined,
            warranty: typeof item.warranty === "string" ? item.warranty.trim() : "",
          }));
        setItems(prefilledItems);
        if (prefilledItems.some((item) => item.warranty)) setShowWarranty(true);
      }
      const parsedProjectFlow = readReceiptProjectFlow(parsed.projectFlow);
      if (parsedProjectFlow) {
        setProjectDraft({
          paymentTerm: parsedProjectFlow.paymentTerm,
          depositType: parsedProjectFlow.depositType || "PERCENT",
          depositValue: String(
            parsedProjectFlow.depositType === "AMOUNT"
              ? parsedProjectFlow.depositRequiredAmount || 0
              : parsedProjectFlow.depositValue || parsedProjectFlow.depositPercent || 30,
          ),
          depositPaidAmount: String(parsedProjectFlow.depositPaidAmount || 0),
          depositPaymentMethod: parsedProjectFlow.depositPaymentMethod || "UNSPECIFIED",
          depositReference: parsedProjectFlow.depositReference || "",
          balancePaidAmount: String(parsedProjectFlow.balancePaidAmount || 0),
          balancePaymentMethod: parsedProjectFlow.balancePaymentMethod || "UNSPECIFIED",
          balanceReference: parsedProjectFlow.balanceReference || "",
          scheduledDate: parsedProjectFlow.scheduledDate ? parsedProjectFlow.scheduledDate.slice(0, 10) : "",
          internalNotes: parsedProjectFlow.internalNotes || "",
          paymentNotes: parsedProjectFlow.paymentNotes || "",
        });
      }
    } catch (error) {
      showToast("Failed to load website order receipt draft", "error");
    }
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const agentSaleId = params.get("agentSaleId");
    if (!agentSaleId) return;

    const nextCustomerName = params.get("customerName") || "";
    const nextCustomerPhone = params.get("customerPhone") || "";
    const nextCustomerLocation = params.get("customerLocation") || "";
    const nextProductName = params.get("productName") || "";
    const nextQuantity = Number(params.get("quantity") || "1") || 1;
    const nextUnitPrice = Number(params.get("unitPrice") || "0") || 0;
    const nextDeliveryNotes = params.get("deliveryNotes") || "";
    const nextAgentName = params.get("agentName") || "";
    const nextPaymentType = (params.get("paymentType") || "").toLowerCase();

    if (nextCustomerName) setCustomerName(nextCustomerName);
    if (nextCustomerPhone) setCustomerPhone(nextCustomerPhone);
    if (nextCustomerLocation) {
      setDeliveryAddress(nextCustomerLocation);
      setShowAddressInput(true);
      setCustomerType("delivery");
    }
    if (nextDeliveryNotes) {
      setPodNote(nextDeliveryNotes);
      setNotes((current) => {
        const agentRef = nextAgentName ? `Agent referral: ${nextAgentName}` : "Agent referral";
        return [current, `Agent sale ${agentSaleId}`, agentRef, nextDeliveryNotes].filter(Boolean).join("\n");
      });
    } else {
      setNotes((current) => {
        const agentRef = nextAgentName ? `Agent referral: ${nextAgentName}` : "Agent referral";
        return [current, `Agent sale ${agentSaleId}`, agentRef].filter(Boolean).join("\n");
      });
    }

    if (nextProductName) {
      setItems([
        {
          ...newItem(),
          title: nextProductName,
          quantity: nextQuantity,
          unitPrice: nextUnitPrice,
        },
      ]);
    }

    if (nextPaymentType === "full_payment") {
      setSelectedPaymentMethods({ MPESA: true, CASH: false });
      const nextTotal = Number(params.get("amountPaid") || params.get("totalAmount") || "0") || 0;
      if (nextTotal > 0) setMpesaPaid(nextTotal);
    }
  }, []);

  const addRow = () => setItems((s) => [...s, newItem()]);
  const clearRow = (id: string) =>
    setItems((rows) =>
      rows.map((row) =>
        row.id === id
          ? {
              ...newItem(),
              id: row.id,
            }
          : row,
      ),
    );
  const removeRow = (id: string) =>
    setItems((rows) => {
      if (rows.length > 1) {
        return rows.filter((row) => row.id !== id);
      }

      return rows.map((row) =>
        row.id === id
          ? {
              ...newItem(),
              id: row.id,
            }
          : row,
      );
    });
  const updateRow = (id: string, patch: Partial<ItemRow>) => setItems((s) => s.map((r) => (r.id === id ? { ...r, ...patch } : r)));
  const updateTitleRow = (id: string, title: string) =>
    setItems((rows) =>
      rows.map((row) => {
        if (row.id !== id) return row;
        if (!row.productId) return { ...row, title };

        return {
          ...row,
          title,
          productId: undefined,
          sku: undefined,
          buyingPrice: "",
          variableCost: undefined,
          commissionEnabled: undefined,
          commissionAmount: undefined,
          commissionRequiresApproval: undefined,
        };
      }),
    );
  const addDeliveryFeeRow = () =>
    setItems((s) => [
      ...s,
      {
        ...newItem(),
        title: "Delivery fee",
        unitPrice: 0,
        isDeliveryFee: true,
      },
    ]);

  const buildCatalogRow = (product: PosCatalogProduct): ItemRow => {
    const defaultWarranty = typeof product.defaultWarranty === "string" ? product.defaultWarranty.trim() : "";
    return {
      ...newItem(),
      title: product.name,
      unitPrice: Number(product.sellingPrice || 0),
      productId: product.id,
      sku: product.sku,
      variableCost: Boolean(product.variableCost),
      buyingPrice:
        product.variableCost || product.lastBuyingPrice == null || Number(product.lastBuyingPrice) <= 0
          ? ""
          : Number(product.lastBuyingPrice),
      commissionEnabled: Boolean(product.commissionEnabled),
      commissionAmount: product.commissionAmount == null ? 0 : Number(product.commissionAmount),
      commissionRequiresApproval: Boolean(product.commissionRequiresApproval),
      warranty: defaultWarranty,
    };
  };

  const applyCatalogProductToRow = (rowId: string, product: PosCatalogProduct) => {
    const nextRow = buildCatalogRow(product);
    setItems((current) => current.map((row) => (row.id === rowId ? { ...row, ...nextRow, id: row.id } : row)));
    if (nextRow.warranty) {
      setShowWarranty(true);
    }
  };

  const addCatalogProduct = (product: PosCatalogProduct) => {
    const nextRow = buildCatalogRow(product);

    setItems((current) => {
      const blankRowIndex = current.findIndex(isBlankReceiptRow);
      if (blankRowIndex === -1) {
        return [...current, nextRow];
      }

      return current.map((row, index) => (index === blankRowIndex ? { ...row, ...nextRow, id: row.id } : row));
    });
    if (nextRow.warranty) {
      setShowWarranty(true);
    }
    setCatalogOpen(false);
  };

  const aiDescription = async (row: ItemRow) => {
    if (!row.title.trim()) return;
    setDescLoadingId(row.id);
    try {
      const response = await fetch("/api/ai/receipt-description", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ rawDescription: row.title }),
      });
      if (!response.ok) throw new Error("AI description failed");
      const data = await response.json().catch(() => null);
      if (data?.description) {
        updateRow(row.id, { title: data.description });
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "AI description failed", "error");
    } finally {
      setDescLoadingId(null);
    }
  };

  const normalizeName = async () => {
    if (!customerName || !customerName.trim()) return showToast('Enter a name to normalize', 'error');
    setNormalizingName(true);
    try {
      const res = await fetch('/api/ai/normalize-name', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name: customerName }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err?.error || 'Name normalization failed');
      }
      const data = await res.json().catch(() => null);
      const normalized = data?.name || data?.normalizedName || data?.normalized || null;
      if (normalized) {
        setCustomerName(String(normalized));
        showToast('Name normalized', 'success');
      } else {
        showToast('Name normalization returned no value', 'error');
      }
    } catch (e) {
      showToast(e instanceof Error ? e.message : 'Name normalization failed', 'error');
    } finally {
      setNormalizingName(false);
    }
  };

  const aiNotes = async () => {
    if (!items.length) return;
    setNotesLoading(true);
    try {
      const res = await fetch("/api/ai/receipt-notes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            items: items.map((item) => ({ description: item.title })),
            paymentMethod: primaryPaymentMethod,
          }),
      });
      if (!res.ok) throw new Error("AI notes failed");
      const data = await res.json().catch(() => null);
      if (data?.notes) {
        setNotes(data.notes);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : "AI notes failed", "error");
    } finally {
      setNotesLoading(false);
    }
  };

  const normalizedTaxRate = Number.isFinite(taxRate) ? taxRate : 0;
  const normalizedDiscount = Number.isFinite(discount) ? discount : 0;
  const toNumber = (value: number | "") => (typeof value === "number" ? value : 0);

  const subtotal = useMemo(() => items.reduce((acc, it) => acc + (Number(it.unitPrice || 0) * Number(it.quantity || 1)), 0), [items]);
  const taxAmount = showTax ? subtotal * (normalizedTaxRate / 100) : 0;
  const total = subtotal + taxAmount - normalizedDiscount;
  const balance = docType === "LAYAWAY" ? Math.max(0, total - deposit) : 0;
  const selectedStaff = staffMembers.find((a) => a.id === staffId);
  const effectiveShowDiscount = showDiscount || normalizedDiscount > 0;
  const showSplitPaymentInputs = (!isMpesaExpress && selectedPaymentMethods.MPESA && selectedPaymentMethods.CASH) || (isMpesaExpress && cashWithMpesaExpress);
  const numericCashPaid = toNumber(cashPaid);
  const numericMpesaPaid = toNumber(mpesaPaid);
  const normalizedPaymentBreakdown = useMemo(() => {
    if (isMpesaExpress) {
      const cash = cashWithMpesaExpress ? Math.max(0, Math.min(total, numericCashPaid)) : 0;
      return { cash, mpesa: Math.max(0, total - cash) };
    }
    if (!showSplitPaymentInputs) {
      return {
        cash: primaryPaymentMethod === "CASH" ? total : 0,
        mpesa: primaryPaymentMethod === "MPESA" ? total : 0,
      };
    }

    // A manual Cash + M-Pesa split must reflect the two amounts the cashier
    // actually received. Never silently allocate a missing amount to M-Pesa.
    const safeCash = Math.max(0, Math.min(total, numericCashPaid));
    const safeMpesa = Math.max(0, Math.min(total, numericMpesaPaid));
    return { cash: safeCash, mpesa: safeMpesa };
  }, [isMpesaExpress, cashWithMpesaExpress, showSplitPaymentInputs, primaryPaymentMethod, total, numericCashPaid, numericMpesaPaid]);

  const previewProjectFlow = useMemo(
    () =>
      customerType === "project"
        ? buildReceiptProjectFlow({
            stage: "RECEIPT_CREATED",
            paymentTerm: projectDraft.paymentTerm,
            depositType: projectDraft.depositType,
            depositValue: Number(projectDraft.depositValue || 0),
            depositPaidAmount: parseOptionalProjectAmount(projectDraft.depositPaidAmount),
            depositPaymentMethod: projectDraft.depositPaymentMethod,
            depositReference: projectDraft.depositReference || null,
            balancePaidAmount: parseOptionalProjectAmount(projectDraft.balancePaidAmount),
            balancePaymentMethod: projectDraft.balancePaymentMethod,
            balanceReference: projectDraft.balanceReference || null,
            projectValue: total,
            scheduledDate: projectDraft.scheduledDate || null,
            postedReceiptNumber: serial,
            internalNotes: projectDraft.internalNotes || null,
            paymentNotes: projectDraft.paymentNotes || null,
          })
        : null,
    [customerType, projectDraft, total, serial],
  );

  useEffect(() => {
    const cash = toNumber(cashPaid);
    const mpesa = toNumber(mpesaPaid);
    // In the Express flow the cashier may enter the cash portion while an
    // item price is still being completed. Do not erase that amount just
    // because the live receipt total is briefly zero.
    if (isMpesaExpress) {
      const cashApplied = Math.max(0, Math.min(total, cash));
      const nextMpesa = Math.max(0, total - cashApplied);
      if (Math.abs(mpesa - nextMpesa) > 0.1) {
        setMpesaPaid(nextMpesa);
      }
      return;
    }
    // Do not turn a manually entered Cash + M-Pesa split back into an
    // automatic split when the receipt total changes. Each amount is recorded
    // exactly as entered and save/preview verifies that they total correctly.
    if (showSplitPaymentInputs) {
      if (cash > total) setCashPaid(total);
      if (mpesa > total) setMpesaPaid(total);
      return;
    }
    if (cash > total) {
      setCashPaid(total);
      setMpesaPaid(0);
      return;
    }
    if (Math.abs(cash + mpesa - total) > 0.1) {
      setMpesaPaid(Math.max(0, total - cash));
    }
  }, [total, cashPaid, mpesaPaid, isMpesaExpress, showSplitPaymentInputs]);

  const buildDraft = (resolvedPaymentMethod: PaymentChoice) => ({
    items,
    subtotal,
    taxAmount,
    total,
    taxRate,
    showTax,
    discount: normalizedDiscount,
    showDiscount: effectiveShowDiscount,
    customerName,
    customerPhone,
    customerEmail,
    serial,
    docType,
    attendantName: selectedStaff?.name ?? "",
    paymentMethod: resolvedPaymentMethod,
    paymentDetailsShown,
    deposit: docType === "LAYAWAY" ? deposit : undefined,
    notes,
    deliveryAddress,
    // paperSize: fixed to A5, omitted from draft
    customerType,
    deliveryStatus: customerType === "delivery" ? deliveryStatus : undefined,
    deliveryPaymentTerm: customerType === "delivery" ? deliveryPaymentTerm : undefined,
    projectFlow:
      customerType === "project"
        ? buildReceiptProjectFlow({
            stage: "RECEIPT_CREATED",
            paymentTerm: projectDraft.paymentTerm,
            depositType: projectDraft.depositType,
            depositValue: Number(projectDraft.depositValue || 0),
            depositPaidAmount: parseOptionalProjectAmount(projectDraft.depositPaidAmount),
            depositPaymentMethod: projectDraft.depositPaymentMethod,
            depositReference: projectDraft.depositReference || null,
            balancePaidAmount: parseOptionalProjectAmount(projectDraft.balancePaidAmount),
            balancePaymentMethod: projectDraft.balancePaymentMethod,
            balanceReference: projectDraft.balanceReference || null,
            projectValue: total,
            scheduledDate: projectDraft.scheduledDate || null,
            postedReceiptNumber: serial,
            internalNotes: projectDraft.internalNotes || null,
            paymentNotes: projectDraft.paymentNotes || null,
          })
        : undefined,
    paymentBreakdown: {
      cash: normalizedPaymentBreakdown.cash,
      mpesa: normalizedPaymentBreakdown.mpesa,
    },
    paymentMethods: { ...selectedPaymentMethods, CASH: selectedPaymentMethods.CASH || (isMpesaExpress && cashWithMpesaExpress), MPESA_EXPRESS: isMpesaExpress, PESAPAL: isPesapal },
    paymentCollectionMethod: isManualMpesaSelected ? manualMpesaCollectionMethod || undefined : undefined,
  });

  const [lastSavedPrintableUrl, setLastSavedPrintableUrl] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    const restoreLastPrintableReceipt = async () => {
      try {
        const savedUrl = window.sessionStorage.getItem(LAST_SAVED_PRINTABLE_RECEIPT_KEY);
        if (savedUrl?.startsWith("/receipts/print/")) {
          if (!cancelled) {
            setLastSavedPrintableUrl(savedUrl);
          }
          return;
        }

        // A cashier may have reloaded the POS page or used another browser tab.
        // Restore today's latest accessible POS receipt so the action is useful
        // even before this browser has saved its first local receipt link.
        const response = await fetch("/api/receipts?onlyPos=1&scope=global&page=1&size=1", {
          cache: "no-store",
          credentials: "same-origin",
        });
        const data = await response.json().catch(() => ({}));
        const receiptId = typeof data?.receipts?.[0]?.id === "string" ? data.receipts[0].id : "";
        if (!cancelled && receiptId) {
          const url = `/receipts/print/${encodeURIComponent(receiptId)}`;
          window.sessionStorage.setItem(LAST_SAVED_PRINTABLE_RECEIPT_KEY, url);
          setLastSavedPrintableUrl(url);
        }
      } catch {
        // The button remains available and explains when no printable receipt exists.
      }
    };
    void restoreLastPrintableReceipt();
    return () => {
      cancelled = true;
    };
  }, []);

  const toBase64Utf8 = (value: string) => {
    const bytes = new TextEncoder().encode(value);
    let binary = "";
    for (const b of bytes) binary += String.fromCharCode(b);
    return btoa(binary);
  };

  const buildPreviewUrl = (draft: ReturnType<typeof buildDraft>) => {
    const encoded = encodeURIComponent(toBase64Utf8(JSON.stringify(draft)));
    // always preview using A5
    return `/receipts/preview?draft=${encoded}`;
  };

  const openPreviewWindow = (draft: ReturnType<typeof buildDraft>, autoPrint = false) => {
    try {
      const url = buildPreviewUrl(draft);
      if (autoPrint) {
        const previewWindow = window.open(`${url}&autoPrint=1`, "_blank");
        if (!previewWindow) throw new Error("Popup blocked");
      } else {
        // Keep the cashier in the same workflow. Opening a separate preview
        // tab can leave the browser focused on its native print UI.
        setPreviewUrl(url);
      }
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to open preview", "error");
      return false;
    }
  };

  const openSavedReceiptWindow = (receiptId: string, autoPrint = false) => {
    try {
      const url = `/receipts/print/${encodeURIComponent(receiptId)}`;
      setLastSavedPrintableUrl(url);
      window.sessionStorage.setItem(LAST_SAVED_PRINTABLE_RECEIPT_KEY, url);
      const params = new URLSearchParams();
      if (autoPrint) params.set("autoPrint", "1");
      const query = params.toString();
      const target = query ? `${url}?${query}` : url;
      const receiptWindow = window.open(target, "_blank");
      if (!receiptWindow) {
        throw new Error("Popup blocked");
      }
      return true;
    } catch (err) {
      showToast(err instanceof Error ? err.message : "Failed to open saved receipt", "error");
      return false;
    }
  };

  const lookupSavedReceiptId = async (receiptSerial: string) => {
    const query = receiptSerial.trim();
    if (!query) return "";

    const attempts: Array<{ useGlobalScope: boolean; attendantFilter?: string | null }> = [
      { useGlobalScope: true, attendantFilter: staffId },
      { useGlobalScope: true, attendantFilter: null },
      { useGlobalScope: false, attendantFilter: staffId },
      { useGlobalScope: false, attendantFilter: null },
    ];

    for (const attempt of attempts) {
      try {
        const params = new URLSearchParams();
        params.set("q", query);
        params.set("onlyPos", "1");
        params.set("page", "1");
        params.set("size", "10");
        if (attempt.attendantFilter) {
          params.set("attendantId", attempt.attendantFilter);
        }
        if (attempt.useGlobalScope) {
          params.set("scope", "global");
        }
        const res = await fetch(`/api/receipts?${params.toString()}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (!res.ok) {
          console.error("[receipts][client] receipt lookup failed", {
            receiptSerial: query,
            status: res.status,
            staffId: attempt.attendantFilter ?? null,
            scope: attempt.useGlobalScope ? "global" : "mine",
          });
          continue;
        }
        const data = await res.json().catch(() => ({}));
        const rows = Array.isArray(data?.receipts) ? data.receipts : [];
        const exact = rows.find((row: any) => {
          const orderRef = typeof row?.orderRef === "string" ? row.orderRef.trim() : "";
          const receiptNumber = typeof row?.receiptNumber === "string" ? row.receiptNumber.trim() : "";
          return orderRef === query || receiptNumber === query;
        });
        const resolvedId = typeof exact?.id === "string" ? exact.id : "";
        if (resolvedId) {
          console.info("[receipts][client] resolved missing receiptId via lookup", {
            receiptSerial: query,
            receiptId: resolvedId,
            staffId: attempt.attendantFilter ?? null,
            scope: attempt.useGlobalScope ? "global" : "mine",
          });
          return resolvedId;
        }
        console.warn("[receipts][client] receipt lookup found no exact serial match", {
          receiptSerial: query,
          returnedRows: rows.length,
          staffId: attempt.attendantFilter ?? null,
          scope: attempt.useGlobalScope ? "global" : "mine",
        });
      } catch (error) {
        console.error("[receipts][client] receipt lookup crashed", {
          receiptSerial: query,
          staffId: attempt.attendantFilter ?? null,
          scope: attempt.useGlobalScope ? "global" : "mine",
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }

    return "";
  };

  const verifySavedReceiptReady = async (receiptId: string) => {
    const attemptsMs = [0, 300, 700, 1500, 2500, 4000];
    for (const delayMs of attemptsMs) {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }
      try {
        const res = await fetch(`/api/receipts/${encodeURIComponent(receiptId)}`, {
          cache: "no-store",
          credentials: "same-origin",
        });
        if (res.ok) {
          return true;
        }
      } catch (error) {
        console.warn("[receipts][client] saved receipt readiness probe failed", {
          receiptId,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return false;
  };

  const togglePaymentMethodSelection = (method: "MPESA" | "CASH") => {
    if (expressPayment) {
      showToast("Complete, retry, or switch the active M-Pesa Express payment before changing methods", "error");
      return;
    }
    setIsMpesaExpress(false);
    setIsPesapal(false);
    setCashWithMpesaExpress(false);
    setSelectedPaymentMethods((prev) => {
      const isActive = prev[method];
      const other = method === "MPESA" ? "CASH" : "MPESA";
      if (isActive && !prev[other]) {
        return prev; // always keep at least one method selected
      }
      return { ...prev, [method]: !isActive };
    });
  };

  const reopenLastPrintableReceipt = async () => {
    const savedUrl = lastSavedPrintableUrl || window.sessionStorage.getItem(LAST_SAVED_PRINTABLE_RECEIPT_KEY);
    if (!savedUrl?.startsWith("/receipts/print/")) {
      showToast("No saved printable receipt is available yet.", "error");
      return;
    }
    const receiptId = savedUrl.split("/").pop();
    if (!receiptId) {
      showToast("The saved receipt link is invalid. Please open receipt history.", "error");
      return;
    }
    // Open a blank tab while this is still a user-initiated action; after the
    // required accountability checks succeed we safely navigate it to print.
    const receiptWindow = window.open("", "_blank");
    if (!receiptWindow) {
      showToast("Popup blocked. Allow popups to reopen the receipt.", "error");
      return;
    }
    try {
      const detailResponse = await fetch(`/api/receipts/${encodeURIComponent(receiptId)}`, {
        cache: "no-store",
        credentials: "same-origin",
      });
      const detail = await detailResponse.json().catch(() => ({}));
      if (!detailResponse.ok || !detail?.receipt) {
        throw new Error(detail?.error || "You cannot access this receipt.");
      }
      const receipt = detail.receipt;
      const receiptNumber = String(receipt.receiptNumber || receipt.order?.orderNumber || receiptId);
      const customerName = String(receipt.order?.customerName || "Customer");
      const amount = Number(receipt.order?.totalAmount || 0).toLocaleString("en-KE");
      const createdAt = new Date(receipt.generatedAt || receipt.createdAt).toLocaleString("en-KE");
      const confirmed = window.confirm(`REPRINT — NOT A NEW PAYMENT\n\nReceipt: ${receiptNumber}\nCustomer: ${customerName}\nDate: ${createdAt}\nAmount: KES ${amount}\n\nContinue to reprint this existing receipt?`);
      if (!confirmed) {
        receiptWindow.close();
        return;
      }
      const reason = window.prompt("Reason for reprint (recorded in the audit log):");
      if (!reason?.trim()) {
        receiptWindow.close();
        showToast("A reprint reason is required for accountability.", "error");
        return;
      }
      const auditResponse = await fetch(`/api/receipts/${encodeURIComponent(receiptId)}/reprint`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ reason: reason.trim() }),
      });
      const audit = await auditResponse.json().catch(() => ({}));
      if (!auditResponse.ok) throw new Error(audit?.error || "Unable to record the reprint.");
      receiptWindow.location.href = `${savedUrl}?reprint=1&autoPrint=1`;
    } catch (error) {
      receiptWindow.close();
      showToast(error instanceof Error ? error.message : "Unable to prepare the reprint.", "error");
    }
  };

  const selectMpesaExpress = () => {
    if (expressPayment) return;
    setIsMpesaExpress(true);
    setIsPesapal(false);
    setCashWithMpesaExpress(false);
    setCashPaid(0);
    setMpesaPaid(total);
    setMpesaPayerPhone("");
    setEditingMpesaPayerPhone(false);
    setExternalPaymentReference("");
    setSelectedPaymentMethods({ MPESA: false, CASH: false });
  };

  const selectPesapal = () => {
    if (expressPayment) return;
    setIsMpesaExpress(false);
    setIsPesapal(true);
    setCashWithMpesaExpress(false);
    setCashPaid(0);
    setMpesaPaid(0);
    setMpesaPayerPhone("");
    setEditingMpesaPayerPhone(false);
    setExternalPaymentReference("");
    setSelectedPaymentMethods({ MPESA: false, CASH: false });
  };

  const handleCustomerTypeSelection = (type: "walk-in" | "online" | "delivery" | "pod" | "project") => {
    setCustomerType(type);
    setManualMpesaCollectionMethod((current) => {
      if (type === "pod") return "SPEEDAF_PAYBILL";
      return current === "SPEEDAF_PAYBILL" ? "" : current;
    });
    if (type === "project") {
      setDocType("RECEIPT");
    }
    if (type === "delivery") {
      // ensure address input is visible for delivery customers
      setShowAddressInput(true);
      setDeliveryPaymentTerm("PAY_ON_DELIVERY");
    }
    if (type !== "delivery") {
      setDeliveryStatus("pending");
    }
    if (type !== "pod") {
      setPodNote("");
    } else {
      setShowAddressInput(true);
    }
    if (type === "project") {
      setShowAddressInput(true);
    }
  };

  const handleCashPaidChange = (rawValue: string) => {
    if (rawValue === "") {
      setCashPaid("");
      if (isMpesaExpress) setMpesaPaid(Math.max(0, total));
      return;
    }
    const parsed = Number(rawValue);
    if (Number.isNaN(parsed)) return;
    if (isMpesaExpress && total <= 0) {
      // Keep the amount visible while the cashier finishes the receipt. The
      // server still rejects an Express prompt unless a positive balance is
      // available, so this cannot create an invalid payment.
      setCashPaid(Math.max(0, parsed));
      setMpesaPaid(0);
      return;
    }
    const clamped = Math.max(0, Math.min(total, parsed));
    setCashPaid(clamped);
    if (isMpesaExpress) setMpesaPaid(Math.max(0, total - clamped));
  };

  const handleMpesaPaidChange = (rawValue: string) => {
    if (rawValue === "") {
      setMpesaPaid("");
      return;
    }
    const parsed = Number(rawValue);
    if (Number.isNaN(parsed)) return;
    const clamped = Math.max(0, Math.min(total, parsed));
    setMpesaPaid(clamped);
  };

  const handlePreview = (autoPrint = false) => {
    if (!staffId && !canCreateUnassigned) {
      showToast("Select staff before previewing", "error");
      return;
    }
    if (!hasPaymentMethodSelection) {
      showToast("Select a payment method before previewing", "error");
      return;
    }
    if (isManualMpesaSelected && !manualMpesaCollectionMethod) {
      showToast("Select the payment collection source before previewing", "error");
      return;
    }
    if (showSplitPaymentInputs && !isMpesaExpress && (
      cashPaid === "" || mpesaPaid === "" || numericCashPaid <= 0 || numericMpesaPaid <= 0 ||
      Math.round((numericCashPaid + numericMpesaPaid) * 100) !== Math.round(total * 100)
    )) {
      showToast("Enter positive cash and M-Pesa amounts that add up exactly to the receipt total", "error");
      return;
    }
    if (!customerType) {
      showToast("Select a customer type before previewing", "error");
      return;
    }
    const draft = buildDraft(primaryPaymentMethod);
    return openPreviewWindow(draft, autoPrint);
  };

  const resetForm = () => {
    setItems([newItem()]);
    setCustomerName("");
    setCustomerPhone("");
    setCustomerEmail("");
    setCustomerType("");
    setDeliveryStatus("pending");
    setPodNote("");
    setPodCounty("");
    setPodArea("");
    setPodStationId("");
    setProjectDraft(createDefaultProjectDraft());
    setDeposit(0);
    setShowSerials(false);
    setShowWarranty(false);
    setGlobalWarranty("");
    setCashPaid(0);
    setMpesaPaid(0);
    setNotes("");
    setSerial(generateReceiptSerial());
    setDocType("RECEIPT");
    setCatalogOpen(false);
    setStaffId(defaultStaffId);
    setIsMpesaExpress(false);
    setIsPesapal(false);
    setManualMpesaCollectionMethod("");
    setMpesaPayerPhone("");
    setEditingMpesaPayerPhone(false);
    setExternalPaymentReference("");
    setExpressPayment(null);
  };

  const sendMpesaExpressPrompt = async (receiptId: string, reference: string) => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 25_000);
    let response: Response;
    try {
      response = await fetch("/api/payments/mpesa/stk", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      credentials: "same-origin",
      body: JSON.stringify({ resourceType: "ORDER", reference, phoneNumber: mpesaPayerPhone.trim() || customerPhone.trim() }),
        signal: controller.signal,
      });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        throw new Error("The M-Pesa request took too long. Retry the prompt or use Paybill.");
      }
      throw error;
    } finally {
      window.clearTimeout(timeout);
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok || !body?.ok || !body?.checkoutRequestId) {
      throw new Error(body?.error || "Unable to send the M-Pesa Express prompt");
    }
    setExpressPayment({
      receiptId,
      reference,
      checkoutRequestId: body.checkoutRequestId,
      mpesaAmount: Number(body.amount || normalizedPaymentBreakdown.mpesa),
      status: "AWAITING_PIN",
      message: body.alreadyPending
        ? "An M-Pesa prompt is already open on the customer’s phone."
        : "Prompt sent. Ask the customer to enter their M-Pesa PIN.",
    });
  };

  const retryMpesaExpressPrompt = async () => {
    if (!expressPayment) return;
    setSaving(true);
    setExpressPayment((current) => current ? { ...current, status: "STARTING", message: "Sending a new M-Pesa prompt…" } : null);
    try {
      await sendMpesaExpressPrompt(expressPayment.receiptId, expressPayment.reference);
    } catch (error) {
      setExpressPayment((current) => current ? { ...current, status: "FAILED", message: error instanceof Error ? error.message : "Unable to retry the M-Pesa prompt." } : null);
    } finally {
      setSaving(false);
    }
  };

  const selectPaybillPayment = async (paymentCollectionMethod: PaybillCollectionMethod) => {
    if (!expressPayment) return;
    try {
      const response = await fetch(`/api/receipts/${encodeURIComponent(expressPayment.receiptId)}/payment-method`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ paymentMethod: "MPESA", paymentCollectionMethod }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || "Unable to switch this sale to Paybill");
      const option = PAYBILL_OPTIONS.find((item) => item.value === paymentCollectionMethod);
      setExternalPaymentReference("");
      setExpressPayment((current) => current ? {
        ...current,
        status: "PAYBILL",
        checkoutRequestId: null,
        paymentCollectionMethod,
        message: option?.external
          ? `Use the selected ${option.label} channel, then confirm payment to print the receipt.`
          : "Use the Betech Paybill details below. The receipt prints after payment is confirmed.",
      } : null);
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to switch to Paybill", "error");
    }
  };

  const confirmExternalPayment = async () => {
    if (!expressPayment?.receiptId) return;
    const paymentCollectionMethod = expressPayment.paymentCollectionMethod;
    const option = PAYBILL_OPTIONS.find((item) => item.value === paymentCollectionMethod);
    if (!option?.external) return;
    setSaving(true);
    try {
      const response = await fetch(`/api/receipts/${encodeURIComponent(expressPayment.receiptId)}/external-payment`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ paymentCollectionMethod, paymentReference: externalPaymentReference }),
      });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body?.error || "Unable to confirm external payment");
      openSavedReceiptWindow(expressPayment.receiptId, true);
      showToast(
        body?.alreadyConfirmed
          ? "Payment is already recorded. Opening the receipt to print."
          : `${option.label} payment confirmed. Opening the receipt to print.`,
        "success",
      );
      onCreated?.({ receiptId: expressPayment.receiptId }, { staffId, serial: expressPayment.reference, receiptId: expressPayment.receiptId });
      resetForm();
    } catch (error) {
      showToast(error instanceof Error ? error.message : "Unable to confirm external payment", "error");
    } finally {
      setSaving(false);
    }
  };

  useEffect(() => {
    if (!expressPayment?.checkoutRequestId || expressPayment.status !== "AWAITING_PIN") return;
    let cancelled = false;
    const checkoutRequestId = expressPayment.checkoutRequestId;
    const receiptId = expressPayment.receiptId;
    const reference = expressPayment.reference;
    const poll = async () => {
      try {
        const response = await fetch(`/api/payments/mpesa/stk/status?checkoutRequestId=${encodeURIComponent(checkoutRequestId)}`, { cache: "no-store", credentials: "same-origin" });
        const body = await response.json().catch(() => ({}));
        if (cancelled || !response.ok || !body?.payment) return;
        const status = String(body.payment.status || "").toUpperCase();
        if (status === "SUCCESS" && !completedExpressCheckoutIds.current.has(checkoutRequestId)) {
          completedExpressCheckoutIds.current.add(checkoutRequestId);
          openSavedReceiptWindow(receiptId, true);
          showToast("M-Pesa payment confirmed. Opening the receipt to print.", "success");
          onCreated?.({ receiptId }, { staffId, serial: reference, receiptId });
          resetForm();
          return;
        }
        if (status === "FAILED" || status === "CANCELLED") {
          setExpressPayment((current) => current && current.checkoutRequestId === checkoutRequestId
            ? { ...current, status: "FAILED", message: body.payment.resultDescription || "The M-Pesa prompt was not completed. Retry or use Paybill." }
            : current);
        }
      } catch {
        // The next poll will update the cashier if the network is temporarily unavailable.
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
    // The prompt is deliberately polled by its immutable checkout request ID.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expressPayment?.checkoutRequestId, expressPayment?.status]);

  useEffect(() => {
    if (
      !expressPayment ||
      expressPayment.status !== "PAYBILL" ||
      expressPayment.paymentCollectionMethod !== "MPESA_PAYBILL"
    ) return;
    let cancelled = false;
    const completionKey = `PAYBILL:${expressPayment.receiptId}`;
    const poll = async () => {
      try {
        const response = await fetch(`/api/receipts/${encodeURIComponent(expressPayment.receiptId)}/payment-status`, { cache: "no-store", credentials: "same-origin" });
        const body = await response.json().catch(() => ({}));
        if (cancelled || !response.ok || !body?.confirmed || completedExpressCheckoutIds.current.has(completionKey)) return;
        completedExpressCheckoutIds.current.add(completionKey);
        openSavedReceiptWindow(expressPayment.receiptId, true);
        showToast("Paybill payment confirmed. Opening the receipt to print.", "success");
        onCreated?.({ receiptId: expressPayment.receiptId }, { staffId, serial: expressPayment.reference, receiptId: expressPayment.receiptId });
        resetForm();
      } catch {
        // Keep checking while the customer completes the Paybill payment.
      }
    };
    void poll();
    const timer = window.setInterval(() => void poll(), 3000);
    return () => { cancelled = true; window.clearInterval(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [expressPayment?.receiptId, expressPayment?.status, expressPayment?.paymentCollectionMethod]);

  const handleSave = async () => {

    if (!staffId && !canCreateUnassigned) return showToast("Select staff", "error");
    if (!items.length) return showToast("Add at least one item", "error");
    if (!hasPaymentMethodSelection) return showToast("Select payment method", "error");
    if (!customerName.trim()) return showToast("Customer name is required", "error");
    if (!customerPhone.trim()) return showToast("Customer phone is required", "error");
    if (!customerType) return showToast("Select a customer type", "error");
    if (customerType === "pod" && !getSpeedafPickupStation(podStationId)) {
      return showToast("Select a Speedaf collection point for this POD order", "error");
    }
    if (customerType === "project" && !deliveryAddress?.trim()) {
      return showToast("Project address is required", "error");
    }
    if (customerType === "delivery" && deliveryStatus === "failed") {
      return showToast("Delivery marked as failed cannot be submitted", "error");
    }
    if (total <= 0) return showToast("Total must be greater than zero", "error");
    const resolvedPaymentMethod = primaryPaymentMethod;
    if (isManualMpesaSelected && !manualMpesaCollectionMethod) {
      return showToast("Select the payment collection source for reconciliation", "error");
    }
    if (showSplitPaymentInputs && !isMpesaExpress && (
      cashPaid === "" || mpesaPaid === "" || numericCashPaid <= 0 || numericMpesaPaid <= 0 ||
      Math.round((numericCashPaid + numericMpesaPaid) * 100) !== Math.round(total * 100)
    )) {
      return showToast("Enter positive cash and M-Pesa amounts that add up exactly to the receipt total", "error");
    }
    if (resolvedPaymentMethod === "MPESA_EXPRESS") {
      const cashPortion = normalizedPaymentBreakdown.cash;
      const mpesaBalance = normalizedPaymentBreakdown.mpesa;
      if (cashPortion < 0 || cashPortion >= total || mpesaBalance <= 0) {
        return showToast("Leave a positive balance for the M-Pesa Express prompt", "error");
      }
      if (!Number.isInteger(mpesaBalance)) {
        return showToast("The M-Pesa Express balance must be a whole KES amount", "error");
      }
    }
    const projectFlow =
      customerType === "project"
        ? buildReceiptProjectFlow({
            stage: "RECEIPT_CREATED",
            paymentTerm: projectDraft.paymentTerm,
            depositType: projectDraft.depositType,
            depositValue: Number(projectDraft.depositValue || 0),
            depositPaidAmount: parseOptionalProjectAmount(projectDraft.depositPaidAmount),
            depositPaymentMethod: projectDraft.depositPaymentMethod,
            depositReference: projectDraft.depositReference || null,
            balancePaidAmount: parseOptionalProjectAmount(projectDraft.balancePaidAmount),
            balancePaymentMethod: projectDraft.balancePaymentMethod,
            balanceReference: projectDraft.balanceReference || null,
            projectValue: total,
            scheduledDate: projectDraft.scheduledDate || null,
            postedReceiptNumber: serial,
            internalNotes: projectDraft.internalNotes || null,
            paymentNotes: projectDraft.paymentNotes || null,
          })
        : null;
    const normalizedItems = items.map((it) => ({
      title: it.title.trim(),
      quantity: Number(it.quantity || 1),
      unitPrice: Number(it.unitPrice || 0),
      isDeliveryFee: Boolean(it.isDeliveryFee),
      serial: showSerials ? it.serial || null : null,
      warranty: it.warranty?.trim() || null,
      productId: it.productId || null,
      sku: it.sku || null,
      buyingPrice: it.variableCost ? null : Number(it.buyingPrice || 0),
      variableCost: Boolean(it.variableCost),
      commissionEnabled: Boolean(it.commissionEnabled),
      commissionAmount: Number(it.commissionAmount || 0),
      commissionRequiresApproval: Boolean(it.commissionRequiresApproval),
    }));
    const hasInvalidItem = normalizedItems.some((it) => !it.title || it.unitPrice <= 0);
    if (hasInvalidItem) {
      return showToast("Each item needs a description and price", "error");
    }

    setSaving(true);
    if (resolvedPaymentMethod === "MPESA_EXPRESS") {
      setExpressPayment({
        receiptId: "",
        reference: serial,
        checkoutRequestId: null,
        mpesaAmount: normalizedPaymentBreakdown.mpesa,
        status: "STARTING",
        message: "Preparing the receipt and M-Pesa prompt…",
      });
    }
    try {
      const payload = {
        docType: docType.toLowerCase(),
        serial,
        date: new Date().toISOString(),
        customerName,
        customerPhone,
        customerEmail: customerEmail || undefined,
        shopId: shopId || undefined,
        deliveryAddress: deliveryAddress || undefined,
        attendantId: staffId,
        issuedById: staffId,
        attendantName: selectedStaff?.name || "",
        taxRate: normalizedTaxRate,
        showTax,
        discount: normalizedDiscount,
        showDiscount: effectiveShowDiscount,
        paymentDetailsShown,
        // PESAPAL is stored as a collection channel. The underlying POS
        // payment enum remains MPESA/CASH for legacy ledgers, while the order
        // stays unpaid until Pesapal verifies the customer payment.
        paymentMethod: resolvedPaymentMethod === "PESAPAL" ? "MPESA" : resolvedPaymentMethod,
        customerType,
        deliveryStatus: customerType === "delivery" ? deliveryStatus : undefined,
        deliveryPaymentTerm: customerType === "delivery" ? deliveryPaymentTerm : undefined,
        podDelivery: customerType === "pod" ? { note: podNote || "", pickupStationId: podStationId } : undefined,
        projectFlow: projectFlow ?? undefined,
        notes,
        websiteOrderId: websiteOrderId || undefined,
        globalWarranty: globalWarranty || undefined,
        deposit: docType === "LAYAWAY" ? deposit : undefined,
          paymentBreakdown: {
            cash: normalizedPaymentBreakdown.cash,
            mpesa: normalizedPaymentBreakdown.mpesa,
          },
          metadata:
            websiteOrderId || prefillMetadata || resolvedPaymentMethod === "MPESA_EXPRESS" || resolvedPaymentMethod === "PESAPAL" || isManualMpesaSelected
              ? {
                  ...(prefillMetadata ?? {}),
                  ...(resolvedPaymentMethod === "MPESA_EXPRESS"
                    ? {
                        paymentCollectionMethod: "MPESA_EXPRESS",
                        mpesaExpressInitiatedAt: new Date().toISOString(),
                        mpesaPayerPhone: mpesaPayerPhone.trim() || customerPhone.trim(),
                        cashPortion: normalizedPaymentBreakdown.cash,
                        mpesaExpressBalance: normalizedPaymentBreakdown.mpesa,
                      }
                    : {}),
                  ...(resolvedPaymentMethod === "PESAPAL"
                    ? {
                        paymentCollectionMethod: "PESAPAL",
                        pesapalPaymentLinkSentAt: new Date().toISOString(),
                      }
                    : {}),
                  ...(isManualMpesaSelected
                    ? {
                        paymentCollectionMethod: manualMpesaCollectionMethod,
                        manualMpesaRecordedAt: new Date().toISOString(),
                      }
                    : {}),
                  ...(websiteOrderId
                    ? {
                        source: "WEBSITE",
                        websiteOrderId,
                        websiteOrderRef,
                      }
                    : {}),
                }
              : undefined,
          items: normalizedItems,
        };

      const saveController = new AbortController();
      const saveTimeout = window.setTimeout(() => saveController.abort(), 35_000);
      let res: Response;
      try {
        res = await fetch("/api/receipts", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          credentials: "same-origin",
          signal: saveController.signal,
        });
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError") {
          throw new Error("The receipt is taking longer than expected. Please check receipt history before trying again to avoid a duplicate sale.");
        }
        throw error;
      } finally {
        window.clearTimeout(saveTimeout);
      }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        // handle duplicate owner (409) specially
        if (res.status === 409 && data?.code === "DUPLICATE_RECEIPT") {
          setDuplicateOwner(data.owner ?? { message: data.message });
          showToast(data?.message || "Duplicate receipt detected", "error");
          return;
        }
        return showToast(data?.error || "Failed to save receipt", "error");
      }

      if (data?.persistenceConfirmed === false && resolvedPaymentMethod !== "MPESA_EXPRESS") {
        showToast(data?.message || "Receipt is awaiting confirmation. Do not print or recreate it yet.", "error");
        onCreated?.(data, { staffId, serial, receiptId: typeof data?.receiptId === "string" ? data.receiptId : null });
        return;
      }

      let receiptId = typeof data?.receiptId === "string" ? data.receiptId : "";
      if (!receiptId) {
        receiptId = await lookupSavedReceiptId(serial);
      }

      if (!receiptId) {
        showToast("Receipt was created but could not be verified yet. Please retry opening it from receipt history.", "error");
        onCreated?.(data, { staffId, serial, receiptId: null });
        return;
      }

      if (resolvedPaymentMethod === "MPESA_EXPRESS") {
        try {
          await sendMpesaExpressPrompt(receiptId, serial);
        } catch (error) {
          setExpressPayment({
            receiptId,
            reference: serial,
            checkoutRequestId: null,
            mpesaAmount: normalizedPaymentBreakdown.mpesa,
            status: "FAILED",
            message: error instanceof Error ? error.message : "The M-Pesa prompt could not be sent. Retry or switch to Paybill.",
          });
        }
        return;
      }

      const receiptReady = await verifySavedReceiptReady(receiptId);
      if (!receiptReady) {
        showToast("Receipt was saved but is still syncing. Please open it from receipt history in a few seconds.", "error");
        onCreated?.({ ...data, receiptId }, { staffId, serial, receiptId });
        return;
      }

      // Open the persisted receipt route so printing/sending follows the normal POS receipt flow.
      const receiptOpened = openSavedReceiptWindow(receiptId, true);
      if (receiptOpened) {
        showToast("Saved receipt", "success");
        onCreated?.({ ...data, receiptId }, { staffId, serial, receiptId });
        resetForm();
      }
    } catch (err) {
      if (resolvedPaymentMethod === "MPESA_EXPRESS") {
        setExpressPayment((current) => ({
          receiptId: current?.receiptId || "",
          reference: current?.reference || serial,
          checkoutRequestId: null,
          mpesaAmount: current?.mpesaAmount || normalizedPaymentBreakdown.mpesa,
          status: "FAILED",
          message: err instanceof Error ? err.message : "Unable to prepare the M-Pesa prompt. Retry or use Paybill.",
        }));
      }
      showToast(err instanceof Error ? err.message : "Failed to save", "error");
    } finally {
      setSaving(false);
    }
  };

  const labelClass = "text-xs uppercase tracking-wide text-slate-400";
  const fieldClass = "mt-1 w-full min-w-0 rounded-xl border border-slate-800 bg-slate-950/80 px-3 py-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-400/60 focus:outline-none";
  const checkboxClass = "h-4 w-4 rounded border-slate-700 bg-slate-900 text-emerald-500 focus:ring-emerald-500";

    return (
    <>
      <div className="receipt-screen space-y-6">
      {showHero && (
        <header className="space-y-1">
          <p className="text-xs uppercase tracking-[0.2em] text-slate-400">Operations Desk</p>
          <h1 className="text-2xl font-semibold sm:text-3xl">Receipts, PODs &amp; Quotations</h1>
          <p className="text-sm text-slate-300">
            Track, search, and open saved customer documents without leaving this page.
          </p>
        </header>
      )}

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <div>
          <label className={labelClass}>{canCreateUnassigned ? "Sales owner (optional)" : "Staff*"}</label>
          <select
            value={staffId ?? ""}
            onChange={(e) => setStaffId(e.target.value || null)}
            className={`${fieldClass} appearance-none`}
            required={!canCreateUnassigned}
          >
            <option value="">{canCreateUnassigned ? "Unassigned — no sales owner" : "Select staff"}</option>
            {staffMembers.map((a) => (
              <option key={a.id} value={a.id}>{a.name}</option>
            ))}
          </select>
        </div>
        {canCreateUnassigned && branchList.length > 0 ? <div>
          <label className={labelClass}>Sales branch</label>
          <select value={shopId} onChange={(e) => setShopId(e.target.value)} className={`${fieldClass} appearance-none`}>
            <option value="">Default branch</option>
            {branchList.map((branch) => <option key={branch.id} value={branch.id}>{branch.name}{branch.location ? ` — ${branch.location}` : ""}</option>)}
          </select>
          <p className="mt-1 text-xs text-slate-400">Recorded with this sale for branch reporting and commission.</p>
        </div> : null}
        <div>
          <label className={labelClass}>Document Type</label>
          <select
            value={docType}
            onChange={(e) => setDocType(e.target.value)}
            disabled={customerType === "project"}
            className={`${fieldClass} appearance-none ${customerType === "project" ? "cursor-not-allowed opacity-70" : ""}`}
          >
            <option>RECEIPT</option>
            <option>INVOICE</option>
            <option>QUOTATION</option>
            <option>LAYAWAY</option>
          </select>
          {customerType === "project" ? (
            <p className="mt-1 text-xs text-cyan-200">Projects are saved as receipt-backed project records so they appear in the Projects workspace.</p>
          ) : null}
        </div>
      </div>

      <div className="grid gap-4 md:grid-cols-3 items-center">
        <div>
          <label className={`${labelClass} flex items-center justify-between`}>
            <span>Serial / Receipt No.</span>
            <button
              type="button"
              className="text-[11px] font-medium text-emerald-300 hover:underline"
              onClick={() => setSerial(generateReceiptSerial())}
            >
              Regenerate
            </button>
          </label>
          <input
            value={serial}
            readOnly
            placeholder="Auto-generated"
            className={`${fieldClass} cursor-not-allowed text-slate-400`}
          />
          
        </div>
        <div>
          <label className={labelClass}>Customer Name</label>
          <div className="flex items-center gap-2 min-w-0">
            <input
              value={customerName}
              onChange={(e) => setCustomerName(e.target.value)}
              placeholder="Customer name"
              className={`${fieldClass} flex-1`}
            />
            <button
              type="button"
              onClick={normalizeName}
              disabled={normalizingName}
              className={`flex-none inline-flex items-center justify-center whitespace-nowrap h-10 rounded-xl border border-slate-700 bg-slate-900 px-3 text-sm font-semibold text-amber-300 hover:bg-slate-800 ${normalizingName ? 'opacity-60 pointer-events-none' : ''}`}
            >
              <span className="inline-flex items-center gap-2">{normalizingName ? '…' : <><span>✨</span><span>AI</span></>}</span>
            </button>
          </div>
        </div>
        <div>
          <label className={labelClass}>Customer Phone</label>
          <input
            value={customerPhone}
            onChange={(e) => setCustomerPhone(e.target.value)}
            placeholder="07..."
            className={fieldClass}
          />
        </div>
        <div>
          <label className={labelClass}>Customer Email</label>
          <input
            type="email"
            value={customerEmail}
            onChange={(e) => setCustomerEmail(e.target.value)}
            placeholder="customer@example.com"
            className={fieldClass}
          />
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <span className="text-xs uppercase tracking-wide text-slate-400">Customer type*</span>
        {(["walk-in", "online", "delivery", "pod", "project"] as const).map((type) => (
          <button
            key={type}
            type="button"
            onClick={() => handleCustomerTypeSelection(type)}
            className={`rounded-full px-4 py-1 text-sm font-semibold ${
              customerType === type ? "bg-emerald-500 text-black" : "border border-white/10 text-slate-200"
            }`}
          >
            {type === "pod"
              ? "POD (SpeedAf)"
              : type === "project"
                ? "Project"
                : type === "delivery"
                  ? "Rider Delivery"
                  : type === "online"
                    ? "Online (Prepaid)"
                    : "Walk in"}
          </button>
        ))}
      </div>

      {customerType === "delivery" && (
        <>
          <div className="rounded-2xl border border-emerald-400/25 bg-emerald-400/5 p-3">
            <p className="text-xs font-semibold uppercase tracking-wide text-emerald-200">When will the customer pay?</p>
            <div className="mt-2 flex flex-wrap gap-2">
              {(["PAY_BEFORE_DELIVERY", "PAY_ON_DELIVERY"] as const).map((term) => (
                <button key={term} type="button" onClick={() => setDeliveryPaymentTerm(term)} className={`rounded-full px-3 py-2 text-sm font-semibold ${deliveryPaymentTerm === term ? "bg-emerald-500 text-slate-950" : "border border-white/10 text-slate-100"}`}>
                  {term === "PAY_BEFORE_DELIVERY" ? "Pay before delivery" : "Pay on delivery"}
                </button>
              ))}
            </div>
            <p className="mt-2 text-xs text-slate-300">Pay-on-delivery receipts stay payment pending. The receipt owner or an administrator records the delivery outcome with proof; a delivered outcome automatically posts the paid sale and commission.</p>
          </div>
        </>
      )}
      {customerType === "pod" && (
        <div className="mt-3 space-y-3 rounded-2xl border border-yellow-500/40 bg-yellow-500/5 p-3">
          <div className="flex items-center justify-between">
            <p className="text-xs uppercase tracking-wide text-yellow-300">Speedaf collection point</p>
            <span className="text-[10px] uppercase tracking-[0.3em] text-yellow-300">Required</span>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            <label className={labelClass}>County
              <select value={podCounty} onChange={(e) => { setPodCounty(e.target.value); setPodArea(""); setPodStationId(""); }} className={fieldClass}>
                <option value="">Select county</option>{speedafCounties.map((county) => <option key={county} value={county}>{county}</option>)}
              </select>
            </label>
            <label className={labelClass}>Area / town
              <select disabled={!podCounty} value={podArea} onChange={(e) => { setPodArea(e.target.value); setPodStationId(""); }} className={fieldClass}>
                <option value="">Select area</option>{speedafAreasForCounty(podCounty).map((area) => <option key={area} value={area}>{area}</option>)}
              </select>
            </label>
            <label className={labelClass}>Speedaf station
              <select disabled={!podArea} value={podStationId} onChange={(e) => setPodStationId(e.target.value)} className={fieldClass}>
                <option value="">Select station</option>{speedafStationsForArea(podCounty, podArea).map((station) => <option key={station.id} value={station.id}>{station.name}</option>)}
              </select>
            </label>
          </div>
          {getSpeedafPickupStation(podStationId) ? <div className="rounded-xl border border-yellow-500/30 bg-slate-950/70 p-3 text-sm text-slate-100"><p className="font-semibold text-yellow-200">{getSpeedafPickupStation(podStationId)!.name} Speedaf Station</p><p className="mt-1">{getSpeedafPickupStation(podStationId)!.address}</p><p className="mt-1 text-slate-300">Station contact: {getSpeedafPickupStation(podStationId)!.phone}</p></div> : null}
          <p className="text-xs uppercase tracking-wide text-yellow-300">Optional customer instructions</p>
          <textarea
            value={podNote}
            onChange={(e) => setPodNote(e.target.value)}
            placeholder="Add any pickup or delivery instructions for POD customers"
            className="w-full rounded-xl border border-yellow-500/30 bg-slate-950/80 px-3 py-2 text-sm text-slate-100"
            rows={3}
          />
        </div>
      )}
      <section className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-4">
        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex items-center gap-2 text-sm text-slate-200">
            <input type="checkbox" checked={showSerials} onChange={(e) => setShowSerials(e.target.checked)} className={checkboxClass} />
            Add serial / IMEI (optional)
          </label>
          <label className="inline-flex items-center gap-2 text-sm text-slate-200">
            <input type="checkbox" checked={showWarranty} onChange={(e) => setShowWarranty(e.target.checked)} className={checkboxClass} />
            Capture warranty per item
          </label>
        </div>

          <div className="space-y-2">
            {items.map((it) => (
              <div key={it.id} className="w-full border-b border-slate-800 pb-3 last:border-none last:pb-0">
                {(() => {
                  const duplicateMatches =
                    it.productId || !it.title.trim()
                      ? []
                      : findSimilarProducts(
                          it.title,
                          duplicateCatalogPool.filter((product) => product.id !== it.productId),
                          0.5,
                          3,
                        );

                  return (
                <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:gap-4">
                  <div className="flex-1 min-w-0">
                    <textarea
                      className="w-full min-h-[48px] px-3 py-2 rounded-md bg-[#060b1b] border border-gray-700 text-gray-200 resize-y"
                      value={it.title}
                      onChange={(e) => updateTitleRow(it.id, e.target.value)}
                      placeholder="Item description"
                      rows={2}
                    />
                    {it.productId ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px] uppercase tracking-wide text-slate-400">
                        <span className="rounded-full border border-emerald-500/30 bg-emerald-500/10 px-2 py-1 text-emerald-200">
                          Catalog
                        </span>
                        <span>{it.sku || "SKU"}</span>
                        {it.variableCost ? (
                          <span className="rounded-full border border-amber-400/30 bg-amber-400/10 px-2 py-1 text-amber-100">
                            Variable cost
                          </span>
                        ) : null}
                      </div>
                    ) : null}
                    {it.variableCost ? (
                      <div className="mt-2 rounded-xl border border-amber-400/30 bg-amber-400/10 px-3 py-2 text-xs text-amber-100">
                        Profit and commission will be calculated after admin pricing.
                      </div>
                    ) : null}
                    {duplicateMatches.length ? (
                      <div className="mt-3 rounded-2xl border border-amber-500/30 bg-amber-500/10 px-4 py-3">
                        <div className="text-[11px] font-semibold uppercase tracking-[0.2em] text-amber-200">
                          Possible existing products
                        </div>
                        <div className="mt-2 space-y-2">
                          {duplicateMatches.map(({ item: match, score }) => (
                            <div key={match.id} className="flex flex-wrap items-start justify-between gap-3">
                              <div>
                                <div className="text-sm font-medium text-white">{match.name}</div>
                                <div className="text-xs text-slate-300">
                                  {match.sku} · Selling KES {Number(match.sellingPrice || 0).toLocaleString()}
                                </div>
                              </div>
                              <button
                                type="button"
                                className="rounded-full border border-amber-400/30 px-2 py-1 text-xs font-semibold text-amber-100 hover:bg-amber-400/10"
                                onClick={() => applyCatalogProductToRow(it.id, match)}
                              >
                                Use this · {Math.round(score * 100)}%
                              </button>
                            </div>
                          ))}
                        </div>
                        <div className="mt-2 text-xs text-amber-100/80">
                          This description is close to products already in the POS catalog. Reuse one where possible before adding a new manual item.
                        </div>
                      </div>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center justify-end gap-2">
                    <button
                      type="button"
                      className="flex-shrink-0 h-12 px-4 rounded-md bg-[#060b1b] border border-gray-700 text-gray-200 flex items-center justify-center"
                      onClick={() => aiDescription(it)}
                      disabled={descLoadingId === it.id}
                    >
                      {descLoadingId === it.id ? "…" : "✨ AI"}
                    </button>
                    <input
                      type="number"
                      min={1}
                      className="flex-shrink-0 h-12 min-w-[68px] px-3 rounded-md bg-[#060b1b] border border-gray-700 text-gray-200"
                      value={it.quantity}
                      onChange={(e) => updateRow(it.id, { quantity: Math.max(1, Number(e.target.value || 1)) })}
                    />
                    <input
                      type="number"
                      min={0}
                      className="flex-shrink-0 h-12 min-w-[92px] px-3 rounded-md bg-[#060b1b] border border-gray-700 text-gray-200"
                      value={it.unitPrice === "" ? "" : it.unitPrice}
                      onChange={(e) => updateRow(it.id, { unitPrice: sanitizeNumericInput(e.target.value) })}
                      placeholder="Unit price"
                    />
                    {showSerials && (
                      <input
                        className="h-12 min-w-[92px] px-3 rounded-md bg-[#060b1b] border border-gray-700 text-gray-200 w-full sm:w-auto"
                        value={it.serial}
                        onChange={(e) => updateRow(it.id, { serial: e.target.value })}
                        placeholder="Serial / IMEI (optional)"
                      />
                    )}
                    {showWarranty && (
                      <select
                        className="h-12 min-w-[120px] rounded-md bg-[#060b1b] border border-gray-700 text-gray-200 w-full sm:w-auto"
                        value={it.warranty}
                        onChange={(e) => updateRow(it.id, { warranty: e.target.value })}
                      >
                        <option value="">No warranty</option>
                        {warrantyOptions.map((w) => (
                          <option key={w} value={w}>{w}</option>
                        ))}
                      </select>
                    )}
                    <button
                      type="button"
                      className="flex-shrink-0 h-12 px-4 rounded-md bg-red-600 text-white hover:bg-red-700"
                      onClick={() => removeRow(it.id)}
                    >
                      Remove
                    </button>
                  </div>
                </div>
                  );
                })()}
              </div>
            ))}
          </div>

        <div className="mt-2 no-print flex flex-wrap gap-2">
          <button
            type="button"
            className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-black hover:brightness-95"
            onClick={addRow}
          >
            + Add item
          </button>
          <button
            type="button"
            className="rounded-xl border border-sky-400/60 px-4 py-2 text-sm font-semibold text-sky-200 hover:bg-sky-500/10"
            onClick={() => setCatalogOpen(true)}
          >
            + Select product
          </button>
          <button
            type="button"
            className="rounded-xl border border-emerald-500 px-4 py-2 text-sm font-semibold text-emerald-500 hover:bg-emerald-500 hover:text-black"
            onClick={addDeliveryFeeRow}
          >
            + Add delivery fee
          </button>
          <button
            type="button"
            className={`rounded-xl border border-white/10 px-4 py-2 text-sm font-semibold ${showAddressInput ? "text-black bg-emerald-500" : "text-slate-200 hover:bg-white/5"}`}
            onClick={() => setShowAddressInput((prev) => !prev)}
          >
            {showAddressInput ? "Hide address" : "+ Add address"}
          </button>
        </div>
        {customerType === "project" && (
          <div className="mt-5 space-y-4 rounded-3xl border border-cyan-500/30 bg-cyan-500/5 p-4 sm:p-5">
            <div>
              <p className="text-xs uppercase tracking-[0.25em] text-cyan-200">Project details</p>
              <p className="mt-1 text-sm text-slate-300">
                Capture the project payment position and schedule now. Admin can move the project forward from the operations workspace after the receipt is saved.
              </p>
            </div>
            <div className="grid gap-4 md:grid-cols-2">
              <label className={labelClass}>
                Payment position
                <select
                  value={projectDraft.paymentTerm}
                  onChange={(e) =>
                    setProjectDraft((current) => ({
                      ...current,
                      paymentTerm: e.target.value as ReceiptProjectPaymentTerm,
                    }))
                  }
                  className={fieldClass}
                >
                  {PROJECT_PAYMENT_TERM_OPTIONS.map((option) => (
                    <option key={option} value={option}>
                      {formatProjectPaymentTermLabel(option)}
                    </option>
                  ))}
                </select>
              </label>
              <label className={labelClass}>
                Installation date
                <input
                  type="date"
                  value={projectDraft.scheduledDate}
                  onChange={(e) =>
                    setProjectDraft((current) => ({
                      ...current,
                      scheduledDate: e.target.value,
                    }))
                  }
                  onClick={(e) => e.currentTarget.showPicker?.()}
                  className={`${fieldClass} cursor-pointer`}
                />
              </label>
              {projectDraft.paymentTerm === "DEPOSIT_AND_BALANCE" ? (
                <>
                  <label className={labelClass}>
                    Deposit type
                    <select
                      value={projectDraft.depositType}
                      onChange={(e) =>
                        setProjectDraft((current) => ({
                          ...current,
                          depositType: e.target.value as ReceiptProjectDepositType,
                          depositValue:
                            e.target.value === "AMOUNT"
                              ? current.depositType === "AMOUNT"
                                ? current.depositValue
                                : "5000"
                              : current.depositType === "PERCENT"
                                ? current.depositValue
                                : "30",
                        }))
                      }
                      className={fieldClass}
                    >
                      <option value="PERCENT">Percentage</option>
                      <option value="AMOUNT">Fixed amount</option>
                    </select>
                  </label>
                  <label className={labelClass}>
                    {projectDraft.depositType === "AMOUNT" ? "Deposit amount (Ksh)" : "Deposit percentage"}
                    <input
                      type="number"
                      min={0}
                      max={projectDraft.depositType === "AMOUNT" ? undefined : 100}
                      value={projectDraft.depositValue}
                      onChange={(e) =>
                        setProjectDraft((current) => ({
                          ...current,
                          depositValue: e.target.value,
                        }))
                      }
                      className={fieldClass}
                    />
                  </label>
                </>
              ) : (
                <div className="rounded-2xl border border-white/10 bg-slate-950/50 px-4 py-3 text-sm text-slate-300">
                  This payment position follows the full receipt total automatically.
                </div>
              )}
            </div>
            <div className="grid gap-3 rounded-2xl border border-white/10 bg-slate-950/60 px-4 py-4 text-sm text-slate-200 sm:grid-cols-3">
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-400">Project value</p>
                <p className="mt-1 font-semibold text-white">KES {total.toLocaleString()}</p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-400">Expected deposit</p>
                <p className="mt-1 font-semibold text-cyan-200">
                  KES {Number(previewProjectFlow?.depositRequiredAmount || 0).toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-400">Balance after installation</p>
                <p className="mt-1 font-semibold text-amber-200">
                  KES {Number(previewProjectFlow?.balanceExpectedAmount || 0).toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-400">Deposit pending</p>
                <p className="mt-1 font-semibold text-rose-200">
                  KES {Number(previewProjectFlow?.depositPendingAmount || 0).toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-400">Total paid so far</p>
                <p className="mt-1 font-semibold text-emerald-200">
                  KES {Number(previewProjectFlow?.totalPaidAmount || 0).toLocaleString()}
                </p>
              </div>
              <div>
                <p className="text-xs uppercase tracking-wide text-slate-400">Remaining unpaid amount</p>
                <p className="mt-1 font-semibold text-orange-200">
                  KES {Number(previewProjectFlow?.remainingAmount || 0).toLocaleString()}
                </p>
              </div>
            </div>
          </div>
        )}
      </section>

      <PosProductSelectorModal
        open={catalogOpen}
        onClose={() => setCatalogOpen(false)}
        onSelect={addCatalogProduct}
      />

      {(showAddressInput || customerType === "delivery" || customerType === "project") && (
        <div className="mt-3">
          <label className={labelClass}>
            {customerType === "project" ? "Project address" : "Delivery address"}
          </label>
          <div className="mt-1 flex gap-2">
            <input
              value={deliveryAddress ?? ""}
              onChange={(e) => setDeliveryAddress(e.target.value || undefined)}
              placeholder={customerType === "project" ? "Project installation address" : "Customer delivery address"}
              className={`${fieldClass} flex-1`}
            />
            <button
              type="button"
              onClick={async () => {
                if (!deliveryAddress || !deliveryAddress.trim()) return;
                setAddressLoading(true);
                try {
                  const res = await fetch('/api/ai/address-correct', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ rawAddress: deliveryAddress }) });
                  if (!res.ok) throw new Error('Address correction failed');
                  const data = await res.json().catch(() => null);
                  if (data?.address) setDeliveryAddress(data.address);
                } catch (err) {
                  showToast(err instanceof Error ? err.message : 'AI address failed', 'error');
                } finally {
                  setAddressLoading(false);
                }
              }}
              className="rounded-xl px-3 py-2 bg-[#060b1b] border border-gray-700 text-gray-200"
              disabled={addressLoading}
            >
              {addressLoading ? '…' : '✨ AI'}
            </button>
          </div>
        </div>
      )}

      <div className="grid gap-4 md:grid-cols-3">
        <div>
          <label className={labelClass}>Tax %</label>
          <input
            type="number"
            value={Number.isFinite(taxRate) ? taxRate : ""}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === "") {
                setTaxRate(NaN);
              } else {
                setTaxRate(Number(raw));
              }
            }}
            className={fieldClass}
          />
          <label className="mt-2 inline-flex items-center text-sm text-slate-200">
            <input type="checkbox" checked={showTax} onChange={(e) => setShowTax(e.target.checked)} className={`${checkboxClass} mr-2`} />
            Show Tax
          </label>
        </div>
        <div>
          <label className={labelClass}>Discount (KES)</label>
          <input
            type="number"
            value={Number.isFinite(discount) ? discount : ""}
            onChange={(e) => {
              const raw = e.target.value;
              if (raw === "") {
                setDiscount(NaN);
              } else {
                setDiscount(Number(raw));
              }
            }}
            className={fieldClass}
          />
          <label className="mt-2 inline-flex items-center text-sm text-slate-200">
            <input type="checkbox" checked={showDiscount} onChange={(e) => setShowDiscount(e.target.checked)} className={`${checkboxClass} mr-2`} />
            Show Discount
          </label>
        </div>
        <div>
          <label className={labelClass}>Payment method</label>
          <div className="mt-2 flex gap-2">
            {(["MPESA", "CASH"] as const).map((method) => (
              <button
                key={method}
                type="button"
                onClick={() => togglePaymentMethodSelection(method)}
                className={`flex-1 rounded-full px-3 py-2 text-xs font-semibold transition ${
                  selectedPaymentMethods[method]
                    ? "bg-emerald-500 text-black"
                    : "border border-white/10 text-slate-200"
                }`}
                aria-pressed={selectedPaymentMethods[method]}
              >
                {method === "MPESA" ? "MPESA" : "Cash"}
              </button>
            ))}
            <button
              type="button"
              onClick={selectMpesaExpress}
              className={`flex-1 rounded-full px-3 py-2 text-xs font-semibold transition ${
                isMpesaExpress
                  ? "bg-emerald-500 text-black"
                  : "border border-white/10 text-slate-200"
              }`}
              aria-pressed={isMpesaExpress}
            >
              M-Pesa Express
            </button>
            <button
              type="button"
              onClick={selectPesapal}
              className={`flex-1 rounded-full px-3 py-2 text-xs font-semibold transition ${
                isPesapal
                  ? "bg-indigo-500 text-white"
                  : "border border-white/10 text-slate-200"
              }`}
              aria-pressed={isPesapal}
            >
              Pesapal
            </button>
          </div>
          {isMpesaExpress ? <div className="mt-3 space-y-3 rounded-xl border border-emerald-400/25 bg-emerald-400/5 p-3">
            <p className="text-xs leading-5 text-emerald-200">Preview the receipt with the customer, record any cash received, then send an STK prompt for the remaining balance. The receipt completes only after M-Pesa confirms that balance.</p>
            <label className="flex items-center gap-2 text-sm font-semibold text-slate-100"><input type="checkbox" checked={cashWithMpesaExpress} onChange={(event) => { const enabled = event.target.checked; setCashWithMpesaExpress(enabled); setCashPaid(0); setMpesaPaid(total); }} className={checkboxClass} />Add a cash portion</label>
            {cashWithMpesaExpress ? (
              <div className="rounded-lg border border-emerald-300/20 bg-slate-950/40 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <label className={labelClass}>Cash received now (KES)</label>
                  <span className="text-xs text-slate-300">Receipt total: KES {total.toLocaleString()}</span>
                </div>
                <input
                  type="number"
                  min={0}
                  max={total > 0 ? Math.max(0, total - 1) : undefined}
                  value={cashPaid === "" ? "" : cashPaid}
                  onChange={(event) => handleCashPaidChange(event.target.value)}
                  className={fieldClass}
                />
                <p className="mt-2 text-sm text-emerald-100">M-Pesa Express balance to prompt: <strong>KES {normalizedPaymentBreakdown.mpesa.toLocaleString()}</strong></p>
                {total <= 0 ? <p className="mt-1 text-xs text-amber-200">Add an item price to calculate the M-Pesa balance. Your entered cash amount will remain here.</p> : null}
                {total > 0 && numericCashPaid >= total ? <p className="mt-1 text-xs text-amber-200">Leave at least KES 1 for the M-Pesa Express prompt.</p> : null}
              </div>
            ) : null}
            <div><label className={labelClass}>Customer M-Pesa number</label>{editingMpesaPayerPhone ? <div className="mt-1 flex flex-wrap gap-2"><input type="tel" inputMode="tel" autoFocus value={mpesaPayerPhone} onChange={(event) => setMpesaPayerPhone(event.target.value)} placeholder="07XX XXX XXX" className={`${fieldClass} mt-0 flex-1`} /><button type="button" onClick={() => { setMpesaPayerPhone(""); setEditingMpesaPayerPhone(false); }} className="rounded-xl border border-slate-600 px-3 py-2 text-xs font-semibold text-slate-100">Use customer number</button></div> : <div className="mt-1 flex flex-wrap items-center gap-3"><strong className="rounded-lg bg-slate-950/70 px-3 py-2 font-mono text-sm text-white">{customerPhone || "Customer phone required"}</strong><button type="button" disabled={!customerPhone.trim()} onClick={() => { setMpesaPayerPhone(customerPhone.trim()); setEditingMpesaPayerPhone(true); }} className="rounded-xl border border-emerald-300/50 px-3 py-2 text-xs font-semibold text-emerald-100 disabled:cursor-not-allowed disabled:opacity-40">Change phone number</button></div>}<p className="mt-1 text-xs text-slate-300">{customerPhone.trim() ? "The prompt uses this customer number by default. Change it only when another authorised person is paying." : "Enter the customer phone number above before sending an M-Pesa prompt."}</p></div>
          </div> : null}
          {isPesapal ? <div className="mt-3 rounded-xl border border-indigo-400/25 bg-indigo-400/5 p-3 text-xs leading-5 text-indigo-100">
            <p className="font-semibold text-indigo-50">Secure Airtel and card payment link</p>
            <p className="mt-1">The customer will receive an SMS with their secure receipt link. On that page they can choose Airtel Money, Visa, Mastercard, or any other option enabled in Pesapal. Do not collect card details in Betech.</p>
          </div> : null}
          {isManualMpesaSelected ? <div className="mt-3 rounded-xl border border-emerald-400/25 bg-emerald-400/5 p-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="text-xs font-semibold uppercase tracking-wide text-slate-300">Payment received via</label>
              <select value={manualMpesaCollectionMethod} onChange={(event) => setManualMpesaCollectionMethod(event.target.value as ManualMpesaCollectionMethod | "")} className="min-w-52 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white">
                <option value="">Select payment collection source</option>
                {manualMpesaCollectionOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
              </select>
            </div>
          </div> : null}
          {docType === "LAYAWAY" && (
            <div className="mt-3 space-y-1">
              <label className={labelClass}>Deposit (KES)</label>
              <input
                type="number"
                value={deposit}
                onChange={(e) => setDeposit(Number(e.target.value || 0))}
                className={fieldClass}
              />
              <p className="text-xs text-slate-400">Balance auto-computed from total.</p>
            </div>
          )}
        </div>
      </div>

      {showSplitPaymentInputs && !isMpesaExpress && (
        <div className="grid gap-4 md:grid-cols-2">
          <div>
            <label className={labelClass}>Cash paid (KES)</label>
            <input
              type="number"
              value={cashPaid === "" ? "" : cashPaid}
              min={0}
              max={total}
              placeholder="0"
              onChange={(e) => handleCashPaidChange(e.target.value)}
              className={fieldClass}
            />
            <p className="text-xs text-slate-400">Enter the actual cash amount received.</p>
          </div>
          <div>
            <label className={labelClass}>MPESA paid (KES)</label>
            <input
              type="number"
              value={mpesaPaid === "" ? "" : mpesaPaid}
              min={0}
              max={total}
              placeholder="0"
              onChange={(e) => handleMpesaPaidChange(e.target.value)}
              className={fieldClass}
            />
            <p className="text-xs text-slate-400">Enter the actual M-Pesa amount received.</p>
          </div>
          <p className={`md:col-span-2 text-sm ${Math.round((numericCashPaid + numericMpesaPaid) * 100) === Math.round(total * 100) && numericCashPaid > 0 && numericMpesaPaid > 0 ? "text-emerald-300" : "text-amber-200"}`}>
            Total entered: <strong>KES {(numericCashPaid + numericMpesaPaid).toLocaleString()}</strong> · Receipt total: <strong>KES {total.toLocaleString()}</strong>
          </p>
        </div>
      )}

      {expressPayment ? <section className={`rounded-2xl border p-4 ${expressPayment.status === "FAILED" ? "border-amber-400/40 bg-amber-400/10" : expressPayment.status === "PAYBILL" ? "border-sky-400/40 bg-sky-400/10" : "border-emerald-400/40 bg-emerald-400/10"}`}>
        <p className="text-sm font-bold">{expressPayment.status === "STARTING" ? "Preparing M-Pesa prompt" : expressPayment.status === "AWAITING_PIN" ? "Waiting for M-Pesa PIN" : expressPayment.status === "PAYBILL" ? "Paybill payment" : "M-Pesa prompt needs attention"}</p>
        <p className="mt-1 text-sm text-slate-200">{expressPayment.message}</p>
        <p className="mt-2 text-xs text-slate-300">Reference: <span className="font-mono">{expressPayment.reference}</span> · M-Pesa balance: KES {expressPayment.mpesaAmount.toLocaleString()}{total > expressPayment.mpesaAmount ? ` · Cash recorded: KES ${(total - expressPayment.mpesaAmount).toLocaleString()}` : ""}</p>
        {expressPayment.status === "AWAITING_PIN" ? <p className="mt-2 text-xs text-emerald-100">Checking confirmation automatically. Do not print until this screen confirms payment.</p> : null}
        {expressPayment.status === "FAILED" ? <div className="mt-4 flex flex-wrap gap-2"><button type="button" disabled={saving} onClick={() => void retryMpesaExpressPrompt()} className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50">{saving ? "Sending…" : "Retry STK Prompt"}</button><button type="button" onClick={() => void selectPaybillPayment("MPESA_PAYBILL")} className="rounded-xl border border-amber-300/60 px-4 py-2 text-sm font-bold text-amber-100">Choose Paybill</button></div> : null}
        {expressPayment.status === "PAYBILL" ? <div className="mt-4 space-y-4 rounded-xl border border-sky-300/30 bg-slate-950/40 p-3 text-sm"><div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-emerald-300/30 bg-emerald-300/5 p-3"><div><p className="font-semibold text-emerald-100">Customer still prefers an M-Pesa prompt?</p><p className="mt-1 text-xs text-slate-300">Send a fresh M-Pesa Express PIN request instead of continuing with Paybill.</p></div><button type="button" disabled={saving} onClick={() => void retryMpesaExpressPrompt()} className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50">{saving ? "Sending…" : "Return to M-Pesa prompt"}</button></div><div><p className="font-semibold text-white">Choose payment channel</p><div className="mt-2 grid gap-2 sm:grid-cols-2">{PAYBILL_OPTIONS.map((option) => <button key={option.value} type="button" disabled={saving} onClick={() => void selectPaybillPayment(option.value)} className={`rounded-xl border p-3 text-left transition ${expressPayment.paymentCollectionMethod === option.value ? "border-sky-300 bg-sky-300/10 text-sky-100" : "border-slate-700 text-slate-200 hover:border-sky-300/60"}`}><span className="block font-semibold">{option.label}</span><span className="mt-1 block text-xs text-slate-300">{option.detail}</span></button>)}</div></div>{expressPayment.paymentCollectionMethod === "MPESA_PAYBILL" ? <div><p>Paybill number: <strong>1231008</strong></p><p className="mt-1">Account number: <strong className="font-mono">{expressPayment.reference}</strong></p><p className="mt-1">Amount: <strong>KES {expressPayment.mpesaAmount.toLocaleString()}</strong></p><p className="mt-2 text-xs text-slate-300">Checking for Betech Paybill confirmation automatically. The receipt opens after payment is confirmed.</p></div> : <div className="space-y-3"><p>Amount: <strong>KES {expressPayment.mpesaAmount.toLocaleString()}</strong> · Reference: <strong className="font-mono">{expressPayment.reference}</strong></p><div><label className={labelClass}>Bank payment reference (optional)</label><input value={externalPaymentReference} onChange={(event) => setExternalPaymentReference(event.target.value)} placeholder="Deposit slip or transaction reference" className={fieldClass} /></div><button type="button" disabled={saving} onClick={() => void confirmExternalPayment()} className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-bold text-slate-950 disabled:opacity-50">{saving ? "Confirming…" : "Confirm payment & print receipt"}</button><p className="text-xs text-slate-300">This records the selected external payment channel, staff confirmation, time, and reference before printing.</p></div>}</div> : null}
      </section> : null}

      <div>
        <div className="flex items-center justify-between gap-2">
          <label className={labelClass}>General notes / terms</label>
          <button
            type="button"
            onClick={aiNotes}
            disabled={notesLoading}
            className="rounded-full border border-slate-700 px-3 py-1 text-xs text-slate-200 hover:border-emerald-400 disabled:opacity-40"
          >
            {notesLoading ? "…" : "✨ Generate notes"}
          </button>
        </div>
        <textarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          className="mt-1 min-h-[60px] w-full rounded-xl border border-slate-800 bg-slate-950/80 p-2 text-sm text-slate-100 placeholder-slate-500 focus:border-emerald-400/60 focus:outline-none"
        />
        {notes && (
          <div className="mt-3 rounded-2xl border border-slate-800 bg-slate-950/70 p-3 text-sm text-slate-100">
              <div className="flex items-center justify-between">
                <div className="text-xs uppercase tracking-wide text-slate-400">Notes preview</div>
                <div className="no-print">
                  {/* eslint-disable-next-line @typescript-eslint/ban-ts-comment */}
                  {/* @ts-ignore-next-line */}
                  <RichFormattingToggle />
                </div>
              </div>
              {/* eslint-disable-next-line @typescript-eslint/ban-ts-comment */}
              {/* @ts-ignore-next-line */}
              <MarkdownRendererClient mdText={notes} />
            </div>
        )}
      </div>

        <div className="flex flex-col items-start justify-between gap-4 rounded-2xl border border-slate-800 bg-slate-950/70 p-4 shadow-xl shadow-black/40 md:flex-row md:items-center">
          <div className="space-y-1 text-sm text-slate-200">
            <div>Subtotal: KES {subtotal.toLocaleString()}</div>
            {showTax && <div>Tax: KES {taxAmount.toLocaleString()}</div>}
            {effectiveShowDiscount && <div>Discount: KES {normalizedDiscount.toLocaleString()}</div>}
            <div className="text-lg font-semibold text-white">Total: KES {total.toLocaleString()}</div>
            {docType === "LAYAWAY" && (
              <div className="text-amber-300">Balance after deposit: KES {balance.toLocaleString()}</div>
            )}
          </div>

          <div className="flex flex-wrap gap-3 no-print">
            {/* Preview paper selector removed — A5 is used by default */}
            <button
              type="button"
              className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-100 hover:bg-white/5"
              onClick={() => handlePreview(false)}
            >
              Preview receipt
            </button>
            <button
              type="button"
              onClick={reopenLastPrintableReceipt}
              className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-100 hover:bg-white/5"
            >
              Reopen last printable
            </button>
            <button
              type="button"
              disabled={saving || Boolean(expressPayment)}
              className="rounded-xl bg-emerald-500 px-5 py-2 text-sm font-semibold text-black hover:brightness-95 disabled:cursor-not-allowed disabled:opacity-60"
              onClick={handleSave}
            >
              {saving ? "Saving..." : isMpesaExpress ? cashWithMpesaExpress ? "Record Cash & Send M-Pesa Prompt" : "Send M-Pesa Prompt" : "Save to System & Print"}
            </button>
          </div>
        </div>
    </div>
    {/* Print-only snapshot area: rendered when we have server-backed receipt to print */}

    {duplicateOwner && (
      <ReceiptDuplicateModal owner={duplicateOwner} onClose={() => setDuplicateOwner(null)} />
    )}
    {previewUrl ? (
      <div className="fixed inset-0 z-[100] flex min-h-0 items-stretch bg-slate-950/85 p-2 backdrop-blur-sm sm:p-5" role="dialog" aria-modal="true" aria-label="Receipt preview">
        <section className="flex min-h-0 w-full flex-col overflow-hidden rounded-2xl border border-slate-300 bg-white shadow-2xl">
          <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 py-3 text-slate-900 sm:px-6">
            <div>
              <h2 className="font-semibold">Receipt preview</h2>
              <p className="text-xs text-slate-600">Check it with the customer, then close this preview to send the M-Pesa prompt.</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => { const printWindow = window.open(previewUrl, "_blank"); if (!printWindow) showToast("Allow popups to print the preview", "error"); }} className="rounded-xl border border-slate-300 px-3 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100">Print preview</button>
              <button type="button" onClick={() => setPreviewUrl(null)} className="rounded-xl bg-slate-900 px-3 py-2 text-sm font-semibold text-white hover:bg-slate-700">Continue to M-Pesa prompt</button>
            </div>
          </header>
          <iframe title="Receipt preview" src={previewUrl} className="min-h-0 flex-1 bg-white" />
          <footer className="flex justify-end border-t border-slate-200 bg-white p-3"><button type="button" onClick={() => setPreviewUrl(null)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-100">Close preview</button></footer>
        </section>
      </div>
    ) : null}
    </>
  );
}
