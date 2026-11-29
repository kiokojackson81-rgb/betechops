import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/api";

export async function GET(req: Request) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR"]);
  if (!auth.ok) return auth.res;

  try {
    const url = new URL(req.url);
    const q = (url.searchParams.get("q") || "").trim();
    const users = await prisma.user.findMany({
      where: {
        isActive: true,
        ...(q ? { OR: [
          { name: { contains: q, mode: "insensitive" } },
          { email: { contains: q, mode: "insensitive" } },
        ] } : {}),
      },
      take: 50,
      select: { id: true, name: true, email: true },
    });

    return NextResponse.json(users);
  } catch {
    return NextResponse.json({ error: "search_failed" }, { status: 500 });
  }
}
