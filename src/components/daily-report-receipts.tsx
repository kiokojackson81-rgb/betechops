"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { buildAdminCustomerProfileHref } from "@/lib/adminCustomerProfileLinks";

type DailyReportReceiptRow = {
  id: string;
  source?: "pos" | "marketing" | "support";
  orderRef?: string | null;
  receiptNumber?: string | null;
  docType?: string | null;
  customerName?: string | null;
  customerPhone?: string | null;
  customerEmail?: string | null;
  attendantName?: string | null;
  total?: number | null;
  createdAt: string;
  status?: string | null;
  paymentStatus?: string | null;
  isPodDelivery?: boolean;
  podDirectDelivery?: boolean;
  podDeliveryStatus?: string | null;
  podDeliveryNote?: string | null;
  podEvidenceUrl?: string | null;
  podReturnTrackingNumber?: string | null;
  podTrackingNumbers?: string[];
  podDeliveryFee?: number | null;
  publicReceiptToken?: string | null;
  detailUrl?: string | null;
  isProjectReceipt?: boolean;
  projectStage?: string | null;
  projectPaymentStatus?: string | null;
};

type PodFilterValue = "all" | "normal_only" | "settled" | "pod_all" | "pod_pending" | "pod_delivered" | "pod_failed";

type ExtraFilterAction = {
  key: string;
  label: string;
  active?: boolean;
  onClick: () => void;
};

type Props = {
  // start and end should be date strings (YYYY-MM-DD) or ISO date strings
  start?: string | null;
  end?: string | null;
  q?: string | null;
  attendantId: string | null | undefined;
  hideHeader?: boolean;
  onlyPos?: boolean;
  paidOnly?: boolean;
  includeLedger?: boolean;
  title?: string;
  subtitle?: string;
  emptyMessage?: string;
  showPodFilters?: boolean;
  initialPodFilter?: PodFilterValue;
  extraFilterActions?: ExtraFilterAction[];
  onSummary?: (s: {
    totalSales: number;
    count: number;
    podReceipts: number;
    pendingProjectReceipts: number;
    completedProjectReceipts: number;
  }) => void;
  carryForwardPending?: boolean;
  showProjectFilter?: boolean;
  summarySalesOnly?: boolean;
  searchAllHistory?: boolean;
};

type ReceiptsApiResponse = {
  receipts?: DailyReportReceiptRow[];
  paging?: {
    totalCount?: number;
  };
  summary?: {
    totalCount?: number;
    totalSales?: number;
    podReceipts?: number;
    pendingProjectReceipts?: number;
    completedProjectReceipts?: number;
  };
  error?: string;
};

const formatKES = (value?: number | null) =>
  `KES ${Number(value ?? 0).toLocaleString("en-KE", {
    maximumFractionDigits: 0,
  })}`;

const locale = "en-KE";
const kenyaTimeZone = "Africa/Nairobi";

const formatDateTime = (value?: string | null) => {
  if (!value) return "-";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "-";
  return date.toLocaleString(locale, {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    timeZone: kenyaTimeZone,
  });
};

const formatProjectStageLabel = (value?: string | null) => {
  switch (String(value ?? "").trim().toUpperCase()) {
    case "RECEIPT_CREATED":
      return "Project pending";
    case "PROJECT_IN_PROGRESS":
      return "Project in progress";
    case "COMPLETED_POSTED":
      return "Completed and posted";
    default:
      return null;
  }
};

const isCancelledReceipt = (receipt: DailyReportReceiptRow) => {
  const cancelledStates = ["CANCELED", "CANCELLED"];
  return [receipt.status, receipt.projectStage, receipt.podDeliveryStatus].some((value) =>
    cancelledStates.includes(String(value ?? "").trim().toUpperCase()),
  );
};

function buildCustomerProfileHref(receipt: Pick<DailyReportReceiptRow, "customerName" | "customerPhone" | "customerEmail">) {
  return buildAdminCustomerProfileHref({
    phone: receipt.customerPhone,
    email: receipt.customerEmail,
    displayName: receipt.customerName,
  });
}

const getPodWaybills = (receipt: DailyReportReceiptRow) =>
  (receipt.podTrackingNumbers?.filter(Boolean) ?? []).length
    ? receipt.podTrackingNumbers!.filter(Boolean)
    : receipt.podReturnTrackingNumber
      ? [receipt.podReturnTrackingNumber]
      : [];

const NAIROBI_OFFSET_MS = 3 * 60 * 60 * 1000; // UTC+03:00

const toNairobiDayBoundaryIso = (value: string, boundary: "start" | "end") => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;

  // Build Nairobi-local day boundaries, then convert to UTC ISO.
  const h = boundary === "start" ? 0 : 23;
  const min = boundary === "start" ? 0 : 59;
  const s = boundary === "start" ? 0 : 59;
  const ms = boundary === "start" ? 0 : 999;
  const utcMillis = Date.UTC(year, month - 1, day, h, min, s, ms) - NAIROBI_OFFSET_MS;
  return new Date(utcMillis).toISOString();
};

const toStartOfDayIso = (value?: string) => {
  if (!value) return null;
  const nrb = toNairobiDayBoundaryIso(value, "start");
  if (nrb) return nrb;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCHours(0, 0, 0, 0);
  return date.toISOString();
};

const toEndOfDayIso = (value?: string) => {
  if (!value) return null;
  const nrb = toNairobiDayBoundaryIso(value, "end");
  if (nrb) return nrb;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return null;
  date.setUTCHours(23, 59, 59, 999);
  return date.toISOString();
};

