import { applyStockRules } from "@/lib/branchSkuStock";
import "server-only";

import { randomUUID } from "crypto";
import { MpesaPayment, MpesaPaymentPurpose, Prisma } from "@prisma/client";
import { prisma } from "@/lib/prisma";
import { normalizeKenyanPhone } from "@/lib/phone";
import { ensureSiteVisitsSchema } from "@/lib/siteVisits";
import {
  getLppAccountSummary,
  notifyLppConfirmedPayment,
  recordLppPayment,
} from "@/lib/lipaPolePoleService";
import { notifyAdminCriticalSms } from "@/lib/adminCriticalSms";
import { dispatchSiteVisitCreated } from "@/lib/siteVisitNotifications";
import { buildReceiptProjectFlow, readReceiptProjectFlow } from "@/lib/receiptProjects";
import { syncPosReceiptToCustomerAccount } from "@/lib/posCustomerAccountSync";
import { sendTransactionalSms } from "@/lib/africasTalking";
import { sendReceiptChannels } from "@/workers/receiptSender";
import { notifyWebsiteOrderCustomer } from "@/lib/customerOrderNotifications";

const DARAJA_PRODUCTION_BASE_URL = "https://api.safaricom.co.ke";
const DEFAULT_CALLBACK_BASE_URL = "https://betech.co.ke";
export const MPESA_C2B_PAYBILL = "1231008";

type PaymentTarget =
  | { kind: "ORDER"; id: string; reference: string; total: number; paid: number; customerPhone: string | null; purpose: MpesaPaymentPurpose }
  | { kind: "WEBSITE_ORDER"; id: string; reference: string; total: number; paid: number; dueNow: number; customerPhone: string | null; purpose: MpesaPaymentPurpose; awaitingPayment: boolean; paymentAccessToken: string | null }
  | { kind: "SITE_VISIT"; id: string; reference: string; total: number; paid: number; customerPhone: string | null; purpose: "SITE_VISIT_FEE" }
  | { kind: "LPP"; id: string; reference: string; total: number; paid: number; customerPhone: string | null; purpose: "LPP_INSTALLMENT" }
  | { kind: "INSTALLATION_PROJECT"; id: string; reference: string; total: number; paid: number; customerPhone: string | null; purpose: "ORDER_DEPOSIT" };

export const MPESA_STK_RESOURCE_TYPES = ["ORDER", "SITE_VISIT", "LPP", "INSTALLATION_PROJECT"] as const;
export const MPESA_EXPRESS_MAX_AMOUNT = 250_000;
export type MpesaStkResourceType = (typeof MPESA_STK_RESOURCE_TYPES)[number];

export type MpesaReconciliationTarget = {
  kind: "ORDER" | "WEBSITE_ORDER";
  id: string;
};

type StkResult = {
  MerchantRequestID?: string;
  CheckoutRequestID?: string;
  ResponseCode?: string;
  ResponseDescription?: string;
  ResultCode?: string | number;
  ResultDesc?: string;
  CustomerMessage?: string;
  errorCode?: string;
  errorMessage?: string;
};

function toNumber(value: unknown) {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
}

function readObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

/** Daraja C2B messages have appeared both flat and wrapped by upstream relays. */
function readC2bConfirmationBody(payload: unknown) {
  const raw = readObject(payload);
  const candidates = [raw, readObject(raw.c2bCallback), readObject(raw.C2BPaymentConfirmation), readObject(raw.Body)];
  return candidates.find((candidate) =>
    Boolean(candidate.TransID || candidate.TransactionID || candidate.MpesaReceiptNumber),
  ) || raw;
}

function c2bTransactionCode(body: Record<string, unknown>) {
  return String(body.TransID || body.TransactionID || body.MpesaReceiptNumber || "").trim() || null;
}

function jsonValue(value: unknown): Prisma.InputJsonValue {
  return JSON.parse(JSON.stringify(value ?? {})) as Prisma.InputJsonValue;
}

function callbackBaseUrl() {
  const candidate = (process.env.MPESA_CALLBACK_BASE_URL || DEFAULT_CALLBACK_BASE_URL).trim().replace(/\/+$/, "");
  let parsed: URL;
  try {
    parsed = new URL(candidate);
  } catch {
    throw new Error("MPESA_CALLBACK_BASE_URL must be a valid HTTPS URL");
  }
  if (parsed.protocol !== "https:") throw new Error("MPESA_CALLBACK_BASE_URL must use HTTPS");
  return parsed.origin;
}

export function mpesaCallbackUrls() {
  const base = callbackBaseUrl();
  return {
    stk: `${base}/api/mpesa/stk/callback`,
    c2bValidation: `${base}/api/payments/c2b/validation`,
    c2bConfirmation: `${base}/api/payments/c2b/confirmation`,
    refundResult: `${base}/api/mpesa/refund/result`,
    refundTimeout: `${base}/api/mpesa/refund/timeout`,
  };
}

function mpesaCredentials() {
  const consumerKey = process.env.MPESA_CONSUMER_KEY?.trim();
  const consumerSecret = process.env.MPESA_CONSUMER_SECRET?.trim();
  const passkey = process.env.MPESA_PASSKEY?.trim();
  const shortcode = process.env.MPESA_SHORTCODE?.trim();
  if (!consumerKey || !consumerSecret || !passkey || !shortcode) {
    throw new Error("M-Pesa production credentials are not fully configured");
  }
  if (!/^\d+$/.test(shortcode)) throw new Error("MPESA_SHORTCODE must contain digits only");
  return { consumerKey, consumerSecret, passkey, shortcode };
}

function darajaTimestamp(now = new Date()) {
  const format = new Intl.DateTimeFormat("en-GB", {
    timeZone: "Africa/Nairobi",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hourCycle: "h23",
  });
  const parts = Object.fromEntries(format.formatToParts(now).filter((part) => part.type !== "literal").map((part) => [part.type, part.value]));
  return `${parts.year}${parts.month}${parts.day}${parts.hour}${parts.minute}${parts.second}`;
}

async function darajaAccessToken() {
  const { consumerKey, consumerSecret } = mpesaCredentials();
  const authorization = Buffer.from(`${consumerKey}:${consumerSecret}`).toString("base64");
  const response = await fetch(`${DARAJA_PRODUCTION_BASE_URL}/oauth/v1/generate?grant_type=client_credentials`, {
    headers: { Authorization: `Basic ${authorization}` },
    cache: "no-store",
  });
  const body = await response.json().catch(() => ({}));
  const token = typeof body?.access_token === "string" ? body.access_token : "";
  if (!response.ok || !token) throw new Error("Unable to obtain an M-Pesa access token");
  return token;
}

// Reversal requests share the same Daraja application access token, but use
// separate, server-only Safaricom reversal credentials in mpesaRefunds.ts.
export async function getMpesaDarajaAccessToken() {
  return darajaAccessToken();
}

export function getMpesaShortcode() {
  return mpesaCredentials().shortcode;
}

function normalizeDarajaPhone(value: string) {
  const normalized = normalizeKenyanPhone(value);
  return normalized ? normalized.slice(1) : "";
}

function paymentMetadata(value: unknown) {
  return readObject(value);
}

async function findPaymentTarget(reference: string): Promise<PaymentTarget | null> {
  const normalized = reference.trim();
  if (!normalized) return null;

  const websiteOrder = await prisma.websiteOrder.findFirst({
    where: { orderRef: { equals: normalized, mode: "insensitive" } },
    select: { id: true, orderRef: true, total: true, customerPhone: true, metadata: true, status: true },
  });
  if (websiteOrder && websiteOrder.status !== "CANCELLED") {
    const metadata = paymentMetadata(websiteOrder.metadata);
    const option = String(metadata.paymentOption || "");
    return {
      kind: "WEBSITE_ORDER",
      id: websiteOrder.id,
      reference: websiteOrder.orderRef,
      total: toNumber(websiteOrder.total),
      paid: Math.max(0, toNumber(metadata.amountPaid)),
      dueNow: Math.max(0, toNumber(metadata.amountDueNow) || toNumber(websiteOrder.total)),
      customerPhone: websiteOrder.customerPhone,
      purpose: option === "PAY_30_PERCENT_DEPOSIT" || option === "PAY_10_PERCENT_COMMITMENT"
        ? "ORDER_DEPOSIT"
        : option === "PAY_TRANSPORT_FEE_FIRST"
          ? "ORDER_TRANSPORT"
          : "ORDER_PAYMENT",
      awaitingPayment: websiteOrder.status === "AWAITING_PAYMENT",
      paymentAccessToken: typeof metadata.paymentAccessToken === "string" ? metadata.paymentAccessToken : null,
    };
  }

  const order = await prisma.order.findFirst({
    where: {
      OR: [
        { orderNumber: { equals: normalized, mode: "insensitive" } },
        { receipt: { receiptNumber: { equals: normalized, mode: "insensitive" } } },
      ],
      status: { not: "CANCELED" },
    },
    select: { id: true, orderNumber: true, totalAmount: true, paidAmount: true, customerPhone: true },
  });
  if (!order) return null;
  return {
    kind: "ORDER",
    id: order.id,
    reference: order.orderNumber,
    total: toNumber(order.totalAmount),
    paid: Math.max(0, toNumber(order.paidAmount)),
    customerPhone: order.customerPhone,
    purpose: "ORDER_PAYMENT",
  };
}

function normalizedPersonName(value: string | null | undefined) {
  return String(value || "").normalize("NFKD").replace(/[^a-zA-Z0-9]/g, "").toLocaleLowerCase("en-KE");
}

function normalizedNameTokens(value: string | null | undefined) {
  return String(value || "")
    .normalize("NFKD")
    .split(/[^a-zA-Z0-9]+/)
    .map((token) => token.toLocaleLowerCase("en-KE"))
    .filter((token) => token.length >= 3);
}

function paybillExpectedAmount(order: { totalAmount: unknown; paidAmount: unknown }) {
  const total = toNumber(order.totalAmount);
  const paid = toNumber(order.paidAmount);
  return paid >= total && total > 0 ? total : Math.max(0, total - paid);
}

/**
 * POS Paybill shows the customer first name as the account prompt. It is a
 * reference/prompt match only when that prompt, amount and selected M-Pesa
 * Paybill method identify exactly one freshly-created receipt. The payer name
 * may differ from the customer or be unavailable on a valid C2B callback.
 */
async function findRecentPaybillPromptTarget(input: {
  amount: number;
  transactionAt: Date | null;
  accountReference: string;
  payerName: string | null;
}): Promise<PaymentTarget | null> {
  const prompt = normalizedPersonName(input.accountReference);
  if (!prompt || input.amount <= 0) return null;
  const paidAt = input.transactionAt || new Date();
  const createdAfter = new Date(paidAt.getTime() - 20 * 60 * 1000);
  const candidates = await prisma.order.findMany({
    where: { status: { not: "CANCELED" }, receipt: { is: { generatedAt: { gte: createdAfter, lte: paidAt } } } },
    select: {
      id: true, orderNumber: true, customerName: true, customerPhone: true, totalAmount: true, paidAmount: true,
      receipt: { select: { data: true } },
    },
  });
  const matches = candidates.filter((order) => {
    const data = paymentMetadata(order.receipt?.data);
    const selectedPaybill = String(data.paymentCollectionMethod || data.paymentMethod || "").trim().toUpperCase() === "MPESA_PAYBILL";
    const firstName = normalizedPersonName(String(order.customerName || "").trim().split(/\s+/)[0]);
    // POS historically marks a selected manual Paybill receipt as paid at
    // creation. For that one receipt state, use its total; otherwise use the
    // real outstanding balance.
    const expectedAmount = paybillExpectedAmount(order);
    return selectedPaybill && firstName === prompt && Math.abs(expectedAmount - input.amount) <= 1;
  });
  if (matches.length !== 1) return null;
  const order = matches[0];
  return { kind: "ORDER", id: order.id, reference: order.orderNumber, total: toNumber(order.totalAmount), paid: Math.max(0, toNumber(order.paidAmount)), customerPhone: order.customerPhone, purpose: "ORDER_PAYMENT" };
}

