import { prisma } from "@/lib/prisma";

export async function deliveryReceiver(shopId: string) {
  const branch = await prisma.shop.findFirst({
    where: { id: shopId, platform: "POS", isActive: true },
    select: { name: true, location: true },
  });
  if (!branch) return { restricted: true, userId: null };
  if (!/nairobi/i.test(`${branch.name} ${branch.location ?? ""}`)) {
    return { restricted: false, userId: null };
  }
  const assignment = await prisma.userShop.findFirst({
    where: { shopId, user: { isActive: true, email: { equals: "benjamin@betech.co.ke", mode: "insensitive" } } },
    select: { userId: true },
  });
  return { restricted: true, userId: assignment?.userId ?? null };
}

export async function deliveryAccess(shopId: string, actorId: string, sessionId?: string | null) {
  const receiver = await deliveryReceiver(shopId);
  return {
    restricted: receiver.restricted,
    allowed: !receiver.restricted || (receiver.userId === actorId && actorId === sessionId),
  };
}

export async function visibleStockRequests(shopId: string, userId: string, privileged: boolean, receiver: boolean) {
  const scope = privileged ? { shopId } : { shopId, requestedById: userId };
  const [approved, history] = await Promise.all([
    prisma.branchStockRequest.findMany({
      where: { ...(receiver ? { shopId } : scope), status: "APPROVED" },
      orderBy: { createdAt: "desc" },
    }),
    prisma.branchStockRequest.findMany({
      where: { ...scope, status: { not: "APPROVED" } },
      orderBy: { createdAt: "desc" }, take: 100,
    }),
  ]);
  return [...approved, ...history];
}
