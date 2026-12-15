import { randomInt } from "node:crypto";
import { hash } from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { hashToken } from "@/lib/auth";
import { getPool, requestIp } from "@/lib/db";
import { sendRegistrationOtpEmail, validatePasswordResetEmailConfig } from "@/lib/email";
import { BadgeQrError, verifyBadgeQrPayload } from "@/lib/badge-qr";

const schema = z.object({
  firstName: z.string().trim().normalize("NFKC").min(1).max(80).optional(),
  lastName: z.string().trim().normalize("NFKC").min(1).max(80).optional(),
  fullName: z.string().trim().normalize("NFKC").min(2).max(160).optional(),
  email: z.email().max(254),
  departmentId: z.uuid(),
  badgeId: z.string().trim().normalize("NFKC").regex(/^[A-Za-z0-9][A-Za-z0-9 _.-]{2,79}$/),
  password: z.string().min(12).max(128),
  qrPayload: z.string().trim().min(1).max(5000).optional(),
});

export async function POST(request: Request) {
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Check the required registration information." }, { status: 400 });
  const normalizedBadge = parsed.data.badgeId.toUpperCase().replace(/[\s.-]+/g, "");
  const fullName = parsed.data.fullName
    ?? [parsed.data.firstName, parsed.data.lastName].filter(Boolean).join(" ").trim();
  if (fullName.length < 2) {
    return NextResponse.json({ error: "Enter the first name and last name." }, { status: 400 });
  }
  let qrVerification: Awaited<ReturnType<typeof verifyBadgeQrPayload>> | null = null;
  if (parsed.data.qrPayload) {
    try {
      qrVerification = await verifyBadgeQrPayload(parsed.data.qrPayload);
      const scannedBadge = qrVerification.badgeId.toUpperCase().replace(/[\s.-]+/g, "");
      if (scannedBadge !== normalizedBadge) {
        return NextResponse.json({ error: "The scanned badge does not match the entered badge ID." }, { status: 400 });
      }
      if (qrVerification.departmentId !== parsed.data.departmentId) {
        return NextResponse.json({ error: "The scanned badge direction does not match the selected direction." }, { status: 400 });
      }
    } catch (error) {
      if (error instanceof BadgeQrError) {
        return NextResponse.json({ error: error.message }, { status: error.status });
      }
      throw error;
    }
  }

  try {
    validatePasswordResetEmailConfig();
  } catch {
    return NextResponse.json({ error: "Email verification is temporarily unavailable." }, { status: 503 });
  }

  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT set_config('app.ip', $1, true)", [requestIp(request.headers) ?? ""]);
    const badge = (await client.query<{
      id: string;
      full_name: string;
      department_id: string;
      badge_id: string;
    }>(
      `SELECT id, full_name, department_id, badge_id FROM authorized_badges
       WHERE upper(regexp_replace(badge_id, '[.[:space:]-]+', '', 'g')) = $1
         AND is_active AND deleted_at IS NULL FOR UPDATE`,
      [normalizedBadge],
    )).rows[0];
    if (!badge || badge.department_id !== parsed.data.departmentId) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "The badge or direction does not match an authorized card." }, { status: 400 });
    }

    const existingUser = await client.query("SELECT 1 FROM users WHERE email = $1", [parsed.data.email]);
    if (existingUser.rowCount) {
      await client.query("ROLLBACK");
      return NextResponse.json({ error: "An account already uses this email address." }, { status: 409 });
    }
    await client.query("DELETE FROM account_registration_requests WHERE badge_id = $1 AND status IN ('expired')", [badge.id]);
    const otp = String(randomInt(100000, 1000000));
    await client.query(
      `INSERT INTO account_registration_requests
       (badge_id, full_name, email, department_id, password_hash, otp_hash, otp_expires_at,
        auto_role_code, qr_verified_at, qr_payload_hash)
       VALUES ($1, $2, $3, $4, $5, $6, now() + interval '10 minutes',
               $7, $8, $9)`,
      [
        badge.id,
        fullName,
        parsed.data.email,
        badge.department_id,
        await hash(parsed.data.password, 12),
        hashToken(otp),
        qrVerification?.roleCode ?? null,
        qrVerification ? new Date() : null,
        qrVerification?.payloadHash ?? null,
      ],
    );
    await client.query("COMMIT");
    await sendRegistrationOtpEmail(parsed.data.email, fullName, otp, "fr");
    return NextResponse.json({ ok: true }, { status: 202 });
  } catch (error) {
    await client.query("ROLLBACK");
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return NextResponse.json({ error: "This badge or email already has a registration request." }, { status: 409 });
    }
    console.error("Unable to start account registration.", error);
    return NextResponse.json({ error: "Unable to start account registration." }, { status: 500 });
  } finally {
    client.release();
  }
}
