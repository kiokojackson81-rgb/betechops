import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export async function GET() {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  if (process.env.NAIROBI_STOCK_ALLOCATION_ENABLED !== "true" && !process.env.NAIROBI_STOCK_PILOT_RECEIPT) return NextResponse.json({ error: "Nairobi stock allocation is not enabled yet." }, { status: 503 });
  const branch = await prisma.shop.findFirst({ where: { platform: "POS", isActive: true, OR: [{ name: { contains: "Nairobi", mode: "insensitive" } }, { location: { contains: "Nairobi", mode: "insensitive" } }] }, select: { id: true, name: true }, orderBy: { createdAt: "asc" } });
  if (!branch) return NextResponse.json({ error: "Nairobi stock branch is unavailable." }, { status: 404 });
  return NextResponse.json({ branch }, { headers: { "Cache-Control": "private, no-store" } });
}
