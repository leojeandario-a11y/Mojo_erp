import { NextResponse } from "next/server";
import { z } from "zod";
import { BadgeQrError, verifyBadgeQrPayload } from "@/lib/badge-qr";

const schema = z.object({
  payload: z.string().trim().min(1).max(5000),
});

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid badge QR data." }, { status: 400 });
  try {
    const verified = await verifyBadgeQrPayload(parsed.data.payload);
    return NextResponse.json({
      ok: true,
      legacy: verified.legacy,
      badgeId: verified.badgeId,
      nif: verified.nif,
      ninu: verified.ninu,
      birthDate: verified.birthDate,
      departmentId: verified.departmentId,
      departmentName: verified.departmentName,
      directionCode: verified.directionCode,
      roleCode: verified.roleCode,
    });
  } catch (error) {
    if (error instanceof BadgeQrError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Unable to verify badge QR.", error);
    return NextResponse.json({ error: "Unable to verify badge QR." }, { status: 500 });
  }
}
