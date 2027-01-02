import { NextResponse } from "next/server";
import { put } from "@vercel/blob";
import { prisma } from "@/lib/prisma";
import { getActorId, requireRole } from "@/lib/api";

export const runtime = "nodejs";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json({ error: "Photo storage is not configured" }, { status: 500 });
  }
  const { id: shopId } = await params;
  const userId=await getActorId();
  if (!userId || (auth.role==="ATTENDANT" && !await prisma.userShop.findUnique({where:{userId_shopId:{userId,shopId}}})))
    return NextResponse.json({error:"Branch assignment required."},{status:403});
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !["image/jpeg","image/png","image/webp"].includes(file.type)) {
    return NextResponse.json({ error: "Attach a photo (JPG, PNG, or WEBP)" }, { status: 400 });
  }
  if (file.size > 8 * 1024 * 1024) {
    return NextResponse.json({ error: "Photo must be 8 MB or smaller" }, { status: 400 });
  }
  const safeName = file.name.replace(/[^a-zA-Z0-9._-]+/g, "-");
  const blob = await put(
    `branch-stock-deductions/${shopId}/${Date.now()}-${safeName}`,
    Buffer.from(await file.arrayBuffer()),
    { access: "public", contentType: file.type, token: process.env.BLOB_READ_WRITE_TOKEN },
  );
  return NextResponse.json({ url: blob.url });
}