/** Match only one recent POS receipt that explicitly selected M-Pesa Paybill. */
async function findRecentUniquePaybillAmountTarget(input: { amount: number; transactionAt: Date | null }): Promise<PaymentTarget | null> {
  if (input.amount <= 0) return null;
  const paidAt = input.transactionAt || new Date();
  const createdAfter = new Date(paidAt.getTime() - 20 * 60 * 1000);
  const candidates = await prisma.order.findMany({
    where: { status: { not: "CANCELED" }, receipt: { is: { generatedAt: { gte: createdAfter, lte: paidAt } } } },
    select: { id: true, orderNumber: true, customerPhone: true, totalAmount: true, paidAmount: true, receipt: { select: { data: true } } },
  });
  const matches = candidates.filter((order) => {
    const data = paymentMetadata(order.receipt?.data);
    const selectedPaybill = String(data.paymentCollectionMethod || data.paymentMethod || "").trim().toUpperCase() === "MPESA_PAYBILL";
    return selectedPaybill && Math.abs(paybillExpectedAmount(order) - input.amount) <= 1;
  });
  if (matches.length !== 1) return null;
  const order = matches[0];
  return { kind: "ORDER", id: order.id, reference: order.orderNumber, total: toNumber(order.totalAmount), paid: Math.max(0, toNumber(order.paidAmount)), customerPhone: order.customerPhone, purpose: "ORDER_PAYMENT" };
}

/**
 * Safe fallback for direct PayBill payments whose account reference was
 * omitted or mistyped. A different payer phone is explicitly allowed: the
 * only automatic match is one unique, newly-created receipt with a KSh 1
 * amount tolerance and at least one meaningful customer-name token contained
 * in the M-Pesa payer message, after case/spacing/punctuation normalization.
 */
async function findRecentPaybillReceiptTarget(input: { amount: number; transactionAt: Date | null; payerName: string | null }): Promise<PaymentTarget | null> {
  const payerTokens = new Set(normalizedNameTokens(input.payerName));
  if (!payerTokens.size || input.amount <= 0) return null;
  const paidAt = input.transactionAt || new Date();
  const createdAfter = new Date(paidAt.getTime() - 20 * 60 * 1000);
  const candidates = await prisma.order.findMany({
    where: {
      status: { not: "CANCELED" },
      receipt: { is: { generatedAt: { gte: createdAfter, lte: paidAt } } },
    },
    select: { id: true, orderNumber: true, customerName: true, customerPhone: true, totalAmount: true, paidAmount: true, receipt: { select: { data: true } } },
  });
  const matches = candidates.filter((order) => {
    const data = paymentMetadata(order.receipt?.data);
    const selectedPaybill = String(data.paymentCollectionMethod || data.paymentMethod || "").trim().toUpperCase() === "MPESA_PAYBILL";
    const customerTokens = normalizedNameTokens(order.customerName);
    return selectedPaybill
      && Math.abs(paybillExpectedAmount(order) - input.amount) <= 1
      && customerTokens.some((token) => payerTokens.has(token));
  });
  if (matches.length !== 1) return null;
  const order = matches[0];
  return { kind: "ORDER", id: order.id, reference: order.orderNumber, total: toNumber(order.totalAmount), paid: Math.max(0, toNumber(order.paidAmount)), customerPhone: order.customerPhone, purpose: "ORDER_PAYMENT" };
}

function permittedStkAmount(target: PaymentTarget) {
  const balance = Math.max(0, target.total - target.paid);
  const amount = target.kind === "WEBSITE_ORDER"
    ? Math.min(balance, Math.max(0, target.dueNow - target.paid))
    : balance;
  if (!Number.isInteger(amount) || amount < 1) throw new Error("There is no whole-KES amount currently due for this order");
  return amount;
}

type SiteVisitPaymentRow = {
  id: string;
  visitRef: string;
  customerPhone: string;
  totalPayable: number | null;
  paymentAmount: number | null;
  paymentStatus: string | null;
};

async function findSiteVisitPaymentTarget(reference: string): Promise<PaymentTarget | null> {
  await ensureSiteVisitsSchema();
  const rows = await prisma.$queryRaw<SiteVisitPaymentRow[]>(Prisma.sql`
    SELECT "id", "visitRef", "customerPhone", "totalPayable", "paymentAmount", "paymentStatus"
    FROM "SiteVisit"
    WHERE LOWER("visitRef") = LOWER(${reference.trim()})
    LIMIT 1
  `);
  const visit = rows[0];
  if (!visit || visit.paymentStatus === "PAID" || visit.paymentStatus === "WAIVED") return null;
  return {
    kind: "SITE_VISIT", id: visit.id, reference: visit.visitRef,
    total: Math.max(0, toNumber(visit.totalPayable)), paid: Math.max(0, toNumber(visit.paymentAmount)),
    customerPhone: visit.customerPhone || null, purpose: "SITE_VISIT_FEE",
  };
}

async function findLppPaymentTarget(reference: string): Promise<PaymentTarget | null> {
  const lpp = await prisma.lipaPolePole.findFirst({
    where: { reference: { equals: reference.trim(), mode: "insensitive" } },
    select: { id: true, reference: true, agreedTotal: true, customer: { select: { phone: true } } },
  });
  if (!lpp) return null;
  const summary = await getLppAccountSummary(lpp.id);
  if (summary.summary.balance.lte(0)) return null;
  return {
    kind: "LPP", id: lpp.id, reference: lpp.reference, total: toNumber(lpp.agreedTotal),
    paid: toNumber(summary.summary.totalPaid), customerPhone: lpp.customer.phone || null, purpose: "LPP_INSTALLMENT",
  };
}

async function findInstallationProjectPaymentTarget(reference: string): Promise<PaymentTarget | null> {
  const order = await prisma.order.findFirst({
    where: { orderNumber: { equals: reference.trim(), mode: "insensitive" } },
    select: { id: true, orderNumber: true, customerPhone: true, metadata: true, paidAmount: true },
  });
  if (!order) return null;
  const metadata = paymentMetadata(order.metadata);
  const state = String(metadata.installationPaymentState || "");
  const due = Math.max(0, toNumber(metadata.installationPaymentDue));
  const expiresAt = new Date(String(metadata.installationPaymentExpiresAt || ""));
  if (!["AWAITING_PAYMENT", "PAYMENT_FAILED"].includes(state) || !due || (!Number.isNaN(expiresAt.getTime()) && expiresAt.getTime() < Date.now())) return null;
  // `total` must represent the project total, not just this prompt's amount:
  // the shared STK amount helper derives the amount due as total minus paid.
  return { kind: "INSTALLATION_PROJECT", id: order.id, reference: order.orderNumber, total: Math.max(0, toNumber(order.paidAmount)) + due, paid: Math.max(0, toNumber(order.paidAmount)), customerPhone: order.customerPhone, purpose: "ORDER_DEPOSIT" };
}

/**
 * Direct PayBill payments do not create an STK reservation. Project customers
 * are therefore shown their first name as the PayBill account name. Match it
 * only when it identifies one and exactly one unpaid installation project; a
 * collision is deliberately left unmatched for operations to reconcile.
 */
async function findInstallationProjectC2bTarget(reference: string): Promise<PaymentTarget | null> {
  const accountName = reference.trim().toLocaleLowerCase("en-KE");
  if (!accountName) return null;
  const orders = await prisma.order.findMany({
    where: {
      status: { not: "CANCELED" },
      customerName: { startsWith: reference.trim(), mode: "insensitive" },
    },
    select: {
      id: true, orderNumber: true, customerName: true, customerPhone: true,
      totalAmount: true, paidAmount: true,
      receipt: { select: { data: true } },
    },
    take: 25,
  });
  const matches = orders.filter((order) => {
    const firstName = String(order.customerName || "").trim().split(/\s+/)[0]?.toLocaleLowerCase("en-KE");
    const project = readReceiptProjectFlow(paymentMetadata(order.receipt?.data).projectFlow);
    return firstName === accountName && Boolean(project) && toNumber(order.totalAmount) > toNumber(order.paidAmount);
  });
  if (matches.length !== 1) return null;
  const order = matches[0];
  return {
    kind: "INSTALLATION_PROJECT", id: order.id, reference: order.orderNumber,
    total: toNumber(order.totalAmount), paid: Math.max(0, toNumber(order.paidAmount)),
    customerPhone: order.customerPhone, purpose: "ORDER_DEPOSIT",
  };
}

async function findStkTarget(resourceType: MpesaStkResourceType, reference: string) {
  if (resourceType === "ORDER") return findPaymentTarget(reference);
  if (resourceType === "SITE_VISIT") return findSiteVisitPaymentTarget(reference);
  if (resourceType === "LPP") return findLppPaymentTarget(reference);
  return findInstallationProjectPaymentTarget(reference);
}

async function findPosOrderPaymentTarget(orderId: string): Promise<Extract<PaymentTarget, { kind: "ORDER" }> | null> {
  const order = await prisma.order.findFirst({
    where: { id: orderId, status: { not: "CANCELED" } },
    select: { id: true, orderNumber: true, totalAmount: true, paidAmount: true, customerPhone: true },
  });
  if (!order) return null;
  return {
    kind: "ORDER",
    id: order.id,
    reference: order.orderNumber,
    total: toNumber(order.totalAmount),
    paid: Math.max(0, toNumber(order.paidAmount)),
    customerPhone: order.customerPhone,
    purpose: "ORDER_PAYMENT",
  };
}

function permittedStkAmountForTarget(target: PaymentTarget, chosenAmount?: number | null) {
  if (target.kind !== "LPP" && target.kind !== "INSTALLATION_PROJECT") return permittedStkAmount(target);
  const balance = Math.max(0, target.total - target.paid);
  const amount = target.kind === "INSTALLATION_PROJECT" && chosenAmount == null
    ? Math.min(balance, MPESA_EXPRESS_MAX_AMOUNT)
    : Number(chosenAmount);
  const maximum = target.kind === "INSTALLATION_PROJECT"
    ? Math.min(balance, MPESA_EXPRESS_MAX_AMOUNT)
    : balance;
  if (!Number.isInteger(amount) || amount < 1 || amount > maximum) {
    const limitMessage = target.kind === "INSTALLATION_PROJECT"
      ? `Enter a whole-KES amount up to KSh ${MPESA_EXPRESS_MAX_AMOUNT.toLocaleString("en-KE")} and no more than the outstanding balance`
      : "Enter a whole-KES installment amount that does not exceed the outstanding balance";
    throw new Error(limitMessage);
  }
  return amount;
}

