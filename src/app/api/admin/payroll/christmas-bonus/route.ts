import { NextResponse } from "next/server";
import { requireRole } from "@/lib/api";
import { prisma } from "@/lib/prisma";
import { getTradingPeriodFor } from "@/lib/tradingPeriod";
import { payrollEligibleUserWhere } from "@/lib/payrollEligibility";
import { normalizeKenyanPhone } from "@/lib/phone";
import { sendTransactionalSms } from "@/lib/africasTalking";

export async function POST(request: Request) {
  const auth = await requireRole("ADMIN");
  if (!auth.ok) return auth.res;
  const actorId = (auth.session?.user as { id?: string } | undefined)?.id;
  if (!actorId) return NextResponse.json({ error: "Administrator identity is required." }, { status: 403 });
  const body = await request.json().catch(() => null);
  const awards: unknown = body?.awards;
  if (!Array.isArray(awards) || !awards.length || awards.length > 100) return NextResponse.json({ error: "Select employees and enter bonus amounts." }, { status: 400 });
  const entries = awards.map((entry) => ({ id: String(entry?.id ?? ""), amount: Number(entry?.amount) }));
  if (new Set(entries.map((entry) => entry.id)).size !== entries.length || entries.some((entry) => !entry.id || !Number.isSafeInteger(entry.amount) || entry.amount <= 0 || entry.amount > 10000000)) return NextResponse.json({ error: "Each employee must have a positive whole-shilling amount and appear only once." }, { status: 400 });
  const employees = await prisma.user.findMany({ where: payrollEligibleUserWhere({ id: { in: entries.map((entry) => entry.id) } }), select: { id: true, name: true, phone: true, notificationPhoneNumber: true } });
  if (employees.length !== entries.length) return NextResponse.json({ error: "One or more selected employees are no longer eligible." }, { status: 400 });
  const period = getTradingPeriodFor(new Date());
  const year = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Nairobi", year: "numeric" }).format(new Date()));
  const created: Array<{ id: string; employee: typeof employees[number]; amount: number; message: string; phone: string }> = [];
  const skipped: string[] = [];
  for (const entry of entries) {
    const employee = employees.find((user) => user.id === entry.id)!;
    const firstName = employee.name?.trim().split(/\s+/)[0] || "colleague";
    const phone = normalizeKenyanPhone(employee.notificationPhoneNumber || employee.phone || "");
    const message = `Hello ${firstName}, you have been awarded a Christmas bonus of KSh ${entry.amount.toLocaleString("en-KE")}, which has been credited to your account. Thank you for your dedicated service throughout the year. Management wishes you and your family a Merry Christmas and a Happy New Year!\n\nBetech Solar Solutions Ltd.`;
    try {
      const log = await prisma.$transaction(async (tx) => {
        const log = await tx.adminCriticalSmsLog.create({ data: { eventType: "CHRISTMAS_BONUS", entityId: employee.id, idempotencyKey: `christmas-bonus:${year}:${employee.id}`, recipientPhone: phone, status: phone ? "PROCESSING" : "FAILED", messageBody: message, errorMessage: phone ? null : "Employee has no valid notification phone number", payloadSnapshot: { year, amount: entry.amount, periodKey: period.key, approvedById: actorId } } });
        await tx.attendantPayrollAdjustment.create({ data: { attendantId: employee.id, periodKey: period.key, periodLabel: period.label, adjustmentType: "BONUS", adjustmentKind: "ADDITION", label: `Christmas Bonus ${year}`, amount: entry.amount, createdById: actorId } });
        return log;
      });
      created.push({ id: log.id, employee, amount: entry.amount, message, phone });
    } catch (error) {
      if ((error as { code?: string }).code === "P2002") { skipped.push(employee.name || employee.id); continue; }
      throw error;
    }
  }
  const results = await Promise.all(created.map(async (item) => {
    if (!item.phone) return { name: item.employee.name, amount: item.amount, sms: "FAILED", detail: "No valid phone number" };
    try {
      const response = await sendTransactionalSms(item.phone, item.message) as { SMSMessageData?: { Recipients?: Array<{ messageId?: string }> } };
      await prisma.adminCriticalSmsLog.update({ where: { id: item.id }, data: { status: "SENT", sentAt: new Date(), providerMessageId: response.SMSMessageData?.Recipients?.[0]?.messageId || null } });
      return { name: item.employee.name, amount: item.amount, sms: "SENT" };
    } catch (error) {
      const detail = error instanceof Error ? error.message : "SMS failed";
      await prisma.adminCriticalSmsLog.update({ where: { id: item.id }, data: { status: "FAILED", failedAt: new Date(), errorMessage: detail } });
      return { name: item.employee.name, amount: item.amount, sms: "FAILED", detail };
    }
  }));
  return NextResponse.json({ results, skipped, period: period.label });
}
