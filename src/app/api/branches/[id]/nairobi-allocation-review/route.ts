import { NextResponse } from "next/server";
import { z } from "zod";
import { requireRoleOrBenjamin } from "@/lib/api";
import { prisma } from "@/lib/prisma";

async function access(shopId: string) {
  const auth = await requireRoleOrBenjamin(["ADMIN", "SUPERVISOR"]);
  if (!auth.ok) return auth;
  if (auth.role !== "ADMIN" && process.env.NAIROBI_STOCK_ALLOCATION_ENABLED !== "true") return { ok: false as const, res: NextResponse.json({ error: "Admin review required" }, { status: 403 }) };
  const actorId = (auth.session?.user as { id?: string } | undefined)?.id;
  if (!actorId) return { ok: false as const, res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  const shop = await prisma.shop.findFirst({ where: { id: shopId, platform: "POS", isActive: true }, select: { name: true, location: true } });
  if (!shop || !/nairobi/i.test(`${shop.name} ${shop.location || ""}`)) return { ok: false as const, res: NextResponse.json({ error: "Nairobi branch not found" }, { status: 404 }) };
  if (auth.isBenjamin && auth.role !== "ADMIN" && auth.role !== "SUPERVISOR") {
    const assigned = await prisma.userShop.findUnique({ where: { userId_shopId: { userId: actorId, shopId } }, select: { id: true } });
    if (!assigned) return { ok: false as const, res: NextResponse.json({ error: "Not assigned to this branch" }, { status: 403 }) };
  }
  return { ok: true as const, actorId };
}

export async function GET(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: shopId } = await params;
  const gate = await access(shopId);
  if (!gate.ok) return gate.res;
  const allocations = await prisma.nairobiReceiptStockAllocation.findMany({ where: { shopId }, orderBy: { createdAt: "desc" }, take: 100 });
  const [receipts, users, products] = await Promise.all([
    prisma.receipt.findMany({ where: { id: { in: allocations.map((item) => item.receiptId) } }, select: { id: true, receiptNumber: true, order: { select: { orderNumber: true, customerName: true } } } }),
    prisma.user.findMany({ where: { id: { in: [...new Set(allocations.flatMap((item) => [item.submittedBy, ...(item.reviewedBy ? [item.reviewedBy] : [])]))] } }, select: { id: true, name: true } }),
    prisma.product.findMany({ where: { id: { in: [...new Set(allocations.flatMap((item) => Array.isArray(item.lines) ? item.lines.flatMap((line) => line && typeof line === "object" && !Array.isArray(line) && typeof line.productId === "string" ? [line.productId] : []) : []))] } }, select: { id: true, name: true, sku: true } }),
  ]);
  const receiptMap = new Map(receipts.map((item) => [item.id, item]));
  const userMap = new Map(users.map((item) => [item.id, item.name]));
  const productMap = new Map(products.map((item) => [item.id, item]));
  return NextResponse.json({ allocations: allocations.map((item) => ({
    ...item, receipt: receiptMap.get(item.receiptId) ?? null,
    submittedByName: userMap.get(item.submittedBy) || "Staff member",
    reviewedByName: item.reviewedBy ? userMap.get(item.reviewedBy) || "Reviewer" : null,
    lines: Array.isArray(item.lines) ? item.lines.map((line) => {
      if (!line || typeof line !== "object" || Array.isArray(line)) return line;
      const product = typeof line.productId === "string" ? productMap.get(line.productId) : null;
      return { ...line, productName: product?.name || line.externalName || "Item", sku: product?.sku || null };
    }) : [],
  })) }, { headers: { "Cache-Control": "private, no-store" } });
}

const reviewInput = z.object({ id: z.string().min(1).max(200), note: z.string().trim().max(1000).optional() });
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: shopId } = await params;
  const gate = await access(shopId);
  if (!gate.ok) return gate.res;
  const input = reviewInput.safeParse(await req.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "Invalid review details" }, { status: 400 });
  const result = await prisma.$transaction(async (tx) => {
    const updated = await tx.nairobiReceiptStockAllocation.updateMany({ where: { id: input.data.id, shopId, reviewStatus: "PENDING" }, data: { reviewStatus: "REVIEWED", reviewedBy: gate.actorId, reviewedAt: new Date(), reviewNote: input.data.note || null } });
    if (updated.count !== 1) return false;
    await tx.actionLog.create({ data: { actorId: gate.actorId, entity: "NairobiReceiptStockAllocation", entityId: input.data.id, action: "REVIEW", after: { shopId, note: input.data.note || null } } });
    return true;
  });
  return result ? NextResponse.json({ ok: true }) : NextResponse.json({ error: "Allocation was not found or was already reviewed." }, { status: 409 });
}
