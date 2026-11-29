import { redirect } from "next/navigation";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import StockManagementClient from "@/app/attendant/stock/StockManagementClient";

export const dynamic = "force-dynamic";

export default async function OnlineBranchStockPage({ searchParams }: { searchParams: Promise<{ shopId?: string }> }) {
  const session = await auth();
  const user = session?.user as { id?: string; role?: string } | undefined;
  if (!user?.id) redirect("/attendant/login");
  const { shopId } = await searchParams;
  const branch = await prisma.shop.findFirst({ where: { id: shopId, platform: "POS", isActive: true }, select: { id: true, name: true } });
  if (!branch) redirect("/attendant/online");
  const isPrivileged = user.role === "ADMIN" || user.role === "SUPERVISOR";
  const assigned = isPrivileged || Boolean(await prisma.userShop.findUnique({ where: { userId_shopId: { userId: user.id, shopId: branch.id } }, select: { id: true } }));
  if (!assigned) redirect("/attendant/online");
  const [inventory, products] = await Promise.all([
    prisma.branchInventory.findMany({ where: { shopId: branch.id }, include: { product: { select: { id: true, name: true, sku: true } } }, orderBy: { product: { name: "asc" } } }),
    prisma.product.findMany({ where: { category: "pos", isActive: true }, select: { id: true, name: true, sku: true }, orderBy: { name: "asc" }, take: 500 }),
  ]);
  return <StockManagementClient branch={branch} inventory={inventory} products={products} canManage={isPrivileged} />;
}
