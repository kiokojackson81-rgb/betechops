import { prisma } from "@/lib/prisma";

export async function benjaminNairobiBranch(userId: string) {
  const assigned = await prisma.userShop.findFirst({
    where: {
      userId,
      user: { isActive: true, email: { equals: "benjamin@betech.co.ke", mode: "insensitive" } },
      shop: { platform: "POS", isActive: true, OR: [
        { name: { contains: "Nairobi", mode: "insensitive" } },
        { location: { contains: "Nairobi", mode: "insensitive" } },
      ] },
    },
    select: { shop: { select: { id: true, name: true } } },
    orderBy: { shopId: "asc" },
  });
  return assigned?.shop ?? null;
}
