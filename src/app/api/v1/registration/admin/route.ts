import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession, hasPermission } from "@/lib/auth";
import { requestIp, withDbUser } from "@/lib/db";

export async function GET(request: Request) {
  const actor = await getSession(request.headers);
  if (!actor || !hasPermission(actor, "settings.users.manage")) {
    return NextResponse.json({ error: "Permission denied." }, { status: 403 });
  }
  try {
    const data = await withDbUser(actor.id, requestIp(request.headers), async (client) => {
      const [requests, badges, roles] = await Promise.all([
        client.query(
          `SELECT r.id, r.full_name, r.email::text, r.status, r.created_at, r.otp_verified_at,
                  d.name AS department, b.badge_id, r.auto_role_code, r.qr_verified_at
           FROM account_registration_requests r
           JOIN departments d ON d.id = r.department_id
           JOIN authorized_badges b ON b.id = r.badge_id
           WHERE r.status IN ('pending_approval', 'approved', 'rejected')
           ORDER BY r.created_at DESC`,
        ),
        client.query(
          `SELECT b.id, b.badge_id, b.full_name, b.job_title, b.is_active,
                  b.nif, b.ninu, b.birth_date::text, b.direction_code,
                  d.name AS department
           FROM authorized_badges b JOIN departments d ON d.id = b.department_id
           WHERE b.deleted_at IS NULL
           ORDER BY b.full_name`,
        ),
        client.query("SELECT code, name FROM roles WHERE code <> 'super_admin' OR $1 ORDER BY name", [
          actor.permissions.includes("*"),
        ]),
      ]);
      return { requests: requests.rows, badges: badges.rows, roles: roles.rows };
    });
    return NextResponse.json(data);
  } catch (error) {
    console.error("Unable to load registration administration data.", error);
    return NextResponse.json({ error: "Unable to load registration administration data." }, { status: 500 });
  }
}

const badgeSchema = z.object({
  badgeId: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 _.-]{2,79}$/),
  fullName: z.string().trim().min(2).max(160),
  jobTitle: z.string().trim().max(160).nullable().optional(),
  departmentId: z.uuid(),
  isActive: z.boolean().optional(),
  nif: z.string().trim().regex(/^[0-9-]*$/).max(40).optional().nullable(),
  ninu: z.string().trim().regex(/^[0-9]*$/).max(40).optional().nullable(),
  birthDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional().nullable(),
  directionCode: z.string().trim().regex(/^[A-Z0-9_-]*$/).max(30).optional().nullable(),
});

export async function POST(request: Request) {
  const actor = await getSession(request.headers);
  if (!actor || !hasPermission(actor, "settings.users.manage")) {
    return NextResponse.json({ error: "Permission denied." }, { status: 403 });
  }
  const parsed = badgeSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid badge details." }, { status: 400 });
  try {
    const normalized = parsed.data.badgeId.toUpperCase();
    const normalizedLookup = normalized.replace(/[\s.-]+/g, "");
    const id = await withDbUser(actor.id, requestIp(request.headers), async (client) => {
      const department = await client.query(
        "SELECT 1 FROM departments WHERE id = $1 AND is_active",
        [parsed.data.departmentId],
      );
      if (!department.rowCount) throw new Error("Selected department is unavailable.");
      const duplicate = await client.query(
        `SELECT id, user_id, deleted_at FROM authorized_badges
         WHERE upper(regexp_replace(badge_id, '[.[:space:]-]+', '', 'g')) = $1
         LIMIT 1`,
        [normalizedLookup],
      );
      const existing = duplicate.rows[0] as { id: string; user_id: string | null; deleted_at: Date | null } | undefined;
      if (existing?.deleted_at && existing.user_id) {
        throw new Error("This deleted badge is already linked to a user account.");
      }
      if (existing && !existing.deleted_at) {
        throw new Error("This badge ID is already registered.");
      }
      const result = existing
        ? await client.query<{ id: string }>(
        `UPDATE authorized_badges
         SET badge_id = $1, full_name = $2, job_title = $3, department_id = $4,
             is_active = $5, nif = $6, ninu = $7, birth_date = $8::date,
             direction_code = $9, deleted_at = NULL
         WHERE id = $10
         RETURNING id`,
        [
          normalized,
          parsed.data.fullName,
          parsed.data.jobTitle ?? null,
          parsed.data.departmentId,
          parsed.data.isActive ?? true,
          parsed.data.nif || null,
          parsed.data.ninu || null,
          parsed.data.birthDate || null,
          parsed.data.directionCode?.toUpperCase() || null,
          existing.id,
        ],
      )
        : await client.query<{ id: string }>(
        `INSERT INTO authorized_badges(
           badge_id, full_name, job_title, department_id, is_active,
           nif, ninu, birth_date, direction_code
         )
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8::date, $9)
         RETURNING id`,
        [
          normalized,
          parsed.data.fullName,
          parsed.data.jobTitle ?? null,
          parsed.data.departmentId,
          parsed.data.isActive ?? true,
          parsed.data.nif || null,
          parsed.data.ninu || null,
          parsed.data.birthDate || null,
          parsed.data.directionCode?.toUpperCase() || null,
        ],
      );
      return result.rows[0].id;
    });
    return NextResponse.json({ id }, { status: 201 });
  } catch (error) {
    if (typeof error === "object" && error !== null && "code" in error && error.code === "23505") {
      return NextResponse.json({ error: "This badge ID is already registered." }, { status: 409 });
    }
    if (error instanceof Error && error.message === "Selected department is unavailable.") {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    if (error instanceof Error && error.message === "This badge ID is already registered.") {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    if (error instanceof Error && error.message === "This deleted badge is already linked to a user account.") {
      return NextResponse.json({ error: error.message }, { status: 409 });
    }
    console.error("Unable to register authorized badge.", error);
    return NextResponse.json({ error: "Unable to register badge." }, { status: 500 });
  }
}
