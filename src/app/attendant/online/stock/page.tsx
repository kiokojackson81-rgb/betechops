import RejectedNairobiStock from "@/components/RejectedNairobiStock";
import { stockDeductionBlock } from "@/lib/receiptStockEligibility";
import { deliveryAccess, visibleStockRequests } from "@/lib/branchDelivery";
import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import StockManagementClient from "@/app/attendant/stock/StockManagementClient";
import NairobiAllocationReview from "@/app/admin/branches/[id]/NairobiAllocationReview";
import { isBenjaminSupervisorEmail } from "@/lib/api";

export const dynamic = "force-dynamic";

export default async function OnlineBranchStockPage({ searchParams }: { searchParams: Promise<{ shopId?: string; impersonateId?: string }> }) {
  const session = await auth();
  let user = session?.user as { id?: string; role?: string; email?: string | null } | undefined;
  if (!user?.id) redirect("/attendant/login");
  const { shopId, impersonateId } = await searchParams;
  if (impersonateId && user.role === "ADMIN") {
    const target = await prisma.user.findUnique({ where: { id: impersonateId }, select: { id: true, role: true, email: true } });
    if (target) user = target;
  }
  const userId = user.id!;
  const branch = await prisma.shop.findFirst({ where: { id: shopId, platform: "POS", isActive: true }, select: { id: true, name: true, location: true } });
  if (!branch) redirect("/attendant/online");
  const isPrivileged = user.role === "ADMIN" || user.role === "SUPERVISOR";
  const assigned = isPrivileged || Boolean(await prisma.userShop.findUnique({ where: { userId_shopId: { userId, shopId: branch.id } }, select: { id: true } }));
  if (!assigned) redirect("/attendant/online");
  const access = await deliveryAccess(branch.id, userId, session?.user?.id);
  const [inventory, requests, allocated, unexplainedLosses, movements, deductionRequests, receiptStockReviews, cancelledReceipts, recentTransfers, nairobiAllocatedReceipts] = await Promise.all([
    prisma.branchInventory.findMany({ where: { shopId: branch.id }, include: { product: { select: { id: true, name: true, sku: true, sellingPrice: true } } }, orderBy: { product: { name: "asc" } } }),
    visibleStockRequests(branch.id, userId, isPrivileged, access.restricted && access.allowed),
    prisma.branchStockMovement.findMany({ where: { shopId: branch.id, reference: { startsWith: "KIT-RECEIPT:" }, quantityDelta: { lt: 0 } }, select: { reference: true }, distinct: ["reference"] }),
    prisma.branchStockMovement.count({ where: { shopId: branch.id, type: "ADJUSTMENT", quantityDelta: { lt: 0 }, OR: [{ note: null }, { note: "" }] } }),
    prisma.branchStockMovement.findMany({ where: { shopId: branch.id }, include: { product: { select: { name: true, sku: true } } }, orderBy: { createdAt: "desc" }, take: 50 }),
    prisma.branchStockDeductionRequest.findMany({ where: { shopId: branch.id, ...(isPrivileged ? {} : { requestedById: userId }) }, select: { id: true, productId: true, quantity: true, reason: true, status: true }, orderBy: { updatedAt: "desc" }, take: 20 }),
    prisma.branchReceiptStockReview.findMany({
      where: { shopId: branch.id, status: { in: ["RETURNED", "ACKNOWLEDGED"] }, ...(isPrivileged ? {} : { attendantId: userId }) },
      select: { id: true, receiptId: true, note: true, reviewedAt: true, items: { where: { action: "RETURNED" }, select: { productId: true, quantity: true } } },
      orderBy: { reviewedAt: "desc" },
      take: 30,
    }),
    // These notices are deliberately scoped to the attendant who placed the
    // receipt.  They are informational only: stock has already been returned
    // atomically by the admin cancellation action.
    isPrivileged
      ? Promise.resolve([])
      : prisma.receipt.findMany({
          where: {
            order: { shopId: branch.id, status: "CANCELED" },
            OR: [{ issuedById: userId }, { order: { attendantId: userId } }],
          },
          select: {
            receiptNumber: true,
            data: true,
            order: { select: { orderNumber: true, customerName: true } },
          },
          orderBy: { order: { updatedAt: "desc" } },
          take: 50,
        }),
    prisma.branchStockMovement.findMany({
      where: { shopId: branch.id, type: "TRANSFER_OUT", reference: { startsWith: "MOMBASA-NAIROBI-TRANSFER:" }, createdAt: { gt: new Date(Date.now() - 12 * 60 * 60 * 1000) } },
      select: { id: true, reference: true, quantityDelta: true, createdAt: true, note: true, product: { select: { name: true } } },
      orderBy: { createdAt: "desc" },
    }),
    isPrivileged
      ? Promise.resolve([])
      : prisma.receipt.findMany({
          where: {
            order: { shopId: branch.id, status: { not: "CANCELED" } },
            OR: [{ issuedById: userId }, { order: { attendantId: userId } }],
          },
          select: {
            receiptNumber: true,
            data: true,
            order: { select: { orderNumber: true, customerName: true } },
          },
          orderBy: { order: { updatedAt: "desc" } },
          take: 50,
        }),
  ]);
  const cancellationNoticeCutoff = Date.now() - 12 * 60 * 60 * 1000;
  const cancellationNotices = cancelledReceipts.flatMap((receipt) => {
    const data = receipt.data && typeof receipt.data === "object" && !Array.isArray(receipt.data)
      ? receipt.data as Record<string, unknown>
      : {};
    const cancellation = data.cancellation && typeof data.cancellation === "object" && !Array.isArray(data.cancellation)
      ? data.cancellation as Record<string, unknown>
      : {};
    const cancelledAt = typeof cancellation.cancelledAt === "string" ? cancellation.cancelledAt : null;
    const cancelledAtMs = cancelledAt ? Date.parse(cancelledAt) : Number.NaN;
    if (!Number.isFinite(cancelledAtMs) || cancelledAtMs <= cancellationNoticeCutoff) return [];
    return [{
      reference: receipt.receiptNumber ?? receipt.order.orderNumber,
      customerName: receipt.order.customerName,
      cancelledAt: cancelledAt!,
    }];
  });
  const nairobiAllocationNotices = nairobiAllocatedReceipts.flatMap((receipt) => {
    const data = receipt.data && typeof receipt.data === "object" && !Array.isArray(receipt.data)
      ? receipt.data as Record<string, unknown>
      : {};
    const resolution = data.branchStockResolution && typeof data.branchStockResolution === "object" && !Array.isArray(data.branchStockResolution)
      ? data.branchStockResolution as Record<string, unknown>
      : {};
    if (resolution.source !== "NAIROBI") return [];
    const allocatedAt = typeof resolution.allocatedAt === "string" ? resolution.allocatedAt : null;
    const expiresAt = typeof resolution.noticeExpiresAt === "string" ? resolution.noticeExpiresAt : null;
    const expiryMs = expiresAt ? Date.parse(expiresAt) : allocatedAt ? Date.parse(allocatedAt) + 12 * 60 * 60 * 1000 : Number.NaN;
    if (!allocatedAt || !Number.isFinite(expiryMs) || expiryMs <= Date.now()) return [];
    return [{ reference: receipt.receiptNumber ?? receipt.order.orderNumber, customerName: receipt.order.customerName, allocatedAt, expiresAt: new Date(expiryMs).toISOString() }];
  });
  const allocatedIds = allocated.map(row => row.reference?.replace("KIT-RECEIPT:", "").split(":")[0]).filter((value): value is string => Boolean(value));
  const correctedReceiptIds = new Set(allocated.map((row) => row.reference?.includes(":CORRECTION:") ? row.reference.replace("KIT-RECEIPT:", "").split(":CORRECTION:")[0] : null).filter((value): value is string => Boolean(value)));
  const pendingReceiptStockReviews = receiptStockReviews.filter((review) => !correctedReceiptIds.has(review.receiptId));
  const returnedReceiptIds = pendingReceiptStockReviews.map((review) => review.receiptId);
  const receiptCandidates = await prisma.receipt.findMany({
    where: {
      order: { shopId: branch.id, status: { not: "CANCELED" } },
      ...(isPrivileged ? {} : { OR: [{ issuedById: userId }, { order: { attendantId: userId } }] }),
      id: { notIn: allocatedIds.filter((receiptId) => !returnedReceiptIds.includes(receiptId)) },
    },
    select: {
      id: true, receiptNumber: true, generatedAt: true, data: true,
      order: {
        select: {
          status: true, orderNumber: true, customerName: true,
          items: { select: { productId: true, quantity: true, product: { select: { id: true, name: true, sku: true, sellingPrice: true } } } },
        },
      },
    }, orderBy: { generatedAt: "desc" }, take: 100,
  });
  const submitted = new Set((await prisma.nairobiReceiptStockAllocation.findMany({
    where: { shopId: branch.id, reviewStatus: {not:"PARTIAL"}, receiptId: { in: receiptCandidates.map(r => r.id) } }, select: { receiptId: true },
  })).map(entry => entry.receiptId));
  const receipts = receiptCandidates.filter((receipt) => {
    const data = receipt.data && typeof receipt.data === "object" && !Array.isArray(receipt.data)
      ? receipt.data as Record<string, unknown>
      : {};
    const resolution = data.branchStockResolution && typeof data.branchStockResolution === "object" && !Array.isArray(data.branchStockResolution)
      ? data.branchStockResolution as Record<string, unknown>
      : {};
    return !submitted.has(receipt.id) && resolution.source !== "NAIROBI" && !stockDeductionBlock(receipt);
  });
  const products = inventory.filter(row => row.quantity > 0).map(row => ({ ...row.product, available: row.quantity }));
  const pendingProducts = await prisma.product.findMany({ where: { id: { in: requests.filter(row => row.status === "APPROVED" || row.status === "REJECTED").flatMap(row => row.productId ? [row.productId] : []) } }, select: { id: true, name: true, sku: true, sellingPrice: true } });
  const transferNotices = recentTransfers.map((movement) => ({ id: movement.id, reference: movement.reference || "", productName: movement.product.name, quantity: Math.abs(movement.quantityDelta), transferredAt: movement.createdAt.toISOString(), note: movement.note }));
  const isNairobi = /nairobi/i.test(branch.name + " " + branch.location);
  const defaultSection = isNairobi ? "available" : "deduct";
  const nairobi = !impersonateId && /nairobi/i.test(branch.name + " " + branch.location);
  const rejected = nairobi ? await prisma.nairobiReceiptStockAllocation.findMany({
    where: { shopId: branch.id, reviewStatus: "REJECTED" }, select: { receiptId: true, reviewNote: true },
  }) : [];
  const retries = rejected.length ? await prisma.receipt.findMany({
    where: { id: { in: rejected.map(r => r.receiptId) }, OR: [{ issuedById: userId }, { order: { attendantId: userId } }] },
    select: { id: true, receiptNumber: true, data: true, order: { select: { orderNumber: true, status: true } } },
  }) : [];
  return <><RejectedNairobiStock branchId={branch.id} rows={retries.filter(r => !stockDeductionBlock(r)).map(r => ({
    id: r.id, number: r.receiptNumber || r.order.orderNumber, reason: rejected.find(a => a.receiptId === r.id)?.reviewNote,
  }))} /><StockManagementClient nairobiAllocation={isNairobi} reviews={nairobi && (isPrivileged || isBenjaminSupervisorEmail(user.email)) ? <NairobiAllocationReview branchId={branch.id} /> : null} key={branch.id + userId} defaultSection={defaultSection} branch={branch} inventory={inventory} products={products} pendingProducts={pendingProducts} receipts={receipts} requests={requests} deductionRequests={deductionRequests} receiptStockReviews={pendingReceiptStockReviews} cancellationNotices={cancellationNotices} nairobiAllocationNotices={nairobiAllocationNotices} transferNotices={transferNotices} catalogueRestock={access.restricted && access.allowed} canReceive={access.allowed} unexplainedLosses={unexplainedLosses} movements={movements} /></>;
}
