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

  it("does not accept an STK event, fallback match, manual match, or a settlement linked elsewhere", () => {
    expect(hasVerifiedPaybillSettlement([{ ...directPaybillSettlement, channel: "STK" }], { orderId: "pos-68124" })).toBe(false);
    expect(hasVerifiedPaybillSettlement([{ ...directPaybillSettlement, resultDescription: "Auto-matched PayBill payment: exact amount, normalized customer name, and receipt created within 20 minutes." }], { orderId: "pos-68124" })).toBe(false);
    expect(hasVerifiedPaybillSettlement([{ ...directPaybillSettlement, resultDescription: "Manually reconciled by finance operations. Original PayBill payment had no automatic match." }], { orderId: "pos-68124" })).toBe(false);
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
});
