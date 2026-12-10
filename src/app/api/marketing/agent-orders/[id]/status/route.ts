import { NextResponse } from "next/server";
import { requireAttendant } from "@/lib/auth";
import { updateAgentSaleStatus } from "@/lib/agents/sales";
import { notifyAgentSaleStatusChanged } from "@/services/agent-notifications/agent-notification.service";

export const dynamic = "force-dynamic";

const ALLOWED_DESK_GROUPS = ["ADMIN", "DIRECT_SALES_OPS", "MARKETING_OPS"] as const;

export async function PATCH(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const guard = await requireAttendant(request, [...ALLOWED_DESK_GROUPS]);
  if (!guard.ok) return guard.res;

  const { id } = await params;

  try {
    const body = await request.json().catch(() => ({}));
    const sale = await updateAgentSaleStatus(id, body, {
      userId: guard.user.id,
      email: (guard.session.user as { email?: string | null } | undefined)?.email ?? null,
    });
    const status = String(body?.status || "").trim().toLowerCase();
    if (["processing", "rejected", "cancelled"].includes(status)) {
      void notifyAgentSaleStatusChanged(sale.id, status, {
        reason: typeof body?.reason === "string" ? body.reason : null,
      }).catch((error) => console.error("[agent notify] sale status notification failed", error));
    }
    return NextResponse.json({ ok: true, sale });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to update agent order.";
    return NextResponse.json({ error: message }, { status: 400 });
  }
}