export async function initiateStkPushForResource(input: {
  resourceType: MpesaStkResourceType;
  reference: string;
  // Public receipt links already know their exact POS order. Supplying it
  // prevents an identically named website order from receiving the payment.
  orderId?: string | null;
  phoneNumber?: string | null;
  installmentAmount?: number | null;
  paymentAccessToken?: string | null;
}) {
  const target = input.resourceType === "ORDER" && input.orderId
    ? await findPosOrderPaymentTarget(input.orderId)
    : await findStkTarget(input.resourceType, input.reference);
  if (!target) throw new Error("The payment record was not found or has no outstanding balance");
  if (target.kind === "WEBSITE_ORDER" && target.awaitingPayment && target.paymentAccessToken !== String(input.paymentAccessToken || "")) {
    throw new Error("This checkout payment session has expired. Return to checkout and try again.");
  }
  const requestedPhone = normalizeDarajaPhone(input.phoneNumber || target.customerPhone || "");
  if (!requestedPhone) throw new Error("A valid Kenyan mobile number is required");
  // The payer's M-Pesa number is deliberately independent from the order or
  // account contact number: a customer may pay from another authorised line.
  const amount = permittedStkAmountForTarget(target, input.installmentAmount);

  const pending = await prisma.mpesaPayment.findFirst({
    where: {
      channel: "STK",
      status: "PENDING",
      ...(target.kind === "ORDER" ? { orderId: target.id } : target.kind === "WEBSITE_ORDER" ? { websiteOrderId: target.id } : { resourceType: target.kind, resourceId: target.id }),
      phoneNumber: requestedPhone,
      createdAt: { gte: new Date(Date.now() - 2 * 60 * 1000) },
    },
    select: { checkoutRequestId: true },
  });
  if (pending?.checkoutRequestId) return { checkoutRequestId: pending.checkoutRequestId, amount, alreadyPending: true };

  const { shortcode, passkey } = mpesaCredentials();
  const timestamp = darajaTimestamp();
  const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");
  const token = await darajaAccessToken();
  const callbackUrl = mpesaCallbackUrls().stk;
  const response = await fetch(`${DARAJA_PRODUCTION_BASE_URL}/mpesa/stkpush/v1/processrequest`, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    cache: "no-store",
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      TransactionType: "CustomerPayBillOnline",
      Amount: amount,
      PartyA: requestedPhone,
      PartyB: shortcode,
      PhoneNumber: requestedPhone,
      CallBackURL: callbackUrl,
      AccountReference: target.reference,
      TransactionDesc: `Betech ${target.kind.toLowerCase().replace(/_/g, " ")} ${target.reference}`.slice(0, 182),
    }),
  });
  const result = await response.json().catch(() => ({})) as StkResult;
  if (!response.ok || result.ResponseCode !== "0" || !result.CheckoutRequestID || !result.MerchantRequestID) {
    throw new Error(result.errorMessage || result.ResponseDescription || "M-Pesa could not start the payment request");
  }

  if (target.kind === "LPP") {
    await prisma.$executeRaw(Prisma.sql`UPDATE "LipaPolePole" SET "status" = 'AWAITING_PAYMENT'::"LipaPolePoleStatus", "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ${target.id} AND "status" IN ('AWAITING_PAYMENT'::"LipaPolePoleStatus", 'PAYMENT_FAILED'::"LipaPolePoleStatus")`);
  }
  if (target.kind === "SITE_VISIT") {
    await prisma.$executeRaw(Prisma.sql`UPDATE "SiteVisit" SET "status" = 'PAYMENT_PENDING', "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ${target.id} AND "status" IN ('PENDING', 'PAYMENT_PENDING', 'PAYMENT_FAILED')`);
  }
  if (target.kind === "INSTALLATION_PROJECT") {
    await prisma.order.update({ where: { id: target.id }, data: { metadata: { ...paymentMetadata((await prisma.order.findUniqueOrThrow({ where: { id: target.id }, select: { metadata: true } })).metadata), installationPaymentState: "AWAITING_PAYMENT", installationPaymentExpiresAt: new Date(Date.now() + 30 * 60 * 1000).toISOString(), installationPaymentFailureReason: null } } });
  }

  const ledgerPayment = await prisma.mpesaPayment.create({
    data: {
      channel: "STK",
      status: "PENDING",
      ...(target.kind === "ORDER" ? { orderId: target.id } : target.kind === "WEBSITE_ORDER" ? { websiteOrderId: target.id } : { resourceType: target.kind, resourceId: target.id }),
      purpose: target.purpose,
      accountReference: target.reference,
      requestedAmount: amount,
      phoneNumber: requestedPhone,
      merchantRequestId: result.MerchantRequestID,
      checkoutRequestId: result.CheckoutRequestID,
      resultDescription: result.ResponseDescription || result.CustomerMessage || null,
      callbackPayload: jsonValue(result),
    },
  });
  console.info("[mpesa] STK ledger attempt recorded", {
    paymentId: ledgerPayment.id,
    resourceType: input.resourceType,
    reference: target.reference,
    amount,
    checkoutRequestId: result.CheckoutRequestID,
  });
  return { checkoutRequestId: result.CheckoutRequestID, amount, alreadyPending: false };
}

/** Backwards-compatible order-only entry point used by the public STK route. */
export async function initiateStkPush(input: { orderReference: string; phoneNumber?: string | null }) {
  return initiateStkPushForResource({ resourceType: "ORDER", reference: input.orderReference, phoneNumber: input.phoneNumber });
}

const STK_STATUS_QUERY_GRACE_MS = 20 * 1000;
const STK_STATUS_QUERY_RETRY_MS = 30 * 1000;

function statusQueryAt(payload: unknown) {
  const value = String(readObject(readObject(payload).statusQuery).queriedAt || "");
  const timestamp = Date.parse(value);
  return Number.isNaN(timestamp) ? 0 : timestamp;
}

function canQueryPendingStk(payment: Pick<MpesaPayment, "status" | "checkoutRequestId" | "createdAt" | "callbackPayload">) {
  if (payment.status !== "PENDING" || !payment.checkoutRequestId) return false;
  const now = Date.now();
  return now - payment.createdAt.getTime() >= STK_STATUS_QUERY_GRACE_MS
    && now - statusQueryAt(payment.callbackPayload) >= STK_STATUS_QUERY_RETRY_MS;
}

async function queryStkPaymentStatus(checkoutRequestId: string) {
  const { shortcode, passkey } = mpesaCredentials();
  const timestamp = darajaTimestamp();
  const password = Buffer.from(`${shortcode}${passkey}${timestamp}`).toString("base64");
  const response = await fetch(`${DARAJA_PRODUCTION_BASE_URL}/mpesa/stkpushquery/v1/query`, {
    method: "POST",
    headers: { Authorization: `Bearer ${await darajaAccessToken()}`, "Content-Type": "application/json" },
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
    body: JSON.stringify({
      BusinessShortCode: shortcode,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: checkoutRequestId,
    }),
  });
  const result = await response.json().catch(() => ({})) as StkResult;
  return { ok: response.ok, result };
}

async function finalizeStatusQueryRecovery(payment: Pick<MpesaPayment, "orderId" | "websiteOrderId" | "resourceType" | "resourceId">) {
  if (payment.orderId) await finalizeConfirmedPosExpressReceipt(payment.orderId);
  if (payment.websiteOrderId) await notifyConfirmedWebsiteOrder({ websiteOrderId: payment.websiteOrderId, paymentAmount: 0 });
  if (payment.resourceType === "SITE_VISIT" && payment.resourceId) await notifyConfirmedSiteVisit(payment.resourceId);
}

/** Uses Daraja's status endpoint only after the normal callback grace period. */
async function recoverPendingStkFromStatusQuery(paymentId: string) {
  const payment = await prisma.mpesaPayment.findUnique({ where: { id: paymentId } });
  if (!payment || !canQueryPendingStk(payment)) return null;
  let queried: Awaited<ReturnType<typeof queryStkPaymentStatus>>;
  try {
    queried = await queryStkPaymentStatus(payment.checkoutRequestId!);
  } catch (error) {
    console.warn("[mpesa] STK status query failed", { paymentId, checkoutRequestId: payment.checkoutRequestId, error: error instanceof Error ? error.message : String(error) });
    return null;
  }
  const resultCode = Number(queried.result.ResultCode);
  const resultDescription = String(queried.result.ResultDesc || queried.result.ResponseDescription || "M-Pesa status query is still processing.").trim();
  const payload = jsonValue({
    initiation: payment.callbackPayload ?? {},
    statusQuery: { queriedAt: new Date().toISOString(), response: queried.result, httpOk: queried.ok },
  });
  if (queried.ok && resultCode === 0) {
    const confirmation = await applyConfirmedPayment(payment.id, {
      amount: toNumber(payment.requestedAmount),
      phoneNumber: payment.phoneNumber,
      transactionAt: new Date(),
      resultCode: 0,
      resultDescription: `Confirmed by M-Pesa status query. ${resultDescription}`,
      payload,
    });
    if (confirmation?.application.applied) {
      console.info("[mpesa] STK status query recovered payment", { paymentId: payment.id, checkoutRequestId: payment.checkoutRequestId, orderId: confirmation.payment.orderId });
      await finalizeStatusQueryRecovery(confirmation.payment);
    }
    return confirmation;
  }
  await prisma.mpesaPayment.updateMany({
    where: { id: payment.id, status: "PENDING" },
    data: { resultDescription: `Awaiting callback. Last M-Pesa status query: ${resultDescription}`, callbackPayload: payload },
  });
  return null;
}

export async function recoverRecentPendingStkPayments(limit = 6) {
  const payments = await prisma.mpesaPayment.findMany({
    where: { channel: "STK", status: "PENDING", createdAt: { gte: new Date(Date.now() - 2 * 60 * 60 * 1000) } },
    orderBy: { createdAt: "asc" },
    take: Math.max(1, Math.min(limit, 12)),
    select: { id: true },
  });
  let recovered = 0;
  for (let index = 0; index < payments.length; index += 2) {
    const results = await Promise.all(
      payments.slice(index, index + 2).map((payment) => recoverPendingStkFromStatusQuery(payment.id)),
    );
    recovered += results.filter((result) => result?.application.applied).length;
  }
  return recovered;
}

