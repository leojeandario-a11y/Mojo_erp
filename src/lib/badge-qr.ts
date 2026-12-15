import "server-only";
import { createHash } from "node:crypto";
import { z } from "zod";
import { getPool } from "@/lib/db";
import { verifyBadgeQrSignature } from "@/lib/badge-qr-signing.mjs";

const signedPayloadSchema = z.object({
  version: z.literal(1),
  type: z.literal("mojo_badge"),
  badgeId: z.string().trim().regex(/^[A-Za-z0-9][A-Za-z0-9 _.-]{2,79}$/),
  nif: z.string().trim().regex(/^[0-9-]+$/).optional(),
  ninu: z.string().trim().regex(/^[0-9]+$/).optional(),
  birthDate: z.string().trim().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  directionCode: z.string().trim().regex(/^[A-Z0-9_-]+$/).optional(),
  directionName: z.string().trim().min(2).max(160).optional(),
});

export type BadgeQrPayload = z.infer<typeof signedPayloadSchema>;

export interface VerifiedBadgeQr {
  badgeId: string;
  nif: string | null;
  ninu: string | null;
  birthDate: string | null;
  departmentId: string;
  departmentName: string;
  directionCode: string | null;
  roleCode: string | null;
  payloadHash: string;
  legacy: boolean;
}

export class BadgeQrError extends Error {
  constructor(message: string, readonly status = 400) {
    super(message);
  }
}

const roleByDirectionCode: Record<string, string> = {
  DG: "dg",
  DAF: "daf",
  DRH: "drh",
  AFF: "affaires",
  AFFAIRES: "affaires",
  MKT: "marketing",
  MARKETING: "marketing",
  OPS: "operations",
  OPERATIONS: "operations",
  STORE: "stock_manager",
  STOCK_MANAGER: "stock_manager",
};

