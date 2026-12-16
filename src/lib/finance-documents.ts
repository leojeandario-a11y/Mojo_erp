import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { File as BufferFile } from "node:buffer";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import path from "node:path";
import {
  belongsToPrivateUpload,
  deletePrivateBlob,
  isPrivateBlobStoragePath,
  readPrivateBlob,
  type PrivateUploadPurpose,
} from "@/lib/private-blob-storage";

export const MAX_FINANCE_DOCUMENT_SIZE = 10 * 1024 * 1024;

const supportedTypes = {
  ".pdf": { mimeType: "application/pdf", signature: (bytes: Buffer) => bytes.subarray(0, 5).toString("ascii") === "%PDF-" },
  ".jpg": { mimeType: "image/jpeg", signature: (bytes: Buffer) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
  ".jpeg": { mimeType: "image/jpeg", signature: (bytes: Buffer) => bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff },
  ".png": { mimeType: "image/png", signature: (bytes: Buffer) => bytes.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
} as const;

export class FinanceDocumentError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
  }
}

export function isUploadedFile(value: FormDataEntryValue | null): value is globalThis.File {
  return value instanceof BufferFile;
}

function documentRoot() {
  return process.env.FINANCE_DOCUMENTS_DIR?.trim()
    ? path.resolve(process.env.FINANCE_DOCUMENTS_DIR)
    : path.join(homedir(), ".mojo-erp", "private-finance-documents");
}

function safeOriginalName(name: string) {
  const baseName = path.basename(name.replaceAll("\\", "/"));
  const safeName = Array.from(baseName)
    .filter((character) => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
    .join("")
    .trim()
    .slice(0, 180);
  return safeName || "supporting-document";
}

function validateFinanceDocument(fileName: string, mimeType: string, bytes: Buffer) {
  if (bytes.byteLength < 1 || bytes.byteLength > MAX_FINANCE_DOCUMENT_SIZE) {
    throw new FinanceDocumentError("Supporting documents must be between 1 byte and 10 MB.", 413);
  }

  const safeName = safeOriginalName(fileName);
  const extension = path.extname(safeName).toLowerCase() as keyof typeof supportedTypes;
  const type = supportedTypes[extension];
  if (!type || mimeType !== type.mimeType) {
    throw new FinanceDocumentError("Only PDF, JPEG, and PNG supporting documents are accepted.", 415);
  }
  if (!type.signature(bytes)) {
    throw new FinanceDocumentError("The uploaded file content does not match its file type.", 415);
  }

  return {
    fileName: safeName,
    mimeType: type.mimeType,
    sizeBytes: bytes.byteLength,
    sha256: createHash("sha256").update(bytes).digest("hex"),
  };
}

export async function storeFinanceDocument(file: File) {
  const bytes = Buffer.from(await file.arrayBuffer());
  const metadata = validateFinanceDocument(file.name, file.type, bytes);
  const storageKey = `${randomUUID()}${path.extname(metadata.fileName).toLowerCase()}`;
  const root = documentRoot();
  await mkdir(root, { recursive: true, mode: 0o700 });
  await writeFile(path.join(root, storageKey), bytes, { flag: "wx", mode: 0o600 });

  return { storageKey, ...metadata };
}

export function isSafeFinanceDocumentKey(storageKey: string) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(pdf|jpg|jpeg|png)$/i.test(storageKey)
    || /^private\/(?:finance-transaction|hr-employee|fund-withdrawal)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(?:pdf|jpg|jpeg|png)$/i.test(storageKey);
}

export async function inspectPrivateFinanceDocument(
  storageKey: string,
  fileName: string,
  mimeType: string,
  sizeBytes: number,
  userId: string,
  purpose: Exclude<PrivateUploadPurpose, "store-product-image">,
) {
  if (!belongsToPrivateUpload(storageKey, purpose, userId)) {
    throw new FinanceDocumentError("Invalid private document path.", 400);
  }
  const bytes = await readPrivateBlob(storageKey);
  if (bytes.byteLength !== sizeBytes) {
    throw new FinanceDocumentError("The uploaded document size does not match.", 400);
  }
  return { storageKey, ...validateFinanceDocument(fileName, mimeType, bytes) };
}

export async function readFinanceDocument(storageKey: string) {
  if (!isSafeFinanceDocumentKey(storageKey)) {
    throw new FinanceDocumentError("Document not found.", 404);
  }
  if (isPrivateBlobStoragePath(storageKey)) return readPrivateBlob(storageKey);
  try {
    return await readFile(path.join(documentRoot(), storageKey));
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      throw new FinanceDocumentError("Document file is missing from local storage.", 404);
    }
    throw error;
  }
}

export async function removeFinanceDocument(storageKey: string) {
  if (!isSafeFinanceDocumentKey(storageKey)) return;
  if (isPrivateBlobStoragePath(storageKey)) {
    await deletePrivateBlob(storageKey);
    return;
  }
  await rm(path.join(documentRoot(), storageKey), { force: true });
}