export async function getStkPaymentStatus(checkoutRequestId: string) {
  let payment = await prisma.mpesaPayment.findUnique({
    where: { checkoutRequestId },
    select: {
      id: true,
      status: true,
      requestedAmount: true,
      amount: true,
      receiptNumber: true,
      resultDescription: true,
      accountReference: true,
      channel: true,
      orderId: true,
      websiteOrderId: true,
      resourceType: true,
      resourceId: true,
      purpose: true,
      phoneNumber: true,
      createdAt: true,
      callbackPayload: true,
    },
  });
  if (!payment || payment.channel !== "STK") return null;

  // Daraja sends a C2B confirmation for a successful PayBill STK payment as
  // well as the STK callback.  If the C2B confirmation was delivered but the
  // STK callback was delayed or lost, safely recover the waiting checkout
  // from the already-applied C2B receipt.  This changes ledger state only
  // after the same strict correlation checks used by callback processing.
  if (payment.status === "PENDING") {
    await correlatePendingStkWithConfirmedC2b(payment.id);
    // Earlier deployments correctly retained an unmatched C2B callback but
    // did not recognise Lipa Pole Pole as a C2B target. Recover only the
    // exact STK attempt that generated the PayBill payment; this preserves
    // the original callback and cannot create a second account payment.
    await recoverPendingLppStkWithUnmatchedC2b(payment.id);
    await recoverPendingStkFromStatusQuery(payment.id);
    payment = await prisma.mpesaPayment.findUnique({
      where: { checkoutRequestId },
      select: {
        id: true,
        status: true,
        requestedAmount: true,
        amount: true,
        receiptNumber: true,
        resultDescription: true,
        accountReference: true,
        channel: true,
        orderId: true,
        websiteOrderId: true,
        resourceType: true,
        resourceId: true,
        purpose: true,
        phoneNumber: true,
        createdAt: true,
        callbackPayload: true,
      },
    });
  }
  if (!payment || payment.channel !== "STK") return null;
  return {
    status: payment.status,
    amount: payment.amount == null ? toNumber(payment.requestedAmount) : toNumber(payment.amount),
    // A C2B and STK notification for one physical transaction share the
    // Safaricom receipt.  The ledger intentionally keeps receipt numbers
    // globally unique, so a correlated STK row references (rather than
    // duplicates) the receipt stored on the authoritative C2B row.
    receiptNumber: payment.receiptNumber || correlatedReceiptNumber(payment.callbackPayload),
    resultDescription: payment.resultDescription,
    accountReference: payment.accountReference,
  };
}

const STK_C2B_CORRELATION_WINDOW_MS = 30 * 60 * 1000;

function correlatedReceiptNumber(payload: unknown) {
  const correlation = readObject(readObject(payload).correlation);
  const receipt = String(correlation.receiptNumber || "").trim();
  return receipt || null;
}

type CorrelatablePayment = Pick<MpesaPayment, "orderId" | "websiteOrderId" | "resourceType" | "resourceId" | "accountReference" | "requestedAmount" | "phoneNumber" | "createdAt">;

function paymentTargetWhere(payment: Pick<MpesaPayment, "orderId" | "websiteOrderId" | "resourceType" | "resourceId">) {
  if (payment.orderId) return { orderId: payment.orderId };
  if (payment.websiteOrderId) return { websiteOrderId: payment.websiteOrderId };
  if (payment.resourceType && payment.resourceId) return { resourceType: payment.resourceType, resourceId: payment.resourceId };
  return { id: "__no_mpesa_target__" };
}

function canCorrelateStkAndC2b(stk: CorrelatablePayment) {
  const amount = toNumber(stk.requestedAmount);
  return Boolean(
    amount > 0
    && stk.accountReference
    && (stk.orderId || stk.websiteOrderId || (stk.resourceType && stk.resourceId)),
  );
}

async function findConfirmedC2bForStk(
  tx: Prisma.TransactionClient,
  stk: CorrelatablePayment,
  expectedReceiptNumber?: string | null,
) {
  if (!canCorrelateStkAndC2b(stk)) return null;
  const createdAfter = new Date(stk.createdAt.getTime() - 2 * 60 * 1000);
  const createdBefore = new Date(stk.createdAt.getTime() + STK_C2B_CORRELATION_WINDOW_MS);
  const c2b = await tx.mpesaPayment.findFirst({
    where: {
      channel: "C2B",
      status: "SUCCESS",
      accountReference: { equals: stk.accountReference!, mode: "insensitive" },
      amount: toNumber(stk.requestedAmount),
      // C2B payloads can omit MSISDN.  When Safaricom supplies it, it must
      // match the STK payer; when it is absent, the order link, exact amount,
      // reference and short delivery window remain mandatory.
      ...(stk.phoneNumber ? { OR: [{ phoneNumber: stk.phoneNumber }, { phoneNumber: null }] } : {}),
      createdAt: { gte: createdAfter, lte: createdBefore },
      ...paymentTargetWhere(stk),
    },
  });
  if (!c2b) return null;
  if (expectedReceiptNumber && c2b.receiptNumber !== expectedReceiptNumber) return null;
  return c2b;
}

function correlatedStkPayload(stk: MpesaPayment, c2b: MpesaPayment, stkCallback?: unknown) {
  return jsonValue({
    initiation: stk.callbackPayload ?? {},
    ...(stkCallback === undefined ? {} : { stkCallback }),
    correlation: {
      source: "C2B",
      paymentId: c2b.id,
      receiptNumber: c2b.receiptNumber,
      transactionId: c2b.transactionId,
      correlatedAt: new Date().toISOString(),
    },
  });
}

/**
 * Marks an STK request as confirmed by its matching, already-applied C2B
 * receipt.  It deliberately does not copy the receipt/transaction ID: those
 * fields are unique ledger keys and belong to the C2B payment that performed
 * the single accounting application.
 */
async function correlatePendingStkWithConfirmedC2b(paymentId: string, stkCallback?: unknown, expectedReceiptNumber?: string | null) {
  return prisma.$transaction(async (tx) => {
    const stk = await tx.mpesaPayment.findUnique({ where: { id: paymentId } });
    if (!stk || stk.channel !== "STK" || stk.status !== "PENDING") return false;
    const c2b = await findConfirmedC2bForStk(tx, stk, expectedReceiptNumber);
    if (!c2b) return false;

    const claimed = await tx.mpesaPayment.updateMany({
      where: { id: stk.id, status: "PENDING" },
      data: {
        status: "SUCCESS",
        amount: c2b.amount,
        resultCode: 0,
        resultDescription: stkCallback === undefined
          ? `Confirmed by matching C2B receipt ${c2b.receiptNumber || c2b.transactionId || ""}`.trim()
          : `STK callback confirmed; matching C2B receipt ${c2b.receiptNumber || c2b.transactionId || ""} was already applied`.trim(),
        transactionAt: c2b.transactionAt,
        callbackPayload: correlatedStkPayload(stk, c2b, stkCallback),
      },
    });
    return claimed.count === 1;
  });
}

/**
 * Repairs the one legacy LPP gap safely: before LPP was accepted as a C2B
 * target, a PayBill notification for a successful STK payment was retained as
 * UNMATCHED. It may be recovered only by the pending STK request that has the
 * same LPP account, reference, whole-KES amount and delivery window.
 */
async function recoverPendingLppStkWithUnmatchedC2b(paymentId: string) {
  return prisma.$transaction(async (tx) => {
    const stk = await tx.mpesaPayment.findUnique({ where: { id: paymentId } });
    if (!stk || stk.channel !== "STK" || stk.status !== "PENDING" || stk.resourceType !== "LPP" || !stk.resourceId || !canCorrelateStkAndC2b(stk)) return false;

    const createdAfter = new Date(stk.createdAt.getTime() - 2 * 60 * 1000);
    const createdBefore = new Date(stk.createdAt.getTime() + STK_C2B_CORRELATION_WINDOW_MS);
    const c2b = await tx.mpesaPayment.findFirst({
      where: {
        channel: "C2B",
        status: "UNMATCHED",
        accountReference: { equals: stk.accountReference!, mode: "insensitive" },
        amount: toNumber(stk.requestedAmount),
        ...(stk.phoneNumber ? { OR: [{ phoneNumber: stk.phoneNumber }, { phoneNumber: null }] } : {}),
        createdAt: { gte: createdAfter, lte: createdBefore },
      },
    });
    if (!c2b) return false;

    const claimedC2b = await tx.mpesaPayment.updateMany({
      where: { id: c2b.id, status: "UNMATCHED" },
      data: { status: "PENDING", resourceType: "LPP", resourceId: stk.resourceId, purpose: "LPP_INSTALLMENT" },
    });
    if (claimedC2b.count !== 1) return false;

    const linkedC2b: MpesaPayment = { ...c2b, status: "PENDING", resourceType: "LPP", resourceId: stk.resourceId, purpose: "LPP_INSTALLMENT" };
    const application = await applyConfirmedPaymentInTransaction(tx, linkedC2b, {
      amount: toNumber(c2b.amount),
      receiptNumber: c2b.receiptNumber,
      transactionId: c2b.transactionId,
      phoneNumber: c2b.phoneNumber,
      transactionAt: c2b.transactionAt,
      resultCode: 0,
      resultDescription: "C2B payment received; matched to the pending Lipa Pole Pole STK request",
      payload: c2b.callbackPayload,
      preserveCallbackPayload: true,
    });
    if (!application.applied) throw new Error("The matched Lipa Pole Pole C2B payment could not be applied");
    const confirmedC2b = await tx.mpesaPayment.findUnique({ where: { id: c2b.id } });
    if (!confirmedC2b) throw new Error("The matched Lipa Pole Pole C2B payment is missing after application");

    const claimedStk = await tx.mpesaPayment.updateMany({
      where: { id: stk.id, status: "PENDING" },
      data: {
        status: "SUCCESS",
        amount: confirmedC2b.amount,
        resultCode: 0,
        resultDescription: `Confirmed by matching C2B receipt ${confirmedC2b.receiptNumber || confirmedC2b.transactionId || ""}`.trim(),
        transactionAt: confirmedC2b.transactionAt,
        callbackPayload: correlatedStkPayload(stk, confirmedC2b),
      },
    });
    return claimedStk.count === 1;
  });
}

function parseStkMetadata(callback: Record<string, unknown>) {
  const items = Array.isArray(callback.CallbackMetadata && readObject(callback.CallbackMetadata).Item)
    ? readObject(callback.CallbackMetadata).Item as Array<Record<string, unknown>> : [];
  const values = new Map(items.map((item) => [String(item.Name || ""), item.Value]));
  return {
    amount: toNumber(values.get("Amount")),
    receiptNumber: String(values.get("MpesaReceiptNumber") || "").trim() || null,
    phoneNumber: String(values.get("PhoneNumber") || "").trim() || null,
    transactionAt: parseDarajaTransactionDate(String(values.get("TransactionDate") || "")),
  };
}

/** C2B callbacks include the sender name; STK callbacks usually expose only the payer line. */
export function payerNameFromMpesaPayload(payload: unknown) {
  const raw = readObject(payload);
  const c2b = readObject(raw.c2bCallback);
  const source = Object.keys(c2b).length ? c2b : raw;
  const parts = [source.FirstName, source.MiddleName, source.LastName]
    .map((value) => String(value || "").replace(/[^a-zA-Z .'-]/g, "").trim())
    .filter(Boolean);
  return parts.length ? parts.join(" ").slice(0, 120) : null;
}

function parseDarajaTransactionDate(value: string) {
  const match = /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})$/.exec(value);
  if (!match) return null;
  // Daraja transaction timestamps are East Africa Time (UTC+03:00).
  return new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), Number(match[4]) - 3, Number(match[5]), Number(match[6])));
}

type ConfirmedPaymentInput = {
  amount: number;
  receiptNumber?: string | null;
  transactionId?: string | null;
  phoneNumber?: string | null;
  transactionAt?: Date | null;
  resultCode?: number | null;
  resultDescription?: string | null;
  payload: unknown;
  preserveCallbackPayload?: boolean;
};

