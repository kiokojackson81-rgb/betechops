import { isWebsiteOrderPaymentVerified } from "@/lib/websiteOrderPaymentTick";

const settlement = {
  channel: "C2B",
  status: "SUCCESS",
  transactionId: "ULFEU6NLNF",
  resultDescription: "C2B payment received",
  websiteOrderId: "website-76885",
};

describe("website order payment tick", () => {
  it("verifies the linked partial Paybill settlement without requiring the receipt total", () => {
    expect(isWebsiteOrderPaymentVerified({
      id: "website-76885",
      paymentMethod: "M-Pesa Paybill",
      mpesaPayments: [
        { channel: "STK", status: "SUCCESS", transactionId: null, resultDescription: "STK confirmation event", websiteOrderId: "website-76885" },
        settlement,
      ],
    })).toBe(true);
  });

  it("does not verify fallback, STK-only, or missing-code Paybill rows", () => {
    expect(isWebsiteOrderPaymentVerified({
      id: "website-76885",
      paymentMethod: "M-Pesa Paybill",
      mpesaPayments: [{ ...settlement, resultDescription: "Auto-matched PayBill payment: exact amount, normalized customer name, and receipt created within 20 minutes." }],
    })).toBe(false);
    expect(isWebsiteOrderPaymentVerified({
      id: "website-76885",
      paymentMethod: "M-Pesa Paybill",
      mpesaPayments: [{ ...settlement, channel: "STK" }],
    })).toBe(false);
  });

  it("verifies every saved M-Pesa Express order", () => {
    expect(isWebsiteOrderPaymentVerified({ id: "express-order", paymentMethod: "M-Pesa Express", mpesaPayments: [] })).toBe(true);
  });
});
