import { NextResponse } from "next/server";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const runtime = "nodejs";

export async function GET(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  const { id: shopId } = await params;
  const viewerId = String((auth.session?.user as { id?: string } | undefined)?.id ?? "");
  if (auth.role === "ATTENDANT") {
    const assigned = viewerId
      ? await prisma.userShop.findUnique({ where: { userId_shopId: { userId: viewerId, shopId } }, select: { id: true } })
      : null;
    if (!assigned) return NextResponse.json({ error: "You are not assigned to this branch" }, { status: 403 });
  }
  const inventory = await prisma.branchInventory.findMany({
    where: { shopId },
    include: { product: { select: { name: true, sellingPrice: true } } },
    orderBy: { product: { name: "asc" } },
  });
  const shop = await prisma.shop.findUnique({ where: { id: shopId }, select: { name: true } });
  if (!shop) return NextResponse.json({ error: "Branch not found" }, { status: 404 });

  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold);
  // ISO A5 in PDF points (148 × 210 mm), suited to compact stock handover sheets.
  const A5: [number, number] = [419.53, 595.28];
  let page = pdf.addPage(A5);
  let y = 550;
  const addHeader = () => {
    page.drawText(`${shop.name} — Stock list`, { x: 28, y, size: 13, font: bold, color: rgb(0.05, 0.18, 0.25) });
    y -= 24;
    page.drawText("Product name", { x: 28, y, size: 8, font: bold });
    page.drawText("Qty", { x: 265, y, size: 8, font: bold });
    page.drawText("Recommended price (KES)", { x: 300, y, size: 8, font: bold });
    y -= 14;
  };
  addHeader();
  for (const row of inventory) {
    if (y < 40) {
      page = pdf.addPage(A5);
      y = 550;
      addHeader();
    }
    page.drawText(row.product.name.slice(0, 42), { x: 28, y, size: 8, font });
    page.drawText(String(row.quantity), { x: 268, y, size: 8, font });
    page.drawText(Number(row.product.sellingPrice ?? 0).toLocaleString("en-KE"), { x: 305, y, size: 8, font });
    y -= 15;
  }
  const bytes = await pdf.save();
  return new NextResponse(new Uint8Array(bytes), {
    headers: {
      "content-type": "application/pdf",
      "content-disposition": `${new URL(req.url).searchParams.get("print") === "1" ? "inline" : "attachment"}; filename="${shop.name.replace(/[^a-z0-9]+/gi, "-").toLowerCase()}-stock-list-a5.pdf"`,
      "cache-control": "private, no-store",
    },
  });
}