type PaymentApplicationResult = {
  applied: boolean;
  paidBefore: number;
  paidAfter: number;
  total: number;
  lppPaymentId: string | null;
};

function maskedPhone(value: string | null | undefined) {
  const digits = String(value || "").replace(/\D/g, "");
  return digits.length > 4 ? `${digits.slice(0, 6)}***${digits.slice(-3)}` : null;
}

/**
 * The order state is committed before delivery is attempted. The SMS service
 * records an event-specific idempotency key, so duplicate callbacks/retries
 * can neither duplicate the payment nor the operations notification.
 */
async function notifyConfirmedWebsiteOrder(input: {
  websiteOrderId: string;
  receiptNumber?: string | null;
  paymentAmount: number;
  payerPhone?: string | null;
}) {
  const order = await prisma.websiteOrder.findUnique({
    where: { id: input.websiteOrderId },
    select: {
      id: true,
      orderRef: true,
      customerName: true,
      customerPhone: true,
      total: true,
      paymentMethod: true,
      deliveryMethod: true,
      metadata: true,
    },
  });
  if (!order) return;
  const metadata = paymentMetadata(order.metadata);
  const paid = Math.max(0, toNumber(metadata.amountPaid));
  if (!paid) return;
  const total = toNumber(order.total);
  const receipt = input.receiptNumber || (typeof metadata.lastMpesaReceiptNumber === "string" ? metadata.lastMpesaReceiptNumber : null);
  await notifyAdminCriticalSms({
    eventType: "WEB_ORDER_PAID",
    entityId: order.id,
    title: `Paid web order ${order.orderRef}`,
    details: [
      `Customer: ${order.customerName}`,
      `Total: KSh ${total.toLocaleString("en-KE")}`,
      `Paid: KSh ${paid.toLocaleString("en-KE")}`,
      `Balance: KSh ${Math.max(0, total - paid).toLocaleString("en-KE")}`,
      `Payment: ${order.paymentMethod}`,
      receipt ? `M-Pesa: ${receipt}` : "M-Pesa receipt pending",
      input.payerPhone || order.customerPhone ? `Payer: ${maskedPhone(input.payerPhone || order.customerPhone) || "—"}` : "",
      `Delivery: ${order.deliveryMethod}`,
    ],
    actionPath: `/admin/receipts?tab=website-orders&orderId=${encodeURIComponent(order.id)}`,
    payload: { orderRef: order.orderRef, receiptNumber: receipt, paid, total },
  });
  await notifyWebsiteOrderCustomer({ websiteOrderId: order.id, event: "PAYMENT_CONFIRMED", paymentAmount: input.paymentAmount }).catch((error) => console.error("[customer notifications] website payment", error));
}

async function notifyConfirmedSiteVisit(siteVisitId: string) {
  const rows = await prisma.$queryRaw<Array<{ id: string; visitRef: string; customerName: string; customerPhone: string; county: string | null; town: string | null; location: string | null; landmark: string | null; assignedTechnicianId: string | null; assignedTechnicianName: string | null; scheduledAt: Date | null; paymentStatus: string; visitFee: number; dataLoggerRequested: boolean; dataLoggerDays: number; dataLoggerFee: number }>>(Prisma.sql`SELECT "id", "visitRef", "customerName", "customerPhone", "county", "town", "location", "landmark", "assignedTechnicianId", "assignedTechnicianName", "scheduledAt", "paymentStatus", "visitFee", "dataLoggerRequested", "dataLoggerDays", "dataLoggerFee" FROM "SiteVisit" WHERE "id" = ${siteVisitId} LIMIT 1`);
  const visit = rows[0];
  if (visit?.paymentStatus === "PAID") await dispatchSiteVisitCreated({ ...visit, scheduledAt: visit.scheduledAt?.toISOString() || null }, "Customer payment confirmed");
}

async function notifyConfirmedInstallationProject(orderId: string, receiptNumber: string | null, payerPhone: string | null) {
  const order = await prisma.order.findUnique({ where: { id: orderId }, select: { id: true, orderNumber: true, customerName: true, customerPhone: true, paidAmount: true, totalAmount: true, metadata: true, receipt: { select: { id: true, data: true } } } });
  if (!order?.receipt) return;
  const data = paymentMetadata(order.receipt.data);
  if (String(data.installationPaymentState || "") !== "CONFIRMED") return;
  const location = String(data.deliveryAddress || "Not specified");
  const preferredDate = String(data.preferredInstallationDate || "").slice(0, 10) || "Not specified";
  await notifyAdminCriticalSms({
    eventType: "WEB_PROJECT_PAID",
    entityId: order.id,
    title: `PAID INSTALLATION BOOKING ${order.orderNumber}`,
    details: [`Customer: ${order.customerName}`, `Installation fee paid: KSh ${toNumber(order.paidAmount).toLocaleString("en-KE")}`, receiptNumber ? `M-Pesa receipt: ${receiptNumber}` : "M-Pesa receipt pending", `Location: ${location}`, `Preferred date: ${preferredDate}`],
    actionPath: `/admin/returns?project=${encodeURIComponent(order.receipt.id)}`,
    payload: { orderRef: order.orderNumber, receiptNumber, payerPhone: maskedPhone(payerPhone), paid: toNumber(order.paidAmount), total: toNumber(order.totalAmount) },
  });
  await syncPosReceiptToCustomerAccount(order.receipt.id).catch((error) => console.error("[mpesa] installation project account sync failed", error));
  // This call occurs only after the conditional PENDING->SUCCESS claim. The
  // callback cannot apply or announce the booking a second time.
  await sendTransactionalSms(order.customerPhone || payerPhone || "", `M-Pesa payment received for installation booking ${order.orderNumber}. Paid: KSh ${toNumber(order.paidAmount).toLocaleString("en-KE")}. Receipt: ${receiptNumber || "pending"}. Preferred date: ${preferredDate}. We will confirm the installation schedule separately.`).catch((error) => console.error("[mpesa] installation confirmation SMS failed", error));
}

async function finalizeConfirmedPosExpressReceipt(orderId: string) {
  if (typeof prisma.order.findUnique !== "function") return;
  const order = await prisma.order.findUnique({
    where: { id: orderId },
    select: {
      orderNumber: true,
      customerName: true,
      paidAmount: true,
      receipt: { select: { id: true, receiptNumber: true, data: true } },
      mpesaPayments: {
        where: { status: "SUCCESS" },
        orderBy: [{ transactionAt: "desc" }, { createdAt: "desc" }],
        take: 3,
        select: { receiptNumber: true, transactionId: true, phoneNumber: true, callbackPayload: true },
      },
    },
  });
  const receipt = order?.receipt;
  const data = paymentMetadata(receipt?.data);
  if (!receipt || !["MPESA_EXPRESS", "MPESA_PAYBILL"].includes(String(data.paymentCollectionMethod || ""))) return;

  const settledPayment = order.mpesaPayments[0];
  const mpesaReceipt = settledPayment?.receiptNumber || settledPayment?.transactionId || null;
  const payerName = order.mpesaPayments
    .map((payment) => payerNameFromMpesaPayload(payment.callbackPayload))
    .find(Boolean);
  const payer = payerName || (settledPayment?.phoneNumber ? `M-Pesa line ${settledPayment.phoneNumber}` : "the M-Pesa payer");
  const paymentBreakdown = paymentMetadata(data.paymentBreakdown);
  const cashPortion = Math.max(0, toNumber(paymentBreakdown.cash));
  const mpesaPortion = Math.max(0, toNumber(paymentBreakdown.mpesa));
  const paymentSummary = cashPortion > 0
    ? ` Cash: KSh ${cashPortion.toLocaleString("en-KE")}; M-Pesa: KSh ${(mpesaPortion || Math.max(0, toNumber(order.paidAmount) - cashPortion)).toLocaleString("en-KE")}.`
    : "";
  // Send the operations alert first. Account synchronisation and customer
  // document delivery can involve slow external services and must not delay
  // the cashier's proof that the payment was received.
  await sendTransactionalSms(
    "0722151083",
    `M-Pesa received: KSh ${(mpesaPortion || toNumber(order.paidAmount)).toLocaleString("en-KE")} from ${payer} for receipt ${receipt.receiptNumber || order.orderNumber}.${paymentSummary}${mpesaReceipt ? ` M-Pesa code: ${mpesaReceipt}.` : ""} Method: ${String(data.paymentCollectionMethod) === "MPESA_PAYBILL" ? "Paybill" : "M-Pesa Express"}.`,
  ).catch((error) => console.error("[mpesa] POS Express operations SMS failed", error));

  await syncPosReceiptToCustomerAccount(receipt.id).catch((error) => console.error("[mpesa] POS Express account sync failed", error));
  await sendReceiptChannels(receipt.id, [], { requestId: `mpesa-confirmed-${orderId}` }).catch((error) => console.error("[mpesa] POS Express receipt notification failed", error));
}

async function markStkResourcePaymentFailed(payment: MpesaPayment) {
  if (payment.resourceType === "LPP" && payment.resourceId) await prisma.$executeRaw(Prisma.sql`UPDATE "LipaPolePole" SET "status" = 'PAYMENT_FAILED'::"LipaPolePoleStatus", "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ${payment.resourceId} AND "status" = 'AWAITING_PAYMENT'::"LipaPolePoleStatus"`);
  if (payment.resourceType === "SITE_VISIT" && payment.resourceId) await prisma.$executeRaw(Prisma.sql`UPDATE "SiteVisit" SET "status" = 'PAYMENT_FAILED', "updatedAt" = CURRENT_TIMESTAMP WHERE "id" = ${payment.resourceId} AND "status" = 'PAYMENT_PENDING'`);
  if (payment.resourceType === "INSTALLATION_PROJECT" && payment.resourceId) {
    const order = await prisma.order.findUnique({ where: { id: payment.resourceId }, select: { metadata: true } });
    if (order) await prisma.order.update({ where: { id: payment.resourceId }, data: { metadata: { ...paymentMetadata(order.metadata), installationPaymentState: "PAYMENT_FAILED", installationPaymentFailureReason: payment.resultDescription || "M-Pesa payment was not completed" } } });
  }
}

/**
 * The one accounting path for both confirmed callbacks and staff reconciliation.
 * It must be called inside the transaction that owns the payment-status change.
 */
