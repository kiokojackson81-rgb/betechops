import { redirect } from "next/navigation";

export const dynamic = "force-dynamic";

export default async function AttendantStockPage({ searchParams }: { searchParams: Promise<{ shopId?: string }> }) {
  const { shopId } = await searchParams;
  redirect(shopId ? `/attendant/online/stock?shopId=${encodeURIComponent(shopId)}` : "/attendant/online");
}
