import { NextResponse } from "next/server";
import { put } from "@vercel/blob";
import { requireRole } from "@/lib/api";

export const runtime = "nodejs";

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const auth = await requireRole(["ADMIN", "SUPERVISOR", "ATTENDANT"]);
  if (!auth.ok) return auth.res;
  if (!process.env.BLOB_READ_WRITE_TOKEN) {
    return NextResponse.json({ error: "Photo storage is not configured" }, { status: 500 });
  }
  const { id: shopId } = await params;
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File) || !file.type.startsWith("image/")) {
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