async function applyConfirmedPaymentInTransaction(
  tx: Prisma.TransactionClient,
  payment: MpesaPayment,
  input: ConfirmedPaymentInput,
): Promise<PaymentApplicationResult> {
  if (payment.status === "UNMATCHED") {
    return { applied: false, paidBefore: 0, paidAfter: 0, total: 0, lppPaymentId: null };
  }

  const amount = Math.max(0, input.amount);
  const common = {
    amount,
    receiptNumber: input.receiptNumber || payment.receiptNumber,
    transactionId: input.transactionId || payment.transactionId,
    phoneNumber: input.phoneNumber || payment.phoneNumber,
    transactionAt: input.transactionAt || payment.transactionAt,
    resultCode: input.resultCode ?? payment.resultCode,
    resultDescription: input.resultDescription || payment.resultDescription,
    ...(input.preserveCallbackPayload ? {} : { callbackPayload: jsonValue(input.payload) }),
  };

  if (!payment.orderId && !payment.websiteOrderId && !payment.resourceType) {
    await tx.mpesaPayment.update({ where: { id: payment.id }, data: { ...common, status: "UNMATCHED" } });
    return { applied: false, paidBefore: 0, paidAfter: 0, total: 0, lppPaymentId: null };
  }

  let paidBefore = 0;
  let paidAfter = 0;
  let total = 0;
  let lppPaymentId: string | null = null;
  if (payment.orderId) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: payment.orderId } });
    total = toNumber(order.totalAmount);
    paidBefore = Math.max(0, toNumber(order.paidAmount));
    paidAfter = Math.min(total, paidBefore + amount);
    const orderMetadata = paymentMetadata(order.metadata);
    const isCounterPayment = ["MPESA_EXPRESS", "MPESA_PAYBILL"].includes(String(orderMetadata.paymentCollectionMethod || ""));
    const receipt = await tx.receipt.findUnique({ where: { orderId: order.id }, select: { id: true, data: true } });
    const receiptData = receipt ? paymentMetadata(receipt.data) : null;
    const podDelivery = receiptData ? paymentMetadata(receiptData.podDelivery) : {};
    // Rider deliveries paid through an authenticated M-Pesa Express callback
    // are complete at payment. Do not apply this to PayBill/C2B or bank
    // transfers: those remain in the delivery queue for staff confirmation.
    const automaticallyDelivered =
      payment.channel === "STK" &&
      paidAfter >= total &&
      String(receiptData?.customerType || "").trim().toLowerCase() === "delivery" &&
      String(receiptData?.deliveryPaymentTerm || "").trim().toUpperCase() === "PAY_ON_DELIVERY" &&
      Boolean(podDelivery.directDelivery) &&
      !["delivered", "delivery_failed", "failed", "cancelled", "canceled"].includes(String(podDelivery.status || "").trim().toLowerCase());
    await tx.order.update({
      where: { id: order.id },
      data: {
        paidAmount: paidAfter,
        paymentStatus: paidAfter >= total ? "PAID" : "PARTIAL",
        // A counter receipt has no fulfilment step after the customer has
        // confirmed payment. Other order types retain their Processing state.
        status: paidAfter >= total ? (automaticallyDelivered || isCounterPayment ? "COMPLETED" : "PROCESSING") : order.status,
        ...(isCounterPayment
          ? {
              metadata: {
                ...orderMetadata,
                mpesaPayerPhone: input.phoneNumber || payment.phoneNumber || null,
                mpesaPaymentConfirmedAt: (input.transactionAt || new Date()).toISOString(),
              },
            }
          : {}),
      },
    });
    // Keep the public receipt in step with the immutable M-Pesa ledger. This
    // is particularly important for Rider Delivery: its delivery remains
    // pending, but a customer who pays through the prompt must immediately
    // see the order as paid rather than an old payment-pending snapshot.
    if (receipt && receiptData) {
      const paidAt = input.transactionAt || payment.transactionAt || new Date();
      await tx.receipt.update({
        where: { id: receipt.id },
        data: {
          data: {
            ...receiptData,
            paymentDate: paidAt.toISOString(),
            lastMpesaReceiptNumber: input.receiptNumber || payment.receiptNumber || null,
            lastMpesaPaymentAt: paidAt.toISOString(),
            lastMpesaPayerPhone: input.phoneNumber || payment.phoneNumber || null,
            ...(automaticallyDelivered
              ? {
                  financialRecognitionAt: paidAt.toISOString(),
                  podDelivery: {
                    ...podDelivery,
                    status: "delivered",
                    deliveredAt: podDelivery.deliveredAt || paidAt.toISOString(),
                    paidAt: podDelivery.paidAt || paidAt.toISOString(),
                    paymentConfirmedByDelivery: true,
                    autoDeliveredBy: "MPESA_EXPRESS",
                    autoDeliveredAt: paidAt.toISOString(),
                  },
                }
              : {}),
          },
        },
      });
      await applyStockRules(tx,receipt.id);
    }
  }

  if (payment.websiteOrderId) {
    const order = await tx.websiteOrder.findUniqueOrThrow({ where: { id: payment.websiteOrderId } });
    const metadata = paymentMetadata(order.metadata);
    total = toNumber(order.total);
    paidBefore = Math.max(0, toNumber(metadata.amountPaid));
    paidAfter = Math.min(total, paidBefore + amount);
    const fullyPaid = paidAfter >= total;
    const wasAwaitingPayment = order.status === "AWAITING_PAYMENT";
    await tx.websiteOrder.update({
      where: { id: order.id },
      data: {
        // A deposit/transport payment is sufficient to place a reservation;
        // only a full settlement gets the stronger PAYMENT_CONFIRMED status.
        status: fullyPaid ? "PAYMENT_CONFIRMED" : wasAwaitingPayment ? "CONFIRMED" : order.status,
        metadata: {
          ...metadata,
          amountPaid: paidAfter,
          amountPaidNow: paidAfter,
          totalOutstanding: Math.max(0, total - paidAfter),
          mpesaPaymentStatus: fullyPaid ? "SUCCESS" : "PARTIAL",
          checkoutPaymentConfirmedAt: (input.transactionAt || new Date()).toISOString(),
          lastMpesaReceiptNumber: input.receiptNumber || payment.receiptNumber || null,
          lastMpesaPaymentAt: (input.transactionAt || payment.transactionAt || new Date()).toISOString(),
          lastMpesaPayerPhone: input.phoneNumber || payment.phoneNumber || null,
        },
      },
    });
  }
  if (payment.resourceType === "SITE_VISIT" && payment.resourceId) {
    await tx.$executeRaw(Prisma.sql`
      UPDATE "SiteVisit"
      SET "paymentStatus" = 'PAID', "status" = CASE WHEN "status" IN ('PAYMENT_PENDING', 'PAYMENT_FAILED') THEN 'PENDING' ELSE "status" END, "paymentMethod" = 'MPESA_STK',
          "paymentReference" = ${input.receiptNumber || payment.receiptNumber || payment.checkoutRequestId},
          "paymentAmount" = ${amount}, "paymentPaidAt" = ${input.transactionAt || new Date()},
          "paymentVerificationStatus" = 'VERIFIED', "updatedAt" = CURRENT_TIMESTAMP
      WHERE "id" = ${payment.resourceId} AND "paymentStatus" <> 'PAID'
    `);
    await tx.$executeRaw(Prisma.sql`
      INSERT INTO "SiteVisitEvent" ("id", "siteVisitId", "eventType", "eventLabel", "eventDetail", "metadata")
      VALUES (${randomUUID()}, ${payment.resourceId}, 'MPESA_STK_CONFIRMED', 'M-Pesa STK payment confirmed',
        ${`KES ${amount.toLocaleString("en-KE")} · ${input.receiptNumber || payment.receiptNumber || "receipt pending"}`},
        ${JSON.stringify({ mpesaPaymentId: payment.id, receiptNumber: input.receiptNumber || payment.receiptNumber || null })}::jsonb)
    `);
    total = amount;
    paidBefore = 0;
    paidAfter = amount;
  }
  if (payment.resourceType === "LPP" && payment.resourceId) {
    const lppPayment = await recordLppPayment({
      lipaPolePoleId: payment.resourceId,
      amount,
      method: "MPESA",
      reference: input.receiptNumber || payment.receiptNumber || payment.transactionId || payment.checkoutRequestId,
      receivedAt: input.transactionAt || new Date(),
      notes: `Daraja M-Pesa receipt for ${payment.accountReference || "Lipa Pole Pole installment"}.`,
      status: "SUCCESS",
    }, tx);
    lppPaymentId = lppPayment.paymentId;
    total = toNumber(lppPayment.summary.agreedTotal);
    paidAfter = toNumber(lppPayment.summary.totalPaid);
    paidBefore = Math.max(0, paidAfter - amount);
  }
  if (payment.resourceType === "INSTALLATION_PROJECT" && payment.resourceId) {
    const order = await tx.order.findUniqueOrThrow({ where: { id: payment.resourceId }, include: { receipt: true } });
    const metadata = paymentMetadata(order.metadata);
    const receipt = order.receipt;
    if (!receipt) throw new Error("Installation payment reservation is missing its receipt");
    const receiptData = paymentMetadata(receipt.data);
    const projectValue = toNumber(order.totalAmount);
    paidBefore = Math.max(0, toNumber(order.paidAmount));
    paidAfter = Math.min(projectValue, paidBefore + amount);
    total = projectValue;
    const existingFlow = readReceiptProjectFlow(receiptData.projectFlow ?? metadata.projectFlow);
    const paymentTerm = String(existingFlow?.paymentTerm || metadata.installationPaymentTerm || receiptData.installationPaymentTerm || "FULL_BEFORE_INSTALLATION");
    const existingDepositPaid = Math.max(0, Number(existingFlow?.depositPaidAmount ?? 0));
    const existingBalancePaid = Math.max(0, Number(existingFlow?.balancePaidAmount ?? 0));
    const depositRequired = Math.max(0, Number(existingFlow?.depositRequiredAmount ?? 0));
    // Direct PayBill C2B payments do not carry an STK request kind. Apply the
    // first payment to the configured deposit, then apply later payments to
    // the project balance. This keeps the project ledger and customer receipt
    // in agreement.
    const isDepositPayment =
      String(metadata.installationPaymentKind || "").toUpperCase() === "DEPOSIT" ||
      (payment.channel === "C2B" && paymentTerm === "DEPOSIT_AND_BALANCE" && existingDepositPaid < depositRequired);
    const isBalancePrompt = !isDepositPayment;
    const depositApplied = isDepositPayment
      ? Math.min(amount, Math.max(0, (depositRequired || projectValue) - existingDepositPaid))
      : 0;
    const balanceApplied = Math.max(0, amount - depositApplied);
    const flow = buildReceiptProjectFlow({
      existing: existingFlow as unknown as Record<string, unknown> | null,
      stage: existingFlow?.stage || "RECEIPT_CREATED", paymentTerm, projectValue,
      depositPercent: existingFlow?.depositPercent ?? toNumber(metadata.installationDepositPercent || receiptData.installationDepositPercent),
      depositPaidAmount: isDepositPayment ? existingDepositPaid + depositApplied : existingDepositPaid,
      depositPaymentMethod: isDepositPayment ? "MPESA" : existingFlow?.depositPaymentMethod,
      depositReference: isDepositPayment ? input.receiptNumber || payment.receiptNumber : existingFlow?.depositReference,
      balancePaidAmount: isBalancePrompt ? existingBalancePaid + amount : existingBalancePaid + balanceApplied,
      balancePaymentMethod: isBalancePrompt || balanceApplied > 0 ? "MPESA" : existingFlow?.balancePaymentMethod,
      balanceReference: isBalancePrompt || balanceApplied > 0 ? input.receiptNumber || payment.receiptNumber : existingFlow?.balanceReference,
      amountPaidTotal: paidAfter,
      scheduledDate: existingFlow?.scheduledDate ?? null, postedReceiptNumber: order.orderNumber,
      internalNotes: isBalancePrompt ? "Project balance confirmed by M-Pesa Express." : "Installation booking confirmed by M-Pesa STK payment.",
      paymentNotes: isBalancePrompt ? "Project balance received by M-Pesa Express." : paymentTerm === "DEPOSIT_AND_BALANCE" ? "Deposit received by M-Pesa; balance remains due after installation." : "Full payment received by M-Pesa.",
    });
    await tx.order.update({ where: { id: order.id }, data: { paidAmount: paidAfter, paymentStatus: paidAfter >= projectValue ? "PAID" : "PARTIAL", status: "PENDING", metadata: { ...metadata, customerType: "project", installationPaymentState: "CONFIRMED", installationPaymentKind: null, installationPaymentConfirmedAt: (input.transactionAt || new Date()).toISOString(), lastMpesaReceiptNumber: input.receiptNumber || payment.receiptNumber || null, lastMpesaPayerPhone: input.phoneNumber || payment.phoneNumber || null, projectFlow: flow } } });
    const paymentDate = input.transactionAt || payment.transactionAt || new Date();
    await tx.receipt.update({ where: { id: receipt.id }, data: { data: { ...receiptData, customerType: "project", paymentDate: paymentDate.toISOString(), installationPaymentState: "CONFIRMED", installationPaymentKind: null, installationPaymentConfirmedAt: paymentDate.toISOString(), lastMpesaReceiptNumber: input.receiptNumber || payment.receiptNumber || null, lastMpesaPayerPhone: input.phoneNumber || payment.phoneNumber || null, projectFlow: flow } } });
  }
  await tx.mpesaPayment.update({ where: { id: payment.id }, data: { ...common, status: "SUCCESS" } });
  return { applied: true, paidBefore, paidAfter, total, lppPaymentId };
}