export function roleCodeForDirection(directionCode: string | null, directionName: string | null): string | null {
  const code = directionCode?.trim().toUpperCase();
  if (code && roleByDirectionCode[code]) return roleByDirectionCode[code];
  const normalized = (directionName ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (normalized.includes("direction generale") || normalized.includes("dg")) return "dg";
  if (normalized.includes("administrative") && normalized.includes("financi")) return "daf";
  if (normalized.includes("ressources humaines") || normalized.includes("drh")) return "drh";
  if (normalized.includes("affaires")) return "affaires";
  if (normalized.includes("marketing") || normalized.includes("communication")) return "marketing";
  if (normalized.includes("operations") || normalized.includes("operasyon")) return "operations";
  if (normalized.includes("store") || normalized.includes("stock")) return "stock_manager";
  return null;
}

function base64UrlDecode(value: string): string {
  const normalized = value.replace(/-/g, "+").replace(/_/g, "/");
  return Buffer.from(normalized, "base64").toString("utf8");
}

function payloadHash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

export function parseLegacyBadgeQr(text: string): Omit<BadgeQrPayload, "version" | "type" | "badgeId"> & { directionName?: string } {
  const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const value = (label: string) => {
    const prefix = `${label}:`;
    return lines.find((line) => line.toLowerCase().startsWith(prefix.toLowerCase()))
      ?.slice(prefix.length).trim();
  };
  const nif = value("NIF");
  const ninu = value("NINU");
  const birthDateLabel = value("Date de naissance");
  const directionName = value("Direction");
  if (!nif && !ninu) throw new BadgeQrError("This badge QR is incomplete.");
  return {
    nif,
    ninu,
    birthDate: birthDateLabel?.match(/^\d{4}-\d{2}-\d{2}$/)?.[0],
    directionName,
  };
}

export async function verifyBadgeQrPayload(rawText: string): Promise<VerifiedBadgeQr> {
  const text = rawText.trim();
  if (!text) throw new BadgeQrError("No badge QR data received.");

  let payload: BadgeQrPayload | null = null;
  let legacy = false;

  if (text.startsWith("MOJO1.")) {
    const parts = text.split(".");
    if (parts.length !== 3) throw new BadgeQrError("Invalid signed badge QR format.");
    const signingKey = process.env.MOJO_BADGE_QR_SIGNING_KEY?.trim();
    if (!signingKey || !/^[a-fA-F0-9]{64}$/.test(signingKey)) {
      throw new BadgeQrError("Badge QR signing is not configured.", 503);
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(base64UrlDecode(parts[1]));
    } catch {
      throw new BadgeQrError("Invalid signed badge QR payload.");
    }
    const validation = signedPayloadSchema.safeParse(parsed);
    if (!validation.success) throw new BadgeQrError("Invalid signed badge QR fields.");
    payload = validation.data;
    let signature: Buffer;
    try {
      signature = Buffer.from(parts[2].replace(/-/g, "+").replace(/_/g, "/"), "base64");
    } catch {
      throw new BadgeQrError("Invalid signed badge QR signature.");
    }
    if (signature.length !== 32) throw new BadgeQrError("Invalid signed badge QR signature.");
    const canonicalPayload = JSON.stringify(payload, Object.keys(payload).sort());
    if (!verifyBadgeQrSignature(canonicalPayload, signature.toString("base64"), signingKey)) {
      throw new BadgeQrError("The badge QR signature is invalid.");
    }
  } else {
    legacy = true;
    const legacyPayload = parseLegacyBadgeQr(text);
    const result = signedPayloadSchema.safeParse({
      version: 1,
      type: "mojo_badge",
      badgeId: "MJP-MAN-00000000",
      nif: legacyPayload.nif,
      ninu: legacyPayload.ninu,
      birthDate: legacyPayload.birthDate,
      directionName: legacyPayload.directionName,
    });
    if (!result.success) throw new BadgeQrError("Invalid badge QR fields.");
    payload = result.data;
  }

  const pool = getPool();
  const badge = legacy
    ? (await pool.query(
        `SELECT b.id, b.badge_id, b.full_name, b.nif, b.ninu, b.birth_date::text, b.direction_code,
                d.id AS department_id, d.name AS department_name, b.is_active
         FROM authorized_badges b
         JOIN departments d ON d.id = b.department_id
         WHERE b.is_active
           AND b.deleted_at IS NULL
           AND upper(coalesce(b.nif, '')) = upper(coalesce($1, ''))
           AND upper(coalesce(b.ninu, '')) = upper(coalesce($2, ''))
         LIMIT 1`,
        [payload.nif ?? null, payload.ninu ?? null],
      )).rows[0]
    : (await pool.query(
        `SELECT b.id, b.badge_id, b.full_name, b.nif, b.ninu, b.birth_date::text, b.direction_code,
                d.id AS department_id, d.name AS department_name, b.is_active
         FROM authorized_badges b
         JOIN departments d ON d.id = b.department_id
         WHERE b.is_active AND b.deleted_at IS NULL AND b.badge_id = $1
         LIMIT 1`,
        [payload.badgeId.toUpperCase()],
      )).rows[0];

  if (!badge) throw new BadgeQrError("This badge is not authorized or is inactive.");

  const nif = payload.nif ?? badge.nif ?? null;
  const ninu = payload.ninu ?? badge.ninu ?? null;
  const birthDate = payload.birthDate ?? badge.birth_date ?? null;
  if (!legacy) {
    if (nif && badge.nif && nif !== badge.nif) throw new BadgeQrError("The signed badge information does not match.");
    if (ninu && badge.ninu && ninu !== badge.ninu) throw new BadgeQrError("The signed badge information does not match.");
  }

  const roleCode = roleCodeForDirection(
    payload.directionCode ?? badge.direction_code ?? null,
    payload.directionName ?? badge.department_name ?? null,
  );
  return {
    badgeId: badge.badge_id,
    nif,
    ninu,
    birthDate,
    departmentId: badge.department_id,
    departmentName: badge.department_name,
    directionCode: payload.directionCode ?? badge.direction_code ?? null,
    roleCode,
    payloadHash: payloadHash(text),
    legacy,
  };
}
