import { NextRequest, NextResponse } from "next/server";
import { requireAdminSession } from "@/lib/agents/auth";
import { reassignAgentSaleProcessor } from "@/lib/agents/sales";

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const adminSession = await requireAdminSession();
  if (!adminSession) return NextResponse.json({ error: "Forbidden" }, { status: 403 });

  try {
    const [{ id }, body] = await Promise.all([params, req.json()]);
    const processorId = typeof body?.processorId === "string" ? body.processorId : "";
    const user = adminSession.session.user as { id?: string; email?: string } | undefined;
    const sale = await reassignAgentSaleProcessor(id, processorId, {
      userId: user?.id ?? null,
      email: user?.email ?? null,
    });
    return NextResponse.json({ ok: true, sale });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : "Unable to reassign processor." }, { status: 400 });
  }
}