async function applyConfirmedPayment(paymentId: string, input: ConfirmedPaymentInput) {
  const result = await prisma.$transaction(async (tx) => {
    // This conditional claim makes duplicate/retried Daraja callbacks harmless:
    // only the transaction that changes PENDING can apply the accounting entry.
    const claimed = await tx.mpesaPayment.updateMany({ where: { id: paymentId, status: "PENDING" }, data: { status: "SUCCESS" } });
    if (!claimed.count) return null;
    const payment = await tx.mpesaPayment.findUnique({ where: { id: paymentId } });
    if (!payment) return null;
    const application = await applyConfirmedPaymentInTransaction(tx, payment, input);
    return { payment, application };
  });
  if (
    result?.application.applied &&
    result.payment.resourceType === "LPP" &&
    result.payment.resourceId &&
    result.application.lppPaymentId
  ) {
    await notifyLppConfirmedPayment({
      lipaPolePoleId: result.payment.resourceId,
      paymentId: result.application.lppPaymentId,
      isFullyPaid: result.application.paidAfter >= result.application.total,
    });
  }
  return result;
}

async function findReconciliationTarget(
  tx: Prisma.TransactionClient,
  target: MpesaReconciliationTarget,
): Promise<PaymentTarget | null> {
  if (target.kind === "ORDER") {
    const order = await tx.order.findUnique({
      where: { id: target.id },
      select: { id: true, orderNumber: true, totalAmount: true, paidAmount: true, customerPhone: true, status: true },
    });
    if (!order || order.status === "CANCELED") return null;
    return {
      kind: "ORDER",
      id: order.id,
      reference: order.orderNumber,
      total: toNumber(order.totalAmount),
      paid: Math.max(0, toNumber(order.paidAmount)),
      customerPhone: order.customerPhone,
      purpose: "ORDER_PAYMENT",
    };
  }

  const websiteOrder = await tx.websiteOrder.findUnique({
    where: { id: target.id },
    select: { id: true, orderRef: true, total: true, customerPhone: true, metadata: true, status: true },
  });
  if (!websiteOrder || websiteOrder.status === "CANCELLED") return null;
  const metadata = paymentMetadata(websiteOrder.metadata);
  return {
    kind: "WEBSITE_ORDER",
    id: websiteOrder.id,
    reference: websiteOrder.orderRef,
    total: toNumber(websiteOrder.total),
    paid: Math.max(0, toNumber(metadata.amountPaid)),
    dueNow: Math.max(0, toNumber(metadata.amountDueNow) || toNumber(websiteOrder.total)),
    customerPhone: websiteOrder.customerPhone,
    purpose: "ORDER_PAYMENT",
    awaitingPayment: websiteOrder.status === "AWAITING_PAYMENT",
    paymentAccessToken: typeof metadata.paymentAccessToken === "string" ? metadata.paymentAccessToken : null,
  };
}

/**
 * Atomically links an unmatched C2B receipt and applies its original ledger
 * amount through the same accounting function used by automatic matching.
 */
export async function reconcileUnmatchedMpesaPayment(input: {
  paymentId: string;
  target: MpesaReconciliationTarget;
  actorId: string;
}) {
  const result = await prisma.$transaction(async (tx) => {
    const payment = await tx.mpesaPayment.findUnique({ where: { id: input.paymentId } });
    if (!payment) throw new Error("M-Pesa payment was not found");
    if (payment.channel !== "C2B" || payment.status !== "UNMATCHED") {
      throw new Error("Only unmatched C2B payments can be reconciled");
    }

    const target = await findReconciliationTarget(tx, input.target);
    if (!target) throw new Error("The selected order is unavailable or cancelled");
    const amount = toNumber(payment.amount ?? payment.requestedAmount);
    if (amount <= 0) throw new Error("This M-Pesa payment has no positive amount to apply");

    // This conditional write is the transaction claim. A concurrent click sees
    // zero affected rows and cannot increment the order a second time.
    const claimed = await tx.mpesaPayment.updateMany({
      where: { id: payment.id, status: "UNMATCHED" },
      data: {
        status: "PENDING",
        ...(target.kind === "ORDER" ? { orderId: target.id, websiteOrderId: null } : { websiteOrderId: target.id, orderId: null }),
      },
    });
    if (claimed.count !== 1) throw new Error("This M-Pesa payment has already been reconciled");

    const linkedPayment: MpesaPayment = {
      ...payment,
      status: "PENDING",
      orderId: target.kind === "ORDER" ? target.id : null,
      websiteOrderId: target.kind === "WEBSITE_ORDER" ? target.id : null,
    };
    const application = await applyConfirmedPaymentInTransaction(tx, linkedPayment, {
      amount,
      receiptNumber: payment.receiptNumber,
      transactionId: payment.transactionId,
      phoneNumber: payment.phoneNumber,
      transactionAt: payment.transactionAt,
      resultCode: payment.resultCode,
      resultDescription: `Manually reconciled by finance operations. ${payment.resultDescription || "Original PayBill payment had no automatic match."}`,
      payload: payment.callbackPayload,
      preserveCallbackPayload: true,
    });
    if (!application.applied) throw new Error("This M-Pesa payment could not be applied");

    await tx.actionLog.create({
      data: {
        actorId: input.actorId,
        entity: "MpesaPayment",
        entityId: payment.id,
        action: "RECONCILE_UNMATCHED_C2B",
        before: jsonValue({
          status: payment.status,
          accountReference: payment.accountReference,
          amount,
          transactionId: payment.transactionId,
          receiptNumber: payment.receiptNumber,
        }),
        after: jsonValue({
          status: "SUCCESS",
          targetKind: target.kind,
          targetId: target.id,
          targetReference: target.reference,
          paidBefore: application.paidBefore,
          paidAfter: application.paidAfter,
          total: application.total,
        }),
      },
    });

    return {
      paymentId: payment.id,
      targetKind: target.kind,
      targetId: target.id,
      targetReference: target.reference,
      amount,
      paidBefore: application.paidBefore,
      paidAfter: application.paidAfter,
      balance: Math.max(0, application.total - application.paidAfter),
      websiteOrderId: target.kind === "WEBSITE_ORDER" ? target.id : null,
      receiptNumber: payment.receiptNumber,
      payerPhone: payment.phoneNumber,
    };
  });
  if (result.websiteOrderId) {
    await notifyConfirmedWebsiteOrder({
      websiteOrderId: result.websiteOrderId,
      receiptNumber: result.receiptNumber,
      paymentAmount: result.amount,
      payerPhone: result.payerPhone,
    });
  }
  const { websiteOrderId: _websiteOrderId, receiptNumber: _receiptNumber, payerPhone: _payerPhone, ...publicResult } = result;
  return publicResult;
}

export async function handleStkCallback(payload: unknown) {
  const body = readObject(payload);
  const callback = readObject(readObject(body.Body).stkCallback);
  const checkoutRequestId = String(callback.CheckoutRequestID || "").trim();
  const merchantRequestId = String(callback.MerchantRequestID || "").trim();
  const resultCode = Number(callback.ResultCode);
  const resultDescription = String(callback.ResultDesc || "").trim() || null;
  if (!checkoutRequestId) return;
  console.info("[mpesa] STK callback received", {
    checkoutRequestId,
    merchantRequestId: merchantRequestId || null,
    resultCode: Number.isFinite(resultCode) ? resultCode : null,
    resultDescription,
  });
  const payment = await prisma.mpesaPayment.findUnique({ where: { checkoutRequestId } });
  if (!payment) {
    await prisma.mpesaPayment.create({ data: { channel: "STK", status: "UNMATCHED", checkoutRequestId, merchantRequestId: merchantRequestId || null, resultCode: Number.isFinite(resultCode) ? resultCode : null, resultDescription, callbackPayload: jsonValue(payload) } }).catch(() => undefined);
    console.warn("[mpesa] STK callback had no initiation ledger record", { checkoutRequestId, merchantRequestId: merchantRequestId || null });
    return;
  }
  if (resultCode === 0) {
    const metadata = parseStkMetadata(callback);
    // When the C2B confirmation won the delivery race, it owns the globally
    // unique Safaricom receipt and has already applied the funds.  Correlate
    // this STK callback to that row instead of attempting a second ledger
    // receipt or a second order increment.
    if (payment.status === "PENDING" && metadata.receiptNumber) {
      const correlated = await correlatePendingStkWithConfirmedC2b(payment.id, payload, metadata.receiptNumber);
      if (correlated) return;
    }
    if (payment.status === "SUCCESS" && !payment.receiptNumber) {
      // A status-poll recovery may have correlated the C2B notification
      // before Daraja retried this STK callback. Keep the raw STK callback for
      // auditability without duplicating the C2B receipt or applying money.
      await prisma.mpesaPayment.update({
        where: { id: payment.id },
        data: {
          resultCode,
          resultDescription: `STK callback confirmed; ${payment.resultDescription || "payment was already confirmed"}`,
          callbackPayload: jsonValue({
            correlation: readObject(readObject(payment.callbackPayload).correlation),
            initiation: readObject(payment.callbackPayload).initiation || payment.callbackPayload || {},
            stkCallback: payload,
          }),
        },
      });
      return;
    }
    const confirmation = await applyConfirmedPayment(payment.id, { ...metadata, phoneNumber: normalizeDarajaPhone(metadata.phoneNumber || "") || payment.phoneNumber, resultCode, resultDescription, payload });
    console.info("[mpesa] STK callback ledger result", {
      paymentId: payment.id,
      checkoutRequestId,
      applied: Boolean(confirmation?.application.applied),
      amount: metadata.amount,
      mpesaReceipt: metadata.receiptNumber,
      resourceType: payment.resourceType,
      orderId: payment.orderId,
    });
    if (confirmation?.application.applied && confirmation.payment.websiteOrderId) {
      await notifyConfirmedWebsiteOrder({
        websiteOrderId: confirmation.payment.websiteOrderId,
        receiptNumber: metadata.receiptNumber,
        paymentAmount: metadata.amount,
        payerPhone: normalizeDarajaPhone(metadata.phoneNumber || "") || confirmation.payment.phoneNumber,
      });
    }
    if (confirmation?.application.applied && confirmation.payment.orderId) await finalizeConfirmedPosExpressReceipt(confirmation.payment.orderId);
    if (confirmation?.application.applied && confirmation.payment.resourceType === "SITE_VISIT" && confirmation.payment.resourceId) await notifyConfirmedSiteVisit(confirmation.payment.resourceId);
    if (confirmation?.application.applied && confirmation.payment.resourceType === "INSTALLATION_PROJECT" && confirmation.payment.resourceId) await notifyConfirmedInstallationProject(confirmation.payment.resourceId, metadata.receiptNumber, normalizeDarajaPhone(metadata.phoneNumber || "") || confirmation.payment.phoneNumber);
    return;
  }
  // A C2B notification may already have safely confirmed this PayBill STK
  // payment. A late negative/retry callback must never downgrade it.
  if (payment.status === "SUCCESS") return;
  await prisma.mpesaPayment.update({
    where: { id: payment.id },
    data: { status: resultCode === 1032 ? "CANCELLED" : "FAILED", resultCode: Number.isFinite(resultCode) ? resultCode : null, resultDescription, callbackPayload: jsonValue(payload) },
  });
  console.info("[mpesa] STK attempt closed", {
    paymentId: payment.id,
    checkoutRequestId,
    status: resultCode === 1032 ? "CANCELLED" : "FAILED",
    resultCode: Number.isFinite(resultCode) ? resultCode : null,
  });
  await markStkResourcePaymentFailed(payment);
}

