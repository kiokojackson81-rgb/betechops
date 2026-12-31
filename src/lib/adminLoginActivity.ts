import { createHash } from "crypto";
import { prisma } from "@/lib/prisma";

export const DEVICE_COOKIE = "admin_trusted_device";
export const hashDeviceToken = (token: string) => createHash("sha256").update(token).digest("hex");

export async function recordAdminLogin(userId: string, outcome: "SUCCESS" | "FAILURE", method: string, headers: Record<string, unknown>) {
  try {
    const cookie = String(headers.cookie || "");
    const token = cookie.split(";").map((part) => part.trim()).find((part) => part.startsWith(`${DEVICE_COOKIE}=`))?.slice(DEVICE_COOKIE.length + 1);
    const device = token && /^[a-f0-9]{64}$/.test(token) ? await prisma.adminTrustedDevice.findFirst({ where: { userId, tokenHash: hashDeviceToken(token) } }) : null;
    if (device && outcome === "SUCCESS") await prisma.adminTrustedDevice.update({ where: { id: device.id }, data: { lastSeenAt: new Date() } });
    await prisma.adminLoginActivity.create({ data: {
      userId, outcome, method, trusted: Boolean(device),
      ipAddress: String(headers["x-forwarded-for"] || headers["x-real-ip"] || "").split(",")[0].trim().slice(0, 100) || null,
      userAgent: String(headers["user-agent"] || "").slice(0, 500) || null,
    } });
  } catch (error) {
    console.error("[admin-login-activity] Failed to record activity", error);
  }
}
