import { NextResponse } from "next/server";
import { z } from "zod";
import { getSession } from "@/lib/auth";
import { requestIp, withDbUser } from "@/lib/db";
import {
  FinanceDocumentError,
  inspectPrivateFinanceDocument,
  isUploadedFile,
  MAX_FINANCE_DOCUMENT_SIZE,
  removeFinanceDocument,
  storeFinanceDocument,
} from "@/lib/finance-documents";
import { belongsToPrivateUpload } from "@/lib/private-blob-storage";

type RouteContext = { params: Promise<{ id: string }> };

const privateDocumentSchema = z.object({
  storagePath: z.string().max(512),
  fileName: z.string().min(1).max(255),
  contentType: z.string().min(1).max(100),
  sizeBytes: z.number().int().positive().max(MAX_FINANCE_DOCUMENT_SIZE),
  documentKind: z.string().trim().min(1).max(100),
}).strict();

export async function GET(request: Request, { params }: RouteContext) {
  const actor = await getSession(request.headers);
  if (!actor) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: "Invalid employee." }, { status: 400 });

  const documents = await withDbUser(actor.id, requestIp(request.headers), async (client) => {
    const result = await client.query(
      `SELECT d.id, d.title, d.file_name, d.mime_type, d.size_bytes::text, ed.document_kind, ed.created_at
       FROM employee_documents ed
       JOIN documents d ON d.id = ed.document_id
       WHERE ed.employee_id = $1 AND d.confidentiality = 'hr'
       ORDER BY ed.created_at DESC`,
      [id],
    );
    return result.rows;
  });
  return NextResponse.json({ documents });
}

export async function POST(request: Request, { params }: RouteContext) {
  const actor = await getSession(request.headers);
  if (!actor) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  if (!z.uuid().safeParse(id).success) return NextResponse.json({ error: "Invalid employee." }, { status: 400 });

  let storageKey: string | null = null;
  try {
    const privateUpload = request.headers.get("content-type")?.includes("application/json") ?? false;
    let upload:
      | { kind: "private"; document: Awaited<ReturnType<typeof inspectPrivateFinanceDocument>>; documentKind: string }
      | { kind: "local"; file: File; documentKind: string };
    if (privateUpload) {
      const parsed = privateDocumentSchema.safeParse(await request.json().catch(() => null));
      if (!parsed.success) throw new FinanceDocumentError("Invalid private document details.", 400);
      if (!belongsToPrivateUpload(parsed.data.storagePath, "hr-employee", actor.id)) {
        throw new FinanceDocumentError("Invalid private document path.", 400);
      }
      storageKey = parsed.data.storagePath;
      upload = {
        kind: "private",
        document: await inspectPrivateFinanceDocument(
          parsed.data.storagePath,
          parsed.data.fileName,
          parsed.data.contentType,
          parsed.data.sizeBytes,
          actor.id,
          "hr-employee",
        ),
        documentKind: parsed.data.documentKind,
      };
    } else {
      const formData = await request.formData();
      const file = formData.get("file");
      const documentKind = String(formData.get("documentKind") ?? "").trim();
      if (!isUploadedFile(file)) throw new FinanceDocumentError("A document file is required.", 400);
      if (!documentKind) throw new FinanceDocumentError("A document kind is required.", 400);
      if (file.size > MAX_FINANCE_DOCUMENT_SIZE) {
        throw new FinanceDocumentError("Documents cannot exceed 10 MB.", 413);
      }
      upload = { kind: "local", file, documentKind };
    }

    const document = await withDbUser(actor.id, requestIp(request.headers), async (client) => {
      const permission = await client.query<{ allowed: boolean }>(
        "SELECT app_has_permission('hr.employee.manage') AS allowed",
      );
      if (!permission.rows[0]?.allowed) throw new FinanceDocumentError("Permission denied.", 403);
      const employee = await client.query("SELECT id FROM employees WHERE id = $1", [id]);
      if (!employee.rowCount) throw new FinanceDocumentError("Employee not found.", 404);
      const stored = upload.kind === "private" ? upload.document : await storeFinanceDocument(upload.file);
      storageKey = stored.storageKey;
      const inserted = await client.query<{ id: string }>(
        `INSERT INTO documents(owner_table, owner_id, title, file_name, storage_path, mime_type, size_bytes, sha256, confidentiality, uploaded_by)
         VALUES ('employees', $1, $2, $2, $3, $4, $5, $6, 'hr', $7)
         RETURNING id`,
        [id, stored.fileName, stored.storageKey, stored.mimeType, stored.sizeBytes, stored.sha256, actor.id],
      );
      await client.query(
        "INSERT INTO employee_documents(employee_id, document_id, document_kind) VALUES ($1, $2, $3)",
        [id, inserted.rows[0].id, upload.documentKind],
      );
      return { id: inserted.rows[0].id, fileName: stored.fileName, kind: upload.documentKind };
    });
    return NextResponse.json({ document }, { status: 201 });
  } catch (error) {
    if (storageKey) {
      await removeFinanceDocument(storageKey).catch((cleanupError) => {
        console.error("Unable to remove an unlinked HR document.", cleanupError);
      });
    }
    if (error instanceof FinanceDocumentError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error("Unable to attach HR document.", error);
    return NextResponse.json({ error: "Unable to attach HR document." }, { status: 500 });
  }
}
