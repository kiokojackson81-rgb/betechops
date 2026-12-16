import { mpesaPaymentMatchStatus } from "@/lib/mpesaPaymentMatch";

describe("mpesaPaymentMatchStatus", () => {
  it("identifies a successful order-linked settlement as matched by reference", () => {
    expect(mpesaPaymentMatchStatus({
      status: "SUCCESS",
      resultDescription: "C2B payment received",
      orderId: "order-1",
    })).toBe("MATCHED_BY_REFERENCE");
  });

  it("keeps fallback and manually reconciled payments out of reference matching", () => {
    expect(mpesaPaymentMatchStatus({
      status: "SUCCESS",
      resultDescription: "Auto-matched PayBill payment: exact amount, normalized customer name, and receipt created within 20 minutes.",
      orderId: "order-1",
    })).toBe("AUTO_MATCHED");
    expect(mpesaPaymentMatchStatus({
      status: "SUCCESS",
      resultDescription: "Manually reconciled by finance operations. Original PayBill payment had no automatic match.",
      orderId: "order-1",
    })).toBe("MANUALLY_RECONCILED");
  });

  it("labels the unique exact amount/time path separately", () => {
    expect(mpesaPaymentMatchStatus({
      status: "SUCCESS",
      resultDescription: "C2B payment received; matched by unique exact amount and time.",
      orderId: "order-1",
    })).toBe("MATCHED_BY_UNIQUE_AMOUNT");
  });
});
