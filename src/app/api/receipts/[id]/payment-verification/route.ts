import { Prisma } from "@prisma/client";
import { NextResponse } from "next/server";
import { getActorId, requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const automaticMpesaMethods = new Set(["MPESA_EXPRESS", "M_PESA_EXPRESS", "MPESA_PAYBILL", "M_PESA_PAYBILL"]);

export async function POST(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const guard = await requireRole(["ADMIN", "SUPERVISOR"]);
  if (!guard.ok) return guard.res;
  const { id } = await params;
  const receipt = await prisma.receipt.findUnique({ where: { id }, select: { id: true, data: true } });
  if (!receipt) return NextResponse.json({ error: "Receipt not found." }, { status: 404 });

  const data = receipt.data && typeof receipt.data === "object" && !Array.isArray(receipt.data)
    ? receipt.data as Record<string, unknown>
    : {};
  const method = String(data.paymentCollectionMethod ?? data.paymentMethod ?? "").trim().toUpperCase();
  if (!method || automaticMpesaMethods.has(method)) {
    return NextResponse.json({ error: "This payment method must be verified through its M-Pesa payment flow." }, { status: 400 });
  }

  const verifiedAt = new Date().toISOString();
  const actorId = await getActorId();
  const actor = (guard.session?.user ?? {}) as { name?: string | null; email?: string | null };
  const verifiedBy = actor.name ?? actor.email ?? "BetechOps admin";
  const nextData = {
    ...data,
    adminPaymentVerification: { verifiedAt, verifiedById: actorId, verifiedBy, paymentCollectionMethod: method },
  };

  await prisma.$transaction(async (tx) => {
    await tx.receipt.update({ where: { id }, data: { data: nextData as Prisma.InputJsonValue } });
    if (actorId) {
      await tx.actionLog.create({
        data: {
          actorId,
          entity: "Receipt",
          entityId: id,
          action: "ADMIN_VERIFY_PAYMENT",
          after: { paymentCollectionMethod: method, verifiedAt } as Prisma.InputJsonValue,
        } as any,
      }).catch(() => undefined);
    }
  });
  return NextResponse.json({ ok: true, verifiedAt });
}
