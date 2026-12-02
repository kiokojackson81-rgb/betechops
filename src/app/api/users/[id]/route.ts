import { NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { requireRole } from "@/lib/api";
import { AttendantCategory, Role } from "@prisma/client";
import type { Prisma } from "@prisma/client";
import { updateSafeUserById } from "@/lib/customerProfile";
import { categoryValues, sanitizeCategories, syncUserCategories, shapeUser } from "../utils";

export async function PATCH(request: Request) {
  const auth = await requireRole("ADMIN");
  if (!auth.ok) return auth.res;

  const pathname = new URL(request.url).pathname;
  const id = pathname.substring(pathname.lastIndexOf("/") + 1);
  if (!id) return NextResponse.json({ error: "missing_id" }, { status: 400 });

  const body = (await request.json().catch(() => ({}))) as {
    attendantCategory?: string;
    role?: Role;
    isActive?: boolean;
    name?: string;
    email?: string | null;
    phone?: string | null;
    bankName?: string | null;
    bankAccountNumber?: string | null;
    payoutMethod?: string | null;
    payoutAccountName?: string | null;
    mobileMoneyPhoneNumber?: string | null;
    tillPaybillNumber?: string | null;
    tillPaybillBusinessName?: string | null;
    paybillAccountNumber?: string | null;
    notificationPhoneNumber?: string | null;
    oneVoiceCustomerNumber?: string | null;
    categories?: string[];
  };

  const hasPrimitiveUpdate =
    typeof body.isActive === "boolean" ||
    Boolean(body.role) ||
    Boolean(body.name) ||
    typeof body.email !== "undefined" ||
    typeof body.phone !== "undefined" ||
    Boolean(body.attendantCategory) ||
    typeof body.bankName !== "undefined" ||
    typeof body.bankAccountNumber !== "undefined" ||
    typeof body.payoutMethod !== "undefined" ||
    typeof body.payoutAccountName !== "undefined" ||
    typeof body.mobileMoneyPhoneNumber !== "undefined" ||
    typeof body.tillPaybillNumber !== "undefined" ||
    typeof body.tillPaybillBusinessName !== "undefined" ||
    typeof body.paybillAccountNumber !== "undefined" ||
    typeof body.notificationPhoneNumber !== "undefined" ||
    typeof body.oneVoiceCustomerNumber !== "undefined";
  const includesCategoryUpdate = Array.isArray(body.categories);
  if (!hasPrimitiveUpdate && !includesCategoryUpdate) {
    return NextResponse.json({ error: "no_updates" }, { status: 400 });
  }

  const actorUserId =
    ((auth.session?.user as { id?: string | null } | undefined)?.id ?? null);
  const actorEmail =
    ((auth.session?.user as { email?: string | null } | undefined)?.email ?? null);
  const normalizedEmail =
    typeof body.email === "string" ? body.email.trim().toLowerCase() : body.email;
  if (
    typeof normalizedEmail === "string" &&
    (!normalizedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail))
  ) {
    return NextResponse.json({ error: "invalid_email" }, { status: 400 });
  }

  const attendantCategoryUpdate = body.attendantCategory
    ? (categoryValues.has(body.attendantCategory.toUpperCase() as AttendantCategory)
        ? (body.attendantCategory.toUpperCase() as AttendantCategory)
        : null)
    : null;

  if (body.attendantCategory && !attendantCategoryUpdate) {
    return NextResponse.json({ error: "invalid_category" }, { status: 400 });
  }

  console.log("[attendant.update]", {
    actorUserId,
    actorEmail,
    targetUserId: id,
    updates: {
      isActive: typeof body.isActive === "boolean",
      role: body.role ?? null,
      name: typeof body.name === "string",
      email: typeof normalizedEmail !== "undefined",
      phone: typeof body.phone !== "undefined",
      attendantCategory: attendantCategoryUpdate ?? null,
      bankName: typeof body.bankName !== "undefined",
      bankAccountNumber: typeof body.bankAccountNumber !== "undefined",
      payoutMethod: typeof body.payoutMethod !== "undefined",
      payoutAccountName: typeof body.payoutAccountName !== "undefined",
      mobileMoneyPhoneNumber: typeof body.mobileMoneyPhoneNumber !== "undefined",
      tillPaybillNumber: typeof body.tillPaybillNumber !== "undefined",
      tillPaybillBusinessName: typeof body.tillPaybillBusinessName !== "undefined",
      paybillAccountNumber: typeof body.paybillAccountNumber !== "undefined",
      notificationPhoneNumber: typeof body.notificationPhoneNumber !== "undefined",
      oneVoiceCustomerNumber: typeof body.oneVoiceCustomerNumber !== "undefined",
      categories: includesCategoryUpdate ? (body.categories?.length ?? 0) : null,
    },
  });

  try {
    const updated = await prisma.$transaction(async (tx: Prisma.TransactionClient) => {
      const existing = await tx.user.findUnique({
        where: { id },
        select: {
          id: true,
          role: true,
          email: true,
          attendantCategory: true,
          categoryAssignments: {
            select: { category: true },
          },
        },
      });
      if (!existing) {
        throw new Error("not_found");
      }

      const isTargetStaff =
        existing.role === Role.ADMIN ||
        existing.role === Role.SUPERVISOR ||
        existing.role === Role.ATTENDANT ||
        Boolean(existing.attendantCategory) ||
        existing.categoryAssignments.length > 0;

      if (!isTargetStaff) {
        throw new Error("not_attendant");
      }

      const fallbackPrimary = attendantCategoryUpdate ?? existing.attendantCategory ?? (Array.from(categoryValues)[0] as AttendantCategory);
      const desiredAssignments = includesCategoryUpdate
        ? sanitizeCategories(body.categories ?? [], fallbackPrimary)
        : null;

      const data: Prisma.UserUpdateInput = {};
      const safeUserUpdate: Record<string, string | boolean | null | undefined> = {};
      if (typeof body.isActive === "boolean") {
        data.isActive = body.isActive;
        safeUserUpdate.isActive = body.isActive;
      }
      if (body.role) {
        data.role = body.role;
        safeUserUpdate.role = body.role;
      }
      if (body.name) {
        data.name = body.name;
        safeUserUpdate.name = body.name;
      }
      if (typeof normalizedEmail !== "undefined") {
        safeUserUpdate.email = normalizedEmail;
      }
      if (typeof body.phone !== "undefined") {
        safeUserUpdate.phone = body.phone;
      }
      if (typeof body.bankName !== "undefined") {
        safeUserUpdate.bankName = body.bankName;
      }
      if (typeof body.bankAccountNumber !== "undefined") {
        safeUserUpdate.bankAccountNumber = body.bankAccountNumber;
      }
      if (typeof body.payoutMethod !== "undefined") {
        safeUserUpdate.payoutMethod = body.payoutMethod;
      }
      if (typeof body.payoutAccountName !== "undefined") {
        safeUserUpdate.payoutAccountName = body.payoutAccountName;
      }
      if (typeof body.mobileMoneyPhoneNumber !== "undefined") {
        safeUserUpdate.mobileMoneyPhoneNumber = body.mobileMoneyPhoneNumber;
      }
      if (typeof body.tillPaybillNumber !== "undefined") {
        safeUserUpdate.tillPaybillNumber = body.tillPaybillNumber;
      }
      if (typeof body.tillPaybillBusinessName !== "undefined") {
        safeUserUpdate.tillPaybillBusinessName = body.tillPaybillBusinessName;
      }
      if (typeof body.paybillAccountNumber !== "undefined") {
        safeUserUpdate.paybillAccountNumber = body.paybillAccountNumber;
      }
      if (typeof body.notificationPhoneNumber !== "undefined") {
        safeUserUpdate.notificationPhoneNumber = body.notificationPhoneNumber;
      }
      if (typeof body.oneVoiceCustomerNumber !== "undefined") {
        safeUserUpdate.oneVoiceCustomerNumber = body.oneVoiceCustomerNumber;
      }
      if (desiredAssignments && desiredAssignments.length) {
        data.attendantCategory = desiredAssignments[0];
        safeUserUpdate.attendantCategory = desiredAssignments[0];
      } else if (attendantCategoryUpdate) {
        data.attendantCategory = attendantCategoryUpdate;
        safeUserUpdate.attendantCategory = attendantCategoryUpdate;
      }

      if (Object.keys(safeUserUpdate).length) {
        await updateSafeUserById(id, safeUserUpdate);
      }

      const saved = { id };

      if (desiredAssignments) {
        await syncUserCategories(tx, saved.id, desiredAssignments);
      } else if (attendantCategoryUpdate) {
        await tx.attendantCategoryAssignment.upsert({
          where: { userId_category: { userId: saved.id, category: attendantCategoryUpdate } },
          update: {},
          create: { userId: saved.id, category: attendantCategoryUpdate },
        });
      }

      return tx.user.findUniqueOrThrow({
        where: { id: saved.id },
        select: {
          id: true,
          name: true,
          email: true,
          role: true,
          attendantCategory: true,
          isActive: true,
          updatedAt: true,
          categoryAssignments: { select: { category: true } },
        },
      });
    });

    console.log("[attendant.update.success]", {
      actorUserId,
      actorEmail,
      targetUserId: id,
    });

    return NextResponse.json({ ok: true, user: shapeUser(updated) });
  } catch (err) {
    if (err instanceof Error && err.message === "not_found") {
      return NextResponse.json({ error: "not_found" }, { status: 404 });
    }
    if (err instanceof Error && err.message === "not_attendant") {
      return NextResponse.json({ error: "not_attendant" }, { status: 400 });
    }
    if ((err as { code?: string } | null)?.code === "P2002") {
      return NextResponse.json({ error: "email_in_use" }, { status: 409 });
    }
    console.error("[attendant.update.failed]", {
      actorUserId,
      actorEmail,
      targetUserId: id,
      error: err instanceof Error ? err.message : String(err),
    });
    return NextResponse.json(
      { error: "update_failed", detail: err instanceof Error ? err.message : String(err) },
      { status: 500 },
    );
  }
}
