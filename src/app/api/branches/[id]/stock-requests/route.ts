import { NextResponse } from "next/server";
import { z } from "zod";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

const bodySchema = z.object({ productId: z.string().min(1), quantity: z.coerce.number().int().min(1), note: z.string().max(500).optional() });
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) { const auth = await requireRole(["ADMIN","SUPERVISOR","ATTENDANT"]); if (!auth.ok) return auth.res; const { id } = await params; const rows = await prisma.branchStockRequest.findMany({ where: { shopId: id }, orderBy: { createdAt: "desc" }, take: 100 }); return NextResponse.json({ requests: rows }); }
export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) { const auth = await requireRole(["ADMIN","SUPERVISOR","ATTENDANT"]); if (!auth.ok) return auth.res; const data = bodySchema.safeParse(await req.json().catch(()=>null)); if (!data.success) return NextResponse.json({ error: data.error.flatten() }, { status: 400 }); const { id: shopId } = await params; const actorId = await getActorId(); if (!actorId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 }); const request = await prisma.branchStockRequest.create({ data: { shopId, productId: data.data.productId, quantity: data.data.quantity, note: data.data.note, requestedById: actorId } }); return NextResponse.json({ request }, { status: 201 }); }
