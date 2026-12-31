jest.mock("server-only", () => ({}), { virtual: true });
jest.mock("@/lib/api", () => ({ requireRole: jest.fn() }));
jest.mock("@/lib/prisma", () => ({ prisma: { commissioningSession: { findUnique: jest.fn() }, warrantyCertificate: { findFirst: jest.fn() } } }));
jest.mock("@/lib/warrantyCertificates", () => ({ issueWarrantyCertificate: jest.fn() }));
jest.mock("@vercel/blob", () => ({ put: jest.fn() }));
import { requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { issueWarrantyCertificate } from "@/lib/warrantyCertificates";
import { POST } from "@/app/api/receipts/[id]/commissioning/correction/route";

const updatedAt = "2026-12-31T07:00:00.000Z";
const context = { params: Promise.resolve({ id: "receipt" }) };
const body = { updatedAt, reason: "Correct serial", equipment: { inverterSerial: "NEW123" }, evidence: {}, additionalEquipment: [], systemEquipment: [] };
const request = (payload: unknown) => new Request("https://example.com/api/receipts/receipt/commissioning/correction", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) });

beforeEach(() => {
  jest.clearAllMocks();
  (requireRole as jest.Mock).mockResolvedValue({ ok: true, session: { user: { id: "admin", name: "Admin" } } });
  (prisma.commissioningSession.findUnique as jest.Mock).mockResolvedValue({ id: "session", status: "ISSUED", updatedAt: new Date(updatedAt), data: { equipment: { inverterSerial: "OLD", panelBrand: "PanelCo" }, signatures: { customer: "signed" }, evidence: {} } });
  (prisma.warrantyCertificate.findFirst as jest.Mock).mockResolvedValue(null);
  (issueWarrantyCertificate as jest.Mock).mockResolvedValue({ certificate: { certificateNo: "WC-2" } });
});

test("corrects equipment without accepting changes to signatures and uses one document reissue", async () => {
  const response = await POST(request({ ...body, signatures: { customer: "forged" } }), context);
  expect(response.status).toBe(200);
  expect(issueWarrantyCertificate).toHaveBeenCalledWith(expect.objectContaining({ reissue: true, expectedUpdatedAt: updatedAt, correctionData: expect.objectContaining({ equipment: { inverterSerial: "NEW123", panelBrand: "PanelCo" }, signatures: { customer: "signed" } }) }));
});

test("rejects stale edits and does not regenerate documents", async () => {
  const response = await POST(request({ ...body, updatedAt: "2026-12-30T07:00:00.000Z" }), context);
  expect(response.status).toBe(409);
  expect(issueWarrantyCertificate).not.toHaveBeenCalled();
});

test("rejects arbitrary new image URLs", async () => {
  const response = await POST(request({ ...body, evidence: { panelLabel: [{ url: "https://example.com/image.jpg" }] } }), context);
  expect(response.status).toBe(400);
  expect(issueWarrantyCertificate).not.toHaveBeenCalled();
});
