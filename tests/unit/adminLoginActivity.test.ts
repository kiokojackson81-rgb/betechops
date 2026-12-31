import { hashDeviceToken, recordAdminLogin } from "../../src/lib/adminLoginActivity";
import { prisma } from "../../src/lib/prisma";

jest.mock("../../src/lib/prisma", () => ({ prisma: {
  adminTrustedDevice: { findFirst: jest.fn(), update: jest.fn() },
  adminLoginActivity: { create: jest.fn() },
} }));

beforeEach(() => jest.clearAllMocks());

test("recognises only a device belonging to the administrator and records no token", async () => {
  const token = "a".repeat(64);
  (prisma.adminTrustedDevice.findFirst as jest.Mock).mockResolvedValue({ id: "device" });
  await recordAdminLogin("admin-1", "SUCCESS", "Password", { cookie: `admin_trusted_device=${token}`, "x-forwarded-for": "192.0.2.1, 192.0.2.2" });
  expect(prisma.adminTrustedDevice.findFirst).toHaveBeenCalledWith({ where: { userId: "admin-1", tokenHash: hashDeviceToken(token) } });
  expect(prisma.adminTrustedDevice.update).toHaveBeenCalled();
  const data = (prisma.adminLoginActivity.create as jest.Mock).mock.calls[0][0].data;
  expect(data).toMatchObject({ trusted: true, ipAddress: "192.0.2.1", outcome: "SUCCESS" });
  expect(JSON.stringify(data)).not.toContain(token);
});

test("unrecognised browser failure is recorded without a device update", async () => {
  await recordAdminLogin("admin-1", "FAILURE", "Password", { cookie: "admin_trusted_device=invalid" });
  expect(prisma.adminTrustedDevice.findFirst).not.toHaveBeenCalled();
  expect(prisma.adminTrustedDevice.update).not.toHaveBeenCalled();
  expect(prisma.adminLoginActivity.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ trusted: false, outcome: "FAILURE" }) }));
});
