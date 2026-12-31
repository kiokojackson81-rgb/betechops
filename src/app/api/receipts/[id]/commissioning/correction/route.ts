import { NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { z } from "zod";
import { requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { commissioningEquipmentUnits, equipmentRecord } from "@/lib/commissioningEquipment";
import { profileFromCommissioningData } from "@/lib/commissioningProfiles";
import { currentWarrantyEquipment, issueWarrantyCertificate } from "@/lib/warrantyCertificates";
import { put } from "@vercel/blob";

export const runtime = "nodejs";
const schema = z.object({ updatedAt: z.string().datetime(), reason: z.string().trim().min(3).max(1200), equipment: z.record(z.string(), z.union([z.string().max(2000), z.number()])), evidence: z.record(z.string(), z.array(z.object({ url: z.string().url().max(2000) }).passthrough()).max(20)), additionalEquipment: z.array(z.record(z.string(), z.unknown())).max(48), systemEquipment: z.array(z.record(z.string(), z.unknown())).max(48) });
const record = equipmentRecord;

export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["ADMIN", "SUPERVISOR"]); if (!guard.ok) return guard.res;
  const { id } = await params;
  const session = await prisma.commissioningSession.findUnique({ where: { receiptId: id }, select: { id: true, status: true, data: true, updatedAt: true } });
  if (!session || session.status !== "ISSUED") return NextResponse.json({ error: "An issued completion certificate is required." }, { status: 404 });
  const data = record(session.data);
  const certificate = await prisma.warrantyCertificate.findFirst({ where: { receiptId: id, status: "ISSUED" }, orderBy: { version: "desc" }, include: { history: { orderBy: { createdAt: "asc" } } } });
  if (certificate?.history.some((event) => event.action === "REPLACEMENT")) return NextResponse.json({ error: "This warranty has recorded equipment replacements. Its history must be reviewed before changing the original certificate." }, { status: 409 });
  const equipment = { ...record(data.equipment) };
  const additionalEquipment = Array.isArray(data.additionalEquipment) ? data.additionalEquipment.map((row) => ({ ...record(row) })) : [];
  const systemEquipment = Array.isArray(data.systemEquipment) ? data.systemEquipment.map((row) => ({ ...record(row) })) : [];
  if (certificate) {
    const warranty = currentWarrantyEquipment(certificate);
    const expectedCount = commissioningEquipmentUnits(data).length + (profileFromCommissioningData(data).panels ? 1 : 0);
    if (warranty.length !== expectedCount) return NextResponse.json({ error: "The warranty equipment does not match the completion certificate. Review the existing documents before making a correction." }, { status: 409 });
    let index = 0;
    if (profileFromCommissioningData(data).panels && warranty[index]) equipment.panelWarrantyYears = String(warranty[index++].warrantyYears);
    for (const unit of commissioningEquipmentUnits(data)) {
      const years = warranty[index++]?.warrantyYears;
      if (years == null) continue;
      if (unit.id === "inverter" || unit.id === "battery") equipment[`${unit.id}WarrantyYears`] = String(years);
      else for (const rows of [additionalEquipment, systemEquipment]) { const row = rows.find((item) => item.id === unit.id); if (row) row.warrantyYears = String(years); }
    }
  }
  return NextResponse.json({ updatedAt: session.updatedAt.toISOString(), equipment, evidence: record(data.evidence), additionalEquipment, systemEquipment }, { headers: { "Cache-Control": "private, no-store" } });
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["ADMIN", "SUPERVISOR"]); if (!guard.ok) return guard.res;
  const user = guard.session?.user as { id?: string; name?: string | null; email?: string | null } | undefined;
  if (!user?.id) return NextResponse.json({ error: "Administrator identity is required." }, { status: 403 });
  const { id } = await params;
  if ((request.headers.get("content-type") || "").includes("multipart/form-data")) {
    const session = await prisma.commissioningSession.findUnique({ where: { receiptId: id }, select: { id: true, status: true } });
    if (!session || session.status !== "ISSUED") return NextResponse.json({ error: "An issued completion certificate is required." }, { status: 404 });
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File) || !["image/jpeg", "image/png"].includes(file.type) || file.size < 1 || file.size > 3 * 1024 * 1024) return NextResponse.json({ error: "Choose a JPG or PNG image under 3 MB." }, { status: 400 });
    if (!process.env.BLOB_READ_WRITE_TOKEN) return NextResponse.json({ error: "Image storage is not configured." }, { status: 503 });
    const blob = await put(`commissioning/${session.id}/correction-${Date.now()}-${file.name.replace(/[^a-zA-Z0-9._-]/g, "-").slice(-80)}`, Buffer.from(await file.arrayBuffer()), { access: "public", contentType: file.type, addRandomSuffix: true });
    return NextResponse.json({ url: blob.url });
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the equipment details and enter a correction reason." }, { status: 400 });
  const session = await prisma.commissioningSession.findUnique({ where: { receiptId: id }, select: { id: true, status: true, data: true, updatedAt: true } });
  if (!session || session.status !== "ISSUED") return NextResponse.json({ error: "An issued completion certificate is required." }, { status: 404 });
  if (session.updatedAt.toISOString() !== parsed.data.updatedAt) return NextResponse.json({ error: "This certificate changed. Reload before editing." }, { status: 409 });
  const original = record(session.data);
  const certificate = await prisma.warrantyCertificate.findFirst({ where: { receiptId: id, status: "ISSUED" }, select: { history: { where: { action: "REPLACEMENT" }, select: { id: true }, take: 1 } } });
  if (certificate?.history.length) return NextResponse.json({ error: "This warranty has recorded equipment replacements. Its history must be reviewed before changing the original certificate." }, { status: 409 });
  const oldUrls = new Set<string>();
  const collectUrls = (value: unknown, output: Set<string>) => {
    if (Array.isArray(value)) { value.forEach((item) => collectUrls(item, output)); return; }
    if (value && typeof value === "object") Object.entries(value).forEach(([key, item]) => { if (key === "url" && typeof item === "string") output.add(item); else collectUrls(item, output); });
  };
  collectUrls(original, oldUrls);
  const newUrls = new Set<string>();
  collectUrls({ evidence: parsed.data.evidence, additionalEquipment: parsed.data.additionalEquipment, systemEquipment: parsed.data.systemEquipment }, newUrls);
  for (const url of newUrls) {
    if (oldUrls.has(url)) continue;
    try { const parsedUrl = new URL(url); if (parsedUrl.protocol === "https:" && parsedUrl.hostname.endsWith(".public.blob.vercel-storage.com") && parsedUrl.pathname.startsWith(`/commissioning/${session.id}/correction-`)) continue; } catch { /* Invalid image URL. */ }
    return NextResponse.json({ error: "Use the image upload button for new certificate photos." }, { status: 400 });
  }
  // The client cannot alter signatures, approval, or other certificate data.
  const nextData = { ...original, equipment: { ...record(original.equipment), ...parsed.data.equipment }, evidence: { ...record(original.evidence), ...parsed.data.evidence }, additionalEquipment: parsed.data.additionalEquipment, systemEquipment: parsed.data.systemEquipment } as Prisma.InputJsonValue;
  try {
    const result = await issueWarrantyCertificate({ receiptId: id, origin: new URL(request.url).origin, issuedById: user.id, issuedByName: user.name || user.email || "Administrator", reissue: true, reason: parsed.data.reason, correctionData: nextData, expectedUpdatedAt: parsed.data.updatedAt });
    return NextResponse.json({ ok: true, certificateNo: result.certificate.certificateNo });
  } catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to save corrections." }, { status: 409 }); }
}
