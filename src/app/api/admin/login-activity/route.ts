import { NextResponse, type NextRequest } from "next/server";
import { randomBytes } from "crypto";
import bcrypt from "bcryptjs";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { DEVICE_COOKIE, hashDeviceToken } from "@/lib/adminLoginActivity";

async function admin() {
  const session = await auth();
  const email = (session?.user as { email?: string | null } | undefined)?.email?.toLowerCase();
  if (!email) return null;
  return prisma.user.findFirst({ where: { email, role: "ADMIN", isActive: true }, select: { id: true, password: true } });
}

function sameOrigin(req: NextRequest) {
  const origin = req.headers.get("origin");
  if (!origin) return false;
  try { return new URL(origin).host === req.headers.get("host"); } catch { return false; }
}

export async function GET(req: NextRequest) {
  const user = await admin();
  if (!user) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const token = req.cookies.get(DEVICE_COOKIE)?.value || "";
  const [activity, devices] = await Promise.all([
    prisma.adminLoginActivity.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" }, take: 100 }),
    prisma.adminTrustedDevice.findMany({ where: { userId: user.id }, orderBy: { createdAt: "desc" } }),
  ]);
  return NextResponse.json({ activity, devices: devices.map(({ tokenHash, ...device }) => ({ ...device, current: Boolean(token) && tokenHash === hashDeviceToken(token) })) }, { headers: { "Cache-Control": "no-store" } });
}

export async function POST(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const user = await admin();
  if (!user) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  if (!user.password || typeof body.password !== "string" || !(await bcrypt.compare(body.password, user.password))) return NextResponse.json({ error: "Password is incorrect or unavailable." }, { status: 400 });
  const label = String(body.label || "").trim().slice(0, 80);
  if (!label) return NextResponse.json({ error: "Enter a device name." }, { status: 400 });
  const oldToken = req.cookies.get(DEVICE_COOKIE)?.value;
  const token = randomBytes(32).toString("hex");
  await prisma.$transaction(async (tx) => {
    if (oldToken) await tx.adminTrustedDevice.deleteMany({ where: { userId: user.id, tokenHash: hashDeviceToken(oldToken) } });
    await tx.adminTrustedDevice.create({ data: { userId: user.id, label, tokenHash: hashDeviceToken(token), userAgent: req.headers.get("user-agent")?.slice(0, 500) } });
  });
  const response = NextResponse.json({ ok: true });
  response.cookies.set(DEVICE_COOKIE, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 60 * 60 * 24 * 365 });
  return response;
}

export async function DELETE(req: NextRequest) {
  if (!sameOrigin(req)) return NextResponse.json({ error: "Invalid origin" }, { status: 403 });
  const user = await admin();
  if (!user) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await req.json().catch(() => ({}));
  const device = await prisma.adminTrustedDevice.findFirst({ where: { id: String(body.id || ""), userId: user.id } });
  if (!device) return NextResponse.json({ error: "Device not found" }, { status: 404 });
  await prisma.adminTrustedDevice.delete({ where: { id: device.id } });
  const response = NextResponse.json({ ok: true });
  const token = req.cookies.get(DEVICE_COOKIE)?.value;
  if (token && hashDeviceToken(token) === device.tokenHash) response.cookies.delete(DEVICE_COOKIE);
  return response;
}
