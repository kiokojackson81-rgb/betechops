"use client";

import EmployeeSalesAudit from "@/components/EmployeeSalesAudit";
import React, { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import Card from "@/app/_components/Card";
import Button from "@/app/_components/Button";
import { useCardLock, LockButton } from "@/app/_components/useCardLock";
import PeriodSwitcher from "@/app/_components/PeriodSwitcher";
import useTradingPeriodQueryState from "@/app/_components/useTradingPeriodQueryState";
import {
  ATTENDANT_ONLINE_OPS_WEEK_COUNT,
  getOnlineOpsWeeksForTradingPeriod,
  getOnlineOpsWindowForTradingPeriod,
} from "@/lib/onlineOpsWeeks";
import { computeMarketplaceCommission } from "@/lib/onlineCommission";
import { showToast } from "@/lib/ui/toast";
import Link from "next/link";
import SupervisorTodoCenter from "./SupervisorTodoCenter";
import { buildEarningsCardBreakdown } from "@/lib/earningsCardBreakdown";
import {
  BadgeDollarSign,
  FileText,
  Receipt,
  ShoppingBag,
  Store,
  TrendingUp,
} from "lucide-react";

type TradingWeekChip = { key: string; label: string; start: Date; end: Date };

type ReceiptStatsRow = {
  id: string;
  total?: number | null;
  items?: any[];
};

type ShopSalesRow = {
  id: string;
  name: string;
  platform: string;
  country: string;
  currency: string;
  status: string;
  codeLabel: string;
  handlerName: string;
  handlerRole: string;
  periodLabel: string;
  totalSales: number;
};

type MarketplaceOverviewRow = {
  shopId: string;
  accountId?: string;
  shopIds?: string[];
  shopName: string;
  platform: string;
  weekLabel: string;
  weekStart: string;
  weekEnd: string;
  sales: number;
  commission: number;
  chargedReturns?: number;
  orders: number;
};

type SelectedRangeOperatingCapital = {
  grossSalesBeforeDeduction: number;
  profit: number;
  operatingCapital: number;
  netPayoutAfterDeduction: number;
  coveredWeeks: number;
  readyWeeks: number;
  allWeeksReady: boolean;
};

type AccountSubmissionWeekStatus = {
  accountId: string;
  weekStart: string;
  status: "SUBMITTED" | "LOADED" | "ZERO" | "NOT_SUBMITTED";
  markedZero?: boolean;
  hasDraft?: boolean;
  hasProfitEntries?: boolean;
  complete?: boolean;
  missingPricing?: number;
};

type AccountStatusSummary = {
  totalWeeks: number;
  submitted: number;
  loaded: number;
  zero: number;
  notSubmitted: number;
};

type OnlineEarningsSummary = {
  periodLabel: string;
  salesCommission: number;
  otherBonuses: number;
  netPay: number;
};

type PaymentMethod = "MPESA" | "CASH" | "";

// Preview commission from server (falls back to null until fetched)
const COMMISSION_RATE = undefined as unknown as number;
const MARKETPLACE_STEP_POINTS = [
  2_000_000,
  3_000_000,
  4_000_000,
  5_000_000,
  6_000_000,
  7_000_000,
  8_000_000,
  9_000_000,
  10_000_000,
];

const formatKES = (value: number | null | undefined) =>
  `KES ${Number(value ?? 0).toLocaleString("en-KE", { maximumFractionDigits: 0 })}`;

const safeNumber = (value?: number | null) => Number(value ?? 0);
const ONLINE_STATS_REFRESH_INTERVAL_MS = 15_000;
const clamp01 = (value: number) => Math.max(0, Math.min(1, value));

type MarketplaceTierInfo = {
  target: number;
  remaining: number;
  progress: number;
  message: string;
};

function describeMarketplaceTier(sales: number): MarketplaceTierInfo {
  const normalized = Math.max(0, Math.round(sales));

  if (normalized < 1_000_000) {
    const remaining = 1_000_000 - normalized;
    return {
      target: 1_000_000,
      remaining,
      progress: clamp01(normalized / 1_000_000),
      message: `${formatKES(remaining)} to reach the 1M commission tier`,
    };
  }

  let previous = 1_000_000;
  for (const point of MARKETPLACE_STEP_POINTS) {
    if (normalized < point) {
      const remaining = point - normalized;
      const progress = clamp01((normalized - previous) / (point - previous));
      return {
        target: point,
        remaining,
        progress,
        message: `${formatKES(remaining)} to reach the ${point / 1_000_000}M tier`,
      };
    }
    previous = point;
  }

  return {
    target: MARKETPLACE_STEP_POINTS[MARKETPLACE_STEP_POINTS.length - 1],
    remaining: 0,
    progress: 1,
    message: "Max tier reached",
  };
}

function formatAccountStatusLabel(status: AccountSubmissionWeekStatus["status"]) {
  switch (status) {
    case "SUBMITTED":
      return "Submitted";
    case "LOADED":
      return "Loaded";
    case "ZERO":
      return "Zero";
    default:
      return "Not submitted";
  }
}

function getAccountStatusBadgeClass(status: AccountSubmissionWeekStatus["status"]) {
  switch (status) {
    case "SUBMITTED":
      return "border-emerald-500/40 bg-emerald-500/10 text-emerald-200";
    case "LOADED":
      return "border-sky-500/40 bg-sky-500/10 text-sky-200";
    case "ZERO":
      return "border-amber-500/40 bg-amber-500/10 text-amber-200";
    default:
      return "border-slate-700 bg-slate-900/80 text-slate-300";
  }
}

function buildAccountStatusBadges(summary: AccountStatusSummary): Array<{
  key: string;
  label: string;
  className: string;
}> {
  if (summary.totalWeeks <= 1) {
    const singleStatus: AccountSubmissionWeekStatus["status"] =
      summary.zero > 0
        ? "ZERO"
        : summary.submitted > 0
          ? "SUBMITTED"
          : summary.loaded > 0
            ? "LOADED"
            : "NOT_SUBMITTED";
    return [
      {
        key: singleStatus,
        label: formatAccountStatusLabel(singleStatus),
        className: getAccountStatusBadgeClass(singleStatus),
      },
    ];
  }

  const badges: Array<{ key: string; label: string; className: string }> = [];
  if (summary.submitted > 0) {
    badges.push({
      key: "submitted",
      label: `Submitted ${summary.submitted}/${summary.totalWeeks}`,
      className: getAccountStatusBadgeClass("SUBMITTED"),
    });
  }
  if (summary.loaded > 0) {
    badges.push({
      key: "loaded",
      label: `Loaded ${summary.loaded}/${summary.totalWeeks}`,
      className: getAccountStatusBadgeClass("LOADED"),
    });
  }
  if (summary.zero > 0) {
    badges.push({
      key: "zero",
      label: `Zero ${summary.zero}/${summary.totalWeeks}`,
      className: getAccountStatusBadgeClass("ZERO"),
    });
  }
  if (summary.notSubmitted > 0 || badges.length === 0) {
    badges.push({
      key: "not-submitted",
      label: `Not submitted ${summary.notSubmitted}/${summary.totalWeeks}`,
      className: getAccountStatusBadgeClass("NOT_SUBMITTED"),
    });
  }
  return badges;
}

const allocateCombinedMarketplaceCommission = <T extends { sales: number; chargedReturns?: number }>(
  rows: T[],
  totalCommission: number,
) => {
  const totalSales = rows.reduce((sum, row) => sum + Number(row.sales ?? 0), 0);
  if (totalCommission <= 0 || totalSales <= 0) {
    return rows.map((row) => Math.max(0, 0 - Number(row.chargedReturns ?? 0)));
  }

  let allocated = 0;
  return rows.map((row, index) => {
    const sales = Number(row.sales ?? 0);
    const rawShare =
      index === rows.length - 1 ? totalCommission - allocated : Math.round((sales / totalSales) * totalCommission);
    allocated += index === rows.length - 1 ? totalCommission - allocated : rawShare;
    return Math.max(0, rawShare - Number(row.chargedReturns ?? 0));
  });
};

function normalizeWeekKey(value: string | null | undefined) {
  const raw = String(value ?? "").trim();
  if (!raw) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const parsed = new Date(raw);
  if (Number.isNaN(parsed.getTime())) return raw.slice(0, 10);
  const shifted = new Date(parsed.getTime() + 3 * 60 * 60 * 1000);
  return shifted.toISOString().slice(0, 10);
}


const toInputDate = (date: Date) =>
  // produce a YYYY-MM-DD string in Nairobi local date so inputs and
  // range builders are consistent with server-side Nairobi midnights
  date.toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });

const formatNairobiParam = (date: Date, endOfDay = false) => {
  const ymd = date.toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" });
  return endOfDay ? `${ymd}T23:59:59.999+03:00` : `${ymd}T00:00:00+03:00`;
};

export default function AttendantOnlineClient({ mode = "online" }: { mode?: "online" | "general" }) {
  const { currentPeriod, selectedPeriod, selectedPeriodKey, setSelectedPeriod } =
    useTradingPeriodQueryState();
  const period = selectedPeriod;
  const [userId, setUserId] = useState<string | null>(null);
  const [userName, setUserName] = useState<string | null>(null);
  const [userEmail, setUserEmail] = useState<string | null>(null);
  const [supervisorPerformanceTools, setSupervisorPerformanceTools] = useState(false);
  const [impersonated, setImpersonated] = useState<boolean>(false);
  const [impersonatedBy, setImpersonatedBy] = useState<string | null>(null);
  const [impersonateId, setImpersonateId] = useState<string | null>(null);

  const appendImpersonateParam = useCallback(
    (params: URLSearchParams) => {
      if (impersonateId) {
        params.set("impersonateId", impersonateId);
        // When impersonating, explicitly request mine scope to avoid global leakage
        params.set("scope", "mine");
      }
    },
    [impersonateId],
  );


  useEffect(() => {
    if (typeof window === "undefined") return;
    const params = new URLSearchParams(window.location.search);
    const imp = params.get("impersonateId");
    if (imp) {
      setImpersonateId(imp);
    }
  }, []);

  const identityMatches = useCallback(
    (meta?: { resolvedUserId?: string | null }) => {
      if (!impersonateId || !meta?.resolvedUserId) return true;
      const matches = meta.resolvedUserId === impersonateId;
      if (!matches) {
        console.warn(
          "[attendant/online] dropping response due to identity mismatch",
          { impersonateId, resolved: meta.resolvedUserId, meta },
        );
      }
      return matches;
    },
    [impersonateId],
  );

  const parseIdentityResponse = useCallback(
    async <T = any>(res: Response): Promise<T | null> => {
      const payload = await res.json().catch(() => null);
      if (!payload) return null;
      if (!identityMatches(payload.meta)) return null;
      return payload.data ?? payload;
    },
    [identityMatches],
  );

  // receipt totals & quick stats removed from right column

  const [shopSalesRows, setShopSalesRows] = useState<ShopSalesRow[]>([]);
  const [shopSalesLoading, setShopSalesLoading] = useState(false);
  const [shopRange, setShopRange] = useState<"period" | "this-week" | "last-week" | "all">(
    "period",
  );
  const [shopPeriodLabel, setShopPeriodLabel] = useState(period.label);
  const [shopPeriodTotal, setShopPeriodTotal] = useState(0);
  const [shopAllTimeTotal, setShopAllTimeTotal] = useState(0);

  const tradingWeeks = useMemo<TradingWeekChip[]>(() => {
    const weeks = getOnlineOpsWeeksForTradingPeriod(period, new Date(), ATTENDANT_ONLINE_OPS_WEEK_COUNT);
    return weeks.map((wk) => ({
      key: wk.startInput,
      label: wk.label.replace(/–/g, "-"),
      start: wk.weekStart,
      end: wk.weekEndInclusive,
    }));
  }, [period]);
  const marketplacePeriodWindow = useMemo(
    () => getOnlineOpsWindowForTradingPeriod(period, new Date(), ATTENDANT_ONLINE_OPS_WEEK_COUNT),
    [period],
  );
  const [activeWeekKeys, setActiveWeekKeys] = useState<string[]>([]);
  const [weeklyEarnings, setWeeklyEarnings] = useState<any | null>(null);
  const [weeklyLoading, setWeeklyLoading] = useState(false);
  const [onlineSummary, setOnlineSummary] = useState<any | null>(null);
  const [onlineSummaryLoading, setOnlineSummaryLoading] = useState(false);

  // receipt totals & payroll (quick stats + earnings) re-enabled
  const [receiptRows, setReceiptRows] = useState<ReceiptStatsRow[]>([]);
  const [receiptStatsLoading, setReceiptStatsLoading] = useState(false);

  const [payrollSummary, setPayrollSummary] = useState<any | null>(null);
  const [payrollLoading, setPayrollLoading] = useState(false);
  const payslipHref = useMemo(() => {
    const params = new URLSearchParams({ periodKey: selectedPeriodKey });
    if (impersonateId) params.set("impersonateId", impersonateId);
    return `/api/attendant/payslip?${params.toString()}`;
  }, [impersonateId, selectedPeriodKey]);

  const selectedMarketplaceWeekKeys = useMemo(
    () =>
      activeWeekKeys.includes("period")
        ? tradingWeeks.map((week) => week.key)
        : activeWeekKeys.length
          ? activeWeekKeys
          : tradingWeeks.at(-1)?.key
            ? [tradingWeeks.at(-1)!.key]
            : [],
    [activeWeekKeys, tradingWeeks],
  );

  const fetchUser = useCallback(async () => {
    try {
      const params = new URLSearchParams();
      appendImpersonateParam(params);
      const query = params.toString();
      const res = await fetch(`/api/attendants/me${query ? `?${query}` : ""}`, { cache: "no-store" });
      if (!res.ok) return;
      const payload = await parseIdentityResponse(res);
      if (!payload) return;
      if (payload?.user?.id) setUserId(payload.user.id);
      if (payload?.user?.name) setUserName(String(payload.user.name));
      if (payload?.user?.email) setUserEmail(String(payload.user.email));
      setSupervisorPerformanceTools(Boolean(payload?.flags?.supervisorPerformanceTools));
      // capture impersonation metadata when present so UI can surface it
      if (payload?.impersonated) {
        setImpersonated(true);
        setImpersonatedBy(payload?.impersonatedBy ?? null);
      } else {
        setImpersonated(false);
        setImpersonatedBy(null);
      }
    } catch (err) {
      console.warn("[attendant/online] failed to load user", err);
    }
  }, [appendImpersonateParam]);

  const isBenjaminSupervisor = supervisorPerformanceTools;
  const isGeneralOpsView = mode === "general";

  const getActiveWeekRange = useCallback(() => {
    const keys = activeWeekKeys.length ? activeWeekKeys : ["period"];
    if (keys.includes("period")) {
      return { start: marketplacePeriodWindow.start, end: marketplacePeriodWindow.end };
    }
    const selectedWeeks = tradingWeeks.filter((week) => keys.includes(week.key));
    if (!selectedWeeks.length) {
      return { start: marketplacePeriodWindow.start, end: marketplacePeriodWindow.end };
    }
    const start = new Date(Math.min(...selectedWeeks.map((week) => week.start.getTime())));
    const end = new Date(Math.max(...selectedWeeks.map((week) => week.end.getTime())));
    return { start, end };
  }, [activeWeekKeys, tradingWeeks, marketplacePeriodWindow]);

  const loadWeeklyEarnings = useCallback(async () => {
    if (!userId) return;
    const { start, end } = getActiveWeekRange();
    if (!start || !end) return;
    const selectedWeekKeys = activeWeekKeys.includes("period")
      ? tradingWeeks.map((week) => week.key)
      : activeWeekKeys.length
        ? activeWeekKeys
        : tradingWeeks.at(-1)?.key
          ? [tradingWeeks.at(-1)!.key]
          : [];

      setWeeklyLoading(true);
      try {
        const params = new URLSearchParams({
          attendantId: userId,
          start: formatNairobiParam(start, false),
          end: formatNairobiParam(end, true),
        });
        for (const weekKey of selectedWeekKeys) {
          if (weekKey && weekKey !== "period") params.append("weekStart", weekKey);
        }
        appendImpersonateParam(params);
      const res = await fetch(`/api/online/weekly/shops/earnings?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) {
        setWeeklyEarnings(null);
        return;
      }
      const payload = await parseIdentityResponse(res);
      if (!payload) {
        setWeeklyEarnings(null);
        return;
      }
      setWeeklyEarnings(payload);
      } catch (err) {
        setWeeklyEarnings(null);
      } finally {
        setWeeklyLoading(false);
      }
    },
    [activeWeekKeys, appendImpersonateParam, getActiveWeekRange, tradingWeeks, userId],
  );

    const loadOnlineSummary = useCallback(async () => {
      if (!userId) return;
      setOnlineSummaryLoading(true);
      try {
        const params = new URLSearchParams({
          periodKey: selectedPeriodKey,
        });
        appendImpersonateParam(params);
      const res = await fetch(`/api/online/summary?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) {
        setOnlineSummary(null);
        return;
      }
      const payload = await parseIdentityResponse(res);
      if (!payload) {
        setOnlineSummary(null);
        return;
      }
      setOnlineSummary(payload);
      } catch (err) {
        setOnlineSummary(null);
      } finally {
        setOnlineSummaryLoading(false);
      }
    }, [selectedPeriodKey, userId, appendImpersonateParam]);

    const loadReceiptStats = useCallback(async () => {
    if (!userId) return;
    setReceiptStatsLoading(true);
    try {
      const params = new URLSearchParams({
        attendantId: userId,
        start: formatNairobiParam(period.start, false),
        end: formatNairobiParam(period.end, true),
        onlyPos: "1",
        includeItems: "true",
        size: "200",
      });
      appendImpersonateParam(params);

      const res = await fetch(`/api/receipts?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) throw new Error("Failed to load receipts for payroll period");
      const payload = await parseIdentityResponse(res);
      if (!payload) throw new Error("Failed to load receipts for payroll period");
      setReceiptRows(Array.isArray(payload.receipts) ? payload.receipts : []);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unable to load receipt totals";
      showToast(msg, "error");
    } finally {
      setReceiptStatsLoading(false);
    }
  }, [userId, period, appendImpersonateParam]);

  const loadPayrollSummary = useCallback(async () => {
    if (!userId) return;
    setPayrollLoading(true);
    try {
      const params = new URLSearchParams({
        attendantId: userId,
        periodKey: selectedPeriodKey,
      });
      appendImpersonateParam(params);
      const res = await fetch(`/api/payroll/summary?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) {
        setPayrollSummary(null);
        return;
      }
      const payload = await parseIdentityResponse(res);
      if (!payload) {
        setPayrollSummary(null);
        return;
      }
      setPayrollSummary(payload.row ?? payload.rows?.[0] ?? payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Unable to load payroll summary";
      showToast(msg, "error");
      setPayrollSummary(null);
    } finally {
      setPayrollLoading(false);
    }
  }, [userId, appendImpersonateParam, selectedPeriodKey, parseIdentityResponse]);

  // receiptTotals loader removed

  const loadShopSales = useCallback(async () => {
    if (!userId) return;
    setShopSalesLoading(true);
    try {
      const { start, end } = computeRangeDates(shopRange, period);
      const params = new URLSearchParams({
        range: shopRange,
        attendantId: userId,
      });
      if (start) params.set("start", start);
      if (end) params.set("end", end);
      appendImpersonateParam(params);

      const res = await fetch(`/api/online/shops/sales?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) throw new Error("Failed to load shop sales");
      const payload = await parseIdentityResponse(res);
      if (!payload) throw new Error("Failed to load shop sales");
      setShopSalesRows(Array.isArray(payload.rows) ? payload.rows : []);
      setShopPeriodLabel(payload.periodLabel ?? period.label);
      setShopPeriodTotal(payload.periodTotal ?? 0);
      setShopAllTimeTotal(payload.totalToDate ?? 0);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : "Unable to load shop sales";
      showToast(message, "error");
    } finally {
      setShopSalesLoading(false);
    }
  }, [period, shopRange, userId, appendImpersonateParam]);


  // receiptTotals derived state removed (Quick stats removed)

  const marketplaceOverviewRows = useMemo<MarketplaceOverviewRow[]>(() => {
    const serverRows = Array.isArray(weeklyEarnings?.rows) ? (weeklyEarnings.rows as MarketplaceOverviewRow[]) : [];
    const serverWeeklyRows = Array.isArray(weeklyEarnings?.weeklyRows) ? (weeklyEarnings.weeklyRows as MarketplaceOverviewRow[]) : [];
    if (!serverWeeklyRows.length) {
      return serverRows.map((row) => ({
        ...row,
        sales: Number(row.sales ?? 0),
        commission: Number(row.commission ?? 0),
        orders: Number(row.orders ?? 0),
      }));
    }
    const serverWeeklyByAccountWeek = new Map<string, MarketplaceOverviewRow>();
    for (const row of serverWeeklyRows) {
      const weekKey = normalizeWeekKey(row.weekStart);
      serverWeeklyByAccountWeek.set(`${row.accountId ?? row.shopId}::${weekKey}`, row);
    }

    const baseRows = serverRows.map((row) => {
      const accountKey = String(row.accountId ?? row.shopId ?? "").trim();
      const selectedWeeks = selectedMarketplaceWeekKeys.length ? selectedMarketplaceWeekKeys : [normalizeWeekKey(row.weekStart)];
      let sales = 0;
      let orders = 0;

      for (const weekKey of selectedWeeks) {
        const serverWeek = serverWeeklyByAccountWeek.get(`${accountKey}::${weekKey}`);
        if (serverWeek) {
          sales += Number(serverWeek.sales ?? 0);
          orders += Number(serverWeek.orders ?? 0);
        }
      }

      return {
        ...row,
        sales,
        orders,
      };
    });

    const useCombinedMarketplaceLadder = Boolean(weeklyEarnings?.useCombinedMarketplaceLadder);
    if (useCombinedMarketplaceLadder) {
      const combinedCommission = Number(computeMarketplaceCommission(baseRows.reduce((sum, row) => sum + Number(row.sales ?? 0), 0)).amount || 0);
      const rowCommissions = allocateCombinedMarketplaceCommission(baseRows, combinedCommission);
      return baseRows.map((row, index) => ({
        ...row,
        commission: rowCommissions[index] ?? 0,
      }));
    }

    return baseRows.map((row) => ({
      ...row,
      commission: Math.max(0, Number(computeMarketplaceCommission(row.sales).amount || 0) - Number(row.chargedReturns ?? 0)),
    }));
  }, [selectedMarketplaceWeekKeys, weeklyEarnings]);

  const accountSubmissionStatuses = useMemo<AccountSubmissionWeekStatus[]>(
    () =>
      Array.isArray(weeklyEarnings?.accountStatuses)
        ? (weeklyEarnings.accountStatuses as AccountSubmissionWeekStatus[]).map((entry) => ({
            ...entry,
            accountId: String(entry.accountId ?? "").trim(),
            weekStart: normalizeWeekKey(entry.weekStart),
            status: (String(entry.status ?? "NOT_SUBMITTED").trim().toUpperCase() as AccountSubmissionWeekStatus["status"]),
          }))
        : [],
    [weeklyEarnings],
  );

  const accountStatusSummaryById = useMemo(() => {
    const summaryById = new Map<string, AccountStatusSummary>();
    const explicitStatusByAccountWeek = new Map<string, AccountSubmissionWeekStatus["status"]>();

    for (const entry of accountSubmissionStatuses) {
      if (!entry.accountId || !entry.weekStart) continue;
      explicitStatusByAccountWeek.set(`${entry.accountId}::${entry.weekStart}`, entry.status);
    }

    for (const row of marketplaceOverviewRows) {
      const accountId = String(row.accountId ?? row.shopId ?? "").trim();
      if (!accountId) continue;
      const summary: AccountStatusSummary = {
        totalWeeks: selectedMarketplaceWeekKeys.length || 1,
        submitted: 0,
        loaded: 0,
        zero: 0,
        notSubmitted: 0,
      };

      const weeks = selectedMarketplaceWeekKeys.length ? selectedMarketplaceWeekKeys : [normalizeWeekKey(row.weekStart)];
      for (const weekKey of weeks) {
        const status = explicitStatusByAccountWeek.get(`${accountId}::${weekKey}`) ?? "NOT_SUBMITTED";
        if (status === "SUBMITTED") summary.submitted += 1;
        else if (status === "LOADED") summary.loaded += 1;
        else if (status === "ZERO") summary.zero += 1;
        else summary.notSubmitted += 1;
      }

      summaryById.set(accountId, summary);
    }

    return summaryById;
  }, [accountSubmissionStatuses, marketplaceOverviewRows, selectedMarketplaceWeekKeys]);

  const marketplaceOverviewTotals = useMemo(
    () =>
      marketplaceOverviewRows.reduce(
        (acc, row) => {
          acc.sales += Number(row.sales ?? 0);
          acc.commission += Number(row.commission ?? 0);
          acc.orders += Number(row.orders ?? 0);
          return acc;
        },
        { sales: 0, commission: 0, orders: 0 },
      ),
    [marketplaceOverviewRows],
  );
  const selectedRangeOperatingCapital = useMemo<SelectedRangeOperatingCapital | null>(() => {
    const raw = weeklyEarnings?.selectedRangeOperatingCapital;
    if (!raw) return null;
    return {
      grossSalesBeforeDeduction: Number(raw.grossSalesBeforeDeduction ?? 0),
      profit: Number(raw.profit ?? 0),
      operatingCapital: Number(raw.operatingCapital ?? 0),
      netPayoutAfterDeduction: Number(raw.netPayoutAfterDeduction ?? 0),
      coveredWeeks: Number(raw.coveredWeeks ?? 0),
      readyWeeks: Number(raw.readyWeeks ?? 0),
      allWeeksReady: Boolean(raw.allWeeksReady),
    };
  }, [weeklyEarnings]);
  const platformAggregates = useMemo(() => {
    const rows = marketplaceOverviewRows ?? [];
    const map: Record<string, { key: string; name: string; orders: number; sales: number; commission: number }> = {};
    for (const r of rows) {
      const key = String(r.platform ?? "UNKNOWN").toUpperCase();
      if (!map[key]) {
        map[key] = { key, name: r.platform ?? key, orders: 0, sales: 0, commission: 0 };
      }
      map[key] = {
        ...map[key],
        orders: map[key].orders + Number(r.orders ?? 0),
        sales: map[key].sales + Number(r.sales ?? 0),
        commission: map[key].commission + Number(r.commission ?? 0),
      };
    }

    const ensurePlatform = (code: string, label: string) => {
      if (!map[code]) {
        map[code] = { key: code, name: label, orders: 0, sales: 0, commission: 0 };
      }
    };
    ensurePlatform("JUMIA", "Jumia");
    ensurePlatform("KILIMALL", "Kilimall");

    return Object.values(map);
  }, [marketplaceOverviewRows]);

  const platformTotals = useMemo(() => {
    const jumia = platformAggregates.find((p) => p.key === "JUMIA");
    const kilimall = platformAggregates.find((p) => p.key === "KILIMALL");

    return {
      jumiaSales: Number(jumia?.sales || 0),
      kilimallSales: Number(kilimall?.sales || 0),
      marketplaceCommission: Number(marketplaceOverviewTotals.commission || 0),
    };
  }, [marketplaceOverviewTotals.commission, platformAggregates]);

  const accountRows = marketplaceOverviewRows;

  const directReceiptsSummary = onlineSummary?.directReceipts ?? null;
  const posReceiptRows = useMemo(
    () => (receiptRows ?? []).filter((row: any) => row?.source === "pos"),
    [receiptRows],
  );
  const directSales = useMemo(() => {
    if (
      directReceiptsSummary &&
      (Number(directReceiptsSummary.totalSales ?? 0) > 0 || Number(directReceiptsSummary.totalReceipts ?? 0) > 0)
    ) {
      return Number(directReceiptsSummary.totalSales ?? 0);
    }
    return posReceiptRows.reduce((sum, r) => sum + (Number(r.total) || 0), 0);
  }, [directReceiptsSummary, posReceiptRows]);

  const receiptsCount = useMemo(() => {
    if (!receiptStatsLoading && Array.isArray(receiptRows)) {
      return posReceiptRows.length;
    }
    if (
      directReceiptsSummary &&
      (Number(directReceiptsSummary.totalSales ?? 0) > 0 || Number(directReceiptsSummary.totalReceipts ?? 0) > 0)
    ) {
      return Number(directReceiptsSummary.totalReceipts ?? 0);
    }
    const serverKeys = (payrollSummary as any)?.perReceiptCanonicalKeys ?? [];
    const localKeys = posReceiptRows.map((r: any) => {
      const createdAt = r.createdAt ?? r.generatedAt ?? new Date().toISOString();
      const d = new Date(createdAt);
      const y = d.getFullYear();
      const m = String(d.getMonth() + 1).padStart(2, "0");
      const day = String(d.getDate()).padStart(2, "0");
      const businessDate = `${y}-${m}-${day}`;
      const raw = (r.receiptNumber ?? r.orderRef ?? r.receiptRef ?? r.id ?? "") as string;
      const serial = String(raw).toUpperCase().replace(/[^A-Z0-9]/g, "");
      if (serial && serial.length > 0) return `${businessDate}:${serial}`;
      return `ID:${String(r.id ?? raw ?? "")}`;
    });
    const union = new Set<string>([...serverKeys, ...localKeys]);
    return union.size;
  }, [directReceiptsSummary, payrollSummary, posReceiptRows, receiptRows, receiptStatsLoading]);
  const directProfitFromReceiptRows = useMemo(
    () =>
      posReceiptRows.reduce((sum, row: any) => {
        const profit = Number(row?.profit ?? 0);
        return Number.isFinite(profit) ? sum + profit : sum;
      }, 0),
    [posReceiptRows],
  );

  const totalSales = directSales + platformTotals.jumiaSales + platformTotals.kilimallSales;

  const [previewCommission, setPreviewCommission] = useState<number | null>(null);

  const commission = payrollSummary?.commissionTotal ?? payrollSummary?.commission ?? previewCommission ?? 0;

  const nextTierTarget = 1000000;
  const toNextTier = Math.max(0, nextTierTarget - totalSales);

  useEffect(() => {
    fetchUser();
    setActiveWeekKeys((prev) => {
      if (prev.includes("period")) return prev;
      const validKeys = prev.filter((key) => tradingWeeks.some((week) => week.key === key));
      return validKeys.length ? validKeys : ["period"];
    });
  }, [fetchUser, tradingWeeks]);

  // show a small banner when viewing as another attendant
  const ImpersonationBanner = () => {
    if (!impersonated) return null;
    return (
      <div className="rounded-md border border-amber-600 bg-amber-900/30 px-3 py-2 text-sm text-amber-100">
        Viewing as another attendant{impersonatedBy ? ` (impersonated by ${impersonatedBy})` : ""} — some data may not match your account.
      </div>
    );
  };

  const loadCommissionPreview = useCallback(async () => {
    if (!userId) return;
    try {
      const params = new URLSearchParams({
        attendantId: userId,
        start: formatNairobiParam(period.start, false),
        end: formatNairobiParam(period.end, true),
        periodKey: selectedPeriodKey,
      });
      appendImpersonateParam(params);
      const res = await fetch(`/api/online/preview-commission?${params.toString()}`, { cache: "no-store" });
      if (!res.ok) {
        setPreviewCommission(null);
        return;
      }
      const payload = await parseIdentityResponse(res);
      if (!payload) {
        setPreviewCommission(null);
        return;
      }
      setPreviewCommission(Number(payload.totalCommission ?? 0));
    } catch (err) {
      setPreviewCommission(null);
    }
  }, [userId, period, appendImpersonateParam, selectedPeriodKey]);

  useEffect(() => {
    if (!userId) return;
    void loadCommissionPreview();
  }, [loadCommissionPreview, userId, period]);

  const refreshAllOnlineStats = useCallback(async () => {
    if (!userId) return;
    const jobs = [loadPayrollSummary(), loadCommissionPreview()];
    if (!isGeneralOpsView) {
      jobs.push(loadWeeklyEarnings(), loadOnlineSummary());
    }
    await Promise.allSettled(jobs);
  }, [isGeneralOpsView, loadCommissionPreview, loadOnlineSummary, loadPayrollSummary, loadWeeklyEarnings, userId]);

  useEffect(() => {
    if (!userId) return;
    if (!isGeneralOpsView) void loadShopSales();
    void loadReceiptStats();
    void refreshAllOnlineStats();
  }, [isGeneralOpsView, loadReceiptStats, loadShopSales, refreshAllOnlineStats, userId]);

  useEffect(() => {
    if (!userId) return;
    if (typeof document !== "undefined" && document.visibilityState !== "visible") return;

    const refreshVisibleStats = () => {
      if (typeof document !== "undefined" && document.visibilityState !== "visible") return;
      void refreshAllOnlineStats();
    };

    const intervalId = window.setInterval(refreshVisibleStats, ONLINE_STATS_REFRESH_INTERVAL_MS);
    window.addEventListener("focus", refreshVisibleStats);
    document.addEventListener("visibilitychange", refreshVisibleStats);

    return () => {
      window.clearInterval(intervalId);
      window.removeEventListener("focus", refreshVisibleStats);
      document.removeEventListener("visibilitychange", refreshVisibleStats);
    };
  }, [refreshAllOnlineStats, userId]);

    // earnings summary loader removed

  // Keep quick stats aligned with the marketplace overview/PDF logic for the
  // currently selected range instead of older period-wide summary totals.
  const quickStatsPeriodLabel =
    onlineSummary?.period?.label ?? weeklyEarnings?.rangeLabel ?? selectedPeriod.label;
  const marketplace = onlineSummary?.marketplace ?? null;
  const aggregatorJumiaSales = platformTotals.jumiaSales;
  const aggregatorKilimallSales = platformTotals.kilimallSales;
  const aggregatorMarketplaceSalesOnly = aggregatorJumiaSales + aggregatorKilimallSales;
  const marketplaceTierInfo = describeMarketplaceTier(aggregatorMarketplaceSalesOnly);
  const quickJumiaSales = aggregatorJumiaSales;
  const quickKilimallSales = aggregatorKilimallSales;
  const quickMarketplaceSalesOnly = aggregatorMarketplaceSalesOnly;
  const commissionBreakdown = onlineSummary?.commissions ?? null;
  const quickMarketplaceCommission = platformTotals.marketplaceCommission;
  const directCommissionMode = String(commissionBreakdown?.directCommissionMode ?? "").toUpperCase();
  const directCommissionFromSummary = [
    Number(commissionBreakdown?.direct ?? Number.NaN),
    Number(payrollSummary?.directCommission ?? Number.NaN),
    Number(payrollSummary?.salesCommission ?? Number.NaN),
  ].find((value) => Number.isFinite(value) && value > 0) ?? 0;
  const directProfitForCommission = Math.max(
    Number(directReceiptsSummary?.totalProfit ?? 0),
    Number(directProfitFromReceiptRows ?? 0),
  );
  const profitShareDirectCommissionFallback =
    directProfitForCommission > 0
      ? Math.max(0, Math.round(directProfitForCommission * 0.1))
      : 0;
  const quickDirectCommission =
    directCommissionFromSummary > 0 ? directCommissionFromSummary : profitShareDirectCommissionFallback;
  const quickStatsPayload = {
    periodLabel: quickStatsPeriodLabel,
    marketplaceSales: quickMarketplaceSalesOnly,
    kilimallSales: quickKilimallSales,
    directSales,
    receiptsCount,
    totalSales: quickMarketplaceSalesOnly + directSales,
    commission: payrollSummary?.commissionTotal ?? payrollSummary?.commission ?? commission,
    directCommission:
      quickDirectCommission,
    marketplaceCommission:
      Number(
        quickMarketplaceCommission ??
          commissionBreakdown?.marketplaceCombined ??
          payrollSummary?.marketplaceCommission ??
          0,
      ) || 0,
    toNextTier: marketplaceTierInfo.remaining,
    tierProgress: marketplaceTierInfo.progress,
    tierMessage: marketplaceTierInfo.message,
  };
  const receiptsHistoryHref = userId
    ? `/attendant/online/receipts?view=history&attendantId=${encodeURIComponent(userId)}&start=${encodeURIComponent(
        period.start.toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" }),
      )}&end=${encodeURIComponent(period.end.toLocaleDateString("en-CA", { timeZone: "Africa/Nairobi" }))}${impersonateId ? `&impersonateId=${encodeURIComponent(impersonateId)}` : ""}`
    : `/attendant/online/receipts?view=history${impersonateId ? `&impersonateId=${encodeURIComponent(impersonateId)}` : ""}`;
  const createReceiptHref = `/attendant/online/receipts?view=create${impersonateId ? `&impersonateId=${encodeURIComponent(impersonateId)}` : ""}`;
  const { locked: statsLocked, toggle: toggleStatsLock } = useCardLock("onlineops:quickstats");
  const displayName = userName || userEmail || (isGeneralOpsView ? "Operations team" : "Online attendant");
  const dashboardKpis = [
    ...(!isGeneralOpsView
      ? [{
          label: "Marketplace sales",
          value: formatKES(quickStatsPayload.marketplaceSales),
          hint: `${marketplaceOverviewTotals.orders.toLocaleString("en-KE")} orders in selected weeks`,
          href: "#marketplace-overview",
          icon: Store,
          tone: "text-cyan-200",
        }]
      : []),
    {
      label: "Direct POS sales",
      value: formatKES(quickStatsPayload.directSales),
      hint: `${quickStatsPayload.receiptsCount.toLocaleString("en-KE")} linked receipts`,
      href: receiptsHistoryHref,
      icon: ShoppingBag,
      tone: "text-emerald-200",
    },
    {
      label: "POS receipts",
      value: quickStatsPayload.receiptsCount.toLocaleString("en-KE"),
      hint: "Receipts in the selected period",
      href: receiptsHistoryHref,
      icon: Receipt,
      tone: "text-sky-200",
    },
    {
      label: "Total sales",
      value: formatKES(quickStatsPayload.totalSales),
      hint: isGeneralOpsView ? "Direct sales in selected range" : "Direct and marketplace channels",
      href: isGeneralOpsView ? receiptsHistoryHref : "#marketplace-overview",
      icon: TrendingUp,
      tone: "text-emerald-200",
    },
    {
      label: "Commission",
      value: formatKES(quickStatsPayload.commission),
      hint: "Payroll-linked commission total",
      href: "#earnings",
      icon: BadgeDollarSign,
      tone: "text-amber-200",
    },
    ...(!isGeneralOpsView
      ? [{
          label: "Next marketplace tier",
          value: quickStatsPayload.tierMessage,
          hint: "Discretionary marketplace ladder",
          href: "#tier-progress",
          icon: FileText,
          tone: "text-violet-200",
        }]
      : []),
  ];
  const earningsSummaryForCard = payrollSummary;

  const wellnessHref = (() => {
    const params = new URLSearchParams();
    if (impersonateId) params.set("impersonateId", impersonateId);
    const query = params.toString();
    return query ? `/attendant/online/wellness?${query}` : "/attendant/online/wellness";
  })();
  const performanceReportHref = (() => {
    const params = new URLSearchParams({ periodKey: selectedPeriodKey });
    if (impersonateId) params.set("impersonateId", impersonateId);
    params.set("ts", String(Date.now()));
    return `/api/attendant/daily-report/performance-receipt/pdf?${params.toString()}`;
  })();
  const marketplaceWeeksExportHref = (() => {
    const params = new URLSearchParams({ periodKey: selectedPeriodKey });
    if (impersonateId) params.set("impersonateId", impersonateId);
    return `/api/online/summary/export?${params.toString()}`;
  })();

  const renderAccountStatusBadges = (summary?: AccountStatusSummary): ReactNode => {
    if (!summary) return null;
    const badges = buildAccountStatusBadges(summary);
    return (
      <div className="mt-2 flex flex-wrap gap-2">
        {badges.map((badge) => (
          <span
            key={badge.key}
            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold uppercase tracking-[0.16em] ${badge.className}`}
          >
            {badge.label}
          </span>
        ))}
      </div>
    );
  };

  return (
    <div className="space-y-4 sm:space-y-6">
      <EmployeeSalesAudit periodKey={selectedPeriodKey} impersonateId={impersonateId} />
        <ImpersonationBanner />

        <section className="rounded-[22px] border border-white/10 bg-gradient-to-br from-white/8 via-white/4 to-transparent p-4 shadow-2xl shadow-black/20 sm:rounded-[28px] sm:p-6">
          <div className="flex flex-col gap-5 xl:flex-row xl:items-start xl:justify-between">
            <div className="max-w-3xl">
              <div className="text-xs uppercase tracking-[0.26em] text-cyan-200/80">
                {isGeneralOpsView ? "General operations" : "Online operations"}
              </div>
              <h1 className="mt-2 text-2xl font-semibold tracking-tight text-white sm:text-3xl">
                Good morning, {displayName}.
              </h1>
              <p className="mt-2 text-sm leading-6 text-slate-300">
                {isGeneralOpsView
                  ? "Your direct sales, receipt activity, payroll earnings, and employee tools are connected here."
                  : "Your marketplace accounts, POS receipts, commissions, and payroll earnings are connected here."}
              </p>
              {selectedPeriodKey !== currentPeriod.key ? (
                <div className="mt-3 inline-flex rounded-full border border-amber-400/30 bg-amber-400/10 px-3 py-1 text-xs uppercase tracking-[0.18em] text-amber-100">
                  Archived period
                </div>
              ) : null}
            </div>

            <div className="min-w-0 rounded-3xl border border-white/10 bg-[#091223] p-4 xl:w-[520px]">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <div className="text-[11px] uppercase tracking-[0.22em] text-slate-500">Statistics period</div>
                  <div className="mt-1 text-lg font-semibold text-white">{selectedPeriod.label}</div>
                  <div className="mt-1 text-xs text-slate-400">
                    {isGeneralOpsView ? `${receiptsCount} POS receipts` : `${accountRows.length} marketplace account rows`}
                  </div>
                </div>
                <a href={performanceReportHref} download className="inline-flex w-full items-center justify-center rounded-2xl border border-cyan-400/30 bg-cyan-400/10 px-4 py-3 text-xs font-semibold uppercase tracking-wide text-cyan-100 transition hover:bg-cyan-400/15 sm:w-auto sm:py-2">
                  Download report
                </a>
              </div>
              <div className="mt-4 border-t border-white/10 pt-4">
                <PeriodSwitcher currentPeriod={currentPeriod} selectedPeriod={selectedPeriod} onSelectPeriod={setSelectedPeriod} />
              </div>
            </div>
          </div>
        </section>

        {isBenjaminSupervisor && !isGeneralOpsView ? (
          <SupervisorTodoCenter impersonateId={impersonateId ?? ""} />
        ) : null}

        <section>
          <div className="mb-3 flex items-center justify-between gap-3">
            <div>
              <div className="text-lg font-semibold text-white">Performance snapshot</div>
              <div className="text-sm text-slate-400">Live values for {quickStatsPeriodLabel}.</div>
            </div>
            <LockButton locked={statsLocked} onToggle={toggleStatsLock} />
          </div>
          <div className={`grid grid-cols-2 gap-2 sm:gap-4 ${dashboardKpis.length > 4 ? "xl:grid-cols-6" : "xl:grid-cols-4"}`}>
            {dashboardKpis.map((item) => {
              const Icon = item.icon;
              return (
                <Link key={item.label} href={item.href} className="min-w-0 rounded-[18px] border border-white/10 bg-white/5 p-3 transition hover:border-cyan-400/30 hover:bg-white/[0.08] sm:rounded-[24px] sm:p-5">
                  <div className="flex items-start justify-between gap-3">
                    <span className="text-sm text-slate-300">{item.label}</span>
                    <Icon className={`h-5 w-5 shrink-0 ${item.tone}`} />
                  </div>
                  <div className="mt-3 break-words text-xl font-semibold leading-tight tracking-tight text-white sm:mt-4 sm:text-2xl">
                    {statsLocked ? "•••" : item.value}
                  </div>
                  <div className="mt-2 text-xs leading-5 text-slate-400">{item.hint}</div>
                </Link>
              );
            })}
          </div>
        </section>

        <div className={isGeneralOpsView ? "block" : "grid gap-6 xl:grid-cols-[minmax(0,1.8fr)_360px]"}>
          {!isGeneralOpsView ? (
            <section id="marketplace-overview" className="min-w-0 scroll-mt-36 space-y-4 rounded-[22px] border border-white/10 bg-[#091223] p-3 shadow-2xl shadow-black/20 sm:scroll-mt-6 sm:rounded-[28px] sm:p-5">
              <div className="flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
                <div>
                  <div className="text-xs uppercase tracking-[0.22em] text-cyan-200/75">Online orders & channels</div>
                  <h2 className="mt-1 text-xl font-semibold text-white">Marketplace performance</h2>
                  <p className="mt-1 text-sm text-slate-400">Select one or more weeks to review account sales, commissions, and submission status.</p>
                </div>
                <div className="grid gap-2 sm:flex sm:flex-wrap">
                  {userId ? (
                    <a href={marketplaceWeeksExportHref} className="rounded-2xl border border-white/10 px-4 py-2 text-sm text-slate-200 transition hover:bg-white/5">
                      Download full weeks PDF
                    </a>
                  ) : null}
                  <Button type="button" variant="secondary" className="px-4" onClick={() => void refreshAllOnlineStats()} disabled={weeklyLoading}>
                    {weeklyLoading ? "Refreshing…" : "Refresh online stats"}
                  </Button>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
                <MetricCard label="Selected sales" value={formatKES(marketplaceOverviewTotals.sales)} />
                <MetricCard label="Commission" value={formatKES(marketplaceOverviewTotals.commission)} />
                <MetricCard label="Orders" value={marketplaceOverviewTotals.orders.toLocaleString("en-KE")} />
                <MetricCard label="Operating capital" value={selectedRangeOperatingCapital ? formatKES(selectedRangeOperatingCapital.netPayoutAfterDeduction) : "Not available"} />
              </div>

              <div className="rounded-2xl border border-white/10 bg-[#091223]/95 p-3 backdrop-blur sm:sticky sm:top-0 sm:z-10">
                <div className="flex gap-2 overflow-x-auto pb-1 sm:flex-wrap sm:overflow-visible sm:pb-0">
                  {tradingWeeks.map((week) => (
                    <button
                      key={week.key}
                      type="button"
                      onClick={() => {
                        if (activeWeekKeys.includes("period")) {
                          setActiveWeekKeys([week.key]);
                          return;
                        }
                        if (activeWeekKeys.includes(week.key)) {
                          const remaining = activeWeekKeys.filter((key) => key !== week.key);
                          setActiveWeekKeys(remaining.length ? remaining : [week.key]);
                          return;
                        }
                        setActiveWeekKeys([...activeWeekKeys, week.key]);
                      }}
                      className={`shrink-0 rounded-full border px-3 py-2 text-xs font-semibold transition ${activeWeekKeys.includes(week.key) ? "border-cyan-400 bg-cyan-400/10 text-cyan-100" : "border-white/10 text-slate-300 hover:border-white/20"}`}
                    >
                      {week.label}
                    </button>
                  ))}
                  <button type="button" onClick={() => setActiveWeekKeys(["period"])} className={`rounded-full border px-3 py-2 text-xs font-semibold transition ${activeWeekKeys.includes("period") ? "border-cyan-400 bg-cyan-400/10 text-cyan-100" : "border-white/10 text-slate-300 hover:border-white/20"}`}>
                    Full period
                  </button>
                </div>
                <div className="mt-2 text-xs text-slate-500">The last {ATTENDANT_ONLINE_OPS_WEEK_COUNT} full weeks are available. Week selections can be combined.</div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-white/10">
                <div className="hidden grid-cols-[minmax(0,1fr)_120px_160px] gap-3 bg-white/[0.04] px-4 py-3 text-[11px] uppercase tracking-[0.18em] text-slate-500 sm:grid">
                  <span>Account</span>
                  <span>Orders</span>
                  <span className="text-right">Sales / commission</span>
                </div>
                {accountRows.length === 0 ? (
                  <div className="p-6 text-sm text-slate-400">Select a week or the full period to see account sales.</div>
                ) : (
                  accountRows.map((row) => (
                    <div key={`${row.shopId}-${row.weekStart}`} className="grid gap-3 border-t border-white/10 p-4 first:border-t-0 sm:grid-cols-[minmax(0,1fr)_120px_160px] sm:items-center">
                      <div className="min-w-0">
                        <div className="font-semibold text-white">{row.shopName}</div>
                        <div className="mt-1 text-[11px] uppercase tracking-[0.16em] text-slate-500">{row.platform}</div>
                        {renderAccountStatusBadges(accountStatusSummaryById.get(String(row.accountId ?? row.shopId ?? "").trim()))}
                      </div>
                      <div className="text-sm text-slate-300"><span className="sm:hidden">Orders: </span>{Number(row.orders || 0).toLocaleString("en-KE")}</div>
                      <div className="sm:text-right">
                        <div className="font-semibold text-emerald-300">{formatKES(row.sales)}</div>
                        <div className="text-xs text-slate-400">{formatKES(row.commission)} commission</div>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="rounded-2xl border border-amber-400/20 bg-amber-400/10 p-4 text-xs leading-5 text-amber-100/80">
                Marketplace ladder is memo-only and may be withheld for misconduct, abandonment, or resignation.
              </div>
            </section>
          ) : null}

          <aside className={`space-y-4 ${isGeneralOpsView ? "xl:grid xl:grid-cols-2 xl:gap-4 xl:space-y-0" : ""}`}>
            <div id="earnings" className="scroll-mt-6">
              <PayrollEarningsCard summary={earningsSummaryForCard} loading={payrollLoading} periodLabel={period.label} fallbackCommission={commission} downloadHref={payslipHref} />
            </div>

            <Card className="space-y-4 border-slate-800 bg-slate-900/80 shadow-xl shadow-black/40">
              <div>
                <h2 className="text-xl font-semibold text-white">Quick actions</h2>
                <p className="mt-1 text-xs text-slate-400">Open routine work without leaving the dashboard context.</p>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <Link href={createReceiptHref} className="rounded-2xl bg-emerald-500 px-3 py-3 text-center text-sm font-semibold text-black">Create receipt</Link>
                <Link href={receiptsHistoryHref} className="rounded-2xl border border-white/10 px-3 py-3 text-center text-sm text-slate-200 hover:bg-white/5">Receipt history</Link>
                <a href={performanceReportHref} download className="rounded-2xl border border-white/10 px-3 py-3 text-center text-sm text-slate-200 hover:bg-white/5">Performance PDF</a>
                <Link href={wellnessHref} className="rounded-2xl border border-white/10 px-3 py-3 text-center text-sm text-slate-200 hover:bg-white/5">Wellness</Link>
                {!isGeneralOpsView && userId ? (
                  <a href={marketplaceWeeksExportHref} className="col-span-2 rounded-2xl border border-cyan-400/20 bg-cyan-400/5 px-3 py-3 text-center text-sm text-cyan-100 hover:bg-cyan-400/10">Download full weeks PDF</a>
                ) : null}
              </div>
            </Card>

            {!isGeneralOpsView ? (
              <Card className="space-y-4 border-slate-800 bg-slate-900/80 shadow-xl shadow-black/40">
                <div id="tier-progress" className="scroll-mt-6">
                  <h2 className="text-xl font-semibold text-white">Channel snapshot</h2>
                  <p className="mt-1 text-xs text-slate-400">Selected marketplace range.</p>
                </div>
                <div className="space-y-3">
                  {platformAggregates.map((platform) => (
                    <div key={platform.key} className="rounded-2xl bg-slate-950/60 p-3">
                      <div className="flex items-center justify-between gap-3 text-sm">
                        <span className="font-semibold text-white">{platform.name}</span>
                        <span className="text-emerald-300">{statsLocked ? "•••" : formatKES(platform.sales)}</span>
                      </div>
                      <div className="mt-1 text-xs text-slate-500">{platform.orders.toLocaleString("en-KE")} orders · {statsLocked ? "•••" : formatKES(platform.commission)} commission</div>
                    </div>
                  ))}
                </div>
                <div className="grid gap-3 sm:grid-cols-2">
                  <MetricCard
                    label="Direct POS commission"
                    value={statsLocked ? "•••" : formatKES(quickStatsPayload.directCommission)}
                  />
                  <MetricCard
                    label="Marketplace commission"
                    value={statsLocked ? "•••" : formatKES(quickStatsPayload.marketplaceCommission)}
                  />
                </div>
                <div className="rounded-2xl border border-white/10 p-3">
                  <div className="text-xs uppercase tracking-[0.18em] text-slate-500">Next tier</div>
                  <div className="mt-2 text-sm font-semibold text-white">{statsLocked ? "•••" : marketplaceTierInfo.message}</div>
                  <div className="mt-3 h-2 overflow-hidden rounded-full bg-slate-800">
                    <div className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-emerald-300" style={{ width: `${Math.round(marketplaceTierInfo.progress * 100)}%` }} />
                  </div>
                  <div className="mt-2 text-[11px] text-slate-500">Memo ladder only; discretionary and may be withheld.</div>
                </div>
              </Card>
            ) : null}

            {isBenjaminSupervisor ? (
              <Card className="space-y-4 border-cyan-400/20 bg-cyan-400/5 shadow-xl shadow-black/40">
                <div>
                  <div className="text-xs uppercase tracking-[0.2em] text-cyan-200">Supervisor tools</div>
                  <p className="mt-1 text-sm text-slate-400">Restricted performance and pricing controls.</p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <Link href="/attendant/online/performance" className="rounded-2xl border border-white/10 px-3 py-3 text-center text-sm text-slate-200 hover:bg-white/5">Performance</Link>
                  <Link href="/attendant/online/performance/capture" className="rounded-2xl border border-white/10 px-3 py-3 text-center text-sm text-slate-200 hover:bg-white/5">Capture profit</Link>
                  <Link href="/attendant/online/manual-weekly" className="rounded-2xl border border-white/10 px-3 py-3 text-center text-sm text-slate-200 hover:bg-white/5">Manual weekly</Link>
                  <Link href="/attendant/online/pos-pricing" className="rounded-2xl border border-cyan-400/30 bg-cyan-400/10 px-3 py-3 text-center text-sm text-cyan-100 hover:bg-cyan-400/15">POS pricing</Link>
                </div>
              </Card>
            ) : null}
          </aside>
        </div>
    </div>
  );
}

function MetricCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0 rounded-2xl border border-white/10 bg-white/[0.03] p-4">
      <div className="text-[11px] uppercase tracking-[0.16em] text-slate-500">{label}</div>
      <div className="mt-2 break-words text-lg font-semibold text-white">{value}</div>
    </div>
  );
}

function PayrollEarningsCard({
  summary,
  loading,
  periodLabel,
  fallbackCommission = 0,
  downloadHref,
}: {
  summary: any | null;
  loading: boolean;
  periodLabel: string;
  fallbackCommission?: number;
  downloadHref?: string;
}) {
  const breakdown = buildEarningsCardBreakdown({
    ...summary,
    commissionTotal:
      summary?.commissionTotal ?? summary?.commission ?? summary?.salesCommission ?? fallbackCommission ?? 0,
  });
  const earningLines = breakdown.lines.filter((row) => row.category === "earning");
  const commissionLines = breakdown.lines.filter((row) => row.category === "commission");
  const deductionLines = breakdown.lines.filter((row) => row.category === "deduction");
  const isGeneralOps = summary?.attendantCategory === "GENERAL_OPS";
  const { locked, toggle } = useCardLock("onlineops:earnings");
  return (
    <Card className="space-y-4 border-slate-800 bg-slate-900/80 shadow-xl shadow-black/40">
        <div className="flex items-start justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold text-slate-100">Earnings this period</h2>
          <p className="text-xs text-slate-400">{periodLabel}</p>
        </div>
        {/** Use shared card lock so unlocking persists and auto-lock works */}
        <div>
          <LockButton locked={locked} onToggle={toggle} />
        </div>
      </div>

      {/** mask values when locked */}
      <div className="flex items-center justify-between text-xs uppercase tracking-wide text-slate-400">
        <span>NET PAY</span>
        <span className="text-emerald-300 font-semibold">{locked ? "•••" : formatKES(breakdown.netPay)}</span>
      </div>

      <div className="space-y-2">
        <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-emerald-200/70">Earnings</div>
        {earningLines.map((row) => (
          <div key={row.label} className="flex items-center justify-between rounded-2xl bg-slate-950/60 px-3 py-3 text-sm text-slate-300">
            <span className="text-[11px] uppercase tracking-wide text-slate-400">{row.label}</span>
            <span className="text-base font-semibold text-emerald-300">
              {locked ? "•••" : formatKES(Math.abs(row.amount))}
            </span>
          </div>
        ))}
        {earningLines.length === 0 && (
          <div className="flex items-center justify-between rounded-2xl bg-slate-950/60 px-3 py-3 text-sm text-slate-300">
            <span className="text-[11px] uppercase tracking-wide text-slate-400">{loading ? "Loading" : "Approved earnings"}</span>
            <span className="text-base font-semibold text-emerald-300">{locked ? "•••" : formatKES(0)}</span>
          </div>
        )}
      </div>
      <div id="commissions" className="scroll-mt-36 space-y-2 sm:scroll-mt-6">
        <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-amber-200/70">Commissions</div>
        {commissionLines.map((row) => (
          <div key={row.label} className="flex items-center justify-between rounded-2xl bg-amber-950/20 px-3 py-3 text-sm text-slate-300">
            <span className="text-[11px] uppercase tracking-wide text-slate-400">{row.label}</span>
            <span className="text-base font-semibold text-amber-200">
              {locked ? "•••" : formatKES(Math.abs(row.amount))}
            </span>
          </div>
        ))}
        {commissionLines.length === 0 ? <div className="flex items-center justify-between rounded-2xl bg-slate-950/40 px-3 py-3 text-sm text-slate-500"><span>{isGeneralOps ? "Sales commission (not eligible for General User Ops)" : "No commissions this period"}</span><span className="font-semibold text-amber-200">{locked ? "•••" : formatKES(0)}</span></div> : null}
      </div>
      <div id="deductions" className="scroll-mt-36 space-y-2 sm:scroll-mt-6">
        <div className="text-[11px] font-semibold uppercase tracking-[0.18em] text-rose-200/70">Deductions</div>
        {deductionLines.map((row) => (
          <div key={row.label} className="flex items-center justify-between rounded-2xl bg-rose-950/20 px-3 py-3 text-sm text-slate-300">
            <span className="text-[11px] uppercase tracking-wide text-slate-400">{row.label}</span>
            <span className="text-base font-semibold text-rose-300">
              {locked ? "•••" : `-${formatKES(Math.abs(row.amount))}`}
            </span>
          </div>
        ))}
        {deductionLines.length === 0 ? <div className="rounded-2xl bg-slate-950/40 px-3 py-3 text-sm text-slate-500">No deductions this period</div> : null}
      </div>
      {downloadHref ? (
        <div id="payslip" className="scroll-mt-36 pt-1 sm:scroll-mt-6">
          <Link
            href={downloadHref}
            className="inline-flex rounded-full border border-white/15 bg-white/5 px-4 py-2 text-xs font-semibold uppercase tracking-wide text-slate-100 transition hover:border-white/30 hover:bg-white/10"
          >
            Download payslip
          </Link>
        </div>
      ) : null}
    </Card>
  );
}

function computeRangeDates(
  range: "period" | "this-week" | "last-week" | "all",
  period: { start: Date; end: Date; label: string },
) {
  if (range === "period") {
    return {
      start: formatNairobiParam(period.start, false),
      end: formatNairobiParam(period.end, true),
    };
  }
  if (range === "this-week") {
    const now = new Date();
    const day = now.getDay();
    const diffToMonday = day === 0 ? 6 : day - 1;
    const weekStart = new Date(now);
    weekStart.setDate(now.getDate() - diffToMonday);
    weekStart.setHours(0, 0, 0, 0);
    const weekEnd = new Date(weekStart);
    weekEnd.setDate(weekStart.getDate() + 6);
    weekEnd.setHours(23, 59, 59, 999);
    return { start: formatNairobiParam(weekStart, false), end: formatNairobiParam(weekEnd, true) };
  }
  if (range === "last-week") {
    const now = new Date();
    const day = now.getDay();
    const diffToMonday = day === 0 ? 6 : day - 1;
    const thisWeekStart = new Date(now);
    thisWeekStart.setDate(now.getDate() - diffToMonday);
    thisWeekStart.setHours(0, 0, 0, 0);
    const lastWeekStart = new Date(thisWeekStart);
    lastWeekStart.setDate(thisWeekStart.getDate() - 7);
    const lastWeekEnd = new Date(lastWeekStart);
    lastWeekEnd.setDate(lastWeekStart.getDate() + 6);
    lastWeekEnd.setHours(23, 59, 59, 999);
    return { start: formatNairobiParam(lastWeekStart, false), end: formatNairobiParam(lastWeekEnd, true) };
  }
  return { start: "", end: "" };
}