export default function DailyReportReceiptsPanel({
  start,
  end,
  q,
  attendantId,
  hideHeader,
  onlyPos = false,
  paidOnly = false,
  includeLedger,
  title,
  subtitle,
  emptyMessage,
  showPodFilters = false,
  initialPodFilter = "all",
  extraFilterActions = [],
  onSummary,
  carryForwardPending = false,
  showProjectFilter = false,
  summarySalesOnly = false,
  searchAllHistory = false,
}: Props) {
  const [receipts, setReceipts] = useState<DailyReportReceiptRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFetchUrl, setLastFetchUrl] = useState<string | null>(null);
  const [lastFetchStatus, setLastFetchStatus] = useState<number | null>(null);
  const [lastFetchCount, setLastFetchCount] = useState<number | null>(null);
  const [sessionAttendantId, setSessionAttendantId] = useState<string | null>(null);
  const [debouncedQuery, setDebouncedQuery] = useState(() => q?.trim() ?? "");
  const [searchPage, setSearchPage] = useState(1);
  const [searchTotal, setSearchTotal] = useState(0);
  const [podFilter, setPodFilter] = useState<PodFilterValue>(initialPodFilter);
  const [podActionReceipt, setPodActionReceipt] = useState<DailyReportReceiptRow | null>(null);
  const [podActionStatus, setPodActionStatus] = useState<"delivered" | "delivery_failed">("delivered");
  const [podActionReason, setPodActionReason] = useState("");
  const [podEvidenceUrl, setPodEvidenceUrl] = useState("");
  const [podEvidenceFileName, setPodEvidenceFileName] = useState("");
  const [podReturnTrackingNumber, setPodReturnTrackingNumber] = useState("");
  const [podDeliveryFee, setPodDeliveryFee] = useState("");
  const [podUploading, setPodUploading] = useState(false);
  const [podSaving, setPodSaving] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [feeReceipt, setFeeReceipt] = useState<DailyReportReceiptRow | null>(null);
  const [feeAmount, setFeeAmount] = useState("");
  const [feeNote, setFeeNote] = useState("");
  const [feeTrackingNumbers, setFeeTrackingNumbers] = useState("");
  const [feeSpeedafReceipts, setFeeSpeedafReceipts] = useState<Array<{ url: string; fileName: string; trackingNumbers: string[] }>>([]);
  const [feeUploading, setFeeUploading] = useState(false);
  const [feeSaving, setFeeSaving] = useState(false);
  const [feeError, setFeeError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [receiptScopeFilter, setReceiptScopeFilter] = useState<"all" | "projects">("all");
  const onSummaryRef = useRef(onSummary);
  const lastRequestKeyRef = useRef<string | null>(null);
  const lastRequestAtRef = useRef(0);

  useEffect(() => {
    onSummaryRef.current = onSummary;
  }, [onSummary]);

  useEffect(() => { setSearchPage(1); }, [debouncedQuery, podFilter, receiptScopeFilter, start, end]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedQuery(q?.trim() ?? "");
    }, 300);
    return () => window.clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    setPodFilter(initialPodFilter);
  }, [initialPodFilter]);

  const resolvedAttendantId = attendantId ?? sessionAttendantId ?? null;

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();

    if (!resolvedAttendantId) {
      // no attendantId yet — abort early. Ensure parent summary is reset so
      // the summary cards reflect zero until we resolve the session.
      setReceipts([]);
      setLoading(false);
      setError(null);
      setLastFetchUrl(null);
      setLastFetchStatus(null);
      setLastFetchCount(0);
      onSummaryRef.current?.({
        totalSales: 0,
        count: 0,
        podReceipts: 0,
        pendingProjectReceipts: 0,
        completedProjectReceipts: 0,
      });
      return () => controller.abort();
    }

    const fetchReceipts = async () => {
      setLoading(true);
      setError(null);
      try {
        const params = new URLSearchParams();
        params.set("includeItems", "false");
        params.set("size", "80");
        if (searchAllHistory && debouncedQuery) {
          params.set("searchAllHistory", "1");
          params.set("page", String(searchPage));
        }
        // Pending POD is an operational queue, not a period report. Never
        // hide an undelivered order just because a new trading period began.
        const isAllPeriodPendingPodQueue = podFilter === "pod_pending";
        const startIso = toStartOfDayIso(start ?? undefined);
        const endIso = toEndOfDayIso(end ?? undefined);
        if (startIso && !carryForwardPending && !isAllPeriodPendingPodQueue) params.set("start", startIso);
        if (endIso && !carryForwardPending && !isAllPeriodPendingPodQueue) params.set("end", endIso);
        if (debouncedQuery) params.set("q", debouncedQuery);
        params.set("scope", "mine");
        if (carryForwardPending || isAllPeriodPendingPodQueue) params.set("carryForwardPending", "1");
        if (summarySalesOnly) params.set("summarySalesOnly", "1");
        const settledOnly = podFilter === "settled";
        if (onlyPos) params.set("onlyPos", "1");
        if (paidOnly || settledOnly) params.set("paidOnly", "1");
        if (receiptScopeFilter === "projects") {
          params.set("customerType", "project");
        } else if (podFilter === "normal_only") {
          params.set("customerType", "normal");
        } else if (podFilter === "pod_all") {
          params.set("customerType", "pod");
        } else if (podFilter === "pod_pending") {
          params.set("customerType", "pod");
          params.set("status", "pending");
        } else if (podFilter === "pod_delivered") {
          params.set("customerType", "pod");
          params.set("status", "delivered");
        } else if (podFilter === "pod_failed") {
          params.set("customerType", "pod");
          params.set("status", "delivery_failed");
        }
        if (typeof includeLedger === "boolean") params.set("includeLedger", includeLedger ? "true" : "false");
        params.set("attendantId", resolvedAttendantId);
        let url = `/api/receipts?${params.toString()}`;
        // If the developer adds `?useMockReceipts=1` to the URL, use a
        // local mock endpoint to verify UI/summary behavior without needing
        // a real database or session. This is intended for QA only.
        if (typeof window !== "undefined" && new URLSearchParams(window.location.search).get("useMockReceipts") === "1") {
          url = "/api/debug/receipts-mock";
        }
        const requestKey = `${reloadKey}:${url}`;
        const now = Date.now();
        if (lastRequestKeyRef.current === requestKey && now - lastRequestAtRef.current < 1500) {
          return;
        }
        lastRequestKeyRef.current = requestKey;
        lastRequestAtRef.current = now;
        // include credentials to ensure session cookie is sent
        const res = await fetch(url, {
          cache: "no-store",
          signal: controller.signal,
          credentials: "same-origin",
        });
        console.debug("[DailyReportReceipts] fetch", { attendantId, url, status: res.status });
        setLastFetchUrl(url);
        setLastFetchStatus(res.status);
        const data = (await res.json().catch(() => ({}))) as ReceiptsApiResponse;
        if (!res.ok) throw new Error(data?.error || "Failed to load receipts");
        if (!cancelled) {
          const arr = Array.isArray(data?.receipts) ? data.receipts : [];
          setSearchTotal(Number(data?.paging?.totalCount ?? arr.length));
          const activeArr = arr.filter((receipt) => !isCancelledReceipt(receipt));
          setReceipts(arr);
          setLastFetchCount(arr.length);
          const totalSales =
            typeof data?.summary?.totalSales === "number"
              ? Number(data.summary.totalSales)
              : activeArr.reduce((s: number, r: DailyReportReceiptRow) => s + Number(r.total ?? 0), 0);
          const count =
            typeof data?.summary?.totalCount === "number"
              ? Number(data.summary.totalCount)
                : activeArr.length;
          onSummaryRef.current?.({
            totalSales,
            count,
            podReceipts: Number(data?.summary?.podReceipts ?? activeArr.filter((receipt) => receipt.isPodDelivery).length),
            pendingProjectReceipts: Number(
              data?.summary?.pendingProjectReceipts ??
                activeArr.filter((receipt) => receipt.isProjectReceipt && receipt.projectStage !== "COMPLETED_POSTED").length,
            ),
            completedProjectReceipts: Number(
              data?.summary?.completedProjectReceipts ??
                activeArr.filter((receipt) => receipt.isProjectReceipt && receipt.projectStage === "COMPLETED_POSTED").length,
            ),
          });
        }
      } catch (err) {
        if (!cancelled) {
          setError(err instanceof Error ? err.message : "Unable to load receipts");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    fetchReceipts();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [attendantId, carryForwardPending, debouncedQuery, includeLedger, onlyPos, paidOnly, podFilter, receiptScopeFilter, reloadKey, resolvedAttendantId, start, end, summarySalesOnly, searchAllHistory, searchPage]);

  // If we don't have an attendantId prop, try fetching the session to determine the logged-in user id
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    if (attendantId || sessionAttendantId) return () => controller.abort();
    const fetchSession = async () => {
      try {
        const res = await fetch(`/api/debug/session`, { cache: "no-store", credentials: "same-origin", signal: controller.signal });
        if (!res.ok) return;
        const data = await res.json().catch(() => null);
        if (!cancelled && data?.user?.id) setSessionAttendantId(data.user.id);
      } catch {
        // ignore
      }
    };
    fetchSession();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [attendantId, sessionAttendantId]);

  const summary = useMemo(() => {
    const activeReceipts = receipts.filter((receipt) => !isCancelledReceipt(receipt));
    const totalSales = activeReceipts.reduce((sum, receipt) => sum + Number(receipt.total ?? 0), 0);
    return { totalSales, count: activeReceipts.length };
  }, [receipts]);

  const openPodAction = (receipt: DailyReportReceiptRow) => {
    setPodActionReceipt(receipt);
    setPodActionStatus("delivered");
    setPodActionReason("");
    setPodEvidenceUrl(receipt.podEvidenceUrl ?? "");
    setPodEvidenceFileName("");
    setPodReturnTrackingNumber(receipt.podReturnTrackingNumber ?? "");
    setPodDeliveryFee(receipt.podDeliveryFee != null ? String(receipt.podDeliveryFee) : "");
    setActionError(null);
  };

  const closePodAction = () => {
    if (podUploading || podSaving) return;
    setPodActionReceipt(null);
    setActionError(null);
  };

  const uploadEvidence = async (file: File) => {
    setPodUploading(true);
    setActionError(null);
    try {
      const form = new FormData();
      form.append("file", file);
      const response = await fetch("/api/receipts/pod-evidence-upload", {
        method: "POST",
        body: form,
        credentials: "same-origin",
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || "Failed to upload evidence");
      }
      setPodEvidenceUrl(typeof payload?.url === "string" ? payload.url : "");
      setPodEvidenceFileName(file.name);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to upload evidence");
    } finally {
      setPodUploading(false);
    }
  };

  const submitPodAction = async () => {
    if (!podActionReceipt) return;
    if (!podEvidenceUrl.trim()) {
      setActionError("Attach delivery evidence before saving the POD outcome.");
      return;
    }
    if (podActionStatus === "delivery_failed" && !podReturnTrackingNumber.trim()) {
      setActionError("Enter the return tracking or ticket number before marking delivery failed.");
      return;
    }
    setPodSaving(true);
    setActionError(null);
    try {
      const response = await fetch(`/api/receipts/${podActionReceipt.id}/pod-delivered`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          status: podActionStatus,
          reason: podActionReason.trim() || undefined,
          evidenceUrl: podEvidenceUrl.trim() || undefined,
          evidenceFileName: podEvidenceFileName.trim() || undefined,
          returnTrackingNumber: podReturnTrackingNumber.trim() || undefined,
          deliveryFee: podDeliveryFee.trim() === "" ? undefined : Number(podDeliveryFee),
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || "Failed to update POD delivery");
      }
      setPodActionReceipt(null);
      setReloadKey((current) => current + 1);
    } catch (err) {
      setActionError(err instanceof Error ? err.message : "Failed to update POD delivery");
    } finally {
      setPodSaving(false);
    }
  };

  const openFeeAction = (receipt: DailyReportReceiptRow) => {
    setFeeReceipt(receipt);
    setFeeAmount(receipt.podDeliveryFee != null ? String(receipt.podDeliveryFee) : "");
    setFeeNote("");
    setFeeTrackingNumbers("");
    setFeeSpeedafReceipts([]);
    setFeeError(null);
  };

  const closeFeeAction = () => {
    if (feeSaving) return;
    setFeeReceipt(null);
    setFeeError(null);
  };

  const submitDeliveryFee = async () => {
    if (!feeReceipt) return;
    const parsed = Number(feeAmount);
    if (!Number.isFinite(parsed) || parsed < 0) {
      setFeeError("Enter a valid delivery fee amount.");
      return;
    }
    const trackingNumbers = feeTrackingNumbers.split(/[\s,]+/).map((value) => value.trim()).filter(Boolean);
    if (!trackingNumbers.length) { setFeeError("Enter the Speedaf tracking number manually before dispatching."); return; }
    setFeeSaving(true);
    setFeeError(null);
    try {
      const response = await fetch(`/api/receipts/${feeReceipt.id}/pod-delivery-fee`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({
          amount: parsed,
          note: feeNote.trim() || undefined,
          trackingNumbers,
          speedafReceipts: feeSpeedafReceipts,
        }),
      });
      const payload = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(payload?.error || "Failed to save delivery fee");
      }
      setFeeReceipt(null);
      setReloadKey((current) => current + 1);
    } catch (err) {
      setFeeError(err instanceof Error ? err.message : "Failed to save delivery fee");
    } finally {
      setFeeSaving(false);
    }
  };

  const uploadSpeedafReceipt = async (file: File) => {
    setFeeUploading(true); setFeeError(null);
    try {
      const form = new FormData(); form.append("file", file);
      const uploadResponse = await fetch("/api/receipts/pod-evidence-upload", { method: "POST", body: form, credentials: "same-origin" });
      const upload = await uploadResponse.json().catch(() => ({}));
      if (!uploadResponse.ok) throw new Error(upload?.error || "Failed to upload Speedaf receipt");
      setFeeSpeedafReceipts((current) => [...current, { url: upload.url, fileName: file.name, trackingNumbers: [] }]);
    } catch (error) { setFeeError(error instanceof Error ? error.message : "Failed to upload Speedaf receipt"); } finally { setFeeUploading(false); }
  };

  const displayDate = (() => {
    if (start && end) {
      try {
        const s = new Date(start);
        const e = new Date(end);
        if (!Number.isNaN(s.getTime()) && s.toDateString() === e.toDateString()) {
          return s.toLocaleDateString(locale, {
            day: "2-digit",
            month: "short",
            year: "numeric",
            timeZone: kenyaTimeZone,
          });
        }
        return `${s.toLocaleDateString(locale, { timeZone: kenyaTimeZone })} - ${e.toLocaleDateString(locale, {
          timeZone: kenyaTimeZone,
        })}`;
      } catch {
        return "Selected range";
      }
    }
    if (start) {
      const s = new Date(start);
      if (!Number.isNaN(s.getTime()))
        return s.toLocaleDateString(locale, {
          day: "2-digit",
          month: "short",
          year: "numeric",
          timeZone: kenyaTimeZone,
        });
    }
    return "Selected date";
  })();

  return (
    <section id="my-receipts" className="rounded-[20px] border border-slate-800 bg-slate-950/70 px-3 py-4 sm:rounded-3xl sm:px-6 sm:py-6 md:px-8">
      {!hideHeader && (
        <>
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="text-[10px] uppercase tracking-[0.3em] text-slate-400">My receipts</p>
              <h2 className="text-lg font-semibold text-white">{title ?? displayDate}</h2>
              <p className="text-sm text-slate-400">
                {subtitle ?? "Showing receipts captured by you for this date."}
              </p>
            </div>
            <div className="flex flex-col items-start gap-1 text-sm sm:items-end">
              <span className="text-[10px] uppercase tracking-[0.3em] text-slate-400">Count</span>
              <span className="text-xl font-semibold text-emerald-300">{summary.count}</span>
              <span className="text-[10px] uppercase tracking-[0.3em] text-slate-400">Sales</span>
              <span className="text-xl font-semibold text-white">{formatKES(summary.totalSales)}</span>
            </div>
          </div>

          {/* Debug panel visible when ?debugReceipts=1 is present in the URL */}
          {typeof window !== "undefined" && new URLSearchParams(window.location.search).get("debugReceipts") === "1" && (
            <div className="mt-4 rounded-lg border border-yellow-500/40 bg-yellow-900/10 p-3 text-sm text-yellow-200">
              <div className="mb-1 text-xs text-yellow-300">Debug: Receipts fetch</div>
              <div>AttendantId (prop): <span className="font-mono">{String(attendantId)}</span></div>
              <div>AttendantId (resolved): <span className="font-mono">{String(resolvedAttendantId ?? "-")}</span></div>
              <div>Last status: <span className="font-mono">{String(lastFetchStatus ?? "-")}</span></div>
              <div>Last count: <span className="font-mono">{String(lastFetchCount ?? "-")}</span></div>
              <div className="truncate">Last URL: <span className="font-mono">{String(lastFetchUrl ?? "-")}</span></div>
            </div>
          )}
        </>
      )}

      <div className="mt-5 space-y-3">
        {showPodFilters && (
          <div className="flex gap-2 overflow-x-auto pb-2 sm:flex-wrap sm:overflow-visible sm:pb-0">
            {extraFilterActions.map((action) => (
              <button
                key={action.key}
                type="button"
                onClick={action.onClick}
                className={`rounded-full border px-4 py-1 text-[11px] font-semibold uppercase tracking-wide transition ${
                  action.active
                    ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
                    : "border-white/15 text-slate-200 hover:border-emerald-500 hover:text-white"
                }`}
              >
                {action.label}
              </button>
            ))}
            {showProjectFilter ? (
              <>
                <button
                  type="button"
                  onClick={() => setReceiptScopeFilter("all")}
                  className={`rounded-full border px-4 py-1 text-[11px] font-semibold uppercase tracking-wide transition ${
                    receiptScopeFilter === "all"
                      ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
                      : "border-white/15 text-slate-200 hover:border-emerald-500 hover:text-white"
                  }`}
                >
                  All receipts
                </button>
                <button
                  type="button"
                  onClick={() => setReceiptScopeFilter("projects")}
                  className={`rounded-full border px-4 py-1 text-[11px] font-semibold uppercase tracking-wide transition ${
                    receiptScopeFilter === "projects"
                      ? "border-amber-500 bg-amber-500/20 text-amber-100"
                      : "border-white/15 text-slate-200 hover:border-amber-500 hover:text-white"
                  }`}
                >
                  Projects only
                </button>
              </>
            ) : null}
            {[
              { key: "all", label: onlyPos ? "All POS receipts" : "All receipts" },
              { key: "normal_only", label: "Normal only" },
              { key: "settled", label: "Settled receipts" },
              { key: "pod_all", label: "All POD receipts" },
              { key: "pod_pending", label: "POD pending" },
              { key: "pod_delivered", label: "POD delivered" },
              { key: "pod_failed", label: "POD failed" },
            ].map((option) => (
              <button
                key={option.key}
                type="button"
                onClick={() => setPodFilter(option.key as PodFilterValue)}
                disabled={receiptScopeFilter === "projects"}
                className={`shrink-0 rounded-full border px-4 py-2 text-[11px] font-semibold uppercase tracking-wide transition sm:py-1 ${
                  podFilter === option.key
                    ? "border-emerald-500 bg-emerald-500/20 text-emerald-200"
                    : "border-white/15 text-slate-200 hover:border-emerald-500 hover:text-white"
                } ${receiptScopeFilter === "projects" ? "cursor-not-allowed opacity-40" : ""}`}
              >
                {option.label}
              </button>
            ))}
          </div>
        )}
        {loading && <p className="text-xs text-slate-400">Loading receipts…</p>}
        {error && <div className="rounded-xl border border-rose-600/60 bg-rose-900/30 px-4 py-2 text-sm text-rose-200">{error}</div>}

        {!loading && !error && receipts.length === 0 && (
          <p className="text-sm text-slate-400">{emptyMessage ?? "No receipts found for this date."}</p>
        )}

        {!!receipts.length && (
          <div className="space-y-2">
            {receipts.map((receipt) => {
              const customerProfileHref = buildCustomerProfileHref(receipt);
              const cancelled = isCancelledReceipt(receipt);
              const isRiderPod = Boolean(receipt.podDirectDelivery);
              const deliveryStatus = String(receipt.podDeliveryStatus ?? "").toLowerCase();
              const projectStageLabel = receipt.isProjectReceipt ? formatProjectStageLabel(receipt.projectStage) : null;
              const projectPaymentLabel = receipt.isProjectReceipt
                ? String(receipt.projectPaymentStatus ?? "").replace(/_/g, " ").trim()
                : "";
              const waybills = getPodWaybills(receipt);
              return (
              <div
                key={receipt.id}
                className={`rounded-[18px] border p-3 sm:rounded-[22px] sm:p-4 ${
                  cancelled
                    ? "border-rose-400/30 bg-rose-500/[0.05]"
                    : "border-white/10 bg-white/[0.03]"
                }`}
              >
                <div className="xl:overflow-x-auto xl:pb-1">
                  <div className="grid min-w-0 gap-4 md:grid-cols-2 md:items-start xl:min-w-[1360px] xl:grid-cols-[84px_minmax(150px,1.35fr)_minmax(135px,1fr)_minmax(105px,.7fr)_minmax(96px,.65fr)_minmax(210px,1.2fr)_minmax(128px,.85fr)_minmax(140px,.9fr)_minmax(138px,.9fr)] xl:items-stretch">
                  <div className="xl:border-r xl:border-white/10 xl:pr-4">
                    <span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 xl:block">Type</span>
                    <span
                      className={`mt-1 inline-flex h-12 w-12 items-center justify-center rounded-full border text-[11px] font-semibold uppercase tracking-[0.12em] ${
                        receipt.isPodDelivery
                          ? "border-yellow-400/30 bg-yellow-500/10 text-yellow-200"
                          : "border-sky-400/25 bg-sky-400/10 text-sky-100"
                      }`}
                    >
                      {receipt.isPodDelivery ? (isRiderPod ? "Rider POD" : "POD") : "POS"}
                    </span>
                  </div>
                  <div className="min-w-0 xl:border-r xl:border-white/10 xl:pr-4">
                    <span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 xl:block">Customer</span>
                    <Link href={customerProfileHref} className="line-clamp-2 font-semibold leading-5 text-white transition hover:text-cyan-200">
                      {receipt.customerName ?? "-"}
                    </Link>
                    <div className="mt-1 break-normal text-xs text-slate-400">{receipt.customerPhone || "-"}</div>
                    {!cancelled && receipt.isPodDelivery && ["pending", "dispatched", "ready_for_outcome"].includes(deliveryStatus) && receipt.source === "pos" ? (
                      <button
                        type="button"
                        onClick={() => deliveryStatus === "pending" ? openFeeAction(receipt) : openPodAction(receipt)}
                        className="mt-3 rounded-lg border border-yellow-400/40 bg-yellow-500/10 px-3 py-2 text-[10px] font-semibold uppercase tracking-wide text-yellow-100 hover:bg-yellow-500/20"
                      >
                        {deliveryStatus === "pending" ? (isRiderPod ? "Prepare rider delivery" : "Add fee & dispatch POD") : `Record ${isRiderPod ? "rider " : ""}delivery outcome`}
                      </button>
                    ) : null}
                  </div>
                  <div className="min-w-0 text-sm text-slate-300 xl:border-r xl:border-white/10 xl:pr-4">
                    <span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 xl:block">Receipt no.</span>
                    <div className="mt-1 break-all font-medium text-slate-100">{receipt.orderRef ?? receipt.receiptNumber ?? receipt.id}</div>
                    <div className="mt-1 text-xs text-slate-500">{receipt.docType ?? "Receipt"}</div>
                  </div>
                  <div className="min-w-0 text-sm text-slate-300 xl:border-r xl:border-white/10 xl:pr-4">
                    <span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 xl:block">Receipt owner</span>
                    <div className="mt-1 font-medium text-slate-100">{receipt.attendantName ?? "Unassigned"}</div>
                  </div>
                  <div className="min-w-0 xl:border-r xl:border-white/10 xl:pr-4">
                    <span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 xl:block">Amount</span>
                    <div className={cancelled ? "font-semibold text-rose-200" : "font-semibold text-emerald-300"}>{formatKES(receipt.total)}</div>
                    {receipt.isPodDelivery && receipt.podDeliveryFee != null ? (
                      <div className="mt-1 text-xs text-emerald-200">Fee {formatKES(receipt.podDeliveryFee)}</div>
                    ) : null}
                  </div>
                  <div className="min-w-0 xl:border-r xl:border-white/10 xl:pr-4">
                    <span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 xl:block">{isRiderPod ? "Rider delivery" : "POD waybill"}</span>
                    {receipt.isPodDelivery ? (
                      <div className="mt-1 space-y-2">
                        <div className="break-all text-sm font-semibold text-slate-100">{isRiderPod ? "Betech rider" : waybills.length ? waybills.join(" · ") : "Not entered"}</div>
                        {waybills.length ? (
                          <div className="flex flex-wrap gap-2 text-[11px] font-semibold uppercase tracking-wide">
                            <button
                              type="button"
                              onClick={() => void navigator.clipboard?.writeText(waybills.join(", "))}
                              className="rounded-full border border-cyan-400/30 px-2 py-1 text-cyan-100 hover:bg-cyan-500/10"
                            >
                              Copy
                            </button>
                            <a
                              href="https://speedaf.com/cn-en/send-parcel"
                              target="_blank"
                              rel="noreferrer"
                              className="rounded-full border border-emerald-400/30 px-2 py-1 text-emerald-100 hover:bg-emerald-500/10"
                            >
                              Track ↗
                            </a>
                          </div>
                        ) : null}
                        {receipt.publicReceiptToken ? (
                          <a
                            href={`/receipts/${receipt.id}/customer-view`}
                            className="inline-flex text-[11px] font-semibold uppercase tracking-wide text-cyan-200 underline hover:text-cyan-100"
                          >
                            Customer receipt
                          </a>
                        ) : null}
                      </div>
                    ) : (
                      <div className="mt-1 text-sm text-slate-500">—</div>
                    )}
                  </div>
                  <div className="min-w-0 xl:border-r xl:border-white/10 xl:pr-4">
                    <span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 xl:block">{isRiderPod ? "Rider status" : "POD status"}</span>
                    <span
                      className={`inline-flex rounded-full px-3 py-1 text-xs font-semibold uppercase tracking-[0.12em] ${
                        cancelled
                          ? "border border-rose-400/40 bg-rose-500/15 text-rose-100"
                          : projectStageLabel
                          ? "border border-amber-400/30 bg-amber-500/10 text-amber-100"
                          : "border border-white/10 bg-white/[0.03] text-slate-200"
                      }`}
                    >
                      {cancelled
                        ? "Cancelled"
                        : receipt.isPodDelivery
                        ? `${isRiderPod ? "Rider POD" : "POD"} ${String(receipt.podDeliveryStatus ?? "pending").replace(/_/g, " ")}`
                        : projectStageLabel ?? String(receipt.paymentStatus ?? receipt.status ?? "open").replace(/_/g, " ")}
                    </span>
                    {cancelled ? (
                      <div className="mt-2 text-[11px] font-medium uppercase tracking-[0.12em] text-rose-200/80">
                        Excluded from sales and commission totals
                      </div>
                    ) : null}
                    {projectStageLabel && projectPaymentLabel ? (
                      <div className="mt-2 text-[11px] uppercase tracking-[0.12em] text-slate-500">
                        Payment {projectPaymentLabel}
                      </div>
                    ) : null}
                  </div>
                  <div className="grid min-w-0 grid-cols-1 gap-2 md:col-span-2 xl:col-span-1 xl:border-r xl:border-white/10 xl:pr-4">
                    <span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 xl:block">Created at</span>
                    <div className="text-sm text-slate-300">{formatDateTime(receipt.createdAt)}</div>
                  </div>
                  <div className="grid min-w-0 grid-cols-1 content-start gap-2 md:col-span-2 xl:col-span-1">
                    <span className="hidden text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-500 xl:block">Actions</span>
                    {!cancelled && receipt.isPodDelivery && receipt.source === "pos" && String(receipt.podDeliveryStatus ?? "").toLowerCase() === "dispatched" ? (
                      <button
                        type="button"
                        onClick={() => openFeeAction(receipt)}
                        className="rounded-full border border-emerald-400/30 bg-emerald-500/10 px-3 py-1 text-xs font-semibold uppercase tracking-wide text-emerald-100 hover:bg-emerald-500/20"
                      >
                        Edit delivery fee
                      </button>
                    ) : null}
                    {receipt.detailUrl ? (
                      <a href={receipt.detailUrl} className="inline-flex min-w-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.03] px-3 py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-100 transition hover:border-white/25 hover:bg-white/[0.06]">Open receipt</a>
                    ) : receipt.source === "pos" && receipt.id ? (
                      <a href={`/receipts/${receipt.id}`} className="inline-flex min-w-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.03] px-3 py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-slate-100 transition hover:border-white/25 hover:bg-white/[0.06]">Open receipt</a>
                    ) : (
                      <span className="text-xs text-slate-500">Unavailable</span>
                    )}
                    <Link href={customerProfileHref} className="inline-flex min-w-0 items-center justify-center rounded-full border border-cyan-400/30 bg-cyan-500/10 px-3 py-2 text-center text-[11px] font-semibold uppercase tracking-wide text-cyan-100 transition hover:border-cyan-300/30 hover:bg-cyan-500/20">
                      Open customer
                    </Link>
                  </div>
                  </div>
                </div>
                {receipt.podDeliveryNote ? (
                  <p className="mt-3 text-xs text-yellow-200">{receipt.podDeliveryNote}</p>
                ) : null}
                {receipt.podEvidenceUrl ? (
                  <a href={receipt.podEvidenceUrl} target="_blank" rel="noreferrer" className="mt-2 inline-block text-xs text-emerald-300 underline">
                    View POD evidence
                  </a>
                ) : null}
              </div>
            );
            })}
          </div>
        )}
        {searchAllHistory && debouncedQuery && searchTotal > 80 ? (
          <div className="flex items-center justify-between gap-3 pt-3 text-sm text-slate-300">
            <span>Search results · page {searchPage} of {Math.ceil(searchTotal / 80)} ({searchTotal} receipts)</span>
            <div className="flex gap-2">
              <button type="button" disabled={loading || searchPage <= 1} onClick={() => setSearchPage((page) => page - 1)} className="rounded-lg border border-white/15 px-3 py-2 disabled:opacity-40">Previous</button>
              <button type="button" disabled={loading || searchPage * 80 >= searchTotal} onClick={() => setSearchPage((page) => page + 1)} className="rounded-lg border border-white/15 px-3 py-2 disabled:opacity-40">Next</button>
            </div>
          </div>
        ) : null}
      </div>
      {podActionReceipt ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-2 sm:items-center sm:px-4">
          <div className="max-h-[92dvh] w-full max-w-lg overflow-y-auto rounded-[24px] border border-white/10 bg-slate-950 p-4 shadow-2xl shadow-black/60 sm:rounded-3xl sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.2em] text-slate-500">POD update</p>
                <h3 className="mt-1 text-xl font-semibold text-white">{podActionReceipt.orderRef ?? podActionReceipt.receiptNumber ?? podActionReceipt.id}</h3>
                <p className="mt-2 text-sm text-slate-400">Record the delivery outcome. Evidence is required for every final outcome.</p>
              </div>
              <button type="button" onClick={closePodAction} aria-label="Close POD update" className="shrink-0 rounded-full border border-white/10 px-3 py-1 text-sm text-slate-300 hover:bg-white/10">
                Close
              </button>
            </div>
            <div className="mt-5 space-y-4">
              <label className="block text-xs uppercase tracking-wide text-slate-400">
                Outcome
                <select
                  value={podActionStatus}
                  onChange={(event) => setPodActionStatus(event.target.value as "delivered" | "delivery_failed")}
                  className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
                >
                  <option value="delivered">Delivered</option>
                  <option value="delivery_failed">Delivery failed</option>
                </select>
              </label>
              <label className="block text-xs uppercase tracking-wide text-slate-400">
                Reason or note
                <textarea
                  value={podActionReason}
                  onChange={(event) => setPodActionReason(event.target.value)}
                  rows={3}
                  className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
                  placeholder={podActionStatus === "delivery_failed" ? "Optional reason for the failed delivery" : "Optional delivery note"}
                />
              </label>
              {podActionStatus === "delivery_failed" ? (
                <label className="block text-xs uppercase tracking-wide text-slate-400">
                  Return tracking / ticket number <span className="text-rose-300">(required)</span>
                  <input
                    value={podReturnTrackingNumber}
                    onChange={(event) => setPodReturnTrackingNumber(event.target.value)}
                    className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
                    placeholder="Courier return tracking or ticket number"
                  />
                </label>
              ) : null}
              <label className="block text-xs uppercase tracking-wide text-slate-400">
                Attach evidence <span className="text-rose-300">(required)</span>
                <input
                  type="file"
                  accept="image/*,.pdf"
                  onChange={(event) => {
                    const file = event.target.files?.[0];
                    if (file) void uploadEvidence(file);
                  }}
                  className="mt-1 block w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100"
                />
              </label>
              <label className="block text-xs uppercase tracking-wide text-slate-400">
                Delivery fee
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={podDeliveryFee}
                  onChange={(event) => setPodDeliveryFee(event.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
                  placeholder="Optional delivery fee in KES"
                />
              </label>
              {podUploading ? <p className="text-xs text-slate-400">Uploading evidence...</p> : null}
              {podEvidenceUrl ? (
                <a href={podEvidenceUrl} target="_blank" rel="noreferrer" className="inline-block text-sm text-emerald-300 underline">
                  {podEvidenceFileName || "View uploaded evidence"}
                </a>
              ) : null}
              {actionError ? <div className="rounded-xl border border-rose-600/60 bg-rose-900/30 px-4 py-2 text-sm text-rose-200">{actionError}</div> : null}
            </div>
            <div className="mt-6 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
              <button
                type="button"
                onClick={closePodAction}
                disabled={podUploading || podSaving}
                className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-200 hover:bg-white/5 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submitPodAction()}
                disabled={podUploading || podSaving || !podEvidenceUrl.trim() || (podActionStatus === "delivery_failed" && !podReturnTrackingNumber.trim())}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-black hover:brightness-95 disabled:opacity-60"
              >
                {podSaving ? "Saving..." : "Save POD update"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
      {feeReceipt ? (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 p-2 sm:items-center sm:px-4">
          <div className="max-h-[92dvh] w-full max-w-md overflow-y-auto rounded-[24px] border border-white/10 bg-slate-950 p-4 shadow-2xl shadow-black/60 sm:rounded-3xl sm:p-6">
            <div className="flex items-start justify-between gap-4">
              <div>
                <p className="text-xs uppercase tracking-[0.2em] text-slate-500">POD delivery fee</p>
                <h3 className="mt-1 text-xl font-semibold text-white">{feeReceipt.orderRef ?? feeReceipt.receiptNumber ?? feeReceipt.id}</h3>
                <p className="mt-2 text-sm text-slate-400">Saving the delivery fee dispatches this POD order, sends the customer its tracking link, and records the fee against profit.</p>
              </div>
              <button type="button" onClick={closeFeeAction} aria-label="Close delivery fee" className="shrink-0 rounded-full border border-white/10 px-3 py-1 text-sm text-slate-300 hover:bg-white/10">
                Close
              </button>
            </div>
            <div className="mt-5 space-y-4">
              <label className="block text-xs uppercase tracking-wide text-slate-400">
                Delivery fee amount
                <input
                  type="number"
                  min="0"
                  step="1"
                  value={feeAmount}
                  onChange={(event) => setFeeAmount(event.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
                  placeholder="KES 0"
                />
              </label>
              <label className="block text-xs uppercase tracking-wide text-slate-400">
                Note
                <textarea
                  value={feeNote}
                  onChange={(event) => setFeeNote(event.target.value)}
                  rows={3}
                  className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100 focus:border-emerald-500 focus:ring-1 focus:ring-emerald-500"
                  placeholder="Optional fee note"
                />
              </label>
              <label className="block text-xs uppercase tracking-wide text-slate-400">
                Speedaf tracking number <span className="text-rose-300">(required — enter it manually from the Speedaf label)</span>
                <input value={feeTrackingNumbers} onChange={(event) => setFeeTrackingNumbers(event.target.value)} className="mt-1 w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100" placeholder="e.g. KE030026421467002001, KE030026421467002002" />
              </label>
              <label className="block text-xs uppercase tracking-wide text-slate-400">
                Speedaf receipt(s) — upload one or more
                <input type="file" accept="image/*,.pdf" multiple onChange={(event) => Array.from(event.target.files || []).forEach((file) => void uploadSpeedafReceipt(file))} className="mt-1 block w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-sm text-slate-100" />
              </label>
              {feeUploading ? <p className="text-xs text-slate-400">Uploading Speedaf receipt…</p> : null}
              {feeSpeedafReceipts.length ? <div className="space-y-1 text-xs text-emerald-300">{feeSpeedafReceipts.map((receipt) => <a key={receipt.url} href={receipt.url} target="_blank" rel="noreferrer" className="block underline">{receipt.fileName}</a>)}</div> : null}
              {feeError ? <div className="rounded-xl border border-rose-600/60 bg-rose-900/30 px-4 py-2 text-sm text-rose-200">{feeError}</div> : null}
            </div>
            <div className="mt-6 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
              <button
                type="button"
                onClick={closeFeeAction}
                disabled={feeSaving || feeUploading}
                className="rounded-xl border border-white/10 px-4 py-2 text-sm text-slate-200 hover:bg-white/5 disabled:opacity-60"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void submitDeliveryFee()}
                disabled={feeSaving || feeUploading}
                className="rounded-xl bg-emerald-500 px-4 py-2 text-sm font-semibold text-black hover:brightness-95 disabled:opacity-60"
              >
                {feeSaving ? "Dispatching..." : "Save fee & dispatch POD"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </section>
  );
}
