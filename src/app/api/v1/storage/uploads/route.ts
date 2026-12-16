import { randomUUID } from "node:crypto";
import path from "node:path";
import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession, type AuthUser } from "@/lib/auth";
import { requestIp, withDbUser } from "@/lib/db";
import { hasEntityPermission } from "@/lib/permissions";
import { EmergencyFundError, getEmergencyFund, requireFundPermission } from "@/lib/emergency-fund";
import { FinanceDocumentError, MAX_FINANCE_DOCUMENT_SIZE } from "@/lib/finance-documents";
import { createPrivateUploadUrl, type PrivateUploadPurpose } from "@/lib/private-blob-storage";
import { getStoreEntity, requireStorePermission, StorePolicyError } from "@/lib/store";
import { MAX_STORE_PRODUCT_IMAGE_SIZE } from "@/lib/store-files";

const uploadSchema = z.object({
  purpose: z.enum(["finance-transaction", "hr-employee", "fund-withdrawal", "store-product-image"]),
  ownerId: z.uuid().optional(),
  fileName: z.string().trim().min(1).max(255),
  contentType: z.string().trim().min(1).max(100),
  sizeBytes: z.number().int().positive(),
}).strict().superRefine((upload, context) => {
  if (upload.purpose !== "fund-withdrawal" && !upload.ownerId) {
    context.addIssue({ code: "custom", path: ["ownerId"], message: "An upload owner is required." });
  }
});

const extensionContentTypes: Record<string, string[]> = {
  ".pdf": ["application/pdf"],
  ".jpg": ["image/jpeg"],
  ".jpeg": ["image/jpeg"],
  ".png": ["image/png"],
  ".webp": ["image/webp"],
};

function isAllowedFile(purpose: PrivateUploadPurpose, fileName: string, contentType: string, sizeBytes: number) {
  const extension = path.extname(fileName.replaceAll("\\", "/")).toLowerCase();
  const supportedContentTypes = extensionContentTypes[extension] ?? [];
  const maximumSize = purpose === "store-product-image" ? MAX_STORE_PRODUCT_IMAGE_SIZE : MAX_FINANCE_DOCUMENT_SIZE;
  const allowedPurposeTypes = purpose === "store-product-image"
    ? ["image/jpeg", "image/png", "image/webp"]
    : ["application/pdf", "image/jpeg", "image/png"];
  return supportedContentTypes.includes(contentType)
    && allowedPurposeTypes.includes(contentType)
    && sizeBytes <= maximumSize;
}

async function authorizeUpload(
  actor: AuthUser,
  request: Request,
  purpose: PrivateUploadPurpose,
  ownerId?: string,
) {
  const actorId = actor.id;
  await withDbUser(actorId, requestIp(request.headers), async (client) => {
    if (purpose === "finance-transaction") {
      const result = await client.query<{ entity_id: string; created_by: string | null; status: string }>(
        "SELECT entity_id, created_by, status FROM transactions WHERE id = $1",
        [ownerId],
      );
      if (!result.rowCount) throw new FinanceDocumentError("Transaction not found.", 404);
      const transaction = result.rows[0];
      if (transaction.created_by !== actorId || transaction.status !== "draft") {
        throw new FinanceDocumentError("Only the creator can attach documents to a draft transaction.", 409);
      }
      if (!hasEntityPermission(actor, "finance.transaction.create", transaction.entity_id)) {
        throw new FinanceDocumentError("Permission denied for this entity.", 403);
      }
      const permission = await client.query<{ allowed: boolean }>(
        "SELECT app_has_entity_permission('finance.transaction.create', $1::uuid) AS allowed",
        [transaction.entity_id],
      );
      if (!permission.rows[0]?.allowed) throw new FinanceDocumentError("Permission denied for this entity.", 403);
      return;
    }

    if (purpose === "hr-employee") {
      const permission = await client.query<{ allowed: boolean }>(
        "SELECT app_has_permission('hr.employee.manage') AS allowed",
      );
      if (!permission.rows[0]?.allowed) throw new FinanceDocumentError("Permission denied.", 403);
      const employee = await client.query("SELECT id FROM employees WHERE id = $1", [ownerId]);
      if (!employee.rowCount) throw new FinanceDocumentError("Employee not found.", 404);
      return;
    }

    if (purpose === "store-product-image") {
      const store = await getStoreEntity(client);
      await requireStorePermission(client, actor, "store.product.manage", store.id);
      const product = await client.query(
        "SELECT 1 FROM products WHERE id = $1 AND entity_id = $2",
        [ownerId, store.id],
      );
      if (!product.rowCount) throw new StorePolicyError("Product not found.", 404);
      return;
    }

    const fund = await getEmergencyFund(client);
    if (!hasEntityPermission(actor, "finance.fund.request_withdrawal", fund.entity_id)) {
      throw new EmergencyFundError("Permission denied to request a fund withdrawal.", 403);
    }
    await requireFundPermission(client, "finance.fund.request_withdrawal", fund.entity_id);
  });
}

export async function GET(request: Request) {
  const actor = await getSession(request.headers);
  if (!actor) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  return NextResponse.json({ enabled: process.env.VERCEL === "1" });
}

export async function POST(request: Request) {
  const actor = await getSession(request.headers);
  if (!actor) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (process.env.VERCEL !== "1") {
    return NextResponse.json({ error: "Signed private uploads are only enabled on Vercel." }, { status: 409 });
  }

  const parsed = uploadSchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: "Invalid private upload details." }, { status: 400 });
  const input = parsed.data;
  if (!isAllowedFile(input.purpose, input.fileName, input.contentType, input.sizeBytes)) {
    return NextResponse.json({ error: "The file type or size is not allowed." }, { status: 413 });
  }

  try {
    await authorizeUpload(actor, request, input.purpose, input.ownerId);
    const extension = input.purpose === "store-product-image" && input.contentType === "image/jpeg"
      ? ".jpg"
      : path.extname(input.fileName.replaceAll("\\", "/")).toLowerCase();
    const pathname = `private/${input.purpose}/${actor.id}/${randomUUID()}${extension}`;
    const uploadUrl = await createPrivateUploadUrl(pathname, input.contentType, input.sizeBytes);
    return NextResponse.json({ pathname, uploadUrl }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof FinanceDocumentError
      || error instanceof EmergencyFundError
      || error instanceof StorePolicyError) {
      return NextResponse.json({ error: error.message }, { status: error.status });
    }
    console.error("Unable to authorize a private file upload.", error);
    return NextResponse.json({ error: "Private file storage is not configured or unavailable." }, { status: 503 });
  }
}