export async function handleC2bConfirmation(payload: unknown) {
  const body = readC2bConfirmationBody(payload);
  const transactionId = c2bTransactionCode(body);
  const receiptNumber = transactionId || null;
  if (!transactionId) return;
  // C2B confirmation callbacks are retried.  The Safaricom code is the
  // global idempotency key, so all deliveries update/reuse one settlement
  // row instead of creating a second payment or a code-less STK substitute.
  const existing = await prisma.mpesaPayment.findUnique({ where: { transactionId } })
    // A legacy C2B import may have retained the code only as `receiptNumber`.
    // Locate and complete that same immutable settlement rather than creating
    // a duplicate when Safaricom retries its callback.
    ?? await prisma.mpesaPayment.findFirst({ where: { receiptNumber } });
  if (existing) {
    if (existing.channel === "C2B" && (!existing.transactionId || !existing.receiptNumber)) {
      await prisma.mpesaPayment.update({
        where: { id: existing.id },
        data: {
          transactionId: existing.transactionId || transactionId,
          receiptNumber: existing.receiptNumber || receiptNumber,
          callbackPayload: jsonValue(payload),
        },
      });
    }
    return;
  }
  const reference = String(body.BillRefNumber || "").trim();
  // Manual PayBill payments normally target orders/invoices. LPP accounts are
  // also a valid customer-facing reference and use the same atomic ledger
  // application path as their STK installments.
  const amount = toNumber(body.TransAmount);
  const transactionAt = parseDarajaTransactionDate(String(body.TransTime || ""));
  const phoneNumber = normalizeDarajaPhone(String(body.MSISDN || "")) || null;
  const payerName = payerNameFromMpesaPayload(payload);
  const referenceTarget = await findPaymentTarget(reference) ?? await findLppPaymentTarget(reference) ?? await findInstallationProjectC2bTarget(reference);
  const promptTarget = referenceTarget ? null : await findRecentPaybillPromptTarget({ amount, transactionAt, accountReference: reference, payerName });
  const amountTarget = referenceTarget || promptTarget ? null : await findRecentUniquePaybillAmountTarget({ amount, transactionAt });
  const nameTarget = referenceTarget || promptTarget || amountTarget ? null : await findRecentPaybillReceiptTarget({ amount, transactionAt, payerName });
  const target = referenceTarget ?? promptTarget ?? amountTarget ?? nameTarget;
  const matchDescription = referenceTarget
    ? "C2B payment received"
    : promptTarget
      ? "C2B payment received; matched by PayBill account prompt."
    : amountTarget
      ? "C2B payment received; matched by unique exact amount and time."
    : nameTarget
      ? "C2B payment received; matched by customer name, amount and time."
      : "Could not match BillRefNumber to a Betech order or invoice";
  const payment = await prisma.mpesaPayment.create({
    data: {
      channel: "C2B",
      status: target ? "PENDING" : "UNMATCHED",
      ...(target?.kind === "ORDER" ? { orderId: target.id } : target?.kind === "WEBSITE_ORDER" ? { websiteOrderId: target.id } : target ? { resourceType: target.kind, resourceId: target.id, purpose: target.purpose } : {}),
      accountReference: reference || null,
      amount,
      phoneNumber,
      receiptNumber,
      transactionId,
      transactionAt,
      resultCode: 0,
      resultDescription: matchDescription,
      callbackPayload: jsonValue(payload),
    },
  }).catch(async (error) => {
    if ((error as { code?: string }).code === "P2002") return null;
    throw error;
  });
  if (!payment) return;
  if (!target) {
    // A direct PayBill payment is real money even when its account reference
    // cannot be linked automatically. Send the same operations number used
    // by the normal POS payment notification, but never describe this as a
    // completed order payment.
    await sendTransactionalSms(
      "0722151083",
      `BETECH PAYMENT ALERT: KSh ${amount.toLocaleString("en-KE")} received. Account reference: ${reference || "Not provided"}. M-Pesa code: ${receiptNumber || "Not provided"}. This payment is not yet linked to a Betech receipt or order.`,
    ).catch((error) => console.error("[mpesa] unmatched Paybill operations SMS failed", error));
    return;
  }
  const confirmation = await applyConfirmedPayment(payment.id, { amount, receiptNumber, transactionId, phoneNumber, transactionAt, resultCode: 0, resultDescription: matchDescription, payload });
  if (confirmation?.application.applied && confirmation.payment.websiteOrderId) {
    await notifyConfirmedWebsiteOrder({
      websiteOrderId: confirmation.payment.websiteOrderId,
      receiptNumber,
      paymentAmount: amount,
      payerPhone: phoneNumber,
    });
  }
  if (confirmation?.application.applied && confirmation.payment.orderId) await finalizeConfirmedPosExpressReceipt(confirmation.payment.orderId);
  if (confirmation?.application.applied && confirmation.payment.resourceType === "INSTALLATION_PROJECT" && confirmation.payment.resourceId) {
    await notifyConfirmedInstallationProject(confirmation.payment.resourceId, receiptNumber, phoneNumber);
  }
  // C2B is a real confirmation for PayBill STK too.  A matching pending STK
  // request becomes successful here, but only the C2B row above applies its
  // amount to the order.  Receipt numbers stay unique to the C2B ledger row.
  const c2b = await prisma.mpesaPayment.findUnique({ where: { id: payment.id } });
  if (!c2b || c2b.status !== "SUCCESS") return;
  const candidates = await prisma.mpesaPayment.findMany({
    where: {
      channel: "STK",
      status: "PENDING",
      accountReference: { equals: c2b.accountReference || "", mode: "insensitive" },
      requestedAmount: c2b.amount,
      ...(c2b.phoneNumber ? { phoneNumber: c2b.phoneNumber } : {}),
      createdAt: {
        gte: new Date(c2b.createdAt.getTime() - STK_C2B_CORRELATION_WINDOW_MS),
        lte: new Date(c2b.createdAt.getTime() + 2 * 60 * 1000),
      },
      ...paymentTargetWhere(c2b),
    },
    orderBy: { createdAt: "desc" },
    take: 1,
  });
  const stk = candidates[0];
  if (!stk) return;
  // Reuse the inner correlation guard, which re-reads both rows and claims
  // the PENDING STK state atomically.
  await correlatePendingStkWithConfirmedC2b(stk.id);
}

/**
 * Repairs only recent, coded C2B payments that were left unmatched before
 * Paybill first-name prompts were recognised. The conditional claim and the
 * unique-candidate lookup keep this safe to run repeatedly from Finance.
 */
export async function recoverRecentPaybillPromptMatches(limit = 100) {
  const payments = await prisma.mpesaPayment.findMany({
    where: {
      channel: "C2B",
      status: "UNMATCHED",
      transactionId: { not: null },
      createdAt: { gte: new Date(Date.now() - 24 * 60 * 60 * 1000) },
    },
    orderBy: { createdAt: "asc" },
    take: Math.max(1, Math.min(limit, 250)),
  });
  let recovered = 0;
  for (const payment of payments) {
    const promptTarget = await findRecentPaybillPromptTarget({
      amount: toNumber(payment.amount),
      transactionAt: payment.transactionAt,
      accountReference: payment.accountReference || "",
      payerName: payerNameFromMpesaPayload(payment.callbackPayload),
    });
    const amountTarget = promptTarget ? null : await findRecentUniquePaybillAmountTarget({
      amount: toNumber(payment.amount),
      transactionAt: payment.transactionAt,
    });
    const nameTarget = promptTarget || amountTarget ? null : await findRecentPaybillReceiptTarget({
      amount: toNumber(payment.amount),
      transactionAt: payment.transactionAt,
      payerName: payerNameFromMpesaPayload(payment.callbackPayload),
    });
    const target = promptTarget ?? amountTarget ?? nameTarget;
    if (!target || target.kind !== "ORDER") continue;
    const resultDescription = promptTarget
      ? "C2B payment received; matched by PayBill account prompt."
      : amountTarget
        ? "C2B payment received; matched by unique exact amount and time."
        : "C2B payment received; matched by customer name, amount and time.";
    const claimed = await prisma.mpesaPayment.updateMany({
      where: { id: payment.id, status: "UNMATCHED" },
      data: {
        status: "PENDING",
        orderId: target.id,
        websiteOrderId: null,
        resultDescription,
      },
    });
    if (claimed.count !== 1) continue;
    const confirmation = await applyConfirmedPayment(payment.id, {
      amount: toNumber(payment.amount),
      receiptNumber: payment.receiptNumber,
      transactionId: payment.transactionId,
      phoneNumber: payment.phoneNumber,
      transactionAt: payment.transactionAt,
      resultCode: 0,
      resultDescription,
      payload: payment.callbackPayload,
      preserveCallbackPayload: true,
    });
    if (confirmation?.application.applied) {
      recovered += 1;
      await finalizeConfirmedPosExpressReceipt(target.id);
    }
  }
  return recovered;
}

export async function canAcceptC2bReference(reference: string) {
  return Boolean(await findPaymentTarget(reference) ?? await findLppPaymentTarget(reference) ?? await findInstallationProjectC2bTarget(reference));
}

export function isExpectedC2bPaybill(payload: unknown) {
  const body = readC2bConfirmationBody(payload);
  const supplied = String(body.BusinessShortCode || body.ShortCode || "").trim();
  // Older Daraja validation payloads occasionally omit this field. In that
  // case the registered URL itself is the routing boundary.
  return !supplied || supplied === MPESA_C2B_PAYBILL;
}
