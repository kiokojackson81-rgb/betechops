import {
  hasVerifiedPaybillSettlement,
  isMpesaExpressPaymentMethod,
} from "@/lib/mpesaPaymentTick";

const directPaybillSettlement = {
  channel: "C2B",
  status: "SUCCESS",
  transactionId: "ULFEU6NLNF",
  resultDescription: "C2B payment received",
  orderId: "pos-68124",
};

describe("shared M-Pesa payment tick eligibility", () => {
  it("accepts a linked, coded direct C2B Paybill settlement even when it is partial", () => {
    expect(hasVerifiedPaybillSettlement([
      { channel: "STK", status: "SUCCESS", transactionId: null, resultDescription: "STK confirmation event", orderId: "pos-68124" },
      directPaybillSettlement,
    ], { orderId: "pos-68124" })).toBe(true);
  });

  it("does not accept an STK event, fallback match, or a settlement linked elsewhere; an approved manual reconciliation qualifies", () => {
    expect(hasVerifiedPaybillSettlement([{ ...directPaybillSettlement, channel: "STK" }], { orderId: "pos-68124" })).toBe(false);
    expect(hasVerifiedPaybillSettlement([{ ...directPaybillSettlement, resultDescription: "Auto-matched PayBill payment: exact amount, normalized customer name, and receipt created within 20 minutes." }], { orderId: "pos-68124" })).toBe(false);
    expect(hasVerifiedPaybillSettlement([{ ...directPaybillSettlement, resultDescription: "Manually reconciled by finance operations. Original PayBill payment had no automatic match." }], { orderId: "pos-68124" })).toBe(true);
    expect(hasVerifiedPaybillSettlement([{ ...directPaybillSettlement, orderId: "another-order" }], { orderId: "pos-68124" })).toBe(false);
    expect(hasVerifiedPaybillSettlement([{
      ...directPaybillSettlement,
      orderId: null,
      resultDescription: "Could not match BillRefNumber to a Betech order or invoice",
    }], { orderId: "pos-68124" })).toBe(false);
  });

  it("keeps M-Pesa Express automatically verified", () => {
    expect(isMpesaExpressPaymentMethod("M-Pesa Express")).toBe(true);
  });

  it("accepts a uniquely linked exact-amount/time Paybill settlement", () => {
    expect(hasVerifiedPaybillSettlement([{
      ...directPaybillSettlement,
      resultDescription: "C2B payment received; matched by unique exact amount and time.",
    }], { orderId: "pos-68124" })).toBe(true);
  });

  it("accepts a code-less linked STK confirmation only with its unique checkout, KSh 1 tolerance and 20-minute window", () => {
    expect(hasVerifiedPaybillSettlement([{
      channel: "STK",
      status: "SUCCESS",
      transactionId: null,
      checkoutRequestId: "ws_CO_unique_checkout",
      amount: 19_999,
      transactionAt: "2026-12-17T08:10:00.000Z",
      resultDescription: "C2B payment received; matched by PayBill account prompt.",
      orderId: "pos-68124",
    }], {
      orderId: "pos-68124",
      expectedAmount: 20_000,
      receiptCreatedAt: "2026-12-17T08:00:00.000Z",
    })).toBe(true);
  });

  it("uses the immutable linked ledger-row ID when an older confirmation has no checkout ID", () => {
    expect(hasVerifiedPaybillSettlement([{
      channel: "STK", status: "SUCCESS", transactionId: null, id: "ledger-row-adan",
      amount: 22_000, transactionAt: "2026-12-16T09:13:00.000Z",
      resultDescription: "C2B payment received", orderId: "adan-order",
    }], {
      orderId: "adan-order", expectedAmount: 22_000, receiptCreatedAt: "2026-12-16T09:20:00.000Z",
    })).toBe(true);
  });
});
